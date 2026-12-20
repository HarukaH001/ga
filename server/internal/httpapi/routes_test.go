package httpapi

// Route-level integration tests over the booted real server: auth (/api/me, logout), the
// invite flow, /api/access, history over the API, sync/telemetry rev counting and the
// settings/guest routes (the #121 guestAllow {provider, model} object shape).

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/HarukaH001/ga-hangar/server/internal/access"
)

// TestMeAndLogout: anonymous /api is a stealth 404; the owner cookie answers with the exact
// field set (Python: remote_server.py:1524-1527); guests get locked; logout clears the session.
func TestMeAndLogout(t *testing.T) {
	f := boot(t)
	code, _, body := f.do(http.MethodGet, "/api/me", nil, nil)
	if code != 404 || !strings.Contains(string(body), `"error"`) {
		t.Fatalf("anonymous me: code=%d body=%s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/me", nil, nil)
	if code != 404 {
		t.Fatalf("anonymous POST: code=%d body=%s", code, body)
	}

	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("owner me: %d", code)
	}
	me := jsonMap(t, body)
	want := []string{"client", "google", "googleClientId", "name", "remix", "role"}
	if got := keysOf(me); strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("owner me keys: got %v, want %v", got, want)
	}
	strEq(t, me["name"], "Owner")
	strEq(t, me["role"], "owner")
	strEq(t, me["remix"], testRemix)
	strEq(t, me["client"], testClient)
	if me["google"] != false || me["googleClientId"] != "" {
		t.Fatalf("google fields: %v %v", me["google"], me["googleClientId"])
	}

	// guest: same fields + locked (the guest default pick)
	guestTok, _ := f.mintGuest("Hana")
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(guestTok))
	if code != 200 {
		t.Fatalf("guest me: %d", code)
	}
	gme := jsonMap(t, body)
	wantG := []string{"client", "google", "googleClientId", "locked", "name", "remix", "role"}
	if got := keysOf(gme); strings.Join(got, ",") != strings.Join(wantG, ",") {
		t.Fatalf("guest me keys: got %v, want %v", got, wantG)
	}
	strEq(t, gme["name"], "Hana")
	strEq(t, gme["role"], "guest")
	locked, _ := gme["locked"].(map[string]any)
	if locked["provider"] != "claude-code" || locked["model"] != "haiku" || locked["effort"] != "medium" {
		t.Fatalf("locked: %v", locked)
	}

	// logout: {ok}, cookie cleared with the "-" value, and the old token no longer works.
	// Drift pin: Python sends Max-Age=0 so the browser deletes the stored cookie
	// (remote_server.py:1465,1521); Go's Cookie{MaxAge: 0} OMITS the attribute
	// (router.go:153 → setSessionCookie), so the browser keeps the stale 400-day cookie.
	code, hdr, body := f.do(http.MethodPost, "/api/logout", nil, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("logout: %d %s", code, body)
	}
	sc := hdr.Get("set-cookie")
	if !strings.Contains(sc, access.CookieName+"=-") {
		t.Fatalf("logout cookie: %q", sc)
	}
	if !strings.Contains(sc, "Max-Age=0") {
		t.Fatalf("logout must send Max-Age=0 so the browser drops its 400-day cookie: %q", sc)
	}
	code, _, _ = f.do(http.MethodGet, "/api/me", nil, ck(ownerToken))
	if code != 404 {
		t.Fatalf("me after logout: %d, want the stealth 404", code)
	}
}

// TestInviteFlow: the owner mints an invite over the API, a new player accepts it (new-player
// path with a name), their session works, a second accept of the same code fails, and the
// owner can mint a device link for themselves.
//
// Port drift pinned here: the /i/<code> page route is unreachable in this port — an anonymous
// request to /i/ is answered like /api/ (router.go:88-99) with a JSON 404, and a signed-in one
// falls through to static (also 404), so invitePage (endpoints.go) never runs. Python serves
// the page pre-auth (remote_server.py:1501-1503). Accepting therefore goes through the access
// store directly in these tests.
func TestInviteFlow(t *testing.T) {
	f := boot(t)
	// guests may not invite
	code, _, body := f.do(http.MethodPost, "/api/access/invite", nil, guestCookie(f))
	if code != 403 || jsonMap(t, body)["error"] != "owner only" {
		t.Fatalf("guest invite: %d %s", code, body)
	}
	// owner creates the invite — the route the client uses
	code, _, body = f.do(http.MethodPost, "/api/access/invite", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("invite: %d %s", code, body)
	}
	res := jsonMap(t, body)
	url, _ := res["url"].(string)
	const prefix = "https://ga.example.com/i/"
	if !strings.HasPrefix(url, prefix) || len(url) <= len(prefix) {
		t.Fatalf("invite url: %v", res)
	}
	codeStr := strings.TrimPrefix(url, prefix)

	// the invite page renders pre-auth (Python:2001-1503): a friend opens the link, sees the form
	code, _, body = f.do(http.MethodGet, "/i/"+codeStr, nil, nil)
	if code != 200 || !strings.Contains(string(body), "<form") || !strings.Contains(string(body), "You&#39;re invited") {
		t.Fatalf("invite page: %d %s", code, body)
	}
	// the form POST accepts → 303 to / with the session cookie (no redirect following)
	code, hdr, _ := f.doNoFollow(http.MethodPost, "/i/"+codeStr, "name=Hana", map[string]string{"content-type": "application/x-www-form-urlencoded"})
	if code != 303 || !strings.Contains(hdr.Get("set-cookie"), access.CookieName+"=") {
		t.Fatalf("invite POST: %d %q", code, hdr.Get("set-cookie"))
	}

	// the session the POST minted: parse it out of the cookie and it just works
	sess := strings.SplitN(strings.Split(hdr.Get("set-cookie"), ";")[0], "=", 2)[1]
	if sess == "" || sess == "-" {
		t.Fatalf("no session in the invite POST cookie: %q", hdr.Get("set-cookie"))
	}
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(sess))
	if code != 200 {
		t.Fatalf("new player me: %d %s", code, body)
	}
	me := jsonMap(t, body)
	if me["name"] != "Hana" || me["role"] != "guest" {
		t.Fatalf("new player identity: %v", me)
	}
	if _, has := me["locked"]; !has {
		t.Fatal("guest me must carry locked")
	}
	// the same code is single-use: a second POST finds the code gone → the 404 page
	code, _, _ = f.doNoFollow(http.MethodPost, "/i/"+codeStr, "name=Second", map[string]string{"content-type": "application/x-www-form-urlencoded"})
	if code != 404 {
		t.Fatalf("second POST of a used code: %d, want 404", code)
	}
	code, _, _ = f.doNoFollow(http.MethodGet, "/i/"+codeStr, nil, ck(sess))
	if code != 303 {
		t.Fatalf("used code page with a session: %d, want the 303 back to /", code)
	}

	// owner device link: no id → a link for the owner themselves
	code, _, body = f.do(http.MethodPost, "/api/access/device", map[string]any{}, ck(ownerToken))
	if code != 200 {
		t.Fatalf("device: %d %s", code, body)
	}
	url2, _ := jsonMap(t, body)["url"].(string)
	devCode := strings.TrimPrefix(url2, prefix)
	devSess, err := f.acc.Accept(devCode, "")
	if err != nil || devSess == "" {
		t.Fatalf("device accept: %q %v", devSess, err)
	}
	code, _, body = f.do(http.MethodGet, "/api/me", nil, ck(devSess))
	if code != 200 || jsonMap(t, body)["role"] != "owner" || jsonMap(t, body)["name"] != "Owner" {
		t.Fatalf("device session identity: %d %s", code, body)
	}
}

// TestAccessListing: owner-only {users, pendingInvites}. The Person shape is lowercase
// id/name/role/email/created/devices — what access-ui.js:21 and the Python twin read.
func TestAccessListing(t *testing.T) {
	f := boot(t)
	code, _, body := f.do(http.MethodGet, "/api/access", nil, guestCookie(f))
	if code != 403 || jsonMap(t, body)["error"] != "owner only" {
		t.Fatalf("guest access: %d %s", code, body)
	}
	// one pending invite, so the counter is observable
	if _, err := f.acc.InviteCode("guest", ""); err != nil {
		t.Fatal(err)
	}
	f.mintGuest("Hana")
	code, _, body = f.do(http.MethodGet, "/api/access", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("access: %d %s", code, body)
	}
	res := jsonMap(t, body)
	if _, ok := res["pendingInvites"].(float64); !ok {
		t.Fatalf("pendingInvites: %v", res["pendingInvites"])
	}
	users, _ := res["users"].([]any)
	if len(users) != 3 {
		t.Fatalf("users: %v", users)
	}
	var u map[string]any
	for _, x := range users {
		if m := x.(map[string]any); m["name"] == "Owner" {
			u = m
		}
	}
	if u == nil {
		t.Fatalf("owner row missing: %v", users)
	}
	for _, k := range []string{"id", "name", "role", "email", "created", "devices"} {
		if _, ok := u[k]; !ok {
			t.Fatalf("user keys: missing %q in %v", k, u)
		}
	}
	if _, ok := u["ID"]; ok {
		t.Fatalf("the Go field names must not leak: %v", u)
	}
	if _, ok := u["id"]; !ok {
		t.Fatalf("lowercase id (the client reads it): %v", u)
	}
}

// TestHistoryAPI: save → list → get over the API, nested shapes intact, partial records do not
// break the list, 400/404 shapes match.
func TestHistoryAPI(t *testing.T) {
	f := boot(t)
	record := map[string]any{
		"mode":         "ai",
		"aiMode":       "hard",
		"scenarioName": "Sleeping Leviathan",
		"winner":       "fed",
		"training":     false,
		"vp":           map[string]any{"fed": 9, "zeon": 4},
		"sides": map[string]any{
			"fed":  map[string]any{"name": "Titan Fleet", "player": "human"},
			"zeon": map[string]any{"name": "Zeon Iron", "player": "bot"},
		},
		"replay": "zH4sIAAAAAAAA//8AAAA=",
		"log":    []any{"deploy", "move"},
		"usage":  map[string]any{"input": 1000, "output": 200, "total": 1200, "cost": 0.01},
	}
	code, _, body := f.do(http.MethodPost, "/api/history", map[string]any{"record": record}, ck(ownerToken))
	if code != 200 {
		t.Fatalf("save: %d %s", code, body)
	}
	id, _ := jsonMap(t, body)["id"].(string)
	if id == "" {
		t.Fatal("no id returned")
	}

	code, _, body = f.do(http.MethodGet, "/api/history", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("list: %d", code)
	}
	rows := jsonArr(t, body)
	if len(rows) != 1 {
		t.Fatalf("rows: %d", len(rows))
	}
	row := rows[0].(map[string]any)
	vp, _ := row["vp"].(map[string]any)
	if vp["fed"] != 9.0 || vp["zeon"] != 4.0 {
		t.Fatalf("listed vp: %v", vp)
	}
	sides, _ := row["sides"].(map[string]any)
	fed, _ := sides["fed"].(map[string]any)
	if fed["name"] != "Titan Fleet" || fed["player"] != "human" {
		t.Fatalf("listed sides: %v", sides)
	}
	if row["mine"] != true || row["tokens"] != 1200.0 || row["cost"] != 0.01 || row["playerName"] != "Owner" {
		t.Fatalf("row facts: %v", row)
	}
	strEq(t, row["scenarioName"], "Sleeping Leviathan")
	if row["training"] != false {
		t.Fatal("training flag")
	}

	code, _, body = f.do(http.MethodGet, "/api/history/"+id, nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("get: %d", code)
	}
	g := jsonMap(t, body)
	if g["id"] != id || g["winner"] != "fed" || g["replay"] != "zH4sIAAAAAAAA//8AAAA=" {
		t.Fatalf("record: %v", g)
	}
	if vp, _ := g["vp"].(map[string]any); vp["fed"] != 9.0 {
		t.Fatalf("record vp: %v", g["vp"])
	}
	log, _ := g["log"].([]any)
	if len(log) != 2 {
		t.Fatalf("record log: %v", g["log"])
	}

	// a partial record (mode claude merges the chain snapshot: usage null here) must not break the list
	time.Sleep(2 * time.Millisecond) // ids are second+millis: space the two saves apart
	code, _, body = f.do(http.MethodPost, "/api/history", map[string]any{"record": map[string]any{"mode": "claude"}}, ck(ownerToken))
	if code != 200 {
		t.Fatalf("partial save: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodGet, "/api/history", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("list 2: %d", code)
	}
	rows = jsonArr(t, body)
	if len(rows) != 2 {
		t.Fatalf("rows 2: %d", len(rows))
	}
	partial := rows[0].(map[string]any)
	if _, ok := partial["vp"].(map[string]any); !ok {
		t.Fatal("partial row lost the vp object")
	}
	if partial["tokens"] != nil || partial["mine"] != true {
		t.Fatalf("partial row facts: %v", partial)
	}

	// errors
	code, _, body = f.do(http.MethodPost, "/api/history", map[string]any{"nope": 1}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "no record" {
		t.Fatalf("no record: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/history", "not json", ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "bad json" {
		t.Fatalf("bad json: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodGet, "/api/history/does-not-exist", nil, ck(ownerToken))
	if code != 404 || jsonMap(t, body)["error"] != "not found" {
		t.Fatalf("missing record: %d %s", code, body)
	}
}

// TestSyncTelemetry: sync rev counters increment per save, since-filters, bad items 400;
// telemetry stores the valid rows and answers {stored}.
func TestSyncTelemetry(t *testing.T) {
	f := boot(t)
	code, _, body := f.do(http.MethodPost, "/api/sync", map[string]any{"items": map[string]any{"ga-volume-v1": "{}"}}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["rev"] != 1.0 {
		t.Fatalf("sync 1: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/sync", map[string]any{"items": map[string]any{"ga-language": "en"}}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["rev"] != 2.0 {
		t.Fatalf("sync 2 (rev must bump): %d %s", code, body)
	}
	code, _, body = f.do(http.MethodGet, "/api/sync?since=1", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("sync get: %d", code)
	}
	res := jsonMap(t, body)
	if res["rev"] != 2.0 {
		t.Fatalf("rev: %v", res["rev"])
	}
	items, _ := res["items"].(map[string]any)
	if len(items) != 1 || items["ga-language"] != "en" {
		t.Fatalf("since items: %v", items)
	}
	code, _, body = f.do(http.MethodGet, "/api/sync", nil, ck(ownerToken))
	res = jsonMap(t, body)
	items, _ = res["items"].(map[string]any)
	if len(items) != 2 || items["ga-volume-v1"] != "{}" {
		t.Fatalf("all items: %v", items)
	}
	// rejections
	code, _, body = f.do(http.MethodPost, "/api/sync", map[string]any{"items": map[string]any{"ga-secret": "x"}}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "bad item ga-secret" {
		t.Fatalf("bad item: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/sync", map[string]any{"items": map[string]any{}}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "bad items" {
		t.Fatalf("empty items: %d %s", code, body)
	}
	// telemetry
	code, _, body = f.do(http.MethodPost, "/api/telemetry", map[string]any{"events": []map[string]any{
		{"session": "s9", "kind": "click", "label": "Attack", "ms": 33},
		{"nope": 1},
	}}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["stored"] != 1.0 {
		t.Fatalf("telemetry: %d %s", code, body)
	}
}

// TestSettingsAndGuest: owner settings save/validate; the guest route takes #121-style
// {provider, model} objects (and legacy pairs) and persists them; guests pick from the allow
// list (persisted as a pref) and are refused off-list models.
func TestSettingsAndGuest(t *testing.T) {
	f := boot(t)
	if err := f.chain.SaveToken("claude-code", "sk-ant-oat01-test0000000000000000000000"); err != nil {
		t.Fatal(err)
	}
	// owner settings: save + validation errors
	code, _, body := f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "sonnet", "effort": "high"}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("settings: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "flash-lite"}, ck(ownerToken))
	if code != 400 || !strings.Contains(jsonMap(t, body)["error"].(string), "too weak") {
		t.Fatalf("weak model: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "openrouter", "model": "openrouter/auto"}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "no key saved for that provider" {
		t.Fatalf("openrouter: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "weird-model-9"}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "unknown model" {
		t.Fatalf("unknown model: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "gemini", "model": "gemini-3.8-flash"}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "no key saved for that provider" {
		t.Fatalf("no key: %d %s", code, body)
	}

	// guest route: standard {provider, model} objects (the #121 shape)
	code, _, body = f.do(http.MethodPost, "/api/claude/guest", map[string]any{
		"default": map[string]any{"provider": "claude-code", "model": "haiku"},
		"allow":   []map[string]any{{"provider": "claude-code", "model": "sonnet"}},
	}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("guest objects: %d %s", code, body)
	}
	// legacy [provider, model] pairs are also accepted
	code, _, body = f.do(http.MethodPost, "/api/claude/guest", map[string]any{
		"default": map[string]any{"provider": "claude-code", "model": "haiku"},
		"allow":   [][]string{{"claude-code", "opus"}},
	}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("guest legacy pairs: %d %s", code, body)
	}
	// rejections: too weak, no key, openrouter
	code, _, body = f.do(http.MethodPost, "/api/claude/guest", map[string]any{
		"default": map[string]any{"provider": "claude-code", "model": "flash-lite"}, "allow": []any{},
	}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "unknown provider or model" {
		t.Fatalf("guest weak: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/guest", map[string]any{
		"default": map[string]any{"provider": "gemini", "model": "gemini-3.8-flash"}, "allow": []any{},
	}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "unknown provider or model" {
		t.Fatalf("guest no key: %d %s", code, body)
	}

	// the status policy comes back as OBJECTS, not pairs
	code, _, body = f.do(http.MethodGet, "/api/claude/status", nil, ck(ownerToken))
	if code != 200 {
		t.Fatalf("status: %d", code)
	}
	st := jsonMap(t, body)
	allow, _ := st["guestAllow"].([]any)
	if len(allow) != 1 {
		t.Fatalf("guestAllow: %v", allow)
	}
	a0, _ := allow[0].(map[string]any)
	if a0["provider"] != "claude-code" || a0["model"] != "opus" {
		t.Fatalf("guestAllow entry: %v", a0)
	}
	gd, _ := st["guestDefault"].(map[string]any)
	if gd["provider"] != "claude-code" || gd["model"] != "haiku" {
		t.Fatalf("guestDefault: %v", gd)
	}

	// guest pick from the allow list: accepted, persisted in prefs, and the chain serves it
	// back (fixed during this run: PrefSetString used to double-encode the JSON, so the pick
	// never read back — see the port report; the Python selftest asserts the same round-trip).
	guestTok, guestPID := f.mintGuest("Hana")
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "opus"}, ck(guestTok))
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("guest pick: %d %s", code, body)
	}
	v, ok := f.hist.PrefGet(guestPID, "guestPick")
	if !ok {
		t.Fatal("guest pick not persisted in prefs")
	}
	var pick map[string]string
	if json.Unmarshal([]byte(v), &pick) != nil || pick["model"] != "opus" || pick["provider"] != "claude-code" {
		t.Fatalf("guest pick pref (single-encoded JSON, like Python's pref_set): %q", v)
	}
	if got := f.chain.GuestPick(guestPID); got.Model != "opus" || got.Provider != "claude-code" {
		t.Fatalf("the saved pick must come back from the chain: %+v", got)
	}
	// off-list model (neither on the allow list nor the guest default) → 403
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "sonnet"}, ck(guestTok))
	if code != 403 || jsonMap(t, body)["error"] != "that model is not on the owner's guest list" {
		t.Fatalf("off-list pick: %d %s", code, body)
	}
	// re-posting their own allowed pick still works
	code, _, body = f.do(http.MethodPost, "/api/claude/settings", map[string]any{"provider": "claude-code", "model": "opus"}, ck(guestTok))
	if code != 200 || jsonMap(t, body)["ok"] != true {
		t.Fatalf("re-pick: %d %s", code, body)
	}
	// a guest cannot flip someone else's settings: the owner pick file is untouched by guest calls
	var saved map[string]any
	if b, err := os.ReadFile(filepath.Join(f.dir, "ga-player.json")); err == nil && json.Unmarshal(b, &saved) == nil {
		if saved["provider"] != "claude-code" || saved["model"] != "sonnet" {
			t.Fatalf("guest pick leaked into the owner file: %v", saved)
		}
	} else {
		t.Fatalf("settings file gone/unreadable: %v", err)
	}
}

// TestAskKindValidation: unknown kinds are 400; a valid kind with no provider configured
// answers 200 with an error field (never a 500/panic).
func TestAskKindValidation(t *testing.T) {
	f := boot(t)
	code, _, body := f.do(http.MethodPost, "/api/claude/ask", map[string]any{"kind": "not-a-kind"}, ck(ownerToken))
	if code != 400 || jsonMap(t, body)["error"] != "unknown kind" {
		t.Fatalf("bad kind: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/ask", map[string]any{"kind": "move", "payload": map[string]any{}, "state": map[string]any{}}, ck(ownerToken))
	if code != 200 {
		t.Fatalf("ask without providers: %d %s", code, body)
	}
	if _, ok := jsonMap(t, body)["error"]; !ok {
		t.Fatalf("expected an error field (no token anywhere): %s", body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/job", map[string]any{"job": "0123456789abcdef"}, ck(ownerToken))
	if code != 200 || !strings.Contains(jsonMap(t, body)["error"].(string), "AI job not found") {
		t.Fatalf("job of a lost id: %d %s", code, body)
	}
	code, _, body = f.do(http.MethodPost, "/api/claude/job", map[string]any{"job": "zz"}, ck(ownerToken))
	if code != 200 || jsonMap(t, body)["error"] != "bad job id" {
		t.Fatalf("bad job id: %d %s", code, body)
	}
	// unknown /api routes are a 404 JSON, not a panic
	code, _, body = f.do(http.MethodGet, "/api/nope", nil, ck(ownerToken))
	if code != 404 || jsonMap(t, body)["error"] != "not found" {
		t.Fatalf("unknown api: %d %s", code, body)
	}
}

// guestCookie: a throwaway guest session's cookie header, for the owner-only checks.
func guestCookie(f *fx) map[string]string {
	tok, _ := f.mintGuest("X")
	return ck(tok)
}
