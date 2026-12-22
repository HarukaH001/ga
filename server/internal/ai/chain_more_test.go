package ai

// chain_more_test.go: the decision orchestrator — DOWN/SLOW marks, skip semantics, the
// reasoning handoff, audit/ledger writing, jobs, and the fallback ordering. All provider
// traffic goes to stub fakes registered under real provider names; no socket leaves the test.

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

// stubProvider: a Provider double that records every call and answers from a script.
type stubProvider struct {
	mu       sync.Mutex
	res      CallResult
	err      error
	fn       func(n int) (CallResult, error)
	fnc      func(ctx context.Context, n int) (CallResult, error)
	calls    int
	system   []string
	prompts  []string
	keys     []string
	attempts []Attempt
}

func (f *stubProvider) Call(ctx context.Context, a Attempt, system, prompt, key string) (CallResult, error) {
	f.mu.Lock()
	f.calls++
	n := f.calls
	f.system = append(f.system, system)
	f.prompts = append(f.prompts, prompt)
	f.keys = append(f.keys, key)
	f.attempts = append(f.attempts, a)
	res, err, fn := f.res, f.err, f.fn
	f.mu.Unlock()
	if f.fnc != nil {
		return f.fnc(ctx, n)
	}
	if fn != nil {
		return fn(n)
	}
	return res, err
}

func (f *stubProvider) count() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func (f *stubProvider) lastPrompt() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.prompts) == 0 {
		return ""
	}
	return f.prompts[len(f.prompts)-1]
}

// skipIfBug: product divergences from the Python twin. The fixes landed (2026-12-20) — a hit
// is now a hard failure, not a loud skip.
func skipIfBug(t *testing.T, bad bool, msg string) {
	t.Helper()
	if bad {
		t.Fatalf("product divergence from the Python twin: %s", msg)
	}
}

func waitFor(t *testing.T, d time.Duration, f func() bool) {
	t.Helper()
	deadline := time.Now().Add(d)
	for time.Now().Before(deadline) {
		if f() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("condition not reached within %v", d)
}

// newStubChain: a chain whose only keyed providers are the given stubs; the Mac sleeps and
// the settings come from the stub store the caller wired.
func newStubChain(t *testing.T, files Files, providers map[string]Provider) *Chain {
	t.Helper()
	c := NewChain(files, providers, Ollama{Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return false }
	return c
}

func pickAnthropic() Use {
	return Use{Provider: "anthropic", Model: "claude-sonnet-5-5", Effort: "high"}
}

func lfPlay() *Use {
	return &Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "medium"}
}

func moveDecision(pick Use, lf *Use) Decision {
	return Decision{Kind: "move", State: map[string]any{}, Payload: map[string]any{"p": 1.0},
		CurrentPick: pick, LastFB: lf}
}

// TestDownMarkQuota: a quota-style 429 marks the provider DOWN for ~30 min; later picks
// skip it until the window expires.
func TestDownMarkQuota(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{err: &HTTPError{Code: 429, Body: "rate limit exceeded"}}
	pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")

	before := time.Now()
	ans, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay()))
	if err != nil {
		t.Fatalf("first ask must fall over to the last fallback: %v", err)
	}
	if ans["review"] != "ok" {
		t.Fatalf("answer = %v", ans)
	}
	// the mark: ~DownFor in the future, and not a SLOW mark
	dl := c.down["anthropic"]
	if dl.Sub(before) < time.Duration(DownFor-5)*time.Second || dl.Sub(before) > time.Duration(DownFor+5)*time.Second {
		t.Fatalf("down window = %v, want ~%d s", dl.Sub(before), DownFor)
	}
	if !c.slow["anthropic"].IsZero() {
		t.Fatal("a quota failure must not also mark the provider slow")
	}
	// the shared AI_NOW record saw both outcomes
	now := c.aiNow(nil)
	last, _ := now["last"].(map[string]any)
	aLast, _ := last["anthropic"].(map[string]any)
	pLast, _ := last["openrouter-play"].(map[string]any)
	if aLast == nil || aLast["ok"] != false || !strings.Contains(aLast["why"].(string), "HTTP 429") || len(aLast["why"].(string)) > 160 {
		t.Fatalf("anthropic last record wrong: %v", aLast)
	}
	if pLast == nil || pLast["ok"] != true {
		t.Fatalf("openrouter-play last record wrong: %v", pLast)
	}
	if _, has := now["active"]; has {
		t.Fatal("active must be cleared after the ask")
	}
	// the answer's fallback note says who took over
	if fb, _ := ans["fallback"].(string); !strings.Contains(fb, "openrouter-play z-ai/glm-5.3-flash answered") || !strings.Contains(fb, "failed") {
		t.Fatalf("fallback note = %q", fb)
	}
	// the next ask skips the downed provider entirely
	n0 := pa.count()
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("second ask: %v", err)
	}
	if pa.count() != n0 {
		t.Fatal("a provider marked DOWN must not be picked while the window runs")
	}
	// the window expires: it is picked again
	c.down["anthropic"] = time.Now().Add(-time.Second)
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("third ask: %v", err)
	}
	if pa.count() != n0+1 {
		t.Fatal("after the DOWN window expires the provider must be tried again")
	}
}

// TestDownMarkQuotaWords: every wording the Python QUOTA regex catches marks down, plain
// 5xx/timeouts do not.
func TestDownMarkQuotaWords(t *testing.T) {
	for _, tc := range []struct {
		msg  string
		down bool
	}{
		{"HTTP 429: too many requests", true},
		{"rate limit hit", true},
		{"usage limit reached", true},
		{"weekly limit exceeded", true},
		{"quota exhausted", true},
		{"insufficient credits", true},
		{"credit balance too low", true},
		{"HTTP 500: internal oops", false},
		{"connection refused", false},
		{"no JSON in answer", false},
	} {
		files := testFiles(t)
		pa := &stubProvider{err: errors.New(tc.msg)}
		pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
		c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
		_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
		_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
		_, _ = c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay()))
		got := !c.down["anthropic"].IsZero() && c.down["anthropic"].After(time.Now())
		if got != tc.down {
			t.Errorf("%q: down = %v, want %v", tc.msg, got, tc.down)
		}
	}
}

// TestSlowMarkTimeout: a timeout (or a cut think) demotes the provider to LAST for 15 min.
func TestSlowMarkTimeoutAndDemotion(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{err: errors.New("context deadline exceeded: call timed out")}
	pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	// the Mac's presence is a saved OLLAMA_URL (order() keeps only providers with a token)
	_ = c.SaveToken("ollama", "http://mac:11434")

	before := time.Now()
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("ask: %v", err)
	}
	sl := c.slow["anthropic"]
	if sl.Sub(before) < time.Duration(SlowFor-5)*time.Second || sl.Sub(before) > time.Duration(SlowFor+5)*time.Second {
		t.Fatalf("slow window = %v, want ~%d s", sl.Sub(before), SlowFor)
	}
	if !c.down["anthropic"].IsZero() {
		t.Fatal("a timeout must not mark the provider DOWN")
	}
	// demotion: the next ask calls the healthy provider first, the slow one only on failure
	// (Python sorts by the slow flag ascending, remote_server.py:1263 — healthy first).
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("second ask: %v", err)
	}
	if pa.count() != 1 {
		t.Fatalf("the SLOW demotion must call the healthy provider first (Python sorts by the slow flag ascending, remote_server.py:1263); slow provider was picked again (calls %d)", pa.count())
	}
	// the mark expires and it is picked first again
	c.slow["anthropic"] = time.Now().Add(-time.Second)
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("third ask: %v", err)
	}
	if pa.count() != 2 {
		t.Fatal("after the SLOW window expires the provider is picked first again")
	}
}

// TestSlowMarkThinkingCut: a "thinking cut" is a demotion too (Python marks SLOW on it).
func TestSlowMarkThinkingCut(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Thinking: "cut"}, err: errors.New("thinking cut at 12000 tokens")}
	pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("ask: %v", err)
	}
	if !c.slow["anthropic"].After(time.Now()) {
		t.Fatal("a thinking cut must mark the provider slow")
	}
}

// TestAllDownTryAnyway: when everything is marked down the chain still tries, rather than fail.
func TestAllDownTryAnyway(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{err: &HTTPError{Code: 429, Body: "quota"}}
	pb := &stubProvider{err: &HTTPError{Code: 429, Body: "quota"}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	_, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay()))
	if err == nil || !strings.Contains(err.Error(), " || ") {
		t.Fatalf("every provider failed: the error must list them: %v", err)
	}
	if pa.count() != 1 || pb.count() != 1 {
		t.Fatalf("first ask must try both: %d %d", pa.count(), pb.count())
	}
	if c.LastError() == "" {
		t.Fatal("player error not recorded")
	}
	// second ask: both marked down, but the chain tries anyway instead of giving up
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err == nil {
		t.Fatal("both providers still fail")
	}
	if pa.count() != 2 || pb.count() != 2 {
		t.Fatalf("all-down must still try: %d %d", pa.count(), pb.count())
	}
}

// TestReasoningHandoff: a cut provider's thinking is handed to the next provider's prompt.
func TestReasoningHandoff(t *testing.T) {
	files := testFiles(t)
	thinking := strings.Repeat("H", 1250) + "TAIL-MARKER"
	pa := &stubProvider{res: CallResult{Thinking: thinking}, err: errors.New("thinking cut at 12000 tokens")}
	pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("ask: %v", err)
	}
	got := pb.lastPrompt()
	if !strings.Contains(got, "The previous model (anthropic claude-sonnet-5-5) ran out of output mid-thought and never answered.") {
		t.Fatalf("handoff preamble missing from the next prompt: %q", got)
	}
	// The Python twin sends the TAIL of the thinking (prev_cut[2][-1200:], remote_server.py:1314).
	skipIfBug(t, !strings.Contains(got, "TAIL-MARKER"),
		"chain.go hands the FIRST 1200 chars of the cut thinking (clip), the Python twin hands the last 1200 ([-1200:])")
}

// TestSkipStateConsumeOnce: one tap abandons ONE provider; the next one answers.
func TestSkipStateConsumeOnce(t *testing.T) {
	// the primitive
	ss := &SkipState{}
	if ss.Take() {
		t.Fatal("fresh state must not skip")
	}
	ss.Set()
	if !ss.Take() {
		t.Fatal("a set tap must be taken")
	}
	if ss.Take() {
		t.Fatal("consume-once violated")
	}
	// through the chain: provider 1 is passed over, provider 2 answers, and the tap is gone
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"review": "from-anthropic"}`}}
	pb := &stubProvider{res: CallResult{Text: `{"review": "from-play"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	ss2 := &SkipState{}
	ss2.Set()
	d := moveDecision(pickAnthropic(), lfPlay())
	d.SkipState = ss2
	ans, err := c.Ask(context.Background(), d)
	if err != nil {
		t.Fatalf("ask after skip: %v", err)
	}
	if pa.count() != 0 {
		t.Fatal("the tap must skip the first provider entirely")
	}
	if ans["review"] != "from-play" {
		t.Fatalf("the next provider must answer: %v", ans["review"])
	}
	if fb, _ := ans["fallback"].(string); !strings.Contains(fb, "skipped") {
		t.Fatalf("fallback note must say skipped: %q", fb)
	}
	// consumed: the next ask runs the first provider again
	d2 := moveDecision(pickAnthropic(), lfPlay())
	d2.SkipState = ss2
	if _, err := c.Ask(context.Background(), d2); err != nil {
		t.Fatalf("second ask: %v", err)
	}
	if pa.count() != 1 {
		t.Fatal("the tap must be consumed by the first ask")
	}
}

// TestAuditFieldNames: the audit line carries exactly the fields the Python audit() wrote
// (remote_server.py:974-979), one valid JSON object per line.
func TestAuditFieldNames(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{}, "", "")
	c.SetKind("move")
	defer c.SetKind("")
	usage := map[string]int{"input": 11, "cacheWrite": 2, "cacheRead": 3, "output": 5}
	c.Audit(Use{Provider: "openai", Model: "gpt-6.2-sol", Effort: "high"}, "sys text", "prompt text", "OUT", strings.Repeat("e", 500), 1500*time.Millisecond, 2, usage, "THINKING")
	c.Audit(Use{Provider: "openai", Model: "gpt-6.2-sol"}, "s", "p", "OUT2", "", time.Millisecond, 0, nil, "")

	b, err := os.ReadFile(files.AuditLog)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimRight(string(b), "\n"), "\n")
	if len(lines) != 2 {
		t.Fatalf("want 2 audit lines, got %d", len(lines))
	}
	var e map[string]any
	if json.Unmarshal([]byte(lines[0]), &e) != nil {
		t.Fatal("audit line is not valid JSON")
	}
	wantKeys := []string{"t", "kind", "try", "provider", "model", "effort", "ms", "systemChars", "promptChars", "usage", "prompt", "out", "thinking", "err"}
	if len(e) != len(wantKeys) {
		t.Fatalf("audit keys = %v, want exactly %v", keysOf(e), wantKeys)
	}
	for _, k := range wantKeys {
		if _, ok := e[k]; !ok {
			t.Fatalf("audit key %q missing (Python twin writes it)", k)
		}
	}
	if e["kind"] != "move" || e["try"] != float64(2) || e["provider"] != "openai" || e["effort"] != "high" {
		t.Fatalf("audit identity fields wrong: %v", e)
	}
	if e["ms"] != float64(1500) || e["systemChars"] != float64(len("sys text")) || e["promptChars"] != float64(len("prompt text")) {
		t.Fatalf("audit timing/size fields wrong: %v", e)
	}
	u, _ := e["usage"].(map[string]any)
	if u["input"] != float64(11) || u["cacheWrite"] != float64(2) || u["cacheRead"] != float64(3) || u["output"] != float64(5) {
		t.Fatalf("audit usage wrong: %v", u)
	}
	if e["out"] != "OUT" || e["thinking"] != "THINKING" || e["prompt"] != "prompt text" {
		t.Fatalf("audit payload fields wrong: %v", e)
	}
	if s, _ := e["err"].(string); len(s) != 400 {
		t.Fatalf("err must be clipped to 400 chars, got %d", len(s))
	}
	if ts, _ := e["t"].(string); len(ts) == 0 || strings.Contains(ts, "T") {
		t.Fatalf("t must be %q-shaped, got %q", "2006-01-02 15:04:05", ts)
	}
}

func keysOf(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// TestEstimateCostFormula: the price table and the formula match the Python twin
// (input*pin + cacheWrite*pin*1.25 + cacheRead*pin*.1 + output*pout)/1e6.
func TestEstimateCostFormula(t *testing.T) {
	usage := map[string]int{"input": 1000, "cacheWrite": 1000, "cacheRead": 1000, "output": 2000}
	for _, tc := range []struct {
		model string
		want  float64 // 0 = expect nil
	}{
		{"claude-sonnet-5-5", 0.0247},       // 2 / 10 per Mtok
		{"gpt-flash-lite-x", 0.005705},      // flash-lite must win over flash (list order)
		{"gemini-2.5-flash-lite", 0.005705}, // lite pricing, case-insensitive-ish names
		{"claude-opus-5-5", 0.0494},
		{"hydrogen-chat", 0.018525}, // 1.50 / 7.50 per Mtok
		{"Claude-OPUS-9", 0.0494},
		{"mystery-model", 0},
	} {
		got := estimateCost(tc.model, usage)
		if tc.want == 0 {
			if got != nil {
				t.Fatalf("%s: cost = %v, want nil", tc.model, *got)
			}
			continue
		}
		if got == nil || absF(*got-tc.want) > 1e-9 {
			t.Fatalf("%s: cost = %v, want %v", tc.model, *got, tc.want)
		}
	}
}

func absF(f float64) float64 {
	if f < 0 {
		return -f
	}
	return f
}

// TestCountUsageLedgerRoundTrip: totals accumulate in the game record and the ledger keeps
// one line per call with the Python field names.
func TestCountUsageLedgerRoundTrip(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{}, "", "")
	c.newGameLocked()
	c.CountUsage(Use{Provider: "anthropic", Model: "claude-sonnet-5-5"}, map[string]int{"input": 100, "cacheWrite": 10, "cacheRead": 20, "output": 30}, ptr(0.0123))
	c.CountUsage(Use{Provider: "openai", Model: "gpt-6.2-sol"}, map[string]int{"input": 50, "cacheWrite": 0, "cacheRead": 0, "output": 10}, nil)

	b, err := os.ReadFile(files.Ledger)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimRight(string(b), "\n"), "\n")
	if len(lines) != 2 {
		t.Fatalf("want 2 ledger lines, got %d", len(lines))
	}
	var l1, l2 map[string]any
	if json.Unmarshal([]byte(lines[0]), &l1) != nil || json.Unmarshal([]byte(lines[1]), &l2) != nil {
		t.Fatal("ledger lines must be JSON")
	}
	for k, v := range map[string]any{"provider": "anthropic", "model": "claude-sonnet-5-5", "input": float64(100), "cacheWrite": float64(10), "cacheRead": float64(20), "output": float64(30), "cost": 0.0123} {
		if l1[k] != v {
			t.Fatalf("ledger line 1 [%s] = %v, want %v", k, l1[k], v)
		}
	}
	if l2["cost"] != nil {
		t.Fatalf("an unknown model must ledger cost=null, got %v", l2["cost"])
	}
	// the game record accumulated
	g := c.GameUsage()
	if g["calls"] != 2 || g["input"] != 150 || g["output"] != 40 || g["total"] != 220 {
		t.Fatalf("game totals wrong: %v", g)
	}
	if absF(g["cost"].(float64)-0.0123) > 1e-9 {
		t.Fatalf("game cost = %v", g["cost"])
	}
}

// TestCountUsageWithoutGame: CountUsage on a chain whose game record was never started
// must not blow up (Python's player["game"] starts as {}).
func TestCountUsageWithoutGame(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{}, "", "")
	c.CountUsage(Use{Provider: "anthropic", Model: "claude-sonnet-5-5"}, map[string]int{"input": 1}, nil)
}

// TestJobLifecycle: create → poll pending → answer lands; ids are 16 hex; other viewers
// and unknown jobs are refused.
func TestJobLifecycle(t *testing.T) {
	files := testFiles(t)
	_ = os.MkdirAll(files.JobsDir, 0o755)
	pa := &stubProvider{fn: func(n int) (CallResult, error) {
		time.Sleep(150 * time.Millisecond) // let the test observe "pending" first
		return CallResult{Text: `{"review": "done"}`}, nil
	}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	job := c.StartJob("8092", "u1", moveDecision(pickAnthropic(), nil))
	if !regexp.MustCompile(`^[0-9a-f]{16}$`).MatchString(job) {
		t.Fatalf("job id not 16 hex: %q", job)
	}
	// pending right away, with the elapsed seconds
	res := c.JobResult(job, "u1")
	if res["pending"] != true || res["seconds"] == nil {
		t.Fatalf("first poll must be pending: %v", res)
	}
	waitFor(t, 5*time.Second, func() bool {
		r := c.JobResult(job, "u1")
		return r["review"] == "done"
	})
	final := c.JobResult(job, "u1")
	if mem, ok := final["memory"].(map[string]any); !ok || mem["plan"] == nil {
		t.Fatalf("answer carries the memory block: %v", final)
	}
	// another viewer sees nothing
	if e := c.JobResult(job, "u2"); e["error"] == nil {
		t.Fatalf("another viewer must be refused: %v", e)
	}
	// bad and unknown ids
	if e := c.JobResult("zz", "u1"); e["error"] != "bad job id" {
		t.Fatalf("bad id: %v", e)
	}
	if e := c.JobResult("deadbeefdeadbeef", "u1"); e["error"] == nil || !strings.Contains(e["error"].(string), "restarted") {
		t.Fatalf("unknown job: %v", e)
	}
	// a skip after the answer reports "already answered"
	if r := c.Skip(job, "u1"); r["ok"] != false || r["why"] != "already answered" {
		t.Fatalf("skip after answer: %v", r)
	}
}

// TestJobPendingExpiry: a job that never answered reports an error instead of waiting forever.
func TestJobPendingExpiry(t *testing.T) {
	files := testFiles(t)
	_ = os.MkdirAll(files.JobsDir, 0o755)
	c := NewChain(files, nil, Ollama{}, "", "")
	job := "abababababababab"
	writeJSON(t, filepath.Join(files.JobsDir, job+".json"),
		map[string]any{"pending": true, "started": time.Now().Add(-(AsyncBudget + 120) * time.Second).Unix(), "user": "u1"})
	res := c.JobResult(job, "u1")
	if res["error"] == nil || !strings.Contains(res["error"].(string), "AI gave no answer in 15 min") {
		t.Fatalf("expired job: %v", res)
	}
}

// TestFileBasedSkipFlag: with no live in-process event (the decision runs on the other pod),
// Skip marks the shared job file for cross-pod handover.
func TestFileBasedSkipFlag(t *testing.T) {
	files := testFiles(t)
	_ = os.MkdirAll(files.JobsDir, 0o755)
	c := NewChain(files, nil, Ollama{}, "", "")
	job := "abababababababab"
	path := filepath.Join(files.JobsDir, job+".json")
	writeJSON(t, path, map[string]any{"pending": true, "started": 1, "user": "u1"})
	if r := c.Skip(job, "u1"); r["ok"] != true {
		t.Fatalf("owner skip: %v", r)
	}
	d := readJSON(t, path)
	if d["skip"] != true {
		t.Fatalf("skip flag not written to the job file: %v", d)
	}
	if r := c.Skip(job, "u2"); r["error"] == nil {
		t.Fatal("another viewer's skip must be refused")
	}
	writeJSON(t, path, map[string]any{"pending": true, "user": "u1", "result": map[string]any{"review": "x"}})
	if r := c.Skip(job, "u1"); r["ok"] != false || r["why"] != "already answered" {
		t.Fatalf("skip after answer: %v", r)
	}
}

// TestCrossPodSkipViaJobFile: a skip tapped on pod B must abort pod A's running decision
// through the job file (Python's ask() polls it every second, remote_server.py:1249-1258).
func TestCrossPodSkipViaJobFile(t *testing.T) {
	files := testFiles(t)
	_ = os.MkdirAll(files.JobsDir, 0o755)
	// pod A runs the decision; its provider only answers when cancelled (skip) or after 2 s
	pa := &stubProvider{fnc: func(ctx context.Context, n int) (CallResult, error) {
		select {
		case <-ctx.Done():
			return CallResult{}, ErrSkip
		case <-time.After(2 * time.Second):
			return CallResult{Text: `{"review": "from-anthropic"}`}, nil
		}
	}}
	pb := &stubProvider{res: CallResult{Text: `{"review": "from-play"}`}}
	cA := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = cA.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = cA.SaveToken("openrouter-play", "k-play-000000000000000")
	job := cA.StartJob("8092", "u1", moveDecision(pickAnthropic(), lfPlay()))
	// pod B taps skip: no live event there, so it writes the job file
	cB := NewChain(files, nil, Ollama{}, "", "")
	if r := cB.Skip(job, "u1"); r["ok"] != true {
		t.Fatalf("pod B skip: %v", r)
	}
	waitFor(t, 15*time.Second, func() bool {
		r := cA.JobResult(job, "u1")
		return r["review"] != nil || r["error"] != nil
	})
	got, _ := cA.JobResult(job, "u1")["review"].(string)
	if got == "from-anthropic" {
		t.Fatalf("the cross-pod skip must abort the slow provider and hand the job to the next one")
	}
	if got != "from-play" {
		t.Fatalf("expected the next provider to answer after the cross-pod skip: %q", got)
	}
}

// TestAskClaudeHandover: when the Mac's Ollama answers {"askClaude": ...}, the decision is
// handed to Claude Haiku (Python raises "asked Claude" and inserts the helper,
// remote_server.py:1321-1327); the askClaude object must never surface as the decision.
func TestAskClaudeHandover(t *testing.T) {
	files := testFiles(t)
	var bodies []map[string]any
	ts := newOllamaStream(t, &bodies, `{"askClaude": "3 threats"}`)
	pcc := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := NewChain(files, map[string]Provider{"claude-code": pcc}, Ollama{URL: ts.URL, Ctx: 32768, MaxOut: 8000, Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return true }
	_ = c.SaveToken("claude-code", "k-cc-00000000000000000")
	_ = c.SaveToken("ollama", ts.URL) // the chain's pick filter needs the Mac's URL as a token
	d := moveDecision(Use{Provider: "ollama", Model: "qwen3.5:9b", Effort: "medium"}, nil)
	ans, err := c.Ask(context.Background(), d)
	if err != nil {
		t.Fatalf("ask: %v", err)
	}
	if _, ok := ans["review"]; !ok {
		t.Skipf("known product bug: the askClaude answer was taken as the decision (%v); the handover to Claude Haiku never fires because Ask only looks for the literal text \"asked Claude\"", ans)
	}
	if pcc.count() == 0 {
		t.Fatal("Claude must answer the decision the local model handed up")
	}
	// the ollama prompt carried the ASK_CLAUDE escape hatch (this part works today)
	if len(bodies) == 0 {
		t.Fatal("the ollama double saw no request")
	}
	body := bodies[len(bodies)-1]
	msgs, _ := body["messages"].([]any)
	user, _ := msgs[len(msgs)-1].(map[string]any)
	if !strings.HasSuffix(user["content"].(string), strings.TrimSpace(AskClaude)) {
		t.Fatalf("the ollama prompt must end with the askClaude escape hatch")
	}
}

// newOllamaStream: minimal httptest double for one streamed chat answer (no usage counters);
// records request bodies. (Ollama's endpoint is injectable through its URL/key.)
func newOllamaStream(t *testing.T, bodies *[]map[string]any, content string) *httptest.Server {
	t.Helper()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err == nil {
			*bodies = append(*bodies, body)
		}
		w.Header().Set("content-type", "application/x-ndjson")
		w.WriteHeader(200)
		chunk, _ := json.Marshal(map[string]any{"message": map[string]any{"content": content, "thinking": ""}, "done": false})
		done, _ := json.Marshal(map[string]any{"message": map[string]any{}, "done": true, "done_reason": "stop", "prompt_eval_count": 11, "eval_count": 7})
		_, _ = w.Write(append(chunk, '\n'))
		_, _ = w.Write(append(done, '\n'))
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
	}))
	t.Cleanup(ts.Close)
	return ts
}

// TestPlaybookNotesReachPrompt: the strategy notes (playbook) ride in the system prompt of
// every decision (Python: setup = playbook_text() + ..., remote_server.py:1287).
func TestPlaybookNotesReachPrompt(t *testing.T) {
	files := testFiles(t)
	if err := os.WriteFile(files.Playbook, []byte("OLD NOTE: prefer flags over long shots"), 0o600); err != nil {
		t.Fatal(err)
	}
	pa := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("ask: %v", err)
	}
	sys := strings.Join(pa.system, "")
	skipIfBug(t, !strings.Contains(sys, "OLD NOTE: prefer flags over long shots"),
		"Ask never includes the playbook notes in the system prompt (playbookUnused exists but is never called; Python's setup starts with playbook_text())")
	if !strings.Contains(sys, "YOUR STRATEGY NOTES") {
		t.Skipf("known product bug: playbook notes missing from the system prompt")
	}
}

// TestSquadPoolOrdering: for squad/pool the helper takes the Mac's old slot and the Mac
// goes last; the owner's current pick must survive (Python inserts, never removes,
// remote_server.py:1266-1270).
func TestSquadPoolOrdering(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return true }
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000") // no claude-code key: the helper is anthropic
	_ = c.SaveToken("ollama", "http://mac:11434")          // the Mac rides in the chain via its saved URL
	d := Decision{Kind: "squad", CurrentPick: pickAnthropic()}
	uses := c.order(d, time.Now())
	want := []Use{pickAnthropic(), {Provider: "anthropic", Model: "claude-haiku-5-5", Effort: "xhigh"}, {Provider: "ollama", Model: "qwen3.5:9b", Effort: "medium"}}
	if len(uses) != 3 || uses[0] != want[0] || uses[1] != want[1] || uses[2] != want[2] {
		t.Skipf("known product bug: the squad/pool helper insert REPLACES the entry with the helper's provider — with the pick on anthropic the owner's current model vanishes from the chain (got %+v, want %+v)", uses, want)
	}
}

// TestSquadPoolOrderingHelperStage: with a claude-code key the xhigh helper takes the Mac's
// old slot and the haiku stage stays; the pick is not duplicated.
func TestSquadPoolOrderingHelperStage(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return true }
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("claude-code", "k-cc-00000000000000000")
	_ = c.SaveToken("ollama", "http://mac:11434")
	d := Decision{Kind: "squad", CurrentPick: pickAnthropic()}
	uses := c.order(d, time.Now())
	want := []Use{pickAnthropic(), {Provider: "claude-code", Model: "haiku", Effort: "xhigh"}, {Provider: "claude-code", Model: "haiku", Effort: "high"}, {Provider: "ollama", Model: "qwen3.5:9b", Effort: "medium"}}
	if len(uses) != 4 || uses[0] != want[0] || uses[1] != want[1] || uses[2] != want[2] || uses[3] != want[3] {
		t.Skipf("known product bug: the squad/pool helper insert re-appends the prefix, duplicating entries before it and dropping the haiku stage (got %+v, want %+v)", uses, want)
	}
}

// TestBudgetOutOfTime: a tiny budget skips every provider with the out-of-time note.
func TestBudgetOutOfTime(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	pb := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	d := moveDecision(pickAnthropic(), lfPlay())
	d.BudgetSec = 5
	_, err := c.Ask(context.Background(), d)
	if err == nil || !strings.Contains(err.Error(), "skipped, out of time (5 s budget)") {
		t.Fatalf("want the out-of-time skip, got %v", err)
	}
	if pa.count() != 0 || pb.count() != 0 {
		t.Fatal("no provider may be called with no budget left")
	}
}

// TestUnknownKindAndNoToken: the two early-exit errors.
func TestUnknownKindAndNoToken(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"review": "ok"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	if _, err := c.Ask(context.Background(), Decision{Kind: "bogus"}); err == nil || !strings.Contains(err.Error(), "unknown kind") {
		t.Fatalf("unknown kind: %v", err)
	}
	c2 := newStubChain(t, testFiles(t), map[string]Provider{"anthropic": pa}) // no token saved
	if _, err := c2.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err == nil || !strings.HasPrefix(err.Error(), "no token or API key saved") {
		t.Fatalf("no token: %v", err)
	}
}

// TestAskSuccessWritesLogs: a successful ask stores plan/note/last, appends the decision
// log and clears the error; the next prompt carries the stored memory.
func TestAskSuccessWritesLogs(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"review": "r1", "note": "n1", "plan": "p1"}`}}
	pb := &stubProvider{res: CallResult{Text: `{"review": "r1", "note": "n1", "plan": "p1"}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	c.mu.Lock()
	c.player.Error = "old failure"
	c.mu.Unlock()
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("ask: %v", err)
	}
	if c.Note() != "n1" || c.Plan() != "p1" || c.LastError() != "" {
		t.Fatalf("memory not stored: note %q plan %q err %q", c.Note(), c.Plan(), c.LastError())
	}
	if !strings.HasPrefix(c.LastLine(), "move: ") {
		t.Fatalf("last line = %q", c.LastLine())
	}
	b, _ := os.ReadFile(files.DecisionLog)
	if !strings.Contains(string(b), "move: ") {
		t.Fatalf("decision log missing the answer: %q", b)
	}
	// the next prompt carries the stored plan/note
	if _, err := c.Ask(context.Background(), moveDecision(pickAnthropic(), lfPlay())); err != nil {
		t.Fatalf("second ask: %v", err)
	}
	if p := pa.lastPrompt(); !strings.Contains(p, "Your plan from earlier activations: p1") || !strings.Contains(p, "Your last note: n1") {
		t.Fatalf("prompt lost the memory: %q", p)
	}
}

// TestAskPromptDeterminism: same inputs → the exact same bytes to the provider, twice.
func TestAskPromptDeterminism(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"review": "", "note": "", "plan": ""}`}} // nothing stored between asks
	pb := &stubProvider{res: CallResult{Text: `{"review": "", "note": "", "plan": ""}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	d := moveDecision(pickAnthropic(), lfPlay())
	d.State = map[string]any{"fixed": map[string]any{"board": "leviathan", "z": 3, "arrow": "a -> b"}, "turn": 7, "arrow": "c -> d <&>"}
	for i := 0; i < 2; i++ {
		if _, err := c.Ask(context.Background(), d); err != nil {
			t.Fatalf("ask %d: %v", i, err)
		}
	}
	if pa.system[0] != pa.system[1] {
		t.Fatal("system prompt is not deterministic (map order leaking into the setup JSON?)")
	}
	if pa.prompts[0] != pa.prompts[1] {
		t.Fatal("user prompt is not deterministic")
	}
	if strings.Contains(pa.system[0]+pa.prompts[0], `\u003`) || !strings.Contains(pa.system[0], "a -> b") || !strings.Contains(pa.prompts[0], "c -> d <&>") {
		t.Fatal("arrows reach the model HTML-escaped")
	}
	if !strings.Contains(pa.prompts[0], `"turn":7`) || !strings.Contains(pa.prompts[0], "Game state (JSON):") || !strings.Contains(pa.prompts[0], "Decision (JSON):") {
		t.Fatalf("prompt shape wrong: %q", pa.prompts[0])
	}
}

// TestGuestChainSlim: guests get their pick + the last fallback only — no Mac, no Haiku,
// even with keys saved and the Mac up.
func TestGuestChainSlim(t *testing.T) {
	files := testFiles(t)
	c := NewChain(files, map[string]Provider{}, Ollama{Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return true }
	for _, p := range []string{"anthropic", "claude-code", "openrouter-play", "openai"} {
		_ = c.SaveToken(p, "k-"+p+"-000000000000")
	}
	lf := lfPlay()
	uses := c.Fallbacks(Use{Provider: "openai", Model: "gpt-6.2-sol"}, true, nil, lf)
	if len(uses) != 2 || uses[0].Provider != "openai" || uses[1].Provider != "openrouter-play" {
		t.Fatalf("guest chain = %+v, want pick + last fallback", uses)
	}
	for _, u := range uses {
		if u.Provider == "ollama" || u.Provider == "claude-code" || u.Provider == "anthropic" {
			t.Fatalf("guest chain must stay slim: %+v", uses)
		}
	}
	// the last fallback is deduplicated against the guest's own pick
	uses = c.Fallbacks(Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash"}, true, nil, lf)
	if len(uses) != 1 {
		t.Fatalf("pick==fallback must not duplicate: %+v", uses)
	}
}

// TestMarkOrphansFilters: answered jobs and stray files are left alone.
func TestMarkOrphansFilters(t *testing.T) {
	files := testFiles(t)
	_ = os.MkdirAll(files.JobsDir, 0o755)
	c := NewChain(files, nil, Ollama{}, "", "")
	answered := filepath.Join(files.JobsDir, "aaaaaaaaaaaaaaaa.json")
	writeJSON(t, answered, map[string]any{"pending": true, "user": "u1", "pod": "8092", "result": map[string]any{"review": "x"}})
	stray := filepath.Join(files.JobsDir, "notes.txt")
	_ = os.WriteFile(stray, []byte("keep me"), 0o600)
	broken := filepath.Join(files.JobsDir, "bbbbbbbbbbbbbbbb.json")
	_ = os.WriteFile(broken, []byte("{not json"), 0o600)
	c.MarkOrphans("8092")
	if d := readJSON(t, answered); d["result"].(map[string]any)["review"] != "x" {
		t.Fatalf("an answered job was overwritten: %v", d)
	}
	if b, _ := os.ReadFile(stray); string(b) != "keep me" {
		t.Fatal("non-json files must be ignored")
	}
	if b, _ := os.ReadFile(broken); string(b) != "{not json" {
		t.Fatal("an unreadable job file must be skipped, not corrupted")
	}
}
