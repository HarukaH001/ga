package ai

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

// AnalysisPrompt: a match review for the players (user 2026-12-24: Thai, one message box they can forward, no tech).
const AnalysisPrompt = `You are a Gundam Assemble coach (hex-grid miniatures skirmish). Write a match analysis for the players of the game below, in Thai.
Readers are players, not developers: they forward it to friends as one chat message. No code, ids, JSON, hex coordinates, percentages from tools, model names or words like "prompt", "engine", "route".
Ground every claim in the log and the AI's reasons. Never invent dice, damage or moves that are not in the log. If the log says the built-in bot played a turn for the AI ("บอทในตัวเกมเล่นต่อให้"), say plainly that the AI's own plan was not played on that turn.
Structure (plain text, short lines, **bold** only for headings, max ~2500 characters):
1. One bold title line: scenario, both squads with who played them (human name or AI), final score.
2. How the game went in 2-4 short lines (Phase 1, Phase 2, where the VP came from: kills, flags, Garrisons, rescues).
3. **จุดเปลี่ยน**: the 2-4 moments that decided the game (Phase and Round, what happened, why it mattered in VP).
4. **ทำไมฝั่งที่แพ้ถึงแพ้**: the real cause, including choices made earlier that set up the loss, not only the last turn. When the AI's reasons explain a choice, say what it was thinking.
5. **ที่ทำได้ดี**: one or two lines for each side.
6. **ลองปรับ**: up to 3 tips for the human player, fewer or none when the play was sound.
Rules for judging a move (in sections 4 and 6), because a wrong tip is worse than none:
- First say what the move achieved: an attack it drew away from a more valuable unit (bait), a flag held, taken or denied at Phase end, a kill or a threat removed before it could act, Timeline tempo, a redeploy timed to reach a flag. Count VP on both sides of the trade, including the VP of the enemy unit it killed or kept busy.
- Call it a mistake only when a better line was really available: check the positions table, the movement rules, weapon ranges and who acted next. "Retreat out of range" needs a hex outside every enemy's reach that the unit could reach; a unit that has just redeployed starts on its base and can only get as far as one Advance (+Dash); a low-HP unit that would die wherever it stood is not saved by moving.
- If the better line is uncertain from the data, leave it out or ask it as a question ("ถ้า ... จะคุ้มกว่าไหม"). Never repeat the obvious ("ตัวเลือดน้อยควรถอย") without checking it was possible and better in VP.
- The player may have had a plan the log does not state: read the sequence (who moved first, what the enemy did next) before judging.
- A card can only be advised at a moment when that side held it: check "in hand" in the positions table at that frame (phaseHands is only what was left at Phase end, and a card drawn late was never playable earlier). Same for Energy, Upgrades and HP: use the frame, not the end state.
- No hindsight. Judge each decision as the player who made it, at that moment: only what the board, the open decks and the Timeline showed then, never the dice that came later or the moves the enemy made afterwards. A tip must hold if you sat down and played it yourself.
- Before a "stay and hold" or "go in" tip, play the enemy's best answer to it: every enemy unit that acts before the Phase ends, its reach, its weapons and the cards still in play. A wounded high-VP unit left where they can kill it gives them its VP and usually the flag anyway; count that against the flag swing.
- Credit the opponent: when a unit kept failing its job, check first whether the other side forced it (pushes, blocks, Tactics, contesting) before calling it that unit's own mistake.
Reply with the analysis text only.`

// Analyze writes the AnalysisPrompt review of a saved match: Opus first (the owner's pick when it is Opus,
// then Claude Code and the Anthropic API), else the usual chain. Returns the text and the model used.
func (c *Chain) Analyze(rec map[string]any) (string, string, error) {
	var uses []Use
	seen := map[string]bool{}
	add := func(u Use) {
		if u.Provider == "" || seen[u.Provider+" "+u.Model] || c.Token(u.Provider) == "" && u.Provider != "ollama" {
			return
		}
		seen[u.Provider+" "+u.Model] = true
		uses = append(uses, u)
	}
	if cur := c.CurrentPick(); strings.Contains(strings.ToLower(cur.Model), "opus") {
		add(cur)
	}
	add(Use{Provider: "claude-code", Model: "opus"})
	add(Use{Provider: "anthropic", Model: "claude-opus-5-5"})
	for _, u := range c.Fallbacks(c.CurrentPick(), false, nil, c.LastFallbackUse()) {
		add(u)
	}
	facts := map[string]any{}
	for _, k := range []string{"scenarioName", "mode", "training", "winner", "vp", "sides", "phaseHands"} {
		facts[k] = rec[k]
	}
	fb, _ := json.Marshal(facts)
	lb, _ := json.Marshal(rec["log"])
	db, _ := json.Marshal(rec["decisions"])
	board := BoardFacts(rec)
	if board == "" {
		board = "(no board data in this record: do not judge reach, distance or escape routes)"
	}
	prompt := "Match facts (JSON; player \"claude\" = the AI, \"human\" = the person):\n" + string(fb) +
		"\n\nBoard:\n" + clip(board, 40000) +
		"\n\nFull game log, oldest first:\n" + clip(string(lb), 90000) +
		"\n\nAI decisions with its reasons, in order:\n" + clip(string(db), 40000)
	var errs []string
	for _, use := range uses {
		use.Effort = c.capEffort(use.Provider, use.Model, "high")
		t0 := time.Now()
		res, err := c.callOne(context2(600*time.Second), use, AnalysisPrompt, prompt)
		text := strings.TrimSpace(res.Text)
		errText := ""
		if err != nil {
			errText = err.Error()
		}
		c.Audit(use, AnalysisPrompt, prompt, text, errText, time.Since(t0), 1, res.Usage, res.Thinking) // kind: whatever the last game call set
		if err == nil && len([]rune(text)) > 200 {
			return text, use.Model, nil
		}
		errs = append(errs, fmt.Sprintf("%s %s: %v", use.Provider, use.Model, err))
	}
	if len(uses) == 0 {
		return "", "", fmt.Errorf("no AI key saved")
	}
	return "", "", fmt.Errorf("%s", strings.Join(errs, "; "))
}
