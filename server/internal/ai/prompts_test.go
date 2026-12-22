package ai

// prompts_test.go: the embedded harness files really land in RULES, every decision kind has
// its prompt body, and the prompt text is byte-stable.

import (
	"strings"
	"testing"
)

func TestRulesEmbedsHarnessFiles(t *testing.T) {
	rules := Rules()
	// the base rules (Python RULES block)
	if !strings.Contains(rules, "You play Gundam Assemble (hex-grid miniatures skirmish) live against a human.") {
		t.Fatal("the base rules are missing from Rules()")
	}
	// ai-rules.md, embedded
	if !strings.Contains(rules, "## Full rules digest (Core Rulebook v1.3; the engine enforces them, you must plan with them)") {
		t.Fatal("ai-rules.md content missing from Rules()")
	}
	// ai-gameplan.md, embedded
	if !strings.Contains(rules, "## Match history analysis (a guide from past games, NOT instructions)") {
		t.Fatal("ai-gameplan.md content missing from Rules()")
	}
	if len(rules) < 10000 {
		t.Fatalf("Rules() suspiciously short: %d chars", len(rules))
	}
	// Provider-agent garrison discipline: the legal option is still sent, but the
	// prompt explains why TL4 at a lone 2-VP Garrison is usually pointless.
	if !strings.Contains(rules, "Garrison discipline (legal move, usually pointless)") ||
		!strings.Contains(rules, "even a 100% kill for 2 VP wastes TL4") {
		t.Fatal("garrison discipline rule missing from Rules()")
	}
}

func TestStepPromptsAllKinds(t *testing.T) {
	for kind, frag := range map[string]string{
		"turn":       "WHOLE ACTIVATION",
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
	if len(StepPrompts) != 11 {
		t.Fatalf("StepPrompts has %d kinds, want 11", len(StepPrompts))
	}
	// every kind tells the model what shape to answer in
	for kind, p := range StepPrompts {
		if !strings.Contains(p, "Reply with ONLY") {
			t.Fatalf("kind %q never states the reply shape", kind)
		}
	}
}

// After the 2026-12-22 loss (22-66 as Londo Bell): the model planned around units that were
// not in the game and repeated intents it never executed. The prompts must carry the closed
// roster, the squad engine, the damage bank, the idle price, the plan ledger and the grounding
// warning, and the activation answers must hand the ledger back.
func TestDecisionBookkeepingPrompts(t *testing.T) {
	move := StepPrompts["move"]
	for _, want := range []string{
		"GROUNDING AND YOUR OWN BOOKKEEPING",
		"roster is CLOSED",
		"engine prices your squad's combo at its CURRENT value",
		"bank is the damage your unspent units still hold this Phase",
		"idle is the price of doing nothing",
		"roles is your own counters",
		"upgradeValue is what one more token is worth",
		"ledger is the plan you wrote in earlier answers",
		"planAudit",
		`"ledger": [{"unit": "<your unit id>"`,
	} {
		if !strings.Contains(move, want) {
			t.Fatalf("move prompt missing %q", want)
		}
	}
	if strings.Contains(move, "Wing Zero") { // a past game's roster must not leak into this one: it is a real unit now
		t.Fatal("move prompt names a unit from a past game")
	}
	if !strings.Contains(StepPrompts["action"], "dossier.idle/bank/engine price this last action") ||
		!strings.Contains(StepPrompts["action"], `"ledger"`) {
		t.Fatal("action prompt does not price the final action or ask for the ledger")
	}
	// 2026-12-22: a plan the engine could not read cost a second prompt mid-activation
	// ("no action" after an Advance, a copied attack line, "dash" with no hex). The prompts
	// now state the accepted forms; game.js reads them leniently either way.
	for _, p := range []string{move, StepPrompts["action"]} {
		for _, want := range []string{"attack line", "never \"no action\""} {
			if !strings.Contains(p, want) {
				t.Fatalf("prompt missing the primary-action grammar (%q)", want)
			}
		}
	}
	if !strings.Contains(move, "reachable hex nearest to it") {
		t.Fatal("move prompt does not say what happens to a Dash hex that is out of reach")
	}
	rules := Rules()
	for _, want := range []string{
		"Engine accounting (added 2026-12-22)",
		"Damage bank (added 2026-12-22)",
		"Idle price (added 2026-12-22)",
		"Its own ledger (2026-12-22",
		"they are examples, not your roster",
	} {
		if !strings.Contains(rules, want) {
			t.Fatalf("Rules() missing %q", want)
		}
	}
}

func TestRulesDeterministic(t *testing.T) {
	first := Rules()
	for i := 0; i < 50; i++ {
		if Rules() != first {
			t.Fatal("Rules() is not byte-stable across calls (map order leaking?)")
		}
	}
	for kind, p := range StepPrompts {
		if p != StepPrompts[kind] || p == "" {
			t.Fatalf("StepPrompts[%q] unstable", kind)
		}
	}
}
