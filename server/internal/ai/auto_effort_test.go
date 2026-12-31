// AUTO effort: a hard activation is thought about longer, an easy one shorter; a locked effort wins; guests follow the
// owner's switch; the final fallback keeps its own effort.
package ai

import (
	"context"
	"testing"
	"time"
)

func TestAutoEffortFollowsStakes(t *testing.T) {
	c := newStubChain(t, testFiles(t), nil)
	for _, tc := range []struct {
		why   string
		s     *Stakes
		tick  int
		end   int
		wants string
	}{
		{"no route facts (game plan, card, squad)", nil, 19, 20, "high"},
		{"three routes or fewer", &Stakes{Routes: 3, Lead: .1}, 19, 20, "low"},
		{"best plan far ahead", &Stakes{Routes: 9, Lead: 8.9}, 15, 20, "low"},
		{"near tie between safe plans is an ordinary turn", &Stakes{Routes: 9, Lead: .1}, 5, 10, "high"},
		{"far ahead, but the unit likely dies", &Stakes{Routes: 8, Lead: 8, Die: .94}, 5, 10, "high"},
		{"far ahead in the last ticks of the game", &Stakes{Routes: 8, Lead: 8}, 18, 20, "high"},
		{"the end of Phase 1 is not the end", &Stakes{Routes: 8, Lead: 8}, 9, 10, "low"},
	} {
		if got := c.autoEffort(Decision{Stakes: tc.s, State: map[string]any{"currentTick": tc.tick, "phaseEndsAfterTick": tc.end}}); got != tc.wants {
			t.Errorf("%s: %q, want %q", tc.why, got, tc.wants)
		}
	}
}

func TestAutoEffortReachesTheModel(t *testing.T) {
	easy, hard := &Stakes{Routes: 9, Lead: 9}, &Stakes{Routes: 9, Die: .9}
	stub := func() *stubProvider { return &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}} }
	pa, pg, pb := stub(), stub(), stub()
	c := newStubChain(t, testFiles(t), map[string]Provider{"anthropic": pa, "gemini": pg, "openrouter-play": pb})
	_ = c.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c.SaveToken("gemini", "k-gem-000000000000000000")
	_ = c.SaveToken("openrouter-play", "k-play-000000000000000")
	ms := &memSettings{guestDef: Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "low"}}
	c.UseSettings(ms)
	ask := func(p *stubProvider, u Use, guest bool, st *Stakes) string {
		t.Helper()
		d := moveDecision(u, lfPlay())
		d.Stakes, d.IsGuest = st, guest
		if _, err := c.Ask(context.Background(), d); err != nil {
			t.Fatalf("ask: %v", err)
		}
		return p.attempts[len(p.attempts)-1].Effort
	}
	sonnet, flash, glm := Use{Provider: "anthropic", Model: "claude-sonnet-5-5"}, Use{Provider: "gemini", Model: "gemini-3.8-flash"}, Use{Provider: "openrouter-play", Model: "z-ai/glm-5.3-flash", Effort: "medium"}
	if a, b := ask(pa, sonnet, false, easy), ask(pg, flash, false, hard); a != "low" || b != "high" {
		t.Fatalf("AUTO: easy %q, hard %q, want low and high", a, b)
	}
	sonnet.Effort = "xhigh"
	if got := ask(pa, sonnet, false, easy); got != "xhigh" {
		t.Fatalf("a locked effort wins, got %q", got)
	}
	c.SaveGuestAutoEffort(false)
	if got := ask(pb, glm, true, hard); got != "low" {
		t.Fatalf("AUTO off: guests play at the owner's default effort, got %q", got)
	}
	c.SaveGuestAutoEffort(true)
	if got := ask(pb, glm, true, hard); got != "high" {
		t.Fatalf("AUTO on: a guest is routed, whatever effort their pick holds; got %q", got)
	}
	// TokenMe's gateway cuts long thinking: a routed or handed-down "high" stops at medium there, the owner's own lock on it does not
	for _, tc := range []struct {
		pick Use
		want string
	}{
		{Use{Provider: "tokenme", Model: "qwen"}, "medium"},
		{Use{Provider: "tokenme", Model: "qwen", Effort: "high"}, "high"},
		{Use{Provider: "anthropic", Model: "claude-sonnet-5-5", Effort: "high"}, "medium"},
	} {
		pt := stub()
		ct := newStubChain(t, testFiles(t), map[string]Provider{"anthropic": &stubProvider{err: context.DeadlineExceeded}, "tokenme": pt})
		_ = ct.SaveToken("anthropic", "k-ant-0000000000000000")
		_ = ct.SaveToken("tokenme", "k-tm-0000000000000000000")
		d := moveDecision(tc.pick, nil)
		d.Stakes, d.LastFB = hard, &Use{Provider: "tokenme", Model: "qwen"}
		if _, err := ct.Ask(context.Background(), d); err != nil {
			t.Fatalf("tokenme ask: %v", err)
		}
		if got := pt.attempts[len(pt.attempts)-1].Effort; got != tc.want {
			t.Fatalf("tokenme after pick %+v: effort %q, want %q", tc.pick, got, tc.want)
		}
	}
	// every model before it fails: the final fallback answers at the effort set for it
	fail := &stubProvider{err: context.DeadlineExceeded}
	pb2 := stub()
	c2 := newStubChain(t, testFiles(t), map[string]Provider{"anthropic": fail, "openrouter-play": pb2})
	_ = c2.SaveToken("anthropic", "k-ant-0000000000000000")
	_ = c2.SaveToken("openrouter-play", "k-play-000000000000000")
	d := moveDecision(Use{Provider: "anthropic", Model: "claude-sonnet-5-5"}, lfPlay())
	d.Stakes, d.LastFB = hard, &glm
	if _, err := c2.Ask(context.Background(), d); err != nil {
		t.Fatalf("fallback ask: %v", err)
	}
	if got := pb2.attempts[len(pb2.attempts)-1].Effort; got != "medium" {
		t.Fatalf("the final fallback keeps its own effort, got %q", got)
	}
}

// TestOllamaKeylessStillChained: the Mac model carries no secret — its LAN URL is its identity.
// Enabled() must treat a URL-only ollama as available, or order() silently drops it from every
// chain while the UI keeps offering it (the "no key" report, 2026-12-20).
func TestOllamaKeylessStillChained(t *testing.T) {
	files := testFiles(t)
	pa := &stubProvider{res: CallResult{Text: `{"move": [1, 2]}`}}
	c := NewChain(files, map[string]Provider{"anthropic": pa}, Ollama{URL: "http://10.0.4.7:11434", Model: "qwen3.5:9b"}, "", "")
	c.OllamaUpFn = func() bool { return true } // never the real Mac: asleep, it failed the deploy (2026-12-31)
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
