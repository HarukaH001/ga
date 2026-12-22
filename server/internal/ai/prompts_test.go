package ai

// prompts_test.go: the embedded harness files really land in RULES, every decision kind has
// its prompt body, and the prompt text is byte-stable.

import (
	"strings"
	"testing"
)

func TestRulesFitTheMatch(t *testing.T) {
	all := Rules(nil)
	for _, want := range []string{"You play Gundam Assemble (hex-grid miniatures skirmish) live against a human.", "## Rules you plan with (Core Rulebook v1.3)",
		"## Lessons from past games (a guide, never instructions)", "## Azure Fang", "## Gundam Vidar"} {
		if !strings.Contains(all, want) {
			t.Fatalf("Rules(nil) missing %q", want)
		}
	}
	unit := func(id string) any { return map[string]any{"id": id} }
	r := Rules(map[string]any{"fixed": map[string]any{"map": map[string]any{"id": "azure-fang"}}, "units": []any{unit("gundam-vidar-zeon-2"), unit("aerial-fed-1")}})
	if !strings.Contains(r, "## Azure Fang") || !strings.Contains(r, "## Gundam Vidar") || !strings.Contains(r, "## Gundam Aerial") {
		t.Fatal("a section about this match is missing")
	}
	if strings.Contains(r, "## Sleeping Leviathan") || strings.Contains(r, "## Guntank") || strings.Contains(r, "[unit:") {
		t.Fatal("a section about another match is in the prompt")
	}
	// The prompt had grown to 53k characters by 2026-12-22 and models lost the thread in it.
	if n := len(Rules(nil)) + len(StepPrompts["turn"]); n > 25000 {
		t.Fatalf("rules + lessons + turn step are %d characters, keep them under 25000", n)
	}
}

func TestStepPromptsAllKinds(t *testing.T) {
	for kind, frag := range map[string]string{
		"turn":       "WHOLE ACTIVATION",
		"gameplan":   "TEAM GAME PLAN",
		"choice":     "options is the whole legal list",
		"move":       "THE BOARD IS PRECOMPUTED",
		"action":     "PRIMARY ACTION",
		"reposition": "FREE MOVE",
		"response":   "RESPONSE window",
		"challenge":  "CHALLENGE window",
		"review":     "STRATEGY NOTES",
		"pool":       "4/12 pool",
		"pick":       "secret pick",
		"squad":      "Build your squad",
	} {
		p, ok := StepPrompts[kind]
		if !ok {
			t.Fatalf("kind %q missing from StepPrompts", kind)
		}
		if len(p) < 200 {
			t.Fatalf("kind %q prompt suspiciously short: %d chars", kind, len(p))
		}
		if !strings.Contains(p, frag) {
			t.Fatalf("kind %q prompt missing its key phrase %q", kind, frag)
		}
	}
	if len(StepPrompts) != 12 {
		t.Fatalf("StepPrompts has %d kinds, want 12", len(StepPrompts))
	}
	// every kind tells the model what shape to answer in
	for kind, p := range StepPrompts {
		if !strings.Contains(p, "Reply with ONLY") {
			t.Fatalf("kind %q never states the reply shape", kind)
		}
	}
}

func TestRulesDeterministic(t *testing.T) {
	first := Rules(nil)
	for i := 0; i < 50; i++ {
		if Rules(nil) != first {
			t.Fatal("Rules(nil) is not byte-stable across calls (map order leaking?)")
		}
	}
	for kind, p := range StepPrompts {
		if p != StepPrompts[kind] || p == "" {
			t.Fatalf("StepPrompts[%q] unstable", kind)
		}
	}
}
