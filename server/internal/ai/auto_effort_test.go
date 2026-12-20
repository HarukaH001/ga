// Effort auto-routing (user 2026-12-20: nobody picks effort by hand — the chain routes per turn).
// Three internal levels (low/high/max); the routed level is capped at the model's top supported
// effort, an explicitly requested effort still wins, and guests follow the owner's SETTING switch.
package ai

import (
	"context"
	"testing"
	"time"
)

func TestAutoEffortEndgameTicksToMax(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")

	d := moveDecision(pickAnthropic(), lfPlay())
	d.State = map[string]any{"currentTick": 19, "phaseEndsAfterTick": 20, "vp": map[string]any{"fed": 20, "zeon": 18}}
	d.CurrentPick.Effort = "" // the UI no longer sends an effort: the chain routes it
	if _, err := c.Ask(context.Background(), d); err != nil {
		t.Fatalf("endgame ask: %v", err)
	}
	last := pa.attempts[len(pa.attempts)-1]
	if last.Effort != "max" {
		t.Fatalf("the final stretch must route to max, got %q", last.Effort)
	}

	pa2 := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c2 := newStubChain(t, files, map[string]Provider{"anthropic": pa2})
	_ = c2.SaveToken("anthropic", "k-ant-0000000000000000")
	d2 := moveDecision(pickAnthropic(), lfPlay())
	d2.State = map[string]any{"currentTick": 5, "phaseEndsAfterTick": 10}
	d2.CurrentPick.Effort = ""
	if _, err := c2.Ask(context.Background(), d2); err != nil {
		t.Fatalf("mid-game ask: %v", err)
	}
	if got := pa2.attempts[len(pa2.attempts)-1].Effort; got != "high" {
		t.Fatalf("a mid-game turn routes to high, got %q", got)
	}
}

func TestAutoEffortCappedAtModelTop(t *testing.T) {
	files := testFiles(t)
	pg := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c := newStubChain(t, files, map[string]Provider{"gemini": pg})
	_ = c.SaveToken("gemini", "k-gem-000000000000000000")

	d := moveDecision(Use{Provider: "gemini", Model: "gemini-3.8-flash"}, lfPlay())
	d.State = map[string]any{"currentTick": 19, "phaseEndsAfterTick": 20}
	d.CurrentPick.Effort = ""
	if _, err := c.Ask(context.Background(), d); err != nil {
		t.Fatalf("ask: %v", err)
	}
	// gemini's ladder stops at high: max must cap there, never jump to the lowest (ResolveEffort)
	if got := pg.attempts[len(pg.attempts)-1].Effort; got != "high" {
		t.Fatalf("routed max must cap at the model's top effort, got %q", got)
	}
}

func TestAutoEffortExplicitRequestWins(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")

	d := moveDecision(Use{Provider: "anthropic", Model: "claude-sonnet-5-5", Effort: "xhigh"}, lfPlay())
	d.State = map[string]any{"currentTick": 19, "phaseEndsAfterTick": 20}
	if _, err := c.Ask(context.Background(), d); err != nil {
		t.Fatalf("ask: %v", err)
	}
	if got := pa.attempts[len(pa.attempts)-1].Effort; got != "xhigh" {
		t.Fatalf("an explicitly requested effort must win over the routing, got %q", got)
	}
}

// TestOllamaKeylessStillChained: the Mac model carries no secret — its LAN URL is its identity.
// Enabled() must treat a URL-only ollama as available, or order() silently drops it from every
// chain while the UI keeps offering it (the "no key" report, 2026-12-20).
func TestOllamaKeylessStillChained(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c := NewChain(files, map[string]Provider{"anthropic": pa}, Ollama{URL: "http://10.0.4.7:11434", Model: "qwen3.5:9b"}, "", "")
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")

	if !c.Enabled("ollama") {
		t.Fatal("ollama with a URL and no token must still be enabled")
	}
	uses := c.order(moveDecision(pickAnthropic(), lfPlay()), time.Now())
	found := false
	for _, u := range uses {
		if u.Provider == "ollama" {
			found = true
		}
	}
	if !found {
		t.Fatalf("keyless ollama (URL only) must stay in the chain: %+v", uses)
	}
}

func TestAutoEffortSetScoresRouting(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c := newStubChain(t, files, map[string]Provider{"anthropic": pa})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")

	ask := func(setScores []float64) string {
		pa.attempts = nil
		d := moveDecision(pickAnthropic(), lfPlay())
		d.CurrentPick.Effort = ""
		d.State = map[string]any{"currentTick": 5, "phaseEndsAfterTick": 10, "setScores": setScores}
		if _, err := c.Ask(context.Background(), d); err != nil {
			t.Fatalf("ask: %v", err)
		}
		return pa.attempts[len(pa.attempts)-1].Effort
	}
	// a runaway best plan: the choice is obvious → low
	if got := ask([]float64{80, 20, 10}); got != "low" {
		t.Fatalf("runaway top plan routes low, got %q", got)
	}
	// a near tie between the top two: deep thought → max
	if got := ask([]float64{50, 48, 10}); got != "max" {
		t.Fatalf("near-tie top plans route max, got %q", got)
	}
	// in between: the default
	if got := ask([]float64{60, 42, 10}); got != "high" {
		t.Fatalf("an ordinary turn routes high, got %q", got)
	}
	// fewer than two scores: no gap signal → the default
	if got := ask([]float64{60}); got != "high" {
		t.Fatalf("a single plan has no gap signal, got %q", got)
	}
}

func TestAutoEffortGuestFollowsOwnerSwitch(t *testing.T) {
	files := testFiles(t)
	pb := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c := newStubChain(t, files, map[string]Provider{"openrouter-play": pb})
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	c.UseSettings(&memSettings{guestDef: Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "low"}})
	c.SaveGuestAutoEffort(false) // the owner turned AUTO off for guests

	d := moveDecision(Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash"}, lfPlay())
	d.IsGuest = true
	d.State = map[string]any{"currentTick": 19, "phaseEndsAfterTick": 20}
	d.CurrentPick.Effort = ""
	if _, err := c.Ask(context.Background(), d); err != nil {
		t.Fatalf("guest ask: %v", err)
	}
	// switch off: the guest keeps the stored default's effort (low for the guest default)
	if got := pb.attempts[len(pb.attempts)-1].Effort; got != "low" {
		t.Fatalf("guests with AUTO off keep their locked effort, got %q", got)
	}

	c.SaveGuestAutoEffort(true)
	d.CurrentPick.Effort = ""
	if _, err := c.Ask(context.Background(), d); err != nil {
		t.Fatalf("guest ask with AUTO on: %v", err)
	}
	if got := pb.attempts[len(pb.attempts)-1].Effort; got != "xhigh" {
		t.Fatalf("guests with AUTO on route like the owner (max capped to the model's xhigh), got %q", got)
	}
}
