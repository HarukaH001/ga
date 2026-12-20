// Artificial Analysis scores: the leaderboard page's embedded data parses into per-slug
// per-effort [intelligence, tokens/s], the day cache keeps the suite offline, and our model
// ids resolve to AA slugs (aliases, claude-code newest-snapshot, loose -0/-next/-preview).
package ai

import (
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestFetchAAParsesEmbeddedModels(t *testing.T) {
	page := `<!doctype html><script>window.__rem = ` +
		`[{"id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","release":{"slug":"z-ai-glm-5-3"},"intelligenceIndex":61.2,"outputSpeed":212.3,"suffix":"medium, default fallback"},` +
		`{"id":"11111111-2222-3333-4444-555555555555","release":{"slug":"gpt-6-luna"},"intelligenceIndex":70,"outputSpeed":96}]` +
		`;</script>`
	c := NewCatalog(filepath.Join(t.TempDir(), "ga-models.json"), filepath.Join(t.TempDir(), "ga-aa.json"))
	c.http = &http.Client{Transport: rtFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(page))}, nil
	})}
	got := c.fetchAA()
	if len(got) != 2 {
		t.Fatalf("fetched slugs: %v", got)
	}
	m, _ := got["z-ai-glm-5-3"]["medium, default fallback"].([]any)
	if len(m) != 2 || m[0] != 61.2 || m[1] != 212.0 {
		t.Fatalf("z-ai-glm-5-3 medium: %v", m) // ii rounds to 1dp, tps to an integer — like the twin
	}
}

func TestAASlugResolution(t *testing.T) {
	c := NewCatalog(filepath.Join(t.TempDir(), "ga-models.json"), filepath.Join(t.TempDir(), "ga-aa.json"))
	aa := map[string]map[string]any{
		"claude-sonnet-5-5":  {"high": []any{60.0, 100.0}},
		"claude-opus-4-9":    {"high": []any{64.0, 80.0}},
		"qwen4-35b-a3b":      {"default": []any{50.0, 90.0}},
		"mistral-5-flash":    {"default": []any{45.0, 120.0}},
		"qwen3-8-flash-next": {"default": []any{40.0, 130.0}},
		"claude-sonnet-5-6":  {"high": []any{61.0, 99.0}}, // a newer snapshot of the same alias family
	}
	cases := []struct{ provider, mid, want string }{
		{"anthropic", "claude-sonnet-5-5", "claude-sonnet-5-5"},
		{"openrouter-play", "z-ai/glm-5.3-flash", ""}, // not in the AA table at all
		{"openrouter", "qwen/qwen4-35b-a3b", "qwen4-35b-a3b"},
		{"deepinfra", "mistral-5-0-flash", "mistral-5-flash"}, // loose: the -0 segment drops
		{"openrouter", "qwen3-8-flash-next", "qwen3-8-flash-next"},
		{"claude-code", "sonnet", "claude-sonnet-5-6"}, // the newest claude-sonnet-N-N snapshot
		{"claude-code", "opus", "claude-opus-4-9"},
	}
	for _, tc := range cases {
		if got, _ := c.aaSlug(tc.provider, tc.mid, aa); got != tc.want {
			t.Errorf("aaSlug(%s, %s) = %q, want %q", tc.provider, tc.mid, got, tc.want)
		}
	}
}

func TestAAScoresCacheAndDefaults(t *testing.T) {
	dir := t.TempDir()
	aaPath := filepath.Join(dir, "ga-aa.json")
	defPath := filepath.Join(dir, "aa-defaults.json")
	writeJSON(t, defPath, map[string]any{
		"alias":  map[string]string{"mistral-5-flash": "mistral-5-0-flash"},
		"models": map[string]any{"shipped-default": map[string]any{"default": []any{30.0, 50.0}}},
	})
	page := `[{"id":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","release":{"slug":"shipped-default"},"intelligenceIndex":99,"outputSpeed":10}]`
	transport := rtFunc(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "artificialanalysis.ai" {
			t.Errorf("unexpected HTTP fetch: %s", r.URL)
			return nil, errors.New("no network in tests")
		}
		return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(page))}, nil
	})

	c := NewCatalog(filepath.Join(t.TempDir(), "ga-models.json"), aaPath)
	c.SetAADefaults(defPath) // wiring the defaults turns the fetch on
	c.http = &http.Client{Transport: transport}

	// the switch off: the shipped defaults answer and no AA request may happen
	c.aaFetch = false
	got := c.aaScores()
	if got["shipped-default"] == nil {
		t.Fatalf("shipped defaults must survive an empty cache: %v", got)
	}

	// the switch on: a fresh fetch wins per model over the shipped defaults
	c.aaFetch = true
	got = c.aaScores()
	v, _ := got["shipped-default"]["default"].([]any)
	if len(v) == 0 || v[0] != 99.0 {
		t.Fatalf("a fresh fetch wins per model over the shipped defaults: %v", got["shipped-default"])
	}
	// the cache file was stamped: a second call reads the cache instead of refetching
	stamped := readJSON(t, aaPath)
	at, _ := stamped["at"].(float64)
	if time.Since(time.Unix(int64(at), 0)) > time.Minute {
		t.Fatalf("cache not stamped: %v", stamped)
	}
}
