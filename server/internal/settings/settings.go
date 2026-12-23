package settings

// settings.go: the owner-wide AI pick + guest policy (ga-player.json) and the per-player
// guest pick (prefs table), exposed as the ai.SettingsStore interface.

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/HarukaH001/ga-hangar/server/internal/ai"
	"github.com/HarukaH001/ga-hangar/server/internal/history"
)

type Store struct {
	path    string // ga-player.json
	History *history.Store
	mu      sync.Mutex
}

func New(path string, h *history.Store) *Store { return &Store{path: path, History: h} }

type file struct {
	Provider     string            `json:"provider"`
	Model        string            `json:"model"`
	Effort       string            `json:"effort"`
	GuestDefault *useJSON          `json:"guestDefault,omitempty"`
	GuestAllow   []guestAllowEntry `json:"guestAllow,omitempty"`

	LastFallback    *useJSON `json:"lastFallback,omitempty"`
	GuestAutoEffort *bool    `json:"guestAutoEffort,omitempty"` // nil = on: guests get the auto-routed effort too
}

type useJSON struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	Effort   string `json:"effort,omitempty"`
}

// guestAllowEntry accepts BOTH on-disk shapes: Python wrote [["provider","model"]] arrays;
// object forms {"provider","model"} are tolerated too.
type guestAllowEntry [2]string

func (p *guestAllowEntry) UnmarshalJSON(b []byte) error {
	var arr []string
	if err := json.Unmarshal(b, &arr); err == nil {
		if len(arr) >= 2 {
			p[0], p[1] = arr[0], arr[1]
		}
		return nil
	}
	var obj struct {
		Provider string `json:"provider"`
		Model    string `json:"model"`
	}
	if err := json.Unmarshal(b, &obj); err == nil {
		p[0], p[1] = obj.Provider, obj.Model
		return nil
	}
	return errors.New("bad guestAllow entry")
}

func (p guestAllowEntry) MarshalJSON() ([]byte, error) {
	return json.Marshal([]string{p[0], p[1]})
}

func (s *Store) load() file {
	b, err := os.ReadFile(s.path)
	f := file{}
	if err == nil && json.Unmarshal(b, &f) == nil {
		return f
	}
	return f
}

func (s *Store) save(f file) {
	_ = os.MkdirAll(filepath.Dir(s.path), 0o700)
	b, _ := json.Marshal(f)
	_ = os.WriteFile(s.path, b, 0o600)
}

func toUse(u *useJSON) ai.Use {
	if u == nil {
		return ai.Use{}
	}
	return ai.Use{Provider: u.Provider, Model: u.Model, Effort: u.Effort}
}

func (s *Store) GetSettings() ai.Use {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	return ai.Use{Provider: f.Provider, Model: f.Model, Effort: f.Effort}
}

func (s *Store) SaveSettings(u ai.Use) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	f.Provider, f.Model, f.Effort = u.Provider, u.Model, u.Effort
	s.save(f)
}

func (s *Store) LastFallbackGet() *ai.Use {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	if f.LastFallback == nil || f.LastFallback.Provider == "" {
		return nil
	}
	u := toUse(f.LastFallback)
	return &u
}

func (s *Store) LastFallbackSet(u *ai.Use) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	if u == nil || u.Provider == "" {
		f.LastFallback = nil
	} else {
		f.LastFallback = &useJSON{Provider: u.Provider, Model: u.Model, Effort: u.Effort}
	}
	s.save(f)
}

func (s *Store) GuestDefaultGet() ai.Use {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	if f.GuestDefault != nil {
		return toUse(f.GuestDefault)
	}
	return ai.Use{Provider: "claude-code", Model: "haiku", Effort: "medium"} // access.GUEST
}

func (s *Store) GuestDefaultSet(u ai.Use) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	f.GuestDefault = &useJSON{Provider: u.Provider, Model: u.Model, Effort: u.Effort}
	s.save(f)
}

func (s *Store) GuestAllowGet() [][2]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	out := make([][2]string, 0, len(f.GuestAllow))
	for _, e := range f.GuestAllow {
		out = append(out, [2]string{e[0], e[1]})
	}
	return out
}

func (s *Store) GuestAllowSet(pairs [][2]string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f := s.load()
	f.GuestAllow = nil
	for _, p := range pairs {
		f.GuestAllow = append(f.GuestAllow, guestAllowEntry{p[0], p[1]})
	}
	s.save(f)
}

func (s *Store) GuestPickGet(pid string) *ai.Use {
	v, ok := s.History.PrefGet(pid, "guestPick")
	if !ok {
		return nil
	}
	var m map[string]string
	if json.Unmarshal([]byte(v), &m) != nil {
		return nil
	}
	return &ai.Use{Provider: m["provider"], Model: m["model"], Effort: m["effort"]}
}

func (s *Store) GuestPickSet(pid string, u ai.Use) {
	b, _ := json.Marshal(map[string]string{"provider": u.Provider, "model": u.Model, "effort": u.Effort})
	s.History.PrefSetString(pid, "guestPick", string(b))
}

// GuestAutoEffort: the owner's switch — guests get the auto-routed reasoning effort too.
// Default on: the whole point is that nobody picks effort by hand.
func (s *Store) GuestAutoEffortGet() bool {
	f := s.load()
	return f.GuestAutoEffort == nil || *f.GuestAutoEffort
}

func (s *Store) GuestAutoEffortSet(on bool) {
	f := s.load()
	f.GuestAutoEffort = &on
	s.save(f)
}

// RecentGames: the AI's last few games from match history (squads and results), for the
// squad/pool prompts — vary the squad instead of repeating one.
func (s *Store) RecentGames(h *history.Store) string {
	rows := h.Listing(50, "")
	var lines []string
	n := 0
	for _, g := range rows {
		if g.Mode != "claude" && g.Mode != "cc" && g.Mode != "ai" && g.Model == "" {
			continue
		}
		if g.Sides["fed"].Player == g.Sides["zeon"].Player { // two people: the first online games were saved as claude vs claude
			continue
		}
		n++
		if n > 6 {
			break
		}
		sideText := func(team string, vp any) string {
			side := g.Sides[team]
			units := ""
			if len(side.Units) > 0 {
				units = " [" + strings.Join(side.Units, ",") + "]"
			}
			return team + " " + side.Name + " (" + side.Player + ") " + fmtVP(vp) + units
		}
		line := g.Saved[:10] + " " + g.ScenarioName + ": " +
			sideText("fed", g.VP.Fed) + " - " + sideText("zeon", g.VP.Zeon) +
			", winner " + orDash(g.Winner)
		if g.Training {
			line += " (training)"
		}
		lines = append(lines, line)
	}
	if len(lines) == 0 {
		return "(none)"
	}
	return join(lines)
}

func fmtVP(v any) string {
	switch n := v.(type) {
	case float64:
		return strconv.Itoa(int(n))
	case int64: // modernc.org/sqlite returns INTEGER columns as int64 (history.Listing scans vp into any)
		return strconv.Itoa(int(n))
	case int:
		return strconv.Itoa(n)
	}
	return "?"
}

func orDash(s string) string {
	if s == "" {
		return "?"
	}
	return s
}

func join(lines []string) string {
	out := ""
	for _, l := range lines {
		out += l + "\n"
	}
	return out
}
