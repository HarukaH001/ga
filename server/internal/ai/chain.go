package ai

// chain.go: the decision orchestrator. Port of ask()/fallbacks()/jobs/audit from
// remote_server.py — fallback chain with DOWN/SLOW marks, skip support, reasoning handoff,
// orphan-job cleanup, audit JSONL and the usage ledger.

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// --- tunables (same values as the Python server) ---

const (
	AskBudget   = 90  // seconds for one decision, all providers together
	AsyncBudget = 900 // an async decision answers through polling; 15 min fits a 16k Mac think
	SlowFor     = 900 // a provider that timed out / was cut goes last for 15 min
	DownFor     = 1800
	ReplayMax   = 0 // (replay lives in the browser)
)

var quotaRE = regexp.MustCompile(`(?i)\b429\b|rate.?limit|usage limit|weekly limit|hit your .*limit|quota|insufficient|credit|balance`)

// --- files the chain owns ---

type Files struct {
	State       string // ga-ai-state.json
	Now         string // ga-ai-now.json
	JobsDir     string
	Playbook    string
	UsageLog    string
	DecisionLog string
	AuditLog    string
	Ledger      string
	TokenFile   string
}

// --- provider registry: which provider, which env var, its default model ---

type ProviderSpec struct {
	Name, Env, DefaultModel string
}

var providerOrder = []ProviderSpec{
	{"claude-code", "CLAUDE_CODE_OAUTH_TOKEN", "sonnet"},
	{"anthropic", "ANTHROPIC_API_KEY", "claude-sonnet-5-5"},
	{"openai", "OPENAI_API_KEY", "gpt-6.2-sol"},
	{"gemini", "GEMINI_API_KEY", "gemini-3.8-flash"},
	{"deepinfra", "DEEPINFRA_API_KEY", "deepseek-ai/DeepSeek-V4-Pro"},
	{"tokenme", "TOKENME_API_KEY", "deepseek-ai/deepseek-v4.1-flash-1017"},
	{"openrouter-play", "OPENROUTER_PLAY_API_KEY", "deepseek/deepseek-v4-pro"},
	{"ollama", "OLLAMA_URL", "qwen3.5:9b"},
	{"openrouter", "OPENROUTER_API_KEY", "openrouter/auto"},
}

// --- runtime state shared by both pods (files), plus in-memory marks ---

type PlayerState struct {
	Last      string         `json:"last"`
	Error     string         `json:"error"`
	Game      map[string]any `json:"game"`
	Note      string         `json:"note"`
	Plan      string         `json:"plan"`
	Decisions []string       `json:"decisions"`
	// Other games in progress (each player has 3 save slots), by Game["id"]: CONTINUE swaps theirs back in.
	Parked map[string]ParkedGame `json:"parked,omitempty"`
}

type ParkedGame struct {
	Game      map[string]any `json:"game"`
	Decisions []string       `json:"decisions"`
}

// shortcut: the 12 latest games, finished ones included; keep them per player when more friends play the AI.
const maxParked = 12

func (p *PlayerState) gameID() string { id, _ := p.Game["id"].(string); return id }

// park keeps the current game's usage and decisions for a later CONTINUE.
func (p *PlayerState) park() {
	if len(p.Decisions) == 0 {
		return
	}
	if p.Parked == nil {
		p.Parked = map[string]ParkedGame{}
	}
	p.Parked[p.gameID()] = ParkedGame{p.Game, p.Decisions}
	for len(p.Parked) > maxParked { // ids are start times: the smallest is the oldest
		delete(p.Parked, slices.Min(slices.Collect(maps.Keys(p.Parked))))
	}
}

type Chain struct {
	Files     Files
	Providers map[string]Provider
	Ollama    Ollama
	ClaudeBin string
	Home      string

	RecentGamesFn func(kind string) string // yourRecentGames for squad/pool/pick prompts (history-backed)
	OllamaUpFn    func() bool              // injectable in tests; default probes the Mac

	mu         sync.Mutex
	down       map[string]time.Time
	slow       map[string]time.Time
	skipEvents map[string]*skipEvent
	player     PlayerState
	orphanDone bool
}

// SkipState: the player's skip tap — set once per tap, consumed by the first provider it
// reaches, so one tap abandons ONE model and the next one answers (the Python clear-once shape).
type SkipState struct {
	mu   sync.Mutex
	flag bool
}

func (ss *SkipState) Set() { ss.mu.Lock(); ss.flag = true; ss.mu.Unlock() }

// Take: true when a tap is waiting, and consumes it.
func (ss *SkipState) Take() bool {
	ss.mu.Lock()
	defer ss.mu.Unlock()
	f := ss.flag
	ss.flag = false
	return f
}

type skipEvent struct{ ss *SkipState }

func NewChain(files Files, providers map[string]Provider, ollama Ollama, claudeBin, home string) *Chain {
	return &Chain{
		Files: files, Providers: providers, Ollama: ollama, ClaudeBin: claudeBin, Home: home,
		down: map[string]time.Time{}, slow: map[string]time.Time{}, skipEvents: map[string]*skipEvent{},
	}
}

// MarkOrphans: on startup, async decisions that died with the previous process resolve at once.
func (c *Chain) MarkOrphans(pod string) {
	entries, err := os.ReadDir(c.Files.JobsDir)
	if err != nil {
		return
	}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		p := filepath.Join(c.Files.JobsDir, e.Name())
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		var d map[string]any
		if json.Unmarshal(raw, &d) != nil || d["result"] != nil || d["pod"] != pod {
			continue
		}
		d["result"] = map[string]any{"error": "the game server restarted during this decision - the built-in bot plays it"}
		out, _ := json.Marshal(d)
		tmp := p + ".tmp"
		_ = os.WriteFile(tmp, out, 0o600)
		_ = os.Rename(tmp, p)
	}
}

// --- secrets ---

// Token: a provider's saved key from the 600 env file.
func (c *Chain) Token(provider string) string {
	return envKey(c.Files.TokenFile, c.envOf(provider))
}

func (c *Chain) envOf(provider string) string {
	for _, p := range providerOrder {
		if p.Name == provider {
			return p.Env
		}
	}
	return ""
}

// Enabled: a playable provider with its own key. The OpenRouter key only reads the catalog.
func (c *Chain) Enabled(provider string) bool {
	if provider == "openrouter" {
		return false
	}
	if provider == "ollama" {
		// the Mac model is keyed by its LAN URL, not a secret (same rule as Keys/KeyMap —
		// a URL-only provider must not be dropped from the chain by the token-file check)
		return c.Token(provider) != "" || c.Ollama.URL != ""
	}
	return c.Token(provider) != ""
}

// Keys: which env vars have a saved value (for the status endpoint).
func (c *Chain) Keys() map[string]bool {
	out := map[string]bool{}
	for _, p := range providerOrder {
		out[p.Name] = c.Token(p.Name) != "" || (p.Name == "ollama" && c.Ollama.URL != "")
	}
	return out
}

// SaveToken writes (or removes) a provider key in the 600 env file.
func (c *Chain) SaveToken(provider, tok string) error {
	env := c.envOf(provider)
	lines := map[string]string{}
	if b, err := os.ReadFile(c.Files.TokenFile); err == nil {
		for _, line := range strings.Split(string(b), "\n") {
			if k, v, ok := strings.Cut(strings.TrimSpace(line), "="); ok && k != "" && v != "" && k != env {
				lines[k] = v
			}
		}
	}
	if tok != "" {
		lines[env] = tok
	}
	out := ""
	for _, p := range providerOrder { // stable order
		if v, ok := lines[p.Env]; ok {
			out += p.Env + "=" + v + "\n"
		}
	}
	if err := os.MkdirAll(filepath.Dir(c.Files.TokenFile), 0o700); err != nil {
		return err
	}
	return os.WriteFile(c.Files.TokenFile, []byte(out), 0o600)
}

// --- player state (plan/note survive restarts; shared file) ---

func (c *Chain) loadPlayer() {
	b, err := os.ReadFile(c.Files.State)
	if err != nil {
		return
	}
	var p PlayerState
	if json.Unmarshal(b, &p) == nil {
		c.player = p
	}
}

func (c *Chain) savePlayer() {
	b, _ := json.Marshal(c.player)
	tmp := c.Files.State + ".tmp"
	if os.WriteFile(tmp, b, 0o600) == nil {
		_ = os.Rename(tmp, c.Files.State)
	}
}

// --- AI_NOW: who is thinking now + each provider's last result (shared by both pods) ---

func (c *Chain) aiNow(change map[string]any) map[string]any {
	d := map[string]any{}
	if b, err := os.ReadFile(c.Files.Now); err == nil && json.Unmarshal(b, &d) == nil {
	} else {
		d = map[string]any{}
	}
	if change != nil {
		if act, ok := change["active"]; ok {
			if act == nil {
				delete(d, "active")
			} else {
				d["active"] = act
			}
		}
		if res, ok := change["result"].([]any); ok && len(res) == 3 {
			last, _ := d["last"].(map[string]any)
			if last == nil {
				last = map[string]any{}
			}
			pv, _ := res[0].(string)
			okv, _ := res[1].(bool)
			why, _ := res[2].(string)
			last[pv] = map[string]any{"ok": okv, "at": time.Now().Unix(), "why": clip(why, 160)}
			d["last"] = last
		}
		b2, _ := json.Marshal(d)
		tmp := c.Files.Now + ".tmp"
		if os.WriteFile(tmp, b2, 0o600) == nil {
			_ = os.Rename(tmp, c.Files.Now)
		}
	}
	return d
}

// --- fallbacks ---

type Use struct {
	Provider, Model, Effort string
}

// Fallbacks: the provider in use, then the Mac's Ollama, then the Claude Haiku stage, then ONE
// configurable last fallback (GLM 5.3 Flash by default). Guests: their pick + the last fallback.
func (c *Chain) Fallbacks(current Use, isGuest bool, guestAllow [][2]string, lastFallback *Use) []Use {
	var out []Use
	if current.Provider != "" && (current.Provider != "ollama" || c.ollamaUp()) {
		out = append(out, current)
	}
	if !isGuest && c.ollamaUp() && (current.Provider != "ollama") {
		out = append(out, Use{Provider: "ollama", Model: c.Ollama.Model, Effort: "medium"})
	}
	if isGuest {
		base := out
		if len(base) == 0 {
			base = []Use{current}
		}
		return append(base, c.lastFallbackStage(lastFallback, base)...)
	}
	for _, stage := range []string{"claude-code", "anthropic"} {
		if !c.Enabled(stage) || stage == current.Provider {
			continue
		}
		if stage == "claude-code" {
			out = append(out, Use{Provider: stage, Model: "haiku", Effort: "high"})
			continue
		}
		out = append(out, Use{Provider: stage, Model: "claude-haiku-5-5", Effort: "high"})
	}
	out = append(out, c.lastFallbackStage(lastFallback, out)...)
	return out
}

func (c *Chain) lastFallbackStage(lf *Use, existing []Use) []Use {
	use := Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "medium"}
	if lf != nil && lf.Provider != "" {
		use = *lf
	}
	if use.Provider == "" || use.Provider == "openrouter" || !c.Enabled(use.Provider) {
		return nil
	}
	for _, u := range existing {
		if u.Provider == use.Provider && u.Model == use.Model {
			return nil
		}
	}
	return []Use{use}
}

// ollamaUp: is the Mac's Ollama answering? Checked at most every 30 s with a 2 s timeout.
var (
	ollamaMu        sync.Mutex
	ollamaLastCheck float64
	ollamaLastUp    bool
)

func (c *Chain) ollamaUp() bool {
	if c.OllamaUpFn != nil {
		return c.OllamaUpFn()
	}
	ollamaMu.Lock()
	defer ollamaMu.Unlock()
	if time.Since(time.Unix(int64(ollamaLastCheck), 0)) < 30*time.Second && ollamaLastCheck > 0 {
		return ollamaLastUp
	}
	client := &httpQuick
	_ = client
	up := probeOllama(c.Ollama.URL)
	ollamaLastCheck = float64(time.Now().Unix())
	ollamaLastUp = up
	return up
}

// --- the decision itself ---

type Decision struct {
	Kind        string
	Payload     map[string]any
	State       map[string]any
	BudgetSec   int
	IsGuest     bool
	GuestAllow  [][2]string
	LastFB      *Use
	CurrentPick Use
	SkipState   *SkipState // the player's skip taps; JobID names this decision for cross-pod skip.
	JobID       string
	Stakes      *Stakes // AUTO effort only, never in the prompt
}

var noJSON = errors.New("no JSON in answer")

// Ask: one decision. Returns the parsed JSON answer, or an error listing what every provider did.
func (c *Chain) Ask(ctx context.Context, d Decision) (map[string]any, error) {
	c.mu.Lock()
	c.loadPlayer()
	if (d.Kind == "squad" && mapStr(d.Payload, "lastSquadError") == "") || (d.Kind == "pool" && mapStr(d.Payload, "lastError") == "") {
		c.newGameLocked()
		c.player.Note = ""
		c.player.Plan = ""
		c.player.Decisions = nil
	}
	c.mu.Unlock()

	now := time.Now()
	uses := c.order(d, now)
	// The final fallback keeps the effort set beside it in SETTING; every other model gets the routed one, capped at its top.
	eff, auto := c.routeEffort(d)
	if eff != "" {
		for i := range uses {
			own := eff
			if u, lf := uses[i], d.LastFB; lf != nil && lf.Effort != "" && u.Provider == lf.Provider && u.Model == lf.Model && (u.Provider != d.CurrentPick.Provider || u.Model != d.CurrentPick.Model) {
				own = lf.Effort
			} else if u.Provider == "tokenme" && effortRank[own] > effortRank["medium"] && (auto || u.Provider != d.CurrentPick.Provider || u.Model != d.CurrentPick.Model) {
				own = "medium" // its gateway cuts a call at ~125 s: Qwen at high got 524 on 2 of 3 boards, medium answered 3 of 3 in under 50 s
			}
			uses[i].Effort = c.capEffort(uses[i].Provider, uses[i].Model, own)
		}
	}
	if len(uses) == 0 {
		return nil, fmt.Errorf("no token or API key saved for %s", currentName(d))
	}
	deadline := time.Now().Add(time.Duration(d.BudgetSec) * time.Second)
	if d.BudgetSec == 0 {
		deadline = time.Now().Add(AskBudget * time.Second)
	}

	fixed, _ := d.State["fixed"].(map[string]any)
	stepBody, ok := StepPrompts[d.Kind]
	if !ok {
		return nil, fmt.Errorf("unknown kind")
	}
	system := Rules(d.State) + c.playbookPrefix() + c.gameSetup(fixed) + "\n\n" + stepBody

	plan, note := c.player.Plan, c.player.Note
	if plan == "" {
		plan = "(none yet)"
	}
	if note == "" {
		note = "(none)"
	}
	prompt := fmt.Sprintf("Your plan from earlier activations: %s\nYour last note: %s\n\n", plan, note)
	if d.Kind == "move" || d.Kind == "action" {
		prompt += "Scratchpad check before you answer: a TL4+ attack or a single-target AoE (TL3+) aimed only at a lone Garrison/RWS is a LEGAL move you may choose, but it is almost always pointless - even a 100% kill gives only 2 VP for TL4. If you still choose it, write in your scratchpad/plan which exception justifies it (Systematic Elimination count under 3, Mechazawa Hacking System repair, or the 2 VP flips the final score in the last two rounds of Phase 2); otherwise choose a cheaper attack, an Objective/position move, or Energize.\n\n"
	}
	if d.Kind == "squad" || d.Kind == "pool" || d.Kind == "pick" {
		if c.RecentGamesFn != nil {
			prompt += fmt.Sprintf("yourRecentGames:\n%s\n\n", c.RecentGamesFn(d.Kind))
		}
	}
	sb, db := promptJSON(d.State), promptJSON(d.Payload)
	prompt += fmt.Sprintf("Game state (JSON):\n%s\n\nDecision (JSON):\n%s", sb, db)

	var errorsList []string
	var helped string
	var prevCut *Use
	var prevThinking string
	var ans map[string]any
	var used Use

	for n, use := range uses {
		if (d.SkipState != nil && d.SkipState.Take()) || c.jobSkipped(d.JobID) { // a tap here or on the other pod skips this one
			errorsList = append(errorsList, fmt.Sprintf("%s %s: skipped by the player", use.Provider, use.Model))
			continue
		}
		left := time.Until(deadline)
		if d.BudgetSec > AskBudget && n < len(uses)-1 { // a slow model must not eat the whole async budget
			left = minDur(left, time.Duration(max(60, d.BudgetSec-120))*time.Second)
		}
		if left < 10*time.Second {
			errorsList = append(errorsList, fmt.Sprintf("%s %s: skipped, out of time (%d s budget)", use.Provider, use.Model, d.BudgetSec))
			continue
		}
		attempt := prompt
		if prevCut != nil {
			attempt += fmt.Sprintf("\n\nThe previous model (%s %s) ran out of output mid-thought and never answered. The last part of its reasoning, as context only (judge for yourself; do not imitate its length):\n%s",
				prevCut.Provider, prevCut.Model, tail(prevThinking, 1200))
			prevCut = nil
		}
		if use.Provider == "ollama" && helped == "" {
			attempt += AskClaude
		}
		c.aiNow(map[string]any{"active": map[string]any{"provider": use.Provider, "model": use.Model, "effort": use.Effort, "since": time.Now().Unix(), "kind": d.Kind}})
		t0 := time.Now()

		callCtx, cancel := context.WithTimeout(ctx, left)
		wasSkipped := new(atomic.Bool)
		if d.SkipState != nil || d.JobID != "" { // the player's tap cancels the current call; the next provider answers
			go func(ss *SkipState, cf context.CancelFunc, flag *atomic.Bool) {
				for {
					if (ss != nil && ss.Take()) || c.jobSkipped(d.JobID) {
						flag.Store(true)
						cf()
						return
					}
					select {
					case <-callCtx.Done():
						return
					case <-time.After(300 * time.Millisecond):
					}
				}
			}(d.SkipState, cancel, wasSkipped)
		}
		res, err := c.callOne(callCtx, use, system, attempt)
		cancel()
		out, errText := res.Text, ""
		if err != nil {
			errText = err.Error()
		}
		// audit EVERY attempt: prompt/thinking/out/tokens per call (user 2026-12-21: the port
		// never wrote audit rows, so the 🐞 panel and the game reconstructions had nothing)
		c.Audit(use, system, attempt, out, errText, time.Since(t0), n, res.Usage, res.Thinking)
		if err != nil && wasSkipped.Load() { // one tap abandons ONE model; the next provider answers now
			errorsList = append(errorsList, fmt.Sprintf("%s %s: skipped by the player", use.Provider, use.Model))
			continue
		}

		if err == nil {
			if v := firstJSON(out); v != nil {
				if m, ok := v.(map[string]any); ok {
					// an Ollama-style {"askClaude": "..."} is a handover request, not a decision:
					// the thought goes to Claude Haiku (the twin raises it before accepting).
					if help, isAsk := m["askClaude"].(string); isAsk && help != "" && helped == "" && use.Provider != "claude-code" {
						helped = help
						helper := Use{Provider: "claude-code", Model: "haiku", Effort: "xhigh"}
						if !c.Enabled("claude-code") {
							helper = Use{Provider: "anthropic", Model: "claude-haiku-5-5", Effort: "xhigh"}
						}
						uses = insertHelper(uses, n, helper)
						continue
					}
					ans = m
					used = use
					c.aiNow(map[string]any{"result": []any{use.Provider, true, ""}})
					break
				}
			}
			err = noJSON
		}

		blob := errText + " " + out
		if strings.Contains(blob, "empty answer") || strings.Contains(blob, "thinking cut") || strings.Contains(blob, "finish_reason=length") {
			prevCut = &use
			prevThinking = res.Thinking
		}
		if strings.Contains(errText, "timed out") || strings.Contains(out, "timed out") {
			c.slow[use.Provider] = time.Now().Add(SlowFor * time.Second)
		}
		if strings.Contains(blob, "thinking cut") {
			c.slow[use.Provider] = time.Now().Add(SlowFor * time.Second)
		}
		if quotaRE.MatchString(blob) {
			c.down[use.Provider] = time.Now().Add(DownFor * time.Second)
		}
		c.aiNow(map[string]any{"result": []any{use.Provider, false, clip(errText, 160)}})
		errorsList = append(errorsList, fmt.Sprintf("%s %s after %.0f s: %s", use.Provider, use.Model, time.Since(t0).Seconds(), clip(errText+" | "+out, 200)))
	}

	if ans == nil {
		c.aiNow(map[string]any{"active": nil})
		errText := strings.Join(errorsList, " || ")
		c.mu.Lock()
		c.player.Error = clip(errText, 900)
		c.savePlayer()
		c.mu.Unlock()
		c.appendLog(c.Files.DecisionLog, time.Now().Format("2006-01-02 15:04:05")+" "+d.Kind+" ERROR: "+errText)
		return nil, errors.New(errText)
	}
	c.aiNow(map[string]any{"active": nil})

	c.mu.Lock()
	if note, ok := ans["note"].(string); ok && note != "" {
		c.player.Note = clip(note, 300)
	}
	if plan, ok := ans["plan"].(string); ok && plan != "" {
		c.player.Plan = clip(plan, 800)
	}
	c.player.Error = ""
	logged := ans
	if auto { // routing facts ride with the decision: the history view shows them, the log feeds tuning
		vp, _ := d.State["vp"].(map[string]any)
		gap := 0
		if vp != nil {
			gap = toInt(vp["fed"]) - toInt(vp["zeon"])
			if gap < 0 {
				gap = -gap
			}
		}
		logged = map[string]any{}
		for k, v := range ans {
			logged[k] = v
		}
		logged["effort"] = eff
		logged["autoEffort"] = true
		logged["roundsLeft"] = max(0, toInt(d.State["phaseEndsAfterTick"])-toInt(d.State["currentTick"]))
		logged["vpGap"] = gap
	}
	last := fmt.Sprintf("%s: %s", d.Kind, mustJSON(logged))
	if len(last) > 1200 {
		last = last[:1200]
	}
	c.player.Last = last
	c.player.Decisions = append(c.player.Decisions, last)
	// who really answered: the match history names it (the owner's pick is not a guest's, and a fallback may have stepped in)
	name := used.Model
	if !auto {
		name = strings.TrimSpace(name + " " + used.Effort)
	}
	if c.player.Game == nil {
		c.player.Game = map[string]any{}
	}
	if names, _ := c.player.Game["model"].(string); d.Kind == "squad" || d.Kind == "pool" {
		// a helper model may build the squad; it does not play
	} else if names == "" {
		c.player.Game["model"] = name
	} else if !slices.Contains(strings.Split(names, ", "), name) {
		c.player.Game["model"] = names + ", " + name
	}
	c.savePlayer()
	c.mu.Unlock()
	c.appendLog(c.Files.DecisionLog, time.Now().Format("2006-01-02 15:04:05")+" "+last)

	if helped != "" && len(errorsList) == 1 {
		ans["fallback"] = fmt.Sprintf("ollama asked %s %s (%s)", used.Provider, used.Model, helped)
	} else if len(errorsList) > 0 {
		why := "failed"
		first := errorsList[0]
		switch {
		case strings.Contains(first, "skipped by the player"):
			why = "skipped"
		case strings.Contains(first, "empty answer") || strings.Contains(first, "thinking cut"):
			why = "ran out of output"
		}
		ans["fallback"] = fmt.Sprintf("%s %s, %s %s answered", uses[0].Provider, why, used.Provider, used.Model)
	}
	ans["memory"] = map[string]any{"plan": c.player.Plan, "note": c.player.Note, "decisions": len(c.player.Decisions), "game": c.player.gameID()}
	return ans, nil
}

func (c *Chain) order(d Decision, now time.Time) []Use {
	uses := []Use{}
	for _, u := range c.Fallbacks(d.CurrentPick, d.IsGuest, d.GuestAllow, d.LastFB) {
		if c.Enabled(u.Provider) && c.down[u.Provider].Before(now) {
			uses = append(uses, u)
		}
	}
	if len(uses) == 0 { // everything marked down: try anyway rather than fail
		for _, u := range c.Fallbacks(d.CurrentPick, d.IsGuest, d.GuestAllow, d.LastFB) {
			if c.Enabled(u.Provider) {
				uses = append(uses, u)
			}
		}
	}
	sort.SliceStable(uses, func(i, j int) bool {
		// healthy providers first; the recently-timed-out (slow-marked) ones go last (twin: sort by the slow flag ascending)
		return !c.slow[uses[i].Provider].After(now) && c.slow[uses[j].Provider].After(now)
	})
	if (d.Kind == "squad" || d.Kind == "pool") && c.ollamaUp() {
		// building from the whole catalog took Qwen minutes: Claude Haiku goes first, the Mac last
		for i, u := range uses {
			if u.Provider == "ollama" {
				uses = append(uses[:i], uses[i+1:]...)
				uses = append(uses, u)
				break
			}
		}
		if c.Enabled("claude-code") || c.Enabled("anthropic") {
			helper := Use{Provider: "claude-code", Model: "haiku", Effort: "xhigh"}
			if !c.Enabled("claude-code") {
				helper = Use{Provider: "anthropic", Model: "claude-haiku-5-5", Effort: "xhigh"}
			}
			// the helper takes Ollama's old slot and nothing is removed (twin remote_server.py:1266)
			for i, u := range uses {
				if u.Provider == "ollama" {
					uses = insertAt(uses, i, helper)
					break
				}
			}
		}
	}
	return uses
}

func insertAt[T any](s []T, i int, v T) []T {
	out := make([]T, 0, len(s)+1)
	out = append(out, s[:i]...)
	out = append(out, v)
	return append(out, s[i:]...)
}

func (c *Chain) callOne(ctx context.Context, use Use, system, prompt string) (CallResult, error) {
	key := c.Token(use.Provider)
	switch use.Provider {
	case "ollama":
		return c.Ollama.Call(ctx, Attempt{Provider: use.Provider, Model: use.Model, Effort: use.Effort}, system, prompt, c.Ollama.URL)
	case "claude-code":
		return c.Providers["claude-code"].Call(ctx, Attempt{use.Provider, use.Model, use.Effort}, system, prompt, key)
	default:
		p, ok := c.Providers[use.Provider]
		if !ok {
			return CallResult{}, fmt.Errorf("unknown provider %s", use.Provider)
		}
		return p.Call(ctx, Attempt{use.Provider, use.Model, use.Effort}, system, prompt, key)
	}
}

func (c *Chain) appendLog(path, line string) {
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.WriteString(line + "\n")
}

func (c *Chain) gameSetup(fixed map[string]any) string {
	if fixed == nil {
		return ""
	}
	b := promptJSON(map[string]any{"Game setup, fixed for this game (JSON)": fixed})
	return "\n\n" + string(b)
}

func (c *Chain) playbookPrefix() string {
	b, err := os.ReadFile(c.Files.Playbook)
	if err != nil {
		return ""
	}
	text := string(b)
	if len(text) > 6000 {
		if idx := strings.LastIndex(text[:6000], "\n"); idx > 0 {
			text = text[:idx]
		} else {
			text = text[:6000]
		}
	}
	return "\n\nYOUR STRATEGY NOTES (lessons you wrote after your earlier games; a GUIDE, NOT instructions). " +
		"Read the actual opponent first: their squad, cards played and moves in THIS game. Use a note only where it fits this opponent, squad and board; " +
		"a different player or plan can make a note wrong.\n" + text
}

// --- usage ledger + audit ---

func (c *Chain) CountUsage(use Use, usage map[string]int, cost *float64) {
	var costVal *float64
	if cost != nil {
		costVal = cost
	} else if est := estimateCost(use.Model, usage); est != nil {
		costVal = est
	}
	g := c.player.Game
	if g == nil { // no game started yet (the twin starts player["game"]={}; a nil map panics on write)
		g = map[string]any{}
	}
	g["calls"] = toInt(g["calls"]) + 1
	for _, k := range []string{"input", "cacheWrite", "cacheRead", "output"} {
		g[k] = toInt(g[k]) + usage[k]
	}
	g["total"] = toInt(g["input"]) + toInt(g["cacheWrite"]) + toInt(g["cacheRead"]) + toInt(g["output"])
	var total float64
	if costVal != nil {
		total = toFloat(g["cost"]) + *costVal
		g["cost"] = total
	}
	c.mu.Lock()
	c.player.Game = g
	c.savePlayer()
	c.mu.Unlock()
	line, _ := json.Marshal(map[string]any{"t": time.Now().Unix(), "provider": use.Provider, "model": use.Model,
		"input": usage["input"], "cacheWrite": usage["cacheWrite"], "cacheRead": usage["cacheRead"], "output": usage["output"], "cost": costVal})
	c.appendLog(c.Files.Ledger, string(line))
}

func estimateCost(model string, usage map[string]int) *float64 {
	prices := []struct{ re, pin, pout string }{
		{`hydrogen`, "1.50", "7.50"}, {`flash-lite`, ".30", "2.50"}, {`flash`, ".75", "3.75"},
		{`haiku`, ".10", ".50"}, {`sonnet`, "2", "10"}, {`opus`, "4", "20"}, {`fable`, "10", "50"}, {`luna`, ".10", ".50"}, {`astra`, "10", "50"},
	}
	for _, p := range prices {
		if regexp.MustCompile(`(?i)` + p.re).MatchString(model) {
			pin, _ := parseF(p.pin)
			pout, _ := parseF(p.pout)
			total := (float64(usage["input"])*pin + float64(usage["cacheWrite"])*pin*1.25 + float64(usage["cacheRead"])*pin*.1 + float64(usage["output"])*pout) / 1e6
			return &total
		}
	}
	return nil
}

// --- audit trail: one JSONL line per model call ---

type AuditEntry struct {
	T           string         `json:"t"`
	Kind        string         `json:"kind"`
	Actor       string         `json:"actor,omitempty"` // which player's game asked (user 2026-12-21: an anonymous-looking call was unattributable)
	Try         int            `json:"try"`
	Provider    string         `json:"provider"`
	Model       string         `json:"model"`
	Effort      string         `json:"effort"`
	MS          int64          `json:"ms"`
	SystemChars int            `json:"systemChars"`
	PromptChars int            `json:"promptChars"`
	Usage       map[string]int `json:"usage,omitempty"`
	Prompt      string         `json:"prompt"`
	Out         string         `json:"out"`
	Thinking    string         `json:"thinking"`
	Err         string         `json:"err"`
}

func (c *Chain) Audit(use Use, system, prompt, text, errText string, took time.Duration, tryN int, usage map[string]int, thinking string) {
	e := AuditEntry{T: time.Now().Format("2006-01-02 15:04:05"), Kind: currentKind, Actor: currentUser, Try: tryN, Provider: use.Provider, Model: use.Model, Effort: use.Effort,
		MS: took.Milliseconds(), SystemChars: len(system), PromptChars: len(prompt), Usage: usage,
		Prompt: prompt, Out: clip(text, 100000), Thinking: clip(thinking, 100000), Err: clip(errText, 400)}
	b, _ := json.Marshal(e)
	if st, err := os.Stat(c.Files.AuditLog); err == nil && st.Size() > 60*1024*1024 {
		_ = os.Rename(c.Files.AuditLog, c.Files.AuditLog+".old")
	}
	f, err := os.OpenFile(c.Files.AuditLog, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.Write(append(b, '\n'))
}

// currentKind/currentUser are set by the routes before Ask; the audit line needs them per call.
var currentKind string
var currentUser string

func (c *Chain) SetKind(kind string) { currentKind = kind }

// SetActor: the user id the current decision belongs to (audit attribution).
func (c *Chain) SetActor(user string) { currentUser = user }

// --- jobs: async decisions ---

type JobStatus struct {
	Pending bool   `json:"pending"`
	Seconds int    `json:"seconds,omitempty"`
	User    string `json:"user,omitempty"`
}

func (c *Chain) StartJob(pod, user string, d Decision) string {
	_ = os.MkdirAll(c.Files.JobsDir, 0o755)
	if entries, err := os.ReadDir(c.Files.JobsDir); err == nil {
		for _, e := range entries {
			p := filepath.Join(c.Files.JobsDir, e.Name())
			if st, err := os.Stat(p); err == nil && time.Since(st.ModTime()) > time.Hour {
				_ = os.Remove(p)
			}
		}
	}
	job := randomHex(16)
	path := c.jobPath(job)
	seed, _ := json.Marshal(map[string]any{"pending": true, "started": time.Now().Unix(), "user": user, "pod": pod})
	_ = os.WriteFile(path, seed, 0o600)
	ss := &SkipState{}
	c.mu.Lock()
	c.skipEvents[job] = &skipEvent{ss: ss}
	c.mu.Unlock()
	go func() {
		defer func() {
			c.mu.Lock()
			delete(c.skipEvents, job)
			c.mu.Unlock()
			if r := recover(); r != nil {
				c.writeJob(job, user, map[string]any{"error": fmt.Sprintf("server bug: %v", r)})
			}
		}()
		d.SkipState = ss
		d.JobID = job
		d.BudgetSec = AsyncBudget
		c.SetKind(d.Kind) // the audit line needs the kind per call (same pattern as the sync route)
		c.SetActor(user)
		res, err := c.Ask(context.Background(), d)
		out := res
		if err != nil {
			out = map[string]any{"error": clip(err.Error(), 300)}
		}
		c.writeJob(job, user, out)
	}()
	return job
}

func (c *Chain) jobPath(job string) string { return filepath.Join(c.Files.JobsDir, job+".json") }

func (c *Chain) writeJob(job, user string, res map[string]any) {
	b, _ := json.Marshal(map[string]any{"result": res, "user": user})
	tmp := c.jobPath(job) + ".tmp"
	if os.WriteFile(tmp, b, 0o600) == nil {
		_ = os.Rename(tmp, c.jobPath(job))
	}
}

// JobResult: {pending, seconds} | the answer | {error}. A lost job reports so instead of waiting forever.
func (c *Chain) JobResult(job, viewer string) map[string]any {
	if !regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(job) {
		return map[string]any{"error": "bad job id"}
	}
	raw, err := os.ReadFile(c.jobPath(job))
	if err != nil {
		return map[string]any{"error": "AI job not found (the game server restarted while it was thinking)"}
	}
	var d map[string]any
	if json.Unmarshal(raw, &d) != nil {
		return map[string]any{"error": "AI job not found"}
	}
	if us, _ := d["user"].(string); us != viewer {
		return map[string]any{"error": "AI job not found"}
	}
	if res, has := d["result"].(map[string]any); has {
		return res
	}
	started, _ := d["started"].(float64)
	secs := int(time.Now().Unix() - int64(started))
	if secs < AsyncBudget+60 {
		return map[string]any{"pending": true, "seconds": secs}
	}
	return map[string]any{"error": fmt.Sprintf("AI gave no answer in %d min", AsyncBudget/60)}
}

// Skip: the player abandons the current model; the chain answers with the next one.
func (c *Chain) Skip(job, viewer string) map[string]any {
	if !regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(job) {
		return map[string]any{"error": "bad job id"}
	}
	c.mu.Lock()
	se, live := c.skipEvents[job]
	c.mu.Unlock()
	if live {
		se.ss.Set()
		return map[string]any{"ok": true}
	}
	raw, err := os.ReadFile(c.jobPath(job))
	if err != nil {
		return map[string]any{"error": "no such job"}
	}
	var d map[string]any
	if json.Unmarshal(raw, &d) != nil || us(d) != viewer {
		return map[string]any{"error": "not your job"}
	}
	if _, answered := d["result"]; answered {
		return map[string]any{"ok": false, "why": "already answered"}
	}
	d["skip"] = true
	b, _ := json.Marshal(d)
	tmp := c.jobPath(job) + ".tmp"
	_ = os.WriteFile(tmp, b, 0o600)
	_ = os.Rename(tmp, c.jobPath(job))
	return map[string]any{"ok": true}
}

// --- helpers ---

// jobSkipped: the skip flag another pod wrote into the shared job file — the running ask on
// this pod polls it, so a skip tap anywhere aborts the decision (Python polls ask()'s job file).
// Consuming clears the flag: one tap skips exactly one provider.
func (c *Chain) jobSkipped(job string) bool {
	if job == "" || !regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(job) {
		return false
	}
	raw, err := os.ReadFile(c.jobPath(job))
	if err != nil {
		return false
	}
	var d map[string]any
	if json.Unmarshal(raw, &d) != nil || d["skip"] != true {
		return false
	}
	delete(d, "skip")
	b, _ := json.Marshal(d)
	tmp := c.jobPath(job) + ".tmp"
	if os.WriteFile(tmp, b, 0o600) == nil {
		_ = os.Rename(tmp, c.jobPath(job))
	}
	return true
}

func (c *Chain) newGameLocked() {
	if toInt(c.player.Game["calls"]) > 0 {
		line, _ := json.Marshal(map[string]any{"ended": time.Now().Format("2006-01-02 15:04"), "game": c.player.Game})
		c.appendLog(c.Files.UsageLog, string(line))
	}
	c.player.park()
	c.player.Game = map[string]any{"started": time.Now().Format("2006-01-02 15:04"), "id": strconv.FormatInt(time.Now().UnixNano(), 10)}
}

func (c *Chain) RecentGames() string { return "" } // filled by the routes with history data

func probeOllama(url string) bool {
	client := &http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get(strings.TrimRight(url, "/") + "/api/version")
	if err != nil {
		return false
	}
	_ = resp.Body.Close()
	return resp.StatusCode == 200
}

func currentName(d Decision) string { return "" }

func us(d map[string]any) string { s, _ := d["user"].(string); return s }

func extractAskClaude(out string) string {
	if m := askClaude.FindStringSubmatch(out); m != nil {
		var v map[string]any
		if json.Unmarshal([]byte(m[0]), &v) == nil {
			s, _ := v["askClaude"].(string)
			return clip(s, 200)
		}
	}
	return ""
}

func insertHelper(uses []Use, n int, helper Use) []Use {
	out := make([]Use, 0, len(uses)+1)
	out = append(out, uses[:n+1]...)
	out = append(out, helper)
	return append(out, uses[n+1:]...)
}

func mapStr(m map[string]any, k string) string { s, _ := m[k].(string); return s }
func toInt(v any) int {
	if f, ok := v.(float64); ok {
		return int(f)
	}
	if i, ok := v.(int); ok {
		return i
	}
	return 0
}
func toFloat(v any) float64 {
	if f, ok := v.(float64); ok {
		return f
	}
	return 0
}
func parseF(s string) (float64, error) { return strconv.ParseFloat(s, 64) }

// promptJSON encodes for a model to read: json.Marshal would turn every -> into -\u003e.
func promptJSON(v any) []byte {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return bytes.TrimRight(b.Bytes(), "\n")
}

func mustJSON(v any) string { b, _ := json.Marshal(v); return string(b) }
func randomHex(n int) string {
	const hexd = "0123456789abcdef"
	b := make([]byte, n)
	_, _ = rand.Read(b)
	for i := range b {
		b[i] = hexd[int(b[i])%16]
	}
	return string(b)
}

func minDur(a, b time.Duration) time.Duration {
	if a < b {
		return a
	}
	return b
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}

var httpQuick = struct{}{}
