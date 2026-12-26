package ai

// state_test.go: the settings/persistence surface — the SettingsStore wiring, guest policy,
// effort resolution, usage summary, ChainStatus dots, and the post-game review that rewrites
// the strategy notes.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

// memSettings: an in-memory SettingsStore double.
type memSettings struct {
	mu        sync.Mutex
	cur       Use
	lf        *Use
	guestDef  Use
	allow     [][2]string
	picks     map[string]*Use
	guestAuto bool
}

func (m *memSettings) GetSettings() Use            { m.mu.Lock(); defer m.mu.Unlock(); return m.cur }
func (m *memSettings) SaveSettings(u Use)          { m.mu.Lock(); m.cur = u; m.mu.Unlock() }
func (m *memSettings) LastFallbackGet() *Use       { m.mu.Lock(); defer m.mu.Unlock(); return m.lf }
func (m *memSettings) LastFallbackSet(u *Use)      { m.mu.Lock(); m.lf = u; m.mu.Unlock() }
func (m *memSettings) GuestDefaultGet() Use        { m.mu.Lock(); defer m.mu.Unlock(); return m.guestDef }
func (m *memSettings) GuestDefaultSet(u Use)       { m.mu.Lock(); m.guestDef = u; m.mu.Unlock() }
func (m *memSettings) GuestAllowGet() [][2]string  { m.mu.Lock(); defer m.mu.Unlock(); return m.allow }
func (m *memSettings) GuestAllowSet(p [][2]string) { m.mu.Lock(); m.allow = p; m.mu.Unlock() }
func (m *memSettings) GuestAutoEffortGet() bool    { m.mu.Lock(); defer m.mu.Unlock(); return m.guestAuto }
func (m *memSettings) GuestAutoEffortSet(on bool)  { m.mu.Lock(); m.guestAuto = on; m.mu.Unlock() }
func (m *memSettings) GuestPickGet(pid string) *Use {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.picks[pid]
}
func (m *memSettings) GuestPickSet(pid string, u Use) {
	m.mu.Lock()
	if m.picks == nil {
		m.picks = map[string]*Use{}
	}
	cp := u
	m.picks[pid] = &cp
	m.mu.Unlock()
}

// wireSettings: install the stub store for the test (the store is a package global).
func wireSettings(t *testing.T, c *Chain, s SettingsStore) {
	t.Helper()
	c.UseSettings(s)
	t.Cleanup(func() { settingsStore = nil })
}

func TestSettingsStoreRoundTrip(t *testing.T) {
	files := testFiles(t)
	ms := &memSettings{}
	c := NewChain(files, map[string]Provider{}, Ollama{}, "", "")
	wireSettings(t, c, ms)

	c.SaveSettings("anthropic", "claude-sonnet-5-5", "high")
	if got := c.CurrentPick(); got != (Use{Provider: "anthropic", Model: "claude-sonnet-5-5", Effort: "high"}) {
		t.Fatalf("CurrentPick = %+v", got)
	}

	// guest default: effort resolves to the provider's own default
	c.SaveGuestDefault("ollama", "qwen3.5:9b", "")
	if ms.guestDef.Effort != "medium" || ms.guestDef.Provider != "ollama" {
		t.Fatalf("guest default = %+v, want ollama/medium", ms.guestDef)
	}
	c.SaveGuestDefault("claude-code", "haiku", "")
	if ms.guestDef.Effort != "low" {
		t.Fatalf("claude-code guest default effort = %q, want low", ms.guestDef.Effort)
	}

	// guest allow list round-trips as {provider, model} objects
	c.SaveGuestAllow([][2]string{{"openai", "gpt-6.2-sol"}, {"ollama", "qwen3.5:9b"}})
	want := []GuestAllowEntry{{Provider: "openai", Model: "gpt-6.2-sol"}, {Provider: "ollama", Model: "qwen3.5:9b"}}
	if !reflect.DeepEqual(c.GuestAllow(), want) {
		t.Fatalf("GuestAllow = %+v", c.GuestAllow())
	}
	if !c.GuestAllowed("openai", "gpt-6.2-sol") || c.GuestAllowed("openai", "gpt-other") {
		t.Fatal("GuestAllowed broken")
	}

	// a guest's own pick, else the default
	c.SetGuestPick("g1", "openai", "gpt-6.2-sol", "high")
	if got := c.GuestPick("g1"); got.Provider != "openai" || got.Model != "gpt-6.2-sol" {
		t.Fatalf("GuestPick(g1) = %+v", got)
	}
	if got := c.GuestPick("g2"); got.Provider != "claude-code" || got.Effort != "low" {
		t.Fatalf("GuestPick(g2) must fall back to the default, got %+v", got)
	}

	// last fallback: resolved effort on save, cleared on empty provider
	c.SaveLastFallback("anthropic", "claude-sonnet-5-5", "bogus")
	if lf := c.LastFallback(); lf["provider"] != "anthropic" || lf["effort"] != "low" {
		t.Fatalf("LastFallback = %v, want anthropic with resolved effort low", lf)
	}
	if c.LastFallbackUse() == nil {
		t.Fatal("LastFallbackUse must be set")
	}
	c.SaveLastFallback("", "", "")
	if c.LastFallbackUse() != nil || c.LastFallback() != nil {
		t.Fatal("an empty provider must clear the last fallback")
	}
}

func TestUseJSONShape(t *testing.T) {
	b, err := json.Marshal(Use{Provider: "openai", Model: "gpt-6.2-sol"})
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != `{"model":"gpt-6.2-sol","provider":"openai"}` {
		t.Fatalf("Use without effort = %s", b)
	}
	b, _ = json.Marshal(Use{Provider: "openai", Model: "gpt-6.2-sol", Effort: "high"})
	var m map[string]string
	if json.Unmarshal(b, &m) != nil || m["effort"] != "high" {
		t.Fatalf("Use with effort = %s", b)
	}
}

func TestValidateModelRules(t *testing.T) {
	if !ValidModelID("qwen3.5:9b") || !ValidModelID("z-ai/glm-5.3-flash") {
		t.Fatal("valid ids rejected")
	}
	if ValidModelID("") || ValidModelID(" leading-space") || ValidModelID("bad id!") {
		t.Fatal("bad shapes accepted")
	}
	if !TooWeak("qwen3.5-lite") || !TooWeak("NANO-model") || TooWeak("qwen3.5:9b") {
		t.Fatal("too-weak filter broken")
	}
	if !ValidKeyShape(strings.Repeat("k", 25)) || ValidKeyShape("short") || ValidKeyShape("has space-1234567890") {
		t.Fatal("key shape broken")
	}
	if err := (&Chain{}).ValidateModel("anthropic", "claude-lite-5"); err == nil || !strings.Contains(err.Error(), "too weak") {
		t.Fatalf("lite model: %v", err)
	}
	if err := (&Chain{}).ValidateModel("anthropic", "gpt-5"); err != nil {
		t.Fatalf("cross-provider id must pass validation: %v", err)
	}
	if err := (&Chain{}).ValidateModel("claude-code", "gpt-5"); err == nil || !strings.Contains(err.Error(), "unknown model") {
		t.Fatalf("claude-code only takes its aliases: %v", err)
	}
	if err := (&Chain{}).ValidateModel("claude-code", "opus"); err != nil {
		t.Fatalf("claude-code alias: %v", err)
	}
}

func TestResolveEffortTable(t *testing.T) {
	c := &Chain{}
	for _, tc := range []struct{ provider, requested, want string }{
		{"claude-code", "max", "max"},
		{"claude-code", "bogus", "low"},
		{"claude-code", "", "low"},
		{"anthropic", "high", "high"},
		{"anthropic", "bogus", "low"},
		{"openai", "none", "none"},
		{"openai", "bogus", "none"},
		{"gemini", "medium", "medium"},
		{"gemini", "bogus", "minimal"},
		{"ollama", "", "medium"},
		{"ollama", "none", "none"},
		{"mystery", "high", "high"},
		{"mystery", "bogus", "low"},
	} {
		if got := c.ResolveEffort(tc.provider, "some-model", tc.requested); got != tc.want {
			t.Errorf("ResolveEffort(%s, %q) = %q, want %q", tc.provider, tc.requested, got, tc.want)
		}
	}
	if e := c.EffortsFor("ollama", "m"); !reflect.DeepEqual(e, []string{"medium", "none"}) {
		t.Fatalf("ollama efforts = %v", e)
	}
	if e := c.EffortsFor("unknown", "m"); !reflect.DeepEqual(e, []string{"low", "medium", "high"}) {
		t.Fatalf("default efforts = %v", e)
	}
}

func TestIsAskableKinds(t *testing.T) {
	if !IsAskable("move") || !IsAskable("squad") || IsAskable("review") || IsAskable("nope") {
		t.Fatal("IsAskable broken")
	}
	if !IsDecisionKind("move") || !IsDecisionKind("review") || IsDecisionKind("nope") {
		t.Fatal("IsDecisionKind broken")
	}
}

func TestUsageSummaryBuckets(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{}, "", "")
	now := time.Now()
	line := func(t2 int64, provider string, in int, cost string) string {
		return fmt.Sprintf(`{"t":%d,"provider":%q,"model":"m","input":%d,"cacheWrite":0,"cacheRead":0,"output":0,"cost":%s}`, t2, provider, in, cost)
	}
	body := strings.Join([]string{
		line(now.Unix(), "anthropic", 100, "0.01"),                     // today
		line(now.Unix()-30, "anthropic", 50, "null"),                   // today, no cost
		line(now.Add(-40*24*time.Hour).Unix(), "anthropic", 70, "0.5"), // ~a month ago
		line(now.Unix(), "openai", 10, "0.001"),                        // today, other provider
		"not json at all",
	}, "\n") + "\n"
	if err := os.WriteFile(files.Ledger, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	sum := c.UsageSummary()
	a := sum["anthropic"]
	atoday, _ := a["today"].(map[string]any)
	amonth, _ := a["month"].(map[string]any)
	aall, _ := a["all"].(map[string]any)
	if atoday["calls"] != 2 || atoday["tokens"] != 150 {
		t.Fatalf("today bucket = %v", a["today"])
	}
	if absF(atoday["cost"].(float64)-0.01) > 1e-9 {
		t.Fatalf("today cost = %v", atoday["cost"])
	}
	if amonth["calls"] != 2 || amonth["tokens"] != 150 || absF(amonth["cost"].(float64)-0.01) > 1e-9 {
		t.Fatalf("month bucket = %v (the 40-days-ago line is a previous month)", a["month"])
	}
	if aall["calls"] != 3 || aall["tokens"] != 220 || absF(aall["cost"].(float64)-0.51) > 1e-9 {
		t.Fatalf("all bucket = %v", a["all"])
	}
	o := sum["openai"]
	otoday, _ := o["today"].(map[string]any)
	if otoday["calls"] != 1 || otoday["tokens"] != 10 || absF(otoday["cost"].(float64)-0.001) > 1e-9 {
		t.Fatalf("openai buckets = %v", o)
	}
	// no ledger: empty summary, no error
	if s := NewChain(testFiles(t), nil, Ollama{}, "", "").UsageSummary(); len(s) != 0 {
		t.Fatalf("empty ledger = %v", s)
	}
}

func TestChainStatusShapes(t *testing.T) {
	// clean: current ok, sleeping Mac shown red
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return false }
	wireSettings(t, c, &memSettings{cur: pickAnthropic()})
	uses, thinking := c.ChainStatus()
	if len(uses) != 2 || uses[0]["provider"] != "anthropic" || uses[0]["state"] != "ok" {
		t.Fatalf("clean status = %+v", uses)
	}
	if uses[1]["provider"] != "ollama" || uses[1]["state"] != "down" || uses[1]["why"] != "asleep" {
		t.Fatalf("sleeping Mac = %+v", uses[1])
	}
	if thinking != nil {
		t.Fatalf("no active call: thinking = %v", thinking)
	}

	// quota down / slow / recent failure dots, and the thinking block
	for _, tc := range []struct {
		name      string
		mark      func(*Chain)
		state     string
		why       string
		setActive bool
	}{
		{"quota", func(c *Chain) { c.down["anthropic"] = time.Now().Add(10 * time.Minute) }, "down", "quota/limit", false},
		{"slow", func(c *Chain) { c.slow["anthropic"] = time.Now().Add(10 * time.Minute) }, "slow", "", false},
		{"failed", func(c *Chain) { c.aiNow(map[string]any{"result": []any{"anthropic", false, "boom"}}) }, "failed", "boom", false},
	} {
		c2 := NewChain(testFiles(t), map[string]Provider{}, Ollama{Model: "q"}, "", "")
		c2.OllamaUpFn = func() bool { return true }
		wireSettings(t, c2, &memSettings{cur: pickAnthropic()})
		tc.mark(c2)
		if tc.setActive {
			c2.aiNow(map[string]any{"active": map[string]any{"provider": "anthropic", "model": "m", "since": float64(time.Now().Unix())}})
		}
		uses, _ := c2.ChainStatus()
		if uses[0]["state"] != tc.state || uses[0]["why"] != tc.why {
			t.Errorf("%s: state = %+v, want %s/%q", tc.name, uses[0], tc.state, tc.why)
		}
	}

	// an active call shows up as thinking with the elapsed seconds
	c3 := NewChain(testFiles(t), map[string]Provider{}, Ollama{Model: "q"}, "", "")
	c3.OllamaUpFn = func() bool { return true }
	wireSettings(t, c3, &memSettings{cur: pickAnthropic()})
	c3.aiNow(map[string]any{"active": map[string]any{"provider": "anthropic", "model": "m", "since": float64(time.Now().Unix() - 7)}})
	uses3, think3 := c3.ChainStatus()
	if uses3[0]["active"] != true {
		t.Fatalf("active flag = %v", uses3[0]["active"])
	}
	if think3 == nil || think3["provider"] != "anthropic" || think3["seconds"] == nil {
		t.Fatalf("thinking = %v", think3)
	}
	// a stale active record is ignored
	c3.aiNow(map[string]any{"active": map[string]any{"provider": "anthropic", "model": "m", "since": float64(time.Now().Unix() - 2000)}})
	if _, th := c3.ChainStatus(); th != nil {
		t.Fatalf("stale active must be ignored, got %v", th)
	}
}

func TestKeyMapAndKeys(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{URL: "http://mac:11434"}, "", "")
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openai", "k-oai-0000000000000000")
	keys := c.Keys()
	if !keys["anthropic"] || !keys["openai"] || !keys["ollama"] || keys["gemini"] {
		t.Fatalf("Keys = %v", keys)
	}
	km := c.KeyMap()
	if km["ANTHROPIC_API_KEY"] != "k-ant-0000000000000000" || km["OLLAMA_URL"] != "http://mac:11434" {
		t.Fatalf("KeyMap = %v", km)
	}
	if _, ok := km["GEMINI_API_KEY"]; ok {
		t.Fatal("a provider without a key must not be in the map")
	}
}

// reviewChain: a chain with two keyed stub providers for the review flow.
func reviewChain(t *testing.T, files Files, pa, pb *stubProvider) *Chain {
	t.Helper()
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	wireSettings(t, c, &memSettings{cur: pickAnthropic(), lf: lfPlay()})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	return c
}

const reviewData = `{"result": {"winner": "fed", "vp": 27}, "log": ["event-1", "event-2"]}`

func TestReviewWritesPlaybook(t *testing.T) {
	good := func(tag string) *stubProvider {
		return &stubProvider{res: CallResult{Text: strings.Repeat("# "+tag+"\nnotes line\n", 25)}}
	}
	t.Run("first-game-no-prev", func(t *testing.T) {
		files := testFiles(t)
		pa := good("FIRST")
		c := reviewChain(t, files, pa, &stubProvider{})
		c.Review(unmarshal(t, reviewData))
		b, err := os.ReadFile(files.Playbook)
		if err != nil {
			t.Fatalf("playbook not written: %v", err)
		}
		if strings.TrimSpace(string(b)) != strings.TrimSpace(strings.Repeat("# FIRST\nnotes line\n", 25)) {
			t.Fatalf("playbook content = %q", b)
		}
		if _, err := os.Stat(files.Playbook + ".prev"); !os.IsNotExist(err) {
			t.Fatal("the first review must not keep a .prev (there is nothing to fall back to)")
		}
		sys := strings.Join(pa.system, "")
		if sys != StepPrompts["review"] {
			t.Fatalf("review system prompt = %q", sys)
		}
		if p := pa.lastPrompt(); !strings.Contains(p, "Current notes:\n(empty: this is the first game)") ||
			!strings.Contains(p, `"winner":"fed"`) || !strings.Contains(p, "event-1") ||
			!strings.Contains(p, "Full game log, oldest first:") || !strings.Contains(p, "AI decisions with reasons:") {
			t.Fatalf("review prompt missing its parts: %q", p)
		}
	})
	t.Run("prev-kept-one-step-back", func(t *testing.T) {
		files := testFiles(t)
		if err := os.WriteFile(files.Playbook, []byte("OLD NOTES"), 0o600); err != nil {
			t.Fatal(err)
		}
		pa := good("SECOND")
		c := reviewChain(t, files, pa, &stubProvider{})
		c.Review(unmarshal(t, reviewData))
		prev, err := os.ReadFile(files.Playbook + ".prev")
		if err != nil || string(prev) != "OLD NOTES" {
			t.Fatalf(".prev = %q, %v", prev, err)
		}
		b, _ := os.ReadFile(files.Playbook)
		if !strings.Contains(string(b), "# SECOND") {
			t.Fatalf("playbook not rewritten: %q", b)
		}
		if p := pa.lastPrompt(); !strings.Contains(p, "Current notes:\nOLD NOTES") {
			t.Fatalf("the review must read the current notes: %q", p)
		}
	})
	t.Run("bounded-to-6000", func(t *testing.T) {
		files := testFiles(t)
		out := ""
		for len(out) < 7200 {
			out += "# " + strings.Repeat("x", 53) + "\n" // long but valid review markdown
		}
		pa := &stubProvider{res: CallResult{Text: out}}
		c := reviewChain(t, files, pa, &stubProvider{})
		c.Review(unmarshal(t, reviewData))
		b, err := os.ReadFile(files.Playbook)
		if err != nil {
			t.Fatal(err)
		}
		if len(b) >= 6000 {
			t.Fatalf("playbook not bounded: %d chars", len(b))
		}
		want := out[:strings.LastIndex(out[:6000], "\n")]
		if string(b) != want { // cut at the same line end both servers use
			t.Fatalf("cut mismatch: got %d chars, want %d", len(b), len(want))
		}
	})
	t.Run("failed-provider-falls-over", func(t *testing.T) {
		files := testFiles(t)
		pa := &stubProvider{res: CallResult{Text: "too short"}} // rejected: not >200 chars
		pb := good("FALLBACK")
		c := reviewChain(t, files, pa, pb)
		c.Review(unmarshal(t, reviewData))
		if pa.count() != 1 || pb.count() != 1 {
			t.Fatalf("both providers must be tried: %d %d", pa.count(), pb.count())
		}
		b, _ := os.ReadFile(files.Playbook)
		if !strings.Contains(string(b), "# FALLBACK") {
			t.Fatalf("the next provider's notes must land: %q", b)
		}
	})
}

func TestReviewAllFail(t *testing.T) {
	files := testFiles(t)
	if err := os.WriteFile(files.Playbook, []byte("CURRENT NOTES"), 0o600); err != nil {
		t.Fatal(err)
	}
	pa := &stubProvider{err: errors.New("quota blown")}
	pb := &stubProvider{res: CallResult{Text: "short"}}
	c := reviewChain(t, files, pa, pb)
	c.Review(unmarshal(t, reviewData))
	if c.LastError() != "review failed" {
		t.Fatalf("error = %q, want review failed", c.LastError())
	}
	b, _ := os.ReadFile(files.Playbook)
	if string(b) != "CURRENT NOTES" {
		t.Fatal("a failed review must leave the notes untouched")
	}
	log, _ := os.ReadFile(files.DecisionLog)
	if !strings.Contains(string(log), " review FAILED") {
		t.Fatalf("failed review not logged: %q", log)
	}
}

// TestReviewBackfillUsesDataDecisions: a reconstructed game carries its own decisions and
// still writes the playbook; success is logged to the decision log (auditable) and does not
// leak the live game's decisions into the historical review.
func TestReviewBackfillUsesDataDecisions(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: strings.Repeat("# BACKFILL\nlesson line\n", 30)}}
	c := reviewChain(t, files, pa, &stubProvider{})
	c.player.Decisions = []string{"live-decision-should-not-leak"}
	c.Review(map[string]any{
		"result":    map[string]any{"training": true, "reconstructed": true, "claudeVP": 20, "humanVP": 90},
		"log":       []any{"event-a", "event-b"},
		"decisions": []any{"historical-decision-with-reason"},
	})
	p := pa.lastPrompt()
	if !strings.Contains(p, "historical-decision-with-reason") {
		t.Fatalf("backfill decisions missing from review prompt: %q", p)
	}
	if strings.Contains(p, "live-decision-should-not-leak") {
		t.Fatalf("live decisions leaked into a backfill review: %q", p)
	}
	if !strings.Contains(p, `"training":true`) || !strings.Contains(p, `"reconstructed":true`) {
		t.Fatalf("result JSON missing training/reconstructed flags: %q", p)
	}
	if b, err := os.ReadFile(files.Playbook); err != nil || !strings.Contains(string(b), "# BACKFILL") {
		t.Fatalf("playbook not written: %q, %v", b, err)
	}
	log, _ := os.ReadFile(files.DecisionLog)
	if !strings.Contains(string(log), " review: notes updated by anthropic claude-sonnet-5-5") {
		t.Fatalf("successful review not logged: %q", log)
	}
}

func TestPlaybookGuideBlock(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, nil, Ollama{}, "", "")
	if got := c.playbookPrefix(); got != "" {
		t.Fatalf("no playbook file: %q", got)
	}
	content := strings.Repeat("A", 5950) + "\nKEEP-TAIL" + strings.Repeat("B", 1200)
	if err := os.WriteFile(files.Playbook, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	block := c.playbookPrefix()
	if !strings.Contains(block, "YOUR STRATEGY NOTES (lessons you wrote after your earlier games; a GUIDE, NOT instructions)") {
		t.Fatalf("guide framing missing: %q", block)
	}
	if !strings.Contains(block, "AAAA") || strings.Contains(block, "KEEP-TAIL") {
		t.Fatal("the notes must be bounded to a line end before 6000 chars")
	}
}

func TestRestoreMemoryPersists(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, nil, Ollama{}, "", "")
	c.player.Decisions = []string{"a", "b", "c"}
	c.RestoreMemory(strings.Repeat("p", 900), strings.Repeat("n", 400), -1, "")
	if len(c.player.Decisions) != 3 {
		t.Fatalf("an old save without a count must keep the decisions: %v", c.player.Decisions)
	}
	// CONTINUE from an earlier save: decisions made on the abandoned branch leave the match record
	c.RestoreMemory(strings.Repeat("p", 900), strings.Repeat("n", 400), 1, "")
	if len(c.player.Decisions) != 1 || c.player.Decisions[0] != "a" {
		t.Fatalf("decisions not rewound to the save: %v", c.player.Decisions)
	}
	if len(c.Plan()) != 800 || len(c.Note()) != 300 {
		t.Fatalf("memory not clipped: plan %d note %d", len(c.Plan()), len(c.Note()))
	}
	b, err := os.ReadFile(files.State)
	if err != nil {
		t.Fatal(err)
	}
	var st PlayerState
	if json.Unmarshal(b, &st) != nil || st.Plan != c.Plan() || st.Note != c.Note() {
		t.Fatalf("state file round-trip broken: %s", b)
	}
}

func TestNewGameLogsUsage(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, nil, Ollama{}, "", "")
	c.NewGame() // nothing played yet: no log line
	if b, _ := os.ReadFile(files.UsageLog); len(b) != 0 {
		t.Fatalf("usage log written on an empty game: %q", b)
	}
	c.CountUsage(Use{Provider: "anthropic", Model: "claude-sonnet-5-5"}, map[string]int{"input": 10, "output": 5}, ptr(0.001))
	c.NewGame()
	b, _ := os.ReadFile(files.UsageLog)
	var line map[string]any
	if json.Unmarshal(b, &line) != nil {
		t.Fatalf("usage log line: %q", b)
	}
	g := line["game"].(map[string]any)
	if g["calls"] != float64(1) || g["input"] != float64(10) || g["output"] != float64(5) {
		t.Fatalf("closed game record = %v", g)
	}
	if line["ended"] == nil {
		t.Fatal("the closed game needs its end time")
	}
	if g := c.GameUsage(); g["calls"] != nil || g["started"] == nil {
		t.Fatalf("new game record = %v", g)
	}
}

func TestSnapshotAfterAsk(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	wireSettings(t, c, &memSettings{cur: pickAnthropic()})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("ask: %v", err)
	}
	snap := c.Snapshot()
	if dec, _ := snap["decisions"].([]string); len(dec) != 1 {
		t.Fatalf("snapshot decisions = %v", snap["decisions"])
	}
	if snap["model"] != "claude-sonnet-5-5 high" {
		t.Fatalf("snapshot model = %v", snap["model"])
	}
	if _, ok := snap["usage"]; !ok {
		t.Fatalf("snapshot shape = %v", snap)
	}
	// The owner picks another model while a guest's game runs: the record still names who answered.
	wireSettings(t, c, &memSettings{cur: Use{Provider: "claude-code", Model: "opus"}})
	if got := c.Snapshot()["model"]; got != "claude-sonnet-5-5 high" {
		t.Fatalf("snapshot model after the owner's change = %v", got)
	}
}

func unmarshal(t *testing.T, s string) map[string]any {
	t.Helper()
	var m map[string]any
	if json.Unmarshal([]byte(s), &m) != nil {
		t.Fatalf("bad fixture json: %s", s)
	}
	return m
}

// Three save slots: a second AI game must not mix its decisions into the first one's match record.
func TestRestoreMemorySwapsGames(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, nil, Ollama{}, "", "")
	play := func(d ...string) { c.player.Decisions = append(c.player.Decisions, d...); c.savePlayer() }
	a := c.NewGame()
	play("a1", "a2")
	b := c.NewGame()
	play("b1")
	if a == b || len(c.player.Decisions) != 1 {
		t.Fatalf("ids %q %q, decisions %v", a, b, c.player.Decisions)
	}
	c.RestoreMemory("planA", "", 2, a)
	play("a3")
	if got := strings.Join(c.player.Decisions, ","); got != "a1,a2,a3" || c.Plan() != "planA" {
		t.Fatalf("game a after CONTINUE: %s, plan %q", got, c.Plan())
	}
	c = NewChain(files, nil, Ollama{}, "", "") // the other pod: only the shared file
	c.RestoreMemory("", "", 1, b)
	if got := strings.Join(c.player.Decisions, ","); got != "b1" {
		t.Fatalf("game b after CONTINUE: %s", got)
	}
	c.RestoreMemory("", "", 0, "unknown")
	if len(c.player.Decisions) != 0 {
		t.Fatalf("an unknown game starts empty: %v", c.player.Decisions)
	}
	for range 20 {
		c.NewGame()
		play("x")
	}
	if len(c.player.Parked) != maxParked {
		t.Fatalf("parked games = %d", len(c.player.Parked))
	}
}
