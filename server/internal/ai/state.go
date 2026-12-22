package ai

// state.go: the settings/persistence surface the routes need — picks, guest policy, last
// fallback, player state accessors, status helpers. Storage is delegated to a Settings
// interface so the chain stays transport-agnostic.

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// SettingsStore: backed by ga-player.json (owner picks) and the prefs table (guest picks).
type SettingsStore interface {
	// owner-wide pick
	GetSettings() Use
	SaveSettings(u Use)
	LastFallbackGet() *Use
	LastFallbackSet(u *Use)
	// guest policy
	GuestDefaultGet() Use
	GuestDefaultSet(u Use)
	GuestAllowGet() [][2]string
	GuestAllowSet(pairs [][2]string)
	GuestPickGet(pid string) *Use
	GuestPickSet(pid string, u Use)
	// effort routing (user 2026-12-20: nobody picks effort by hand — the chain routes per turn)
	GuestAutoEffortGet() bool
	GuestAutoEffortSet(on bool)
}

func (u Use) MarshalJSON() ([]byte, error) {
	if u.Effort == "" {
		return json.Marshal(map[string]string{"provider": u.Provider, "model": u.Model})
	}
	return json.Marshal(map[string]string{"provider": u.Provider, "model": u.Model, "effort": u.Effort})
}

var modelShape = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$`)
var keyShape = regexp.MustCompile(`^[A-Za-z0-9_.\-]{20,400}$`)
var tooWeakRE = regexp.MustCompile(`(?i)lite|nano`)

func ValidModelID(m string) bool  { return modelShape.MatchString(m) }
func TooWeak(m string) bool       { return tooWeakRE.MatchString(m) }
func ValidKeyShape(k string) bool { return keyShape.MatchString(k) }

func IsDecisionKind(k string) bool {
	_, ok := StepPrompts[k]
	return ok && k != "review" || k == "review"
}

// decisionKinds for the ask route: everything in StepPrompts except review (review has its own route).
func IsAskable(k string) bool {
	_, ok := StepPrompts[k]
	return ok && k != "review"
}

// ValidateModel: an id the provider accepts, not too weak for this game.
func (c *Chain) ValidateModel(provider, model string) error {
	if !ValidModelID(model) {
		return errors.New("unknown model")
	}
	if TooWeak(model) {
		return errors.New("model too weak for this game: pick a Flash or larger model")
	}
	if provider == "claude-code" && !mapHas([]string{"haiku", "sonnet", "opus"}, model) {
		return errors.New("unknown model")
	}
	return nil
}

func mapHas(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

var settingsStore SettingsStore

func (c *Chain) UseSettings(s SettingsStore) { settingsStore = s }

func settings() SettingsStore { return settingsStore }

// --- effort routing (user 2026-12-20: nobody picks effort by hand — the chain routes per turn) ---

// effortRank: one scale for every provider's vocabulary, so "high" means the same thing everywhere.
var effortRank = map[string]int{"none": 0, "minimal": 1, "low": 2, "medium": 3, "high": 4, "xhigh": 5, "max": 6}

// capEffort: the model's highest supported effort at or below the routed level. AUTO speaks the
// three internal levels; a model that lacks one gets its closest below, never a jump to the
// lowest the way ResolveEffort handles an explicit pick.
func (c *Chain) capEffort(provider, model, level string) string {
	want, ok := effortRank[level]
	if !ok {
		return c.ResolveEffort(provider, model, level)
	}
	best, bestRank := "", -1
	for _, e := range c.EffortsFor(provider, model) {
		if r, ok := effortRank[e]; ok && r <= want && r > bestRank {
			best, bestRank = e, r
		}
	}
	if best == "" {
		return c.ResolveEffort(provider, model, level)
	}
	return best
}

// autoEffort: route the reasoning effort per turn from the state the game already sends.
// The final stretch of the game gets max; otherwise the game's own ranked plan scores decide —
// a runaway best plan is obvious (low), a near tie needs deep thought (max), in between is the
// default. The ratios are relative to the top score (scale-free) and tunable via env; the
// clear/close-gap rules use the setScores harness the page builds (claudeMoveOptions).
func (c *Chain) autoEffort(d Decision) string {
	endgame := 2
	if v, err := strconv.Atoi(os.Getenv("GA_AUTO_ENDGAME_TICKS")); err == nil && v >= 0 {
		endgame = v
	}
	tick, endAt := toInt(d.State["currentTick"]), toInt(d.State["phaseEndsAfterTick"])
	if endAt >= 20 && tick > 0 && endAt-tick <= endgame { // the last ticks of phase 2 only: a phase break is not the endgame
		return "max"
	}
	if scores := numberSlice(d.State["setScores"]); len(scores) >= 2 && scores[0] > 0 {
		clearRatio, closeRatio := 0.5, 0.1
		if f, err := strconv.ParseFloat(os.Getenv("GA_AUTO_CLEAR_RATIO"), 64); err == nil && f > 0 {
			clearRatio = f
		}
		if f, err := strconv.ParseFloat(os.Getenv("GA_AUTO_CLOSE_RATIO"), 64); err == nil && f >= 0 {
			closeRatio = f
		}
		gap := scores[0] - scores[1]
		if float64(gap) >= clearRatio*scores[0] {
			return "low"
		}
		if float64(gap) <= closeRatio*scores[0] {
			return "max"
		}
	}
	return "high"
}

// numberSlice: a ranked number list as float64s — from JSON it arrives as []any; Go callers
// may pass []float64 directly. Tolerates missing/non-numeric entries.
func numberSlice(v any) []float64 {
	switch arr := v.(type) {
	case []any:
		out := make([]float64, 0, len(arr))
		for _, x := range arr {
			if f, ok := x.(float64); ok {
				out = append(out, f)
			}
		}
		return out
	case []float64:
		return arr
	}
	return nil
}

// routeEffort: the effort for this ask. An explicitly requested one wins (API compat); the
// owner is always auto; guests follow the owner's switch (SETTING).
func (c *Chain) routeEffort(d Decision) (eff string, auto bool) {
	eff = d.CurrentPick.Effort
	if eff != "" {
		return eff, false
	}
	if d.IsGuest && !c.GuestAutoEffort() {
		return settings().GuestDefaultGet().Effort, false
	}
	return c.autoEffort(d), true
}

// CurrentPick: what the owner last picked.
func (c *Chain) CurrentPick() Use { return settings().GetSettings() }

// DefaultPick: what status shows before the owner ever picked — Python (remote_server.py:133):
// the first provider with a key and its default model, else claude-code/sonnet.
func (c *Chain) DefaultPick() Use {
	for _, p := range providerOrder {
		if c.Token(p.Name) != "" {
			return Use{Provider: p.Name, Model: p.DefaultModel}
		}
	}
	return Use{Provider: "claude-code", Model: "sonnet"}
}
func (c *Chain) SaveSettings(provider, model, effort string) {
	settings().SaveSettings(Use{Provider: provider, Model: model, Effort: effort})
}
func (c *Chain) GuestDefault() map[string]any { return useToMap(settings().GuestDefaultGet()) }
func (c *Chain) SaveGuestDefault(provider, model string) {
	u := Use{Provider: provider, Model: model, Effort: c.ResolveEffort(provider, model, "")}
	if provider == "claude-code" && u.Effort == "" {
		u.Effort = "low"
	}
	settings().GuestDefaultSet(u)
}

// GuestAllowEntry: one allowed guest model, standard object shape.
type GuestAllowEntry struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
}

// GuestAllow: [{provider, model}] — standard JSON for the page.
func (c *Chain) GuestAllow() []GuestAllowEntry {
	pairs := settings().GuestAllowGet()
	out := make([]GuestAllowEntry, 0, len(pairs))
	for _, p := range pairs {
		out = append(out, GuestAllowEntry{Provider: p[0], Model: p[1]})
	}
	return out
}
func (c *Chain) GuestAllowPairs() [][2]string { return settings().GuestAllowGet() }
func (c *Chain) SaveGuestAllow(pairs [][2]string) {
	settings().GuestAllowSet(pairs)
}
func (c *Chain) GuestPick(pid string) Use {
	if u := settings().GuestPickGet(pid); u != nil {
		return *u
	}
	return settings().GuestDefaultGet()
}

// GuestAutoEffort: the owner's switch — guests get the auto-routed reasoning effort too.
func (c *Chain) GuestAutoEffort() bool       { return settings().GuestAutoEffortGet() }
func (c *Chain) SaveGuestAutoEffort(on bool) { settings().GuestAutoEffortSet(on) }
func (c *Chain) SetGuestPick(pid, provider, model, effort string) {
	settings().GuestPickSet(pid, Use{Provider: provider, Model: model, Effort: effort})
}
func (c *Chain) GuestAllowed(provider, model string) bool {
	for _, p := range settings().GuestAllowGet() {
		if p[0] == provider && p[1] == model {
			return true
		}
	}
	return false
}
func (c *Chain) LastFallback() map[string]any {
	if u := settings().LastFallbackGet(); u != nil {
		return useToMap(*u)
	}
	return nil
}
func (c *Chain) LastFallbackUse() *Use { return settings().LastFallbackGet() }
func (c *Chain) SaveLastFallback(provider, model, effort string) {
	if provider == "" {
		settings().LastFallbackSet(nil)
		return
	}
	settings().LastFallbackSet(&Use{Provider: provider, Model: model, Effort: c.ResolveEffort(provider, model, effort)})
}
func (c *Chain) LastFallbackForRoutes() *Use { return c.LastFallbackUse() }

func useToMap(u Use) map[string]any {
	m := map[string]any{"provider": u.Provider, "model": u.Model}
	if u.Effort != "" {
		m["effort"] = u.Effort
	}
	return m
}

// EffortsFor: what each provider/model accepts.
func (c *Chain) EffortsFor(provider, model string) []string {
	switch provider {
	case "claude-code":
		return []string{"low", "medium", "high", "xhigh", "max"}
	case "anthropic":
		return []string{"low", "medium", "high", "xhigh", "max"}
	case "openai":
		return []string{"none", "minimal", "low", "medium", "high", "xhigh"}
	case "gemini":
		return []string{"minimal", "low", "medium", "high"}
	case "ollama":
		return []string{"medium", "none"}
	case "openrouter", "openrouter-play", "deepinfra":
		// their models run reasoning through xhigh (the catalog's efforts per model say the same)
		return []string{"low", "medium", "high", "xhigh"}
	}
	return []string{"low", "medium", "high"}
}

// ResolveEffort: the requested effort if the model accepts it, else its lowest.
func (c *Chain) ResolveEffort(provider, model, requested string) string {
	efforts := c.EffortsFor(provider, model)
	if provider == "claude-code" {
		if has(efforts, requested) {
			return requested
		}
		return "low"
	}
	if len(efforts) == 0 {
		return ""
	}
	if has(efforts, requested) {
		return requested
	}
	return efforts[0]
}

// --- player state accessors ---

func (c *Chain) LastLine() string  { c.mu.Lock(); defer c.mu.Unlock(); return c.player.Last }
func (c *Chain) LastError() string { c.mu.Lock(); defer c.mu.Unlock(); return c.player.Error }
func (c *Chain) Note() string      { c.mu.Lock(); defer c.mu.Unlock(); return c.player.Note }
func (c *Chain) Plan() string      { c.mu.Lock(); defer c.mu.Unlock(); return c.player.Plan }
func (c *Chain) GameUsage() map[string]any {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.player.Game
}

// Snapshot: the per-game facts saved with a finished match record — Python writes the CURRENT
// pick as "<model> <effort>" (remote_server.py:1801), the decisions list and the usage totals.
func (c *Chain) Snapshot() map[string]any {
	cur := settings().GetSettings()
	return map[string]any{
		"model":     strings.TrimSpace(cur.Model + " " + cur.Effort),
		"decisions": c.player.Decisions,
		"usage":     c.player.Game,
	}
}

// NewGame: a squad request starts a game — log the last game's totals and reset.
func (c *Chain) NewGame() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.loadPlayer()
	if toInt(c.player.Game["calls"]) > 0 {
		line, _ := json.Marshal(map[string]any{"ended": time.Now().Format("2006-01-02 15:04"), "game": c.player.Game})
		c.appendLog(c.Files.UsageLog, string(line))
	}
	c.player.Game = map[string]any{"started": time.Now().Format("2006-01-02 15:04")}
	c.player.Note = ""
	c.player.Decisions = nil
	c.savePlayer()
}

// RestoreMemory: a resumed game or a training undo puts back the AI's plan and note.
func (c *Chain) RestoreMemory(plan, note string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.loadPlayer()
	c.player.Plan = clip(plan, 800)
	c.player.Note = clip(note, 300)
	c.savePlayer()
}

// Review: after a finished game, rewrite the strategy notes (runs in a thread in the routes).
// Every game teaches the playbook: training, guest and reconstructed games use the same path.
// data["decisions"] (optional) carries the game's own decisions for historical backfills.
func (c *Chain) Review(data map[string]any) {
	current := ""
	if b, err := os.ReadFile(c.Files.Playbook); err == nil {
		current = string(b)
	} else {
		current = "(empty: this is the first game)"
	}
	res, _ := json.Marshal(data["result"])
	log := data["log"]
	logb, _ := json.Marshal(log)
	dec := c.player.Decisions
	if raw, ok := data["decisions"]; ok {
		switch list := raw.(type) {
		case []any:
			dec = make([]string, 0, len(list))
			for _, v := range list {
				if s, ok := v.(string); ok {
					dec = append(dec, s)
				} else if b, err := json.Marshal(v); err == nil {
					dec = append(dec, string(b))
				}
			}
		case []string:
			dec = append([]string(nil), list...)
		}
	}
	decb, _ := json.Marshal(dec)
	prompt := "Current notes:\n" + current + "\n\nResult (JSON):\n" + string(res) + "\n\nFull game log, oldest first:\n" + clip(string(logb), 60000) +
		"\n\nAI decisions with reasons:\n" + clip(string(decb), 30000)
	var out string
	var used Use
	for _, use := range c.Fallbacks(c.CurrentPick(), false, nil, c.LastFallbackUse()) {
		if c.Token(use.Provider) == "" {
			continue
		}
		res, err := c.callOne(context2(600*time.Second), use, StepPrompts["review"], prompt)
		out = res.Text
		if err == nil && len(strings.TrimSpace(out)) > 200 && strings.Contains(out, "#") {
			used = use
			break
		}
		out = ""
	}
	now := time.Now().Format("2006-01-02 15:04:05")
	if out == "" {
		c.mu.Lock()
		c.player.Error = "review failed"
		c.player.Last = "review failed"
		c.savePlayer()
		c.mu.Unlock()
		c.appendLog(c.Files.DecisionLog, now+" review FAILED")
		return
	}
	if len(out) > 6000 {
		if idx := strings.LastIndex(out[:6000], "\n"); idx > 0 {
			out = out[:idx]
		} else {
			out = out[:6000]
		}
	}
	if current != "" && !strings.HasPrefix(current, "(empty") {
		_ = os.WriteFile(c.Files.Playbook+".prev", []byte(current), 0o600)
	}
	_ = os.WriteFile(c.Files.Playbook, []byte(out), 0o600)
	line := now + " review: notes updated by " + used.Provider + " " + used.Model + " (" + strconv.Itoa(len(out)) + " chars)"
	c.mu.Lock()
	c.player.Error = ""
	c.player.Last = "review: notes updated"
	c.savePlayer()
	c.mu.Unlock()
	c.appendLog(c.Files.DecisionLog, line)
}

func context2(d time.Duration) context.Context {
	ctx, cancel := context.WithTimeout(context.Background(), d)
	_ = cancel
	return ctx
}

// ChainStatus: the escalation chain with a dot state per provider, for the in-game strip.
func (c *Chain) ChainStatus() ([]map[string]any, map[string]any) {
	now := time.Now()
	cur := settings().GetSettings()
	uses := []map[string]any{}
	add := func(u Use, down bool) {
		last := c.providerLast(u.Provider)
		state := "ok"
		why := ""
		if down {
			state, why = "down", "asleep"
		} else if !c.down[u.Provider].IsZero() && c.down[u.Provider].After(now) {
			state, why = "down", "quota/limit"
		} else if !c.slow[u.Provider].IsZero() && c.slow[u.Provider].After(now) {
			state, why = "slow", ""
		} else if lm, ok := last.(map[string]any); ok {
			if okv, _ := lm["ok"].(bool); !okv {
				if at, _ := lm["at"].(float64); now.Unix()-int64(at) < SlowFor {
					state, why = "failed", toString(lm["why"])
				}
			}
		}
		active := c.activeNow(u.Provider)
		uses = append(uses, map[string]any{"provider": u.Provider, "model": u.Model, "state": state, "why": why, "active": active})
	}
	add(cur, cur.Provider == "ollama" && !c.ollamaUp())
	if !curIsOllama(cur) && c.ollamaUp() {
		add(Use{Provider: "ollama", Model: c.Ollama.Model}, false)
	} else if !curIsOllama(cur) {
		add(Use{Provider: "ollama", Model: c.Ollama.Model}, true)
	}
	var thinking map[string]any
	if act := c.nowActive(); act != nil {
		thinking = map[string]any{"provider": act["provider"], "model": act["model"], "seconds": int(time.Now().Unix() - toInt64(act["since"]))}
	}
	return uses, thinking
}

func curIsOllama(u Use) bool { return u.Provider == "ollama" }

func (c *Chain) providerLast(provider string) any {
	d := c.aiNow(nil)
	last, _ := d["last"].(map[string]any)
	return last[provider]
}

func (c *Chain) nowActive() map[string]any {
	d := c.aiNow(nil)
	act, _ := d["active"].(map[string]any)
	if act == nil {
		return nil
	}
	since, _ := act["since"].(float64)
	if time.Now().Unix()-int64(since) > AsyncBudget+60 {
		return nil
	}
	return act
}

func (c *Chain) activeNow(provider string) bool {
	act := c.nowActive()
	if act == nil {
		return false
	}
	p, _ := act["provider"].(string)
	return p == provider
}

func toInt64(v any) int64 {
	if f, ok := v.(float64); ok {
		return int64(f)
	}
	return 0
}

// KeyMap: env var -> whether a key exists (the catalog needs the actual keys).
func (c *Chain) KeyMap() map[string]string {
	out := map[string]string{}
	for _, p := range providerOrder {
		if tok := c.Token(p.Name); tok != "" {
			out[p.Env] = tok
		}
	}
	if c.Ollama.URL != "" {
		out["OLLAMA_URL"] = c.Ollama.URL
	}
	return out
}

// UsageSummary: {provider: {today, month, all}} from the ledger.
func (c *Chain) UsageSummary() map[string]map[string]any {
	b, err := os.ReadFile(c.Files.Ledger)
	out := map[string]map[string]any{}
	if err != nil {
		return out
	}
	today := time.Now().Format("2006-01-02")
	month := time.Now().Format("2006-01")
	for _, line := range strings.Split(string(b), "\n") {
		var r struct {
			T        int64              `json:"t"`
			Provider string             `json:"provider"`
			Input    int                `json:"input"`
			CacheW   int                `json:"cacheWrite"`
			CacheR   int                `json:"cacheRead"`
			Output   int                `json:"output"`
			Cost     *float64           `json:"cost"`
			Extra    map[string]float64 `json:"-"`
		}
		if json.Unmarshal([]byte(line), &r) != nil {
			continue
		}
		day := time.Unix(r.T, 0).Format("2006-01-02")
		for span, hit := range map[string]bool{"today": day == today, "month": strings.HasPrefix(day, month), "all": true} {
			if !hit {
				continue
			}
			b, _ := out[r.Provider][span].(map[string]any)
			if b == nil {
				b = map[string]any{"calls": 0, "tokens": 0, "cost": 0.0}
			}
			b["calls"] = toInt(b["calls"]) + 1
			b["tokens"] = toInt(b["tokens"]) + r.Input + r.CacheW + r.CacheR + r.Output
			if r.Cost != nil {
				b["cost"] = toFloat(b["cost"]) + *r.Cost
			}
			if out[r.Provider] == nil {
				out[r.Provider] = map[string]any{}
			}
			out[r.Provider][span] = b
		}
	}
	return out
}

// LastFallback pointer for Ask.
func (c *Chain) LF() *Use { return settings().LastFallbackGet() }

// sortNames: deterministic small helper.
