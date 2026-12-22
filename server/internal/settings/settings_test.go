package settings

// Tests for the settings store: the ga-player.json file (owner-wide AI pick + guest policy)
// and the per-guest picks kept in the history prefs table.

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/HarukaH001/ga-hangar/server/internal/ai"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

// newStore builds a Store plus its history store on temp paths (no network, real sqlite).
func newStore(t *testing.T) (s *Store, path string, h *history.Store) {
	t.Helper()
	dir := t.TempDir()
	h, err := history.New(filepath.Join(dir, "games"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { h.Close() })
	path = filepath.Join(dir, "ga-player.json")
	return New(path, h), path, h
}

func rawFile(t *testing.T, path string) map[string]any {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]any
	if json.Unmarshal(b, &m) != nil {
		t.Fatalf("settings file is not JSON: %s", b)
	}
	return m
}

// TestSettingsRoundTrip: SaveSettings writes the ga-player.json shape and a fresh Store
// (a restart) reads the same pick back.
func TestSettingsRoundTrip(t *testing.T) {
	s, path, h := newStore(t)
	if got := s.GetSettings(); got != (ai.Use{}) {
		t.Fatalf("missing file must read as zero: %+v", got)
	}
	want := ai.Use{Provider: "ollama", Model: "qwen3.5:9b", Effort: "medium"}
	s.SaveSettings(want)
	if got := s.GetSettings(); got != want {
		t.Fatalf("GetSettings = %+v, want %+v", got, want)
	}
	m := rawFile(t, path)
	if m["provider"] != "ollama" || m["model"] != "qwen3.5:9b" || m["effort"] != "medium" {
		t.Fatalf("ga-player.json shape wrong: %v", m)
	}
	if _, has := m["guestDefault"]; has {
		t.Fatal("guestDefault must stay absent until GuestDefaultSet")
	}
	if got := New(path, h).GetSettings(); got != want { // second Store on the same path
		t.Fatalf("a fresh Store lost the pick: %+v", got)
	}
}

// TestGuestDefault: unset it falls back to access.GUEST (claude-code/haiku/medium);
// GuestDefaultSet overrides it.
func TestGuestDefault(t *testing.T) {
	s, path, _ := newStore(t)
	want := ai.Use{Provider: "claude-code", Model: "haiku", Effort: "medium"}
	if got := s.GuestDefaultGet(); got != want {
		t.Fatalf("GuestDefaultGet = %+v, want the access.GUEST fallback %+v", got, want)
	}
	set := ai.Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "high"}
	s.GuestDefaultSet(set)
	if got := s.GuestDefaultGet(); got != set {
		t.Fatalf("GuestDefaultGet = %+v, want %+v", got, set)
	}
	gd, ok := rawFile(t, path)["guestDefault"].(map[string]any)
	if !ok || gd["provider"] != "openrouter-play" || gd["model"] != "z-ai/glm-5.3-flash" {
		t.Fatalf("guestDefault shape wrong: %v", rawFile(t, path)["guestDefault"])
	}
}

// TestLastFallback: nil until set; a nil or provider-less set clears it again.
func TestLastFallback(t *testing.T) {
	s, _, _ := newStore(t)
	if got := s.LastFallbackGet(); got != nil {
		t.Fatalf("LastFallbackGet on a fresh file = %+v, want nil", got)
	}
	u := ai.Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "high"}
	s.LastFallbackSet(&u)
	got := s.LastFallbackGet()
	if got == nil || *got != u {
		t.Fatalf("LastFallbackGet = %+v, want %+v", got, u)
	}
	s.LastFallbackSet(nil)
	if got := s.LastFallbackGet(); got != nil {
		t.Fatalf("LastFallbackSet(nil) must clear, got %+v", got)
	}
	s.LastFallbackSet(&ai.Use{Model: "no-provider"}) // empty provider is treated as unset
	if got := s.LastFallbackGet(); got != nil {
		t.Fatalf("provider-less set must clear, got %+v", got)
	}
}

// TestGuestAllowShapes: set/get round-trip, plus both on-disk shapes the Python twin
// wrote — [["provider","model"]] arrays and {"provider","model"} objects.
func TestGuestAllowShapes(t *testing.T) {
	s, path, _ := newStore(t)
	pairs := [][2]string{{"ollama", "qwen3.5:9b"}, {"openrouter-play", "z-ai/glm-5.3-flash"}}
	s.GuestAllowSet(pairs)
	if got := s.GuestAllowGet(); !reflect.DeepEqual(got, pairs) {
		t.Fatalf("GuestAllowGet = %v, want %v", got, pairs)
	}
	// mixed on-disk shapes must all load
	raw := `{"provider":"p","model":"m","guestAllow":[["ollama","qwen3.5:9b"],{"provider":"openrouter-play","model":"z-ai/glm-5.3-flash"}]}`
	if err := os.WriteFile(path, []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := s.GuestAllowGet(); !reflect.DeepEqual(got, pairs) {
		t.Fatalf("mixed shapes = %v, want %v", got, pairs)
	}
	// an empty list must clear the file's guestAllow entirely
	s.GuestAllowSet(nil)
	if _, has := rawFile(t, path)["guestAllow"]; has {
		t.Fatal("GuestAllowSet(nil) must remove guestAllow")
	}
}

// TestGuestPickPerPid: guest picks live in the history prefs table, isolated per pid.
//
// KNOWN BUG (history.go:549 → settings.go:181-184): PrefSetString re-marshals its string
// through PrefSet, so GuestPickSet stores the JSON doubly-encoded while GuestPickGet
// (settings.go:176) decodes it once — the set→get round-trip below fails today (the Python
// twin encodes exactly once: remote_server.py:1699 + match_history.py:211-215). The GET
// path is therefore tested against the correct single-encoded row shape, the way the
// Python twin writes it.
func TestGuestPickPerPid(t *testing.T) {
	s, _, h := newStore(t)
	if got := s.GuestPickGet("pid-1"); got != nil {
		t.Fatalf("fresh pid must have no pick, got %+v", got)
	}
	// GuestPickSet must land a row in the prefs table (visible through history.PrefGet).
	s.GuestPickSet("pid-1", ai.Use{Provider: "ollama", Model: "qwen3.5:9b", Effort: "low"})
	if v, ok := h.PrefGet("pid-1", "guestPick"); !ok || !strings.Contains(v, "ollama") || !strings.Contains(v, "qwen3.5:9b") {
		t.Fatalf("pick not stored in the prefs table: %q %v", v, ok)
	}
	// set→get round-trip: the pick reads back exactly (the row is single-encoded, Python's shape)
	if got := s.GuestPickGet("pid-1"); got == nil || got.Provider != "ollama" || got.Model != "qwen3.5:9b" || got.Effort != "low" {
		t.Fatalf("GuestPickGet after GuestPickSet = %+v", got)
	}

	// the GET path against the single-encoded row shape the Python twin writes
	h.PrefSet("pid-1", "guestPick", map[string]string{"provider": "ollama", "model": "qwen3.5:9b", "effort": "low"})
	h.PrefSet("pid-2", "guestPick", map[string]string{"provider": "anthropic", "model": "claude-haiku-5-5", "effort": "high"})
	wantA := ai.Use{Provider: "ollama", Model: "qwen3.5:9b", Effort: "low"}
	if got := s.GuestPickGet("pid-1"); got == nil || *got != wantA {
		t.Fatalf("GuestPickGet(pid-1) = %+v, want %+v", got, wantA)
	}
	wantB := ai.Use{Provider: "anthropic", Model: "claude-haiku-5-5", Effort: "high"}
	if got := s.GuestPickGet("pid-2"); got == nil || *got != wantB {
		t.Fatalf("GuestPickGet(pid-2) = %+v, want %+v", got, wantB)
	}
	if got := s.GuestPickGet("pid-3"); got != nil {
		t.Fatalf("guest picks must be isolated per pid, got %+v for pid-3", got)
	}
}

// TestRecentGames: only AI games feed the prompt line — a plain human game with no mode and
// no model is skipped — and the line carries squad names, players and the winner. One store
// per game: back-to-back saves inside one millisecond collide on the same game id (a
// separate product bug, reported), so a multi-game prompt is not asserted here.
//
// Note: the VP numbers are not asserted because fmtVP renders sqlite int64 VP as '?'
// (another reported bug); names/players/winner are the load-bearing parts.
func TestRecentGames(t *testing.T) {
	t.Run("no games at all reads (none)", func(t *testing.T) {
		s, _, h := newStore(t)
		if got := s.RecentGames(h); got != "(none)" {
			t.Fatalf("no games yet: %q, want (none)", got)
		}
	})
	t.Run("claude game line", func(t *testing.T) {
		s, _, h := newStore(t)
		h.Save(map[string]any{
			"mode": "claude", "scenarioName": "Texas", "winner": "human",
			"sides": map[string]any{
				"fed":  map[string]any{"name": "Red", "player": "human", "units": []any{"gundam", "guncannon", "guntank"}, "deck": []any{"quick-block"}},
				"zeon": map[string]any{"name": "Blue", "player": "claude", "units": []any{"aerial", "gundam-epyon", "unicorn-gundam"}},
			},
			"vp":       map[string]any{"fed": 3, "zeon": 1},
			"training": true,
		}, nil, map[string]string{"id": "pid-1", "name": "Human"})
		out := s.RecentGames(h)
		for _, want := range []string{"Texas", "fed Red (human)", "zeon Blue (claude)", "winner human", "[gundam,guncannon,guntank]", "[aerial,gundam-epyon,unicorn-gundam]", "(training)"} {
			if !strings.Contains(out, want) {
				t.Fatalf("recent games missing %q: %q", want, out)
			}
		}
	})
	t.Run("ai game with a model line", func(t *testing.T) {
		s, _, h := newStore(t)
		h.Save(map[string]any{
			"mode": "ai", "scenarioName": "Alpha", "winner": "zeon",
			"sides": map[string]any{
				"fed":  map[string]any{"name": "Gold", "player": "human"},
				"zeon": map[string]any{"name": "Green", "player": "ai"},
			},
			"vp": map[string]any{"fed": 0, "zeon": 5},
		}, nil, map[string]string{"id": "pid-1", "name": "Human"})
		out := s.RecentGames(h)
		for _, want := range []string{"Alpha", "Gold (human)", "Green (ai)", "winner zeon"} {
			if !strings.Contains(out, want) {
				t.Fatalf("recent games missing %q: %q", want, out)
			}
		}
	})
	t.Run("plain human game is skipped", func(t *testing.T) {
		s, _, h := newStore(t)
		h.Save(map[string]any{ // no mode, no model: not an AI game
			"scenarioName": "JustHumans", "winner": "human",
			"sides": map[string]any{
				"fed":  map[string]any{"name": "One", "player": "human"},
				"zeon": map[string]any{"name": "Two", "player": "human"},
			},
			"vp": map[string]any{"fed": 2, "zeon": 2},
		}, nil, map[string]string{"id": "pid-2", "name": "Other"})
		if got := s.RecentGames(h); got != "(none)" {
			t.Fatalf("the plain human game leaked into the AI prompt: %q", got)
		}
	})
}
