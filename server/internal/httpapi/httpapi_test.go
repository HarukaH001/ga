package httpapi

// Integration tests: the real httpapi.Server booted with the same wiring cmd/ga-server/main.go
// builds (temp access file seeded with an owner session, temp history store, a real ai.Chain
// with no providers configured, temp catalog fixture, temp settings, an api-version.js fixture,
// a temp static dir) and the real routes hit over httptest. Expected shapes are the Python
// twin's (remote_server.py); where the Go port drifts, the test pins the shipped behavior and
// the drift is listed in the port report.

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
	"github.com/HarukaH001/ga-hangar/server/internal/ai"
	"github.com/HarukaH001/ga-hangar/server/internal/config"
	"github.com/HarukaH001/ga-hangar/server/internal/e2ee"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
	"github.com/HarukaH001/ga-hangar/server/internal/settings"
)

const (
	ownerToken = "ga-owner-session-token-fixed-0001"
	testRemix  = "v2.0-test01"
	testClient = "clienthash01"
	testAPIVer = 7
)

var (
	sharedOnce sync.Once
	sharedDir  string
	sharedErr  error
)

func TestMain(m *testing.M) {
	var err error
	sharedDir, err = os.MkdirTemp("", "ga-httpapi-tests")
	if err != nil {
		panic(err)
	}
	code := m.Run()
	os.RemoveAll(sharedDir)
	os.Exit(code)
}

// sharedE2EEKey: the RSA-4096 keypair is generated once (~0.5 s) and merely loaded by every boot.
func sharedE2EEKey(t *testing.T) string {
	t.Helper()
	sharedOnce.Do(func() {
		_, sharedErr = e2ee.New(filepath.Join(sharedDir, "ga-e2ee-key.pem"))
	})
	if sharedErr != nil {
		t.Fatalf("e2ee key: %v", sharedErr)
	}
	return filepath.Join(sharedDir, "ga-e2ee-key.pem")
}

// sha256hex: access.go keys every session in the users map by the sha256 of its token.
func sha256hex(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

// pidOf mirrors access.pidOf: the player id is the first 12 hex chars of the hashed token.
func pidOf(tok string) string { return sha256hex(tok)[:12] }

type fx struct {
	t         *testing.T
	ts        *httptest.Server
	srv       *Server
	hist      *history.Store
	acc       *access.Access
	chain     *ai.Chain
	catalog   *ai.Catalog
	set       *settings.Store
	dir       string
	staticDir string
	apiJS     string
}

// boot builds the real server exactly like main.go does, with temp paths and no providers.
func boot(t *testing.T) *fx {
	t.Helper()
	t.Setenv("GA_OWNER_EMAIL", "") // roles come from the store, not from a Google owner email
	t.Setenv("GA_GOOGLE_CLIENT_ID", "")
	dir := t.TempDir()

	// access file seeded with one known owner session: the token IS the session, its sha256 the users key
	accFile := filepath.Join(dir, "ga-access.json")
	writeFixtureFile(t, accFile, map[string]any{
		"invites": map[string]any{},
		"users": map[string]any{
			sha256hex(ownerToken): map[string]any{"name": "Owner", "role": "owner", "created": "2026-01-01 10:00"},
		},
	})

	hist, err := history.New(filepath.Join(dir, "games"))
	if err != nil {
		t.Fatalf("history: %v", err)
	}
	files := ai.Files{
		State: filepath.Join(dir, "ga-ai-state.json"), Now: filepath.Join(dir, "ga-ai-now.json"),
		JobsDir: filepath.Join(dir, "jobs"), Playbook: filepath.Join(dir, "playbook.md"),
		UsageLog: filepath.Join(dir, "usage.log"), DecisionLog: filepath.Join(dir, "dec.log"),
		AuditLog: filepath.Join(dir, "audit.jsonl"), Ledger: filepath.Join(dir, "ledger.jsonl"),
		TokenFile: filepath.Join(dir, "keys.env"),
	}
	chain := ai.NewChain(files, map[string]ai.Provider{}, ai.Ollama{}, "", "")
	chain.OllamaUpFn = func() bool { return false } // deterministic: the Mac's Ollama is asleep
	set := settings.New(filepath.Join(dir, "ga-player.json"), hist)
	chain.UseSettings(set)

	catalog := ai.NewCatalog(filepath.Join(dir, "ga-models.json"), filepath.Join(dir, "ga-aa.json"))
	catalog.GameTokens = func() (float64, float64, bool) { return 0.5, 0.1, true }

	keys, err := e2ee.New(sharedE2EEKey(t))
	if err != nil {
		t.Fatalf("e2ee: %v", err)
	}

	staticDir := filepath.Join(dir, "static")
	if err := os.MkdirAll(staticDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staticDir, "index.html"), []byte("<!doctype html><title>GA</title>\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(staticDir, "app.js"), []byte("globalThis.GA=1;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{
		"icon.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
		"art.webp": "RIFF0000WEBPVP8 ",
	} {
		if err := os.WriteFile(filepath.Join(staticDir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	apiJS := filepath.Join(dir, "api-version.js")
	if err := os.WriteFile(apiJS, []byte("// fixture\nglobalThis.GA_API_VERSION = 7;\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := &config.Config{
		GamesDir:     filepath.Join(dir, "games"),
		AccessFile:   accFile,
		PublicURL:    "https://ga.example.com",
		AuditLog:     filepath.Join(dir, "audit.jsonl"),
		APIVersionJS: apiJS,
	}
	srv := &Server{
		Cfg: cfg, Access: access.New(accFile), History: hist, E2EE: keys, Chain: chain,
		Catalog: catalog, Pod: "8092", APIVer: testAPIVer, APIOld: map[int]time.Time{}, APIDeprecated: map[int]bool{testAPIVer - 1: true},
		Remix: testRemix, ClientHash: testClient, StaticDir: staticDir,
	}
	ts := httptest.NewServer(srv)
	t.Cleanup(func() {
		ts.Close()
		_ = hist.Close()
	})
	return &fx{t: t, ts: ts, srv: srv, hist: hist, acc: srv.Access, chain: chain, catalog: catalog, set: set, dir: dir, staticDir: staticDir, apiJS: apiJS}
}

func writeFixtureFile(t *testing.T, path string, v any) {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

// do: one request against the real server; body may be a raw string or a marshaled value.
func (f *fx) do(method, path string, body any, headers map[string]string) (int, http.Header, []byte) {
	f.t.Helper()
	return f.send(f.ts.Client(), method, path, body, headers)
}

// doNoFollow: the 3xx response itself — the default client follows redirects and hands back
// the landing page instead (which made every redirect assertion look like a 200).
func (f *fx) doNoFollow(method, path string, body any, headers map[string]string) (int, http.Header, []byte) {
	f.t.Helper()
	cl := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return f.send(cl, method, path, body, headers)
}

func (f *fx) send(cl *http.Client, method, path string, body any, headers map[string]string) (int, http.Header, []byte) {
	f.t.Helper()
	var rd io.Reader
	ct := ""
	switch b := body.(type) {
	case nil:
	case string:
		rd = strings.NewReader(b)
		ct = "application/x-www-form-urlencoded"
	default:
		buf := &bytes.Buffer{}
		if json.NewEncoder(buf).Encode(body) != nil {
			f.t.Fatal("bad body")
		}
		rd = buf
		ct = "application/json"
	}
	req, err := http.NewRequest(method, f.ts.URL+path, rd)
	if err != nil {
		f.t.Fatal(err)
	}
	if ct != "" {
		req.Header.Set("content-type", ct)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := cl.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	b, err := io.ReadAll(res.Body)
	if err != nil {
		f.t.Fatal(err)
	}
	return res.StatusCode, res.Header, b
}

func ck(tok string) map[string]string {
	return map[string]string{"Cookie": access.CookieName + "=" + tok}
}

// jsonMap: parse a response body as a JSON object (no string grepping).
func jsonMap(t *testing.T, b []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatalf("body is not a JSON object: %s", b)
	}
	return m
}

func jsonArr(t *testing.T, b []byte) []any {
	t.Helper()
	var a []any
	if err := json.Unmarshal(b, &a); err != nil {
		t.Fatalf("body is not a JSON array: %s", b)
	}
	return a
}

// keysOf: the exact field set of a JSON object, for shape assertions.
func keysOf(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sortStrings(out)
	return out
}

func sortStrings(xs []string) {
	for i := 1; i < len(xs); i++ {
		for j := i; j > 0 && xs[j] < xs[j-1]; j-- {
			xs[j], xs[j-1] = xs[j-1], xs[j]
		}
	}
}

func strEq(t *testing.T, got any, want string) {
	t.Helper()
	if s, _ := got.(string); s != want {
		t.Fatalf("got %#v, want %q", got, want)
	}
}

func numEq(t *testing.T, got any, want float64) {
	t.Helper()
	if f, _ := got.(float64); f != want {
		t.Fatalf("got %#v, want %v", got, want)
	}
}

// mintGuest: a guest session through the access store (the /i/<code> page route is broken in
// this port — see TestInvitePageUnreachable).
func (f *fx) mintGuest(name string) (tok string, pid string) {
	f.t.Helper()
	code, err := f.acc.InviteCode("guest", "")
	if err != nil {
		f.t.Fatal(err)
	}
	sess, err := f.acc.Accept(code, name)
	if err != nil || sess == "" {
		f.t.Fatalf("accept: %q %v", sess, err)
	}
	return sess, pidOf(sess)
}

// TestStaticServing: / serves index.html with no-store, other files no-cache, content types per
// extension, a missing file is a JSON 404, and a signed-in load of / refreshes the session cookie.
func TestStaticServing(t *testing.T) {
	f := boot(t)
	code, hdr, body := f.do(http.MethodGet, "/", nil, nil)
	if code != 200 || string(body) != "<!doctype html><title>GA</title>\n" {
		t.Fatalf("GET /: code=%d body=%q", code, body)
	}
	if got := hdr.Get("cache-control"); got != "no-store" {
		t.Fatalf("cache-control on /: %q, want no-store", got)
	}
	if got := hdr.Get("content-type"); got != "text/html; charset=utf-8" {
		t.Fatalf("content-type on /: %q", got)
	}
	if got := hdr.Get("x-robots-tag"); got != "noindex, nofollow" {
		t.Fatalf("x-robots-tag: %q", got)
	}
	if got := hdr.Get("referrer-policy"); got != "strict-origin" {
		t.Fatalf("referrer-policy: %q", got)
	}
	if hdr.Get("set-cookie") != "" {
		t.Fatal("anonymous load must not set a session cookie")
	}

	code, hdr, _ = f.do(http.MethodGet, "/index.html", nil, nil)
	if code != 200 || hdr.Get("cache-control") != "no-store" {
		t.Fatalf("GET /index.html: code=%d cache=%q", code, hdr.Get("cache-control"))
	}
	code, hdr, body = f.do(http.MethodGet, "/app.js", nil, nil)
	if code != 200 || string(body) != "globalThis.GA=1;\n" {
		t.Fatalf("GET /app.js: code=%d body=%q", code, body)
	}
	if got := hdr.Get("cache-control"); got != "no-cache" {
		t.Fatalf("cache-control on a script: %q, want no-cache", got)
	}
	if got := hdr.Get("content-type"); got != "text/javascript; charset=utf-8" {
		t.Fatalf("content-type on a script: %q", got)
	}
	// the 3D dice libraries carry their version in the name: the browser keeps them
	if err := os.MkdirAll(filepath.Join(f.srv.StaticDir, "assets/dice3d"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.srv.StaticDir, "assets/dice3d/three-1.js"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, hdr, _ = f.do(http.MethodGet, "/assets/dice3d/three-1.js", nil, nil); hdr.Get("cache-control") != "private, max-age=31536000, immutable" {
		t.Fatalf("cache-control on a 3D library: %q", hdr.Get("cache-control"))
	}
	// an <img> refuses SVG served as octet-stream — the team covers need the real type
	code, hdr, _ = f.do(http.MethodGet, "/icon.svg", nil, nil)
	if code != 200 || hdr.Get("content-type") != "image/svg+xml" {
		t.Fatalf("svg content-type: %d %q", code, hdr.Get("content-type"))
	}
	code, hdr, _ = f.do(http.MethodGet, "/art.webp", nil, nil)
	if code != 200 || hdr.Get("content-type") != "image/webp" {
		t.Fatalf("webp content-type: %d %q", code, hdr.Get("content-type"))
	}
	code, _, body = f.do(http.MethodGet, "/nope.js", nil, nil)
	if code != 404 || !strings.Contains(string(body), `"error"`) {
		t.Fatalf("missing file: code=%d body=%s", code, body)
	}

	// signed-in: / refreshes the session cookie (same token, Max-Age 400 days, HttpOnly, Lax)
	code, hdr, _ = f.do(http.MethodGet, "/", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("GET / signed-in: %d", code)
	}
	sc := hdr.Get("set-cookie")
	if !strings.Contains(sc, access.CookieName+"="+ownerToken) ||
		!strings.Contains(sc, "Max-Age=34560000") || !strings.Contains(sc, "HttpOnly") ||
		!strings.Contains(sc, "SameSite=Lax") || strings.Contains(sc, "Secure") {
		t.Fatalf("session cookie wrong: %q", sc)
	}
}

// TestHealthz: the deploy probe answers from a local context; through the tunnel
// (cf-connecting-ip) or from a foreign Host it gets the stealth 404 (selftest.py:44-48).
func TestHealthz(t *testing.T) {
	f := boot(t)
	code, _, body := f.do(http.MethodGet, "/healthz", nil, nil)
	if code != 200 {
		t.Fatalf("healthz: %d", code)
	}
	h := jsonMap(t, body)
	numEq(t, h["idle"], 0) // no signed-in /api call yet
	strEq(t, h["remix"], testRemix)
	strEq(t, h["client"], testClient)
	numEq(t, h["api"], testAPIVer)
	if _, ok := h["deprecatedLastUsed"].(map[string]any); !ok {
		t.Fatalf("deprecatedLastUsed not an object: %v", h["deprecatedLastUsed"])
	}
	// after an /api call the probe reports the idle seconds since it
	if c, _, _ := f.do(http.MethodGet, "/api/me", nil, ck(ownerToken)); c != 200 {
		t.Fatalf("me: %d", c)
	}
	code, _, body = f.do(http.MethodGet, "/healthz", nil, nil)
	if code != 200 {
		t.Fatalf("healthz 2: %d", code)
	}
	if idl := jsonMap(t, body)["idle"].(float64); idl > 2 {
		t.Fatalf("idle not tracked: %v", idl)
	}

	// tunnel header → stealth 404
	code, _, body = f.do(http.MethodGet, "/healthz", nil, map[string]string{"cf-connecting-ip": "1.2.3.4"})
	if code != 404 || !strings.Contains(string(body), `"error"`) {
		t.Fatalf("healthz via tunnel: code=%d body=%s", code, body)
	}
	// non-local Host (no cf header) → also not the probe
	req, err := http.NewRequest(http.MethodGet, f.ts.URL+"/healthz", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "ga.example.com"
	res, err := f.ts.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 404 {
		t.Fatalf("healthz from a foreign host: %d body=%s", res.StatusCode, b)
	}
}

// TestAPIVersionGate: the full Python gate (selftest.py:59, remote_server.py:1493-1499) —
// current passes clean, current-1 is still served with the X-GA-API-Deprecated marker (the
// page reloads at a quiet moment), a retired or newer one gets 426.
func TestAPIVersionGate(t *testing.T) {
	f := boot(t)
	// the fixture parses like main.go's readAPIVersion
	m := regexp.MustCompile(`GA_API_VERSION = (\d+)`).FindStringSubmatch(f.read(t, f.apiJS))
	if len(m) != 2 || m[1] != fmt.Sprint(testAPIVer) {
		t.Fatalf("fixture parse: %v", m)
	}
	// current: clean 200 + the version echo
	code, hdr, _ := f.do(http.MethodGet, "/api/claude/status", nil, mergeHeaders(ck(ownerToken), map[string]string{"x-ga-api": fmt.Sprint(testAPIVer)}))
	if code != 200 {
		t.Fatalf("current x-ga-api: code %d", code)
	}
	if got := hdr.Get("x-api-version"); got != fmt.Sprint(testAPIVer) {
		t.Fatalf("x-api-version %q, want %d", got, testAPIVer)
	}
	if got := hdr.Get("x-ga-api-deprecated"); got != "" {
		t.Fatalf("current version must not be marked deprecated: %q", got)
	}
	// current-1: still served, marked deprecated
	code, hdr, _ = f.do(http.MethodGet, "/api/claude/status", nil, mergeHeaders(ck(ownerToken), map[string]string{"x-ga-api": fmt.Sprint(testAPIVer - 1)}))
	if code != 200 {
		t.Fatalf("deprecated x-ga-api: code %d, want 200 (older clients keep working)", code)
	}
	if got := hdr.Get("x-ga-api-deprecated"); got != fmt.Sprint(testAPIVer) {
		t.Fatalf("deprecated marker: got %q, want %d", got, testAPIVer)
	}
	// retired, or newer than the server: 426, the page says "new version" and reloads
	for _, v := range []int{testAPIVer - 2, testAPIVer + 1} {
		code, _, _ = f.do(http.MethodGet, "/api/claude/status", nil, mergeHeaders(ck(ownerToken), map[string]string{"x-ga-api": fmt.Sprint(v)}))
		if code != 426 {
			t.Fatalf("x-ga-api %d: code %d, want 426", v, code)
		}
	}
}

func mergeHeaders(a, b map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range a {
		out[k] = v
	}
	for k, v := range b {
		out[k] = v
	}
	return out
}

func (f *fx) read(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// TestClaudeStatusOwner: the full owner status shape — keys map, echo of the saved pick,
// models/modelCatalog from the stubbed catalog file, guest policy, chain strip.
func TestClaudeStatusOwner(t *testing.T) {
	f := boot(t)
	if err := f.chain.SaveToken("claude-code", "sk-ant-oat01-test0000000000000000000000"); err != nil {
		t.Fatal(err)
	}
	writeFixtureFile(t, filepath.Join(f.dir, "ga-models.json"), map[string]any{
		"openrouter-play": map[string]any{
			"at": time.Now().Unix(), "v": 4,
			"catalog": []map[string]any{{
				"id": "z-ai/glm-5.3-flash", "efforts": []string{"low", "medium", "high"},
				"weightedCost": 0.0005, "price": []float64{0.6, 2.2, 0.06},
			}},
		},
	})

	// before any pick is saved: provider/model empty, hasToken false (Python defaults the pick
	// to claude-code/sonnet — port drift, see report)
	code, hdr, body := f.do(http.MethodGet, "/api/claude/status", nil, mergeHeaders(ck(ownerToken), map[string]string{"x-ga-api": fmt.Sprint(testAPIVer)}))
	if code != 200 || hdr.Get("x-api-version") != fmt.Sprint(testAPIVer) {
		t.Fatalf("status: code=%d ver=%q", code, hdr.Get("x-api-version"))
	}
	s0 := jsonMap(t, body)
	// no pick saved yet: the default shows instead (Python: claude-code/sonnet — never blank);
	// with the token above saved, the shown pick has a token
	strEq(t, s0["provider"], "claude-code")
	strEq(t, s0["model"], "sonnet")
	if s0["hasToken"] != true {
		t.Fatalf("the default pick is claude-code and its token is saved: hasToken must be true (%v)", s0["hasToken"])
	}

	// PLAY sends no effort: it stays AUTO, never the model's lowest (a filled-in "low" switched AUTO off, 2026-12-23)
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "haiku"}, ck(ownerToken))
	if got := jsonMap(t, body)["effort"]; code != 200 || got != "" {
		t.Fatalf("a pick without effort must stay AUTO: %d %v", code, got)
	}
	// save a pick
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "haiku", "effort": "medium"}, ck(ownerToken))
	if code != 200 {
		t.Fatalf("settings: %d %s", code, body)
	}
	res := jsonMap(t, body)
	if res["ok"] != true || res["provider"] != "claude-code" || res["model"] != "haiku" || res["effort"] != "medium" {
		t.Fatalf("settings response: %v", res)
	}
	efforts, _ := res["efforts"].([]any)
	if len(efforts) != 5 || efforts[0] != "low" || efforts[4] != "max" {
		t.Fatalf("efforts: %v", efforts)
	}
	// persisted in ga-player.json
	var saved map[string]any
	if json.Unmarshal([]byte(f.read(t, filepath.Join(f.dir, "ga-player.json"))), &saved) != nil ||
		saved["provider"] != "claude-code" || saved["model"] != "haiku" || saved["effort"] != "medium" {
		t.Fatalf("settings file: %v", saved)
	}

	code, _, body = f.do(http.MethodGet, "/api/claude/status", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("status 2: %d", code)
	}
	st := jsonMap(t, body)
	// exact owner key set (base + owner extras + chain; thinking only while a call is active)
	want := []string{"chain", "cheapest", "effort", "efforts", "enabledProviders", "error", "fallbackModels", "game", "guestAllow", "guestAutoEffort", "guestDefault",
		"hasOpenRouterKey", "hasToken", "keys", "last", "lastFallback", "model", "modelCatalog", "models", "note", "owner", "plan", "provider", "usage"}
	if got := keysOf(st); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("status keys: got %v, want %v", got, want)
	}
	if st["owner"] != true {
		t.Fatal("owner flag")
	}
	if st["hasToken"] != true {
		t.Fatal("hasToken after pick+key")
	}
	strEq(t, st["provider"], "claude-code")
	strEq(t, st["model"], "haiku")
	strEq(t, st["effort"], "medium")
	for _, empty := range []string{"last", "error", "note", "plan"} {
		strEq(t, st[empty], "")
	}
	if st["game"] != nil {
		t.Fatalf("game: %v (Python shape: {})", st["game"]) // drift, report
	}
	keys, _ := st["keys"].(map[string]any)
	if len(keys) != 9 || keys["claude-code"] != true || keys["anthropic"] != false || keys["ollama"] != false || keys["openrouter"] != false {
		t.Fatalf("keys map: %v", keys)
	}
	if st["hasOpenRouterKey"] != false {
		t.Fatal("hasOpenRouterKey")
	}
	enabled, _ := st["enabledProviders"].(map[string]any)
	if len(enabled) != 8 || enabled["claude-code"] != true || enabled["openrouter"] != nil {
		t.Fatalf("enabledProviders: %v", enabled)
	}
	models, _ := st["models"].(map[string]any)
	cc, _ := models["claude-code"].([]any)
	if len(cc) != 3 || cc[0] != "haiku" || cc[1] != "opus" || cc[2] != "sonnet" {
		t.Fatalf("models.claude-code: %v", models["claude-code"])
	}
	mc, _ := st["modelCatalog"].(map[string]any)
	entries, _ := mc["openrouter-play"].([]any)
	if len(entries) != 1 {
		t.Fatalf("modelCatalog: %v", mc)
	}
	e := entries[0].(map[string]any)
	strEq(t, e["id"], "z-ai/glm-5.3-flash")
	numEq(t, e["gameCost"], 0.6*0.5+2.2*0.1) // price[0]*0.5 + price[1]*0.1 (the GameTokens stub)
	eff, _ := st["efforts"].([]any)
	if len(eff) != 5 {
		t.Fatalf("status efforts: %v", eff)
	}
	if st["cheapest"] != nil {
		t.Fatalf("cheapest: %v (claude-code has no priced catalog: null, like Python)", st["cheapest"])
	}
	gd, _ := st["guestDefault"].(map[string]any)
	if gd["provider"] != "claude-code" || gd["model"] != "haiku" || gd["effort"] != "medium" {
		t.Fatalf("guestDefault: %v", gd)
	}
	if allow, _ := st["guestAllow"].([]any); allow == nil || len(allow) != 0 {
		t.Fatalf("guestAllow: %v", st["guestAllow"])
	}
	if st["lastFallback"] != nil {
		t.Fatalf("lastFallback: %v", st["lastFallback"])
	}
	usage, _ := st["usage"].(map[string]any)
	if len(usage) != 0 {
		t.Fatalf("usage: %v", usage)
	}
	chain, _ := st["chain"].([]any)
	if len(chain) != 2 {
		t.Fatalf("chain strip: %v", chain)
	}
	first := chain[0].(map[string]any)
	if first["provider"] != "claude-code" || first["model"] != "haiku" || first["state"] != "ok" {
		t.Fatalf("chain[0]: %v", first)
	}
	second := chain[1].(map[string]any)
	if second["provider"] != "ollama" || second["state"] != "down" || second["why"] != "asleep" {
		t.Fatalf("chain[1]: %v", second)
	}
	if _, has := st["thinking"]; has {
		t.Fatal("thinking must be absent with no active call")
	}
}

func boolNum(t *testing.T, v any) float64 {
	t.Helper()
	if v == true {
		return 1
	}
	return 0
}

var _ = boolNum

// TestClaudeStatusGuest: guests get the base keys PLUS guestAllow and efforts (the guest
// screens read the allow list and the effort options — remote_server.py:1655-1658).
func TestClaudeStatusGuest(t *testing.T) {
	f := boot(t)
	guestTok, _ := f.mintGuest("Hana")
	code, _, body := f.do(http.MethodGet, "/api/claude/status", nil, ck(guestTok))
	if code != 200 {
		t.Fatalf("status guest: %d", code)
	}
	st := jsonMap(t, body)
	want := []string{"chain", "effort", "efforts", "error", "game", "guestAllow", "guestAutoEffort", "hasToken", "keys", "last", "model", "note", "owner", "plan", "provider"}
	if got := keysOf(st); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("guest status keys: got %v, want %v", got, want)
	}
	if st["owner"] != false {
		t.Fatal("owner flag for a guest")
	}
	if allow, ok := st["guestAllow"].([]any); !ok || len(allow) != 0 {
		t.Fatalf("guestAllow must be a list (empty without config): %v", st["guestAllow"])
	}
}
