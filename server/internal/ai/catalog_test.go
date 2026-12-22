package ai

// catalog_test.go: price parsing, effort levels, the day cache in ga-models.json and the
// per-game cost filter. Network doubles are local only: Ollama's endpoint is injectable
// through the key/URL, the hardcoded cloud endpoints are intercepted with an in-process
// http.RoundTripper (no socket is ever opened).

import (
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestPriceF(t *testing.T) {
	for _, tc := range []struct {
		in   any
		want float64
	}{
		{0.5, 0.5},
		{"0.000000042", 0.000000042}, // OpenRouter sends prices as strings
		{"1e-7", 1e-7},
		{"-1", -1}, // the "missing price" marker both servers use
		{"", 0},
		{" 0.5", 0}, // not a clean number: 0
		{"abc", 0},
		{nil, 0},
		{42, 0}, // ints arrive as float64 after JSON decode; a raw int is not a price
	} {
		if got := priceF(tc.in); math.Abs(got-tc.want) > 1e-12 {
			t.Fatalf("priceF(%v) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestOrEfforts(t *testing.T) {
	// no reasoning block = not a thinking model = no efforts
	if got := orEfforts(nil); got != nil {
		t.Fatalf("orEfforts(nil) = %v", got)
	}
	if got := orEfforts("nope"); got != nil {
		t.Fatalf("orEfforts(string) = %v", got)
	}
	// explicit supported_efforts, normalised to the canonical order
	got := orEfforts(map[string]any{"supported_efforts": []any{"high", "xhigh", "low", "bogus"}})
	if !reflect.DeepEqual(got, []string{"low", "high", "xhigh"}) {
		t.Fatalf("supported_efforts ordered = %v", got)
	}
	// reasoning dict without supported_efforts: the built-in default set
	// (Python's or_efforts offers EFFORT_ORDER[:6] = through "xhigh", remote_server.py:475).
	got = orEfforts(map[string]any{})
	if !reflect.DeepEqual(got, []string{"none", "minimal", "low", "medium", "high", "xhigh"}) {
		t.Fatalf("default supported-effort set must run through xhigh (Python EFFORT_ORDER[:6], remote_server.py:475): %v", got)
	}
	// mandatory reasoning: "none" is not offerable — the set runs through xhigh too
	got = orEfforts(map[string]any{"mandatory": true})
	if !reflect.DeepEqual(got, []string{"minimal", "low", "medium", "high", "xhigh"}) {
		t.Fatalf("mandatory = %v", got)
	}
}

func TestLatestOnly(t *testing.T) {
	got := latestOnly([]string{"gpt-5.2", "gpt-5.2-tts", "gpt-5.1-audio", "gpt-4.9"})
	if !reflect.DeepEqual(got, []string{"gpt-5.2"}) {
		t.Fatalf("latestOnly = %v, want [gpt-5.2]", got)
	}
	// a whole major version behind the provider's newest is dropped
	got = latestOnly([]string{"claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-9", "claude-3-5-haiku-20241022"})
	if !reflect.DeepEqual(got, []string{"claude-haiku-5-5", "claude-sonnet-5-5"}) {
		t.Fatalf("major-version filter = %v", got)
	}
	if got := latestOnly(nil); len(got) != 0 {
		t.Fatalf("latestOnly(nil) = %v", got)
	}
	// dated snapshots, preview and latest aliases must not survive as their own "families"
	// (the Python latest_only skips them outright, remote_server.py:528).
	got = latestOnly([]string{"gpt-5.2", "gpt-5.2-preview", "gpt-5.2-20261201", "gpt-5.2-latest"})
	if bad := []string{"gpt-5.2-preview", "gpt-5.2-20261201", "gpt-5.2-latest"}; reflect.DeepEqual(got, bad) {
		t.Fatalf("latestOnly must skip preview/exp/latest/dated ids before grouping (remote_server.py:528): %v", got)
	}
}

func TestNewestPerFamily(t *testing.T) {
	entries := []CatalogEntry{
		{ID: "z-ai/glm-5.1-flash", WeightedCost: ptr(1.0)},
		{ID: "z-ai/glm-5.3-flash", WeightedCost: ptr(0.5)},
		{ID: "z-ai/glm-5.3-flash-20261201", WeightedCost: ptr(0.4)}, // dated snapshot: out
		{ID: "z-ai/glm-5.3-flash-preview", WeightedCost: ptr(0.3)},  // preview alias: out
	}
	got := newestPerFamily(entries)
	if len(got) != 1 || got[0].ID != "z-ai/glm-5.3-flash" || *got[0].WeightedCost != 0.5 {
		t.Fatalf("newestPerFamily = %+v", got)
	}
}

func TestNormID(t *testing.T) {
	if got := normID("anthropic/claude-sonnet-5.5"); got != "claude-sonnet-5-5" {
		t.Fatalf("normID = %q", got)
	}
	if got := normID("GLM/Flash.1"); got != "flash-1" { // the brand prefix is dropped, as in the Python twin
		t.Fatalf("normID = %q", got)
	}
}

// rtJSON: an in-process RoundTripper (no socket) keyed by URL substring.
func rtJSON(t *testing.T, routes map[string]string) *http.Client {
	t.Helper()
	return &http.Client{Transport: rtFunc(func(r *http.Request) (*http.Response, error) {
		for frag, body := range routes {
			if strings.Contains(r.URL.String(), frag) {
				return &http.Response{
					StatusCode: 200, Status: "200 OK",
					Body:   io.NopCloser(strings.NewReader(body)),
					Header: http.Header{},
				}, nil
			}
		}
		t.Errorf("unexpected HTTP fetch: %s", r.URL)
		return nil, errors.New("no network in tests")
	})}
}

type rtFunc func(*http.Request) (*http.Response, error)

func (f rtFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func noFetchClient(t *testing.T) *http.Client {
	t.Helper()
	return &http.Client{Transport: rtFunc(func(*http.Request) (*http.Response, error) {
		t.Error("catalog refetched although the day cache was fresh")
		return nil, errors.New("no network in tests")
	})}
}

func seedModelsFile(t *testing.T, path string, f map[string]any) {
	t.Helper()
	b, err := json.Marshal(f)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}

func nowCacheEntry(v any) map[string]any {
	return map[string]any{"at": time.Now().Unix(), "v": 4, "models": v}
}

// TestCatalogDayCacheHit: a fresh cache answers both instances from ga-models.json with no
// fetch at all, and the file is not rewritten.
func TestCatalogDayCacheHit(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ga-models.json")
	models := []string{"claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-9", "claude-3-5-haiku-20241022", "claude-sonnet-5-5-tts"}
	seedModelsFile(t, path, map[string]any{"anthropic": nowCacheEntry(models)})
	before, _ := os.ReadFile(path)

	cat := NewCatalog(path, filepath.Join(dir, "ga-aa.json"))
	cat.http = noFetchClient(t)
	cat.GameTokens = func() (float64, float64, bool) { return 0, 0, false }
	got := cat.Models(map[string]string{"ANTHROPIC_API_KEY": "k"})
	// dated snapshots, -tts specials and the older major version are gone
	if !reflect.DeepEqual(got["anthropic"], []string{"claude-haiku-5-5", "claude-sonnet-5-5"}) {
		t.Fatalf("cached models = %v", got["anthropic"])
	}
	// a second instance reads the same cache the same way
	got2 := NewCatalog(path, filepath.Join(dir, "aa.json")).Models(map[string]string{"ANTHROPIC_API_KEY": "k"})
	if !reflect.DeepEqual(got2["anthropic"], got["anthropic"]) {
		t.Fatalf("second instance diverged: %v", got2["anthropic"])
	}
	after, _ := os.ReadFile(path)
	if string(before) != string(after) {
		t.Fatal("a cache hit must not rewrite ga-models.json")
	}
}

// TestCatalogStaleRefetchCatalogKey: for openrouter/deepinfra/openrouter-play the staleness
// check is on the `catalog` key, NOT `models` (Python remote_server.py:582) — a fixture that
// only carries `models` counts as stale and is refetched.
func TestCatalogStaleRefetchCatalogKey(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ga-models.json")
	seedModelsFile(t, path, map[string]any{
		"deepinfra": map[string]any{"at": time.Now().Unix(), "v": 4, "models": []string{"stale-list"}},
	})
	deepResp := `{"data": [{"id": "deepseek-ai/DeepSeek-V4-Pro", "metadata": {"tags": ["chat", "reasoning", "reasoning_effort"],
		"pricing": {"input_tokens": "0.00000027", "output_tokens": "0.0000011", "cache_read_tokens": "0.000000027"}}}]}`
	cat := NewCatalog(path, filepath.Join(dir, "aa.json"))
	cat.http = rtJSON(t, map[string]string{"api.deepinfra.com": deepResp})
	cat.GameTokens = func() (float64, float64, bool) { return 0, 0, false }
	got := cat.Models(map[string]string{"DEEPINFRA_API_KEY": "k"})
	if !reflect.DeepEqual(got["deepinfra"], []string{"deepseek-ai/DeepSeek-V4-Pro"}) {
		t.Fatalf("after refetch: %v", got["deepinfra"])
	}
	// the refetched catalog is persisted (a restart must not refetch again)
	var f map[string]map[string]any
	b, _ := os.ReadFile(path)
	if json.Unmarshal(b, &f) != nil || len(f["deepinfra"]["catalog"].([]any)) != 1 {
		t.Fatalf("refetch not persisted under catalog: %s", b)
	}
}

// ...and the counterpart: a cache WITH a catalog stays fresh (no fetch), while a stale
// version number or an expired TTL does refetch.
func TestCatalogStaleVersionAndTTL(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ga-models.json")
	entry := map[string]any{"id": "z-ai/glm-5.3-flash", "efforts": []string{"medium"}, "weightedCost": 0.9}
	fresh := map[string]any{"at": time.Now().Unix(), "v": 4, "catalog": []any{entry}}

	seedModelsFile(t, path, map[string]any{"openrouter": fresh})
	cat := NewCatalog(path, filepath.Join(dir, "aa.json"))
	cat.http = noFetchClient(t)
	_ = cat.Models(map[string]string{"OPENROUTER_API_KEY": "k"}) // fresh catalog: no fetch

	seedModelsFile(t, path, map[string]any{"openrouter": map[string]any{"at": time.Now().Unix(), "v": 3, "catalog": []any{entry}}})
	cat.http = rtJSON(t, map[string]string{"openrouter.ai": `{"data": []}`})
	_ = cat.Models(map[string]string{"OPENROUTER_API_KEY": "k"}) // old version: refetch

	seedModelsFile(t, path, map[string]any{"openrouter": map[string]any{"at": time.Now().Unix() - 90000, "v": 4, "catalog": []any{entry}}})
	cat.http = rtJSON(t, map[string]string{"openrouter.ai": `{"data": []}`})
	_ = cat.Models(map[string]string{"OPENROUTER_API_KEY": "k"}) // older than a day: refetch
}

// TestCatalogGameCostFilter: gameCost comes from the injected token source and models
// above $0.50/game drop; unpriced models are kept (can't judge ≠ bad).
func TestCatalogGameCostFilter(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ga-models.json")
	seedModelsFile(t, path, map[string]any{"openrouter-play": map[string]any{
		"at": time.Now().Unix(), "v": 4, "catalog": []any{
			map[string]any{"id": "z-ai/glm-5.3-flash", "efforts": []string{"low", "medium", "high"}, "weightedCost": 0.9, "price": []any{0.4, 0.6, 0.4}},
			map[string]any{"id": "anthropic/claude-sonnet-5-5", "efforts": []string{"low", "medium", "high"}, "weightedCost": 3.2, "price": []any{2.0, 10.0, 2.0}},
			map[string]any{"id": "openai/gpt-no-price", "efforts": []string{"low"}, "weightedCost": 0.1},
		}}})
	cat := NewCatalog(path, filepath.Join(dir, "aa.json"))
	cat.http = noFetchClient(t)
	cat.GameTokens = func() (float64, float64, bool) { return 0.9, 0.1, true } // measured median
	got := cat.Models(map[string]string{"OPENROUTER_PLAY_API_KEY": "k"})
	want := []string{"z-ai/glm-5.3-flash", "openai/gpt-no-price"}
	if !reflect.DeepEqual(got["openrouter-play"], want) {
		t.Fatalf("game-cost filter = %v, want %v", got["openrouter-play"], want)
	}
	// The final-fallback picker gets the uncapped list (expensively priced models included).
	all := cat.ModelsAll(map[string]string{"OPENROUTER_PLAY_API_KEY": "k"})
	wantAll := []string{"z-ai/glm-5.3-flash", "anthropic/claude-sonnet-5-5", "openai/gpt-no-price"}
	if !reflect.DeepEqual(all["openrouter-play"], wantAll) {
		t.Fatalf("ModelsAll = %v, want %v", all["openrouter-play"], wantAll)
	}
	// and the math is visible in the public catalog: 0.4*0.9 + 0.6*0.1
	pub := cat.Public()["openrouter-play"]
	var gc *float64
	for _, e := range pub {
		if e.ID == "z-ai/glm-5.3-flash" {
			gc = e.GameCost
		}
	}
	if gc == nil || math.Abs(*gc-0.42) > 1e-9 {
		t.Fatalf("gameCost = %v, want 0.42", gc)
	}
}

// The measured-token source can fail: fall back to the default split (0.6, 0.4).
func TestCatalogGameCostDefaultTokens(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ga-models.json")
	seedModelsFile(t, path, map[string]any{"openrouter-play": map[string]any{
		"at": time.Now().Unix(), "v": 4, "catalog": []any{
			map[string]any{"id": "x-model", "efforts": []string{"low"}, "weightedCost": 1.0, "price": []any{1.0, 1.0, 1.0}},
		}}})
	cat := NewCatalog(path, filepath.Join(dir, "aa.json"))
	cat.http = noFetchClient(t)
	cat.GameTokens = func() (float64, float64, bool) { return 9, 9, false }
	pub := cat.Public()["openrouter-play"]
	if len(pub) != 1 || pub[0].GameCost == nil || math.Abs(*pub[0].GameCost-1.0) > 1e-9 {
		t.Fatalf("default tokens gameCost = %v, want 1.0", pub[0].GameCost)
	}
}

func TestCatalogPublicCheapest(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ga-models.json")
	seedModelsFile(t, path, map[string]any{"openrouter": map[string]any{
		"at": time.Now().Unix(), "v": 4, "catalog": []any{
			map[string]any{"id": "a/cheap", "efforts": []string{"low"}, "weightedCost": 0.2},
			map[string]any{"id": "b/priceless", "efforts": []string{"low"}}, // no weightedCost = can't rank
		}}})
	cat := NewCatalog(path, filepath.Join(dir, "aa.json"))
	cat.http = noFetchClient(t)
	best := cat.Cheapest("openrouter")
	if best == nil || best.ID != "a/cheap" {
		t.Fatalf("Cheapest = %+v", best)
	}
	if cat.Cheapest("ollama") != nil {
		t.Fatal("a provider without a catalog has no cheapest")
	}
}

func TestCatalogRefresh(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ga-models.json")
	seedModelsFile(t, path, map[string]any{
		"openrouter":      map[string]any{"at": 1, "v": 4, "catalog": []any{map[string]any{"id": "a/b"}}},
		"openrouter-play": map[string]any{"at": 1, "v": 4, "catalog": []any{map[string]any{"id": "c/d"}}},
	})
	cat := NewCatalog(path, filepath.Join(dir, "aa.json"))
	cat.Refresh("openrouter-play", "k")
	pub := cat.Public()
	if _, ok := pub["openrouter-play"]; ok {
		t.Fatalf("Refresh must drop the provider's cache: %v", pub)
	}
	if _, ok := pub["openrouter"]; !ok {
		t.Fatal("Refresh must not touch other providers")
	}
}

// TestCatalogOllamaProbe: Ollama's endpoint is injectable through the key — an httptest
// double answers /api/tags locally.
func TestCatalogOllamaProbe(t *testing.T) {
	tags := `{"models": [{"model": "qwen3.5:9b"}, {"name": "llama4:latest"}]}`
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/tags" {
			t.Errorf("ollama catalog double got %q", r.URL.Path)
		}
		_, _ = io.WriteString(w, tags)
	}))
	defer ts.Close()

	cat := NewCatalog(filepath.Join(t.TempDir(), "ga-models.json"), filepath.Join(t.TempDir(), "aa.json"))
	ids, err := cat.ProbeKey("ollama", ts.URL)
	if err != nil || !reflect.DeepEqual(ids, []string{"qwen3.5:9b", "llama4:latest"}) {
		t.Fatalf("ProbeKey(ollama) = %v, %v", ids, err)
	}
	if _, err := cat.ProbeKey("no-such-provider", ts.URL); err == nil {
		t.Fatal("unknown provider must error")
	}
	// and Models() accepts the URL as the OLLAMA_URL key, caching the list a day; latest_only
	// drops the -latest alias (the twin drops dated/preview/latest ids before grouping)
	got := cat.Models(map[string]string{"OLLAMA_URL": ts.URL})
	if !reflect.DeepEqual(got["ollama"], []string{"qwen3.5:9b"}) {
		t.Fatalf("Models(ollama) = %v", got["ollama"])
	}
}

// A provider that does not answer is not refetched on every status call (slow AI switch popup).
func TestModelsBacksOffAfterFailedFetch(t *testing.T) {
	hits := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		w.WriteHeader(500)
	}))
	defer srv.Close()
	dir := t.TempDir()
	c := NewCatalog(filepath.Join(dir, "m.json"), filepath.Join(dir, "aa.json"))
	keys := map[string]string{"OLLAMA_URL": srv.URL}
	c.Models(keys)
	c.ModelsAll(keys)
	if hits != 1 {
		t.Fatalf("hits = %d, want 1", hits)
	}
}
