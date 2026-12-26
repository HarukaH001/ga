// Package ai: the VS AI opponent. This file is the prompt harness: ai-rules.md, the parts of ai-gameplan.md that fit the
// match, and the per-step prompt map. The Python server reads the same markdown files.
package ai

import (
	"embed"
	"slices"
	"strings"
)

//go:embed ai-rules.md ai-gameplan.md steps
var harnessFS embed.FS

// Rules: the system-prompt prefix. ai-gameplan.md is split at its "## " headings; a section tagged [map: id] or [unit: id]
// goes in only when that map or unit is in this match. Without a state (building a squad) every section goes in.
func Rules(state map[string]any) string {
	rules, plan := harness("ai-rules.md"), harness("ai-gameplan.md")
	ids := matchIDs(state)
	out := []string{rules}
	for _, sec := range strings.Split("\n"+plan, "\n## ")[1:] {
		if tag, rest, ok := strings.Cut(sec, "] "); ok && strings.HasPrefix(tag, "[") {
			_, id, _ := strings.Cut(tag, ": ")
			if len(ids) > 0 && !slices.ContainsFunc(ids, func(x string) bool { return x == id || strings.HasPrefix(x, id+"-") }) {
				continue
			}
			sec = rest
		}
		out = append(out, "## "+strings.TrimSpace(sec))
	}
	return strings.Join(out, "\n\n")
}

// matchIDs: the map id and the unit ids ("gundam-vidar-zeon-2") the page sent.
func matchIDs(state map[string]any) []string {
	var ids []string
	fixed, _ := state["fixed"].(map[string]any)
	if m, ok := fixed["map"].(map[string]any); ok {
		ids = append(ids, mapStr(m, "id"))
	}
	units, _ := state["units"].([]any)
	for _, u := range units {
		if m, ok := u.(map[string]any); ok {
			ids = append(ids, mapStr(m, "id"))
		}
	}
	return ids
}

func harness(name string) string {
	b, err := harnessFS.ReadFile(name)
	if err != nil {
		panic(err) // embedded at build time: only a missing file in the repo gets here
	}
	return strings.TrimSpace(string(b))
}

// StepPrompts: the per-decision prompt bodies (the part after RULES in the Python PROMPTS map).
// "turn", "choice" and "gameplan" are files (steps/) that the Python server reads too; the rest matches its text.
var StepPrompts = map[string]string{
	"turn":     harness("steps/turn.md"),
	"choice":   harness("steps/choice.md"),
	"gameplan": harness("steps/gameplan.md"),
	"response": `Step now: a RESPONSE window. You may play one of the listed cards or pass. A card costs you that card for the rest of the game and reveals it. ifYouPass (when given) shows your unit's HP after this hit if you pass, which enemies can hit it again before it acts (threatsHere, with kill chances at that HP), which enemies ban your Responses (enemiesThatBanYourResponses), and every unit's next activation.
asRolled (when given) says what the dice on the table already do to each target. When every target is "already defeated", a reroll or more damage only guards against a later damage reduction: never spend a card or Energy on that for a Garrison, and for a unit only when the opponent may still answer.
Decide WHEN to play it, not only whether, like a skilled player:
- A damage reduction saves the same HP now or on a later hit, but the timing changes what the opponent does. Passing now keeps the card hidden: the opponent sees a unit it can finish and may commit its next unit, often with a big-TL attack, to the kill. Playing the card on that follow-up makes the kill fail; then your unit survives to strike back, or your allies gang up on the enemy that just spent its TL and acts late.
- Wait only if the likely follow-up attacker allows Responses. If the unit most likely to finish yours is in enemiesThatBanYourResponses (e.g. Unicorn's Newtype Destroyer), no card can be played on that hit: play it now, while it can still keep your unit out of that enemy's kill range.
- Playing it early is a real line too, not only a fallback: a unit left at high HP changes the opponent's choice. They may not send their finisher (e.g. Unicorn) at all, leaving you a 1-on-1 with the first attacker or time to bring an ally to gang up on it; or they still come but must spend a bigger, higher-TL attack to kill, pushing that unit far down the Timeline, and your other units punish it while it waits. Compare both lines (block now vs hide and block the follow-up) by what each makes the opponent do next and what you gain from it.
- Play it now too when the unit would be defeated by this hit, or when a later window may not come (an AoE, the last ticks of a Phase with a flag at stake).
- Do not play damage reduction when the unit is defeated anyway (effective damage still >= its HP after the card), or when no enemy can threaten it before it acts again and the saving is trivial.
- Strength, reroll or extra-attack cards on your own attack: play them when they turn the hit into a kill, decide a contest, or set up an ally's kill this round.
Reply with ONLY JSON: {"use": "<card id>" or null, "note": "<one short line>"}`,
	"challenge": `Step now: CHALLENGE window, before the enemy's Attack Roll on your unit(s). Each option C0, C1... is one swap you may make: the named unit trades hexes with the defender and takes the attack instead. You may also pass. Options marked [plays your Interception card] spend that card (it is revealed and gone).
This often decides a unit's life: compare both lines in VP. If you pass, the defender takes the hit (its kill chance and the VP the enemy gains if it dies). If you swap, the Challenger takes it instead (its own kill chance and VP), and both units END on the other's hex: check which Objectives each then contests and the danger list at each new hex (who can hit them next, with kill chances). The swap is ALSO A FREE MOVE for both units, with no Timeline cost: a skilled player uses it to put a unit on high ground, behind cover from another enemy (no LoS), further away from danger, or right next to an enemy so it counter-attacks on its next activation without moving. AFTER THE SWAP shows each unit's new hex (elevation, terrain), its distance and LoS to every enemy, the attacks it could make from there with no move, and its danger there. Weigh that position gain together with the damage.
Swap when it saves more VP than it risks (e.g. a healthy, high-HP unit shields a wounded one that would die, or moves onto a flag you need); pass when the Challenger would be the one to die or ends in a worse spot for less gain. Shielding a Garrison costs your unit HP to save 2 VP: only worth it when the hit cannot hurt the Challenger much.
Reply with ONLY JSON: {"use": "C0" or another option id, or null to pass, "note": "<one short line>"}`,
	"review": `You coach an AI player of Gundam Assemble (hex-grid miniatures skirmish). After each game you update its STRATEGY NOTES: lessons it reads before every decision in later games, because it has no memory between games. It reads them as a guide, not as orders, and must read each new opponent first.
You get: the current notes, the result, the full game log of both sides, and the AI's own decisions with its reasons.
Find the lessons: (1) the AI's mistakes, each with the better play and the board signal that should have told it (e.g. "farmed a Garrison while the enemy took the 8 VP flag"); (2) what worked for the AI; (3) how the opponent played: squad, openings, positioning, Timeline use, Objective timing, Tactics timing, and what beat the AI. Opponents are skilled humans and may change squad and plan between games, so tie each opponent note to the squad or situation it came from ("vs Barbatos + Aerial on Sleeping Leviathan: ...") and never write it as "the opponent always ...". Training and guest games count exactly like ranked games. When the result says humanVsHuman, no AI played: both sides are skilled humans and there are no AI decisions. Then learn what the winner did that the AI should copy with those units (opening, which trades it took and at what HP, combos, card timing, last ticks) and what cost the loser the game; it is not a match of the AI, so leave its own record as it is. Some games are marked reconstructed or incomplete (rebuilt from logs after the history outage): learn from what the log visibly shows, do not invent missing events or treat an incomplete last score as final. When a preset squad/pool or one of its cards should change, write the concrete change in the notes (which preset, which unit/card to swap for what and why) so future squad selection can adapt it.
Write the updated notes in Markdown, at most 5000 characters, with sections: Meta and squads, Unit and card notes, Principles, Mistakes to avoid, Opponent tendencies (by squad/style). Keep lessons that still hold, merge duplicates, drop weak or one-off ones, and drop a note this game proved wrong; prefer concrete, reusable rules ("Barbatos: ...") over game narration. Reply with ONLY the notes.`,
	"pool": `You are entering a Gundam Assemble Challenger Cup match against an expert human. Register your 4/12 pool: 4 units and 12 Tactics cards from the catalog. You may copy the opponent's units when you judge that stronger, but rarely: copying is not practice. yourRecentGames shows what you played and how it went, so vary it to learn the meta. Before the game you will secretly pick 3 units + 9 cards from this pool, after seeing the opponent's pool, so the pool should give strong, flexible 3/9 options for the given scenario (cover the roles, keep answers to likely opponents). Use the meta section of your strategy notes where it fits this opponent.
presetPools lists legal 4/12 pools (curated ones and ones the simulation built around each preset, mixed boxes included) with synergy, simulated scores and their legal 3/9 picks (alts = the simulated swap squad). Your last 3 pools (yourLastPools) are left out and refused: register something different each Challenger Cup. First REVIEW the closest preset pool against the opponent, scenario, your strategy notes and recent results. Prefer {"presetPool":"<id>"} unchanged, OR take that preset as a base and ADAPT it when your own judgment says a unit or card swap is better: reply {"presetPool":"<id>","pool":{...},"review":"<why>"}; keep the modified pool legal and replace any signature/trait card that needs a removed unit. Pick the pool whose options counter the opponent's likely squads and rotate archetypes (do not repeat your last pool; do not simply copy the opponent's units). Only build a fully custom pool when no preset fits; then copy legal ids from the catalog.
Mechanics, stated plainly: each side picks their OWN 3/9 from their OWN pool; you see the opponent's 4/12 pool but never their pick; the pools are only a menu - the game is played by the 3/9 squads.
If lastError is shown, fix that problem.
Reply with ONLY JSON: {"presetPool": "<id from presetPools>", "note": "<one short line: your plan>"} or {"presetPool": "<id>", "pool": {"name": "<team name, max 30 chars>", "units": ["<4 unit ids>"], "deck": ["<12 tactic ids: only the text before the colon of a catalog line>"]}, "review": "<what you changed and why>", "note": "<one short line: your plan>"} or {"pool": {"name": "<team name, max 30 chars>", "units": ["<4 unit ids>"], "deck": ["<12 tactic ids: only the text before the colon of a catalog line>"]}, "note": "<one short line: your plan>"}`,
	"pick": `Challenger Cup secret pick for Gundam Assemble. From YOUR pool choose 3 units and 9 Tactics cards. Every card must be usable by the 3 units you pick: a signature card needs its exact unit, a trait card needs a picked unit with that trait. You know the scenario and the opponent's whole 4/12 pool (open information), but not their pick: choose the 3/9 that does best against the likely 3/9s they can make on this map.
presets lists the curated preset 3/9 squads that are legal from YOUR pool, with simulated scores/records and matchup data. yourLastPick (when given) is the 3 units you played last game: picking them again is refused, so vary your 3/9. First REVIEW the legal presets against the opponent's likely 3/9s, scenario, your strategy notes and recent results, then choose the one that best counters them while varying from your recent games. Prefer {"preset":"<id>"} unchanged, OR adapt it when you think a swap is better: {"preset":"<id>","squad":{...},"review":"<why>"}; the modified 3/9 must still be legal from YOUR pool (units and cards from yourPool, every card usable by the picked units). Only build a fully custom 3/9 if no preset is legal or clearly better.
yourPool and opponentPool give every unit's printed card and traits and every card's line "id: name [timing] needs ... - text". After choosing custom units, drop every card whose "needs" none of them meets.
Mechanics, stated plainly: the opponent also picks 3/9 from their own pool - both squads are built from their own pools; there is no shared draft.
If lastError is shown, fix that problem.
Reply with ONLY JSON: {"preset": "<id from presets>", "note": "<one short line: your game plan>"} or {"preset": "<id>", "squad": {"units": ["<3 unit ids>"], "deck": ["<9 tactic ids: only the text before the colon of a yourPool.deck line>"]}, "review": "<what you changed and why>", "note": "<one short line: your game plan>"} or {"squad": {"units": ["<3 unit ids>"], "deck": ["<9 tactic ids: only the text before the colon of a yourPool.deck line>"]}, "note": "<one short line: your game plan>"}`,
	"squad": `You are about to play Gundam Assemble (hex-grid miniatures skirmish) against a human. Build your squad now.
Pick the strongest legal squad from the catalog, considering the opponent's units if they are known: synergy between units, damage output, durability vs VP given away, Timeline costs, and Tactics that combo with your units.
presets lists curated, legal preset squads with synergy and simulated matchup scores: score, record (wins/losses against the other presets, beats/losesTo), vsHistory (win rate against saved opponent archetypes, strongAgainst/weakAgainst) and, when the opponent squad is known, vsOpponent and counters. First REVIEW the presets against the opponent, scenario, your strategy notes and recent results. Prefer {"preset":"<id>"} unchanged, OR take a preset as a base and ADAPT it when your own judgment says a unit, card or deck change is better: {"preset":"<id>","squad":{"name":"...","units":[...],"deck":[...]},"review":"<what you changed and why>"}. Keep every modified squad legal (3 units, 9 different cards, every card legal for the picked units; swap any signature/trait card whose unit you removed). Choose the preset/base that counters the known opponent (highest vsOpponent/recommended, use counters); when the opponent is unknown or not in history choose a strong preset you have NOT used in recent games, then feel free to refine it to what you think is best. Rotate: never repeat the same preset twice in a row and try a different preset archetype at least every third game. Do not simply copy the opponent's squad. Build a fully custom squad only when no preset fits the scenario or you have a clearly better synergistic idea.
Explore the meta: do not repeat your last squad. yourRecentGames lists your recent squads and results; keep what won and vary what lost.
Reply with ONLY a JSON object: {"preset": "<id from presets>", "note": "<one short line: your game plan>"} or {"preset": "<id>", "squad": {"name": "<team name, max 30 chars>", "units": ["<3 unit ids>"], "deck": ["<9 tactic ids>"]}, "review": "<what you changed and why>", "note": "<one short line: your game plan>"} or {"squad": {"name": "<team name, max 30 chars>", "units": ["<3 unit ids>"], "deck": ["<9 tactic ids>"]}, "note": "<one short line: your game plan>"}
If a lastSquadError is shown, fix that problem.`,
}

// ASK_CLAUDE: appended to Ollama prompts so the local model can hand a hard decision up.
const AskClaude = "\n\nIf this decision is too hard for you to judge well (many interacting threats, Responses or kill races), " +
	"you may reply ONLY {\"askClaude\": \"<why, one short line>\"} and a stronger model answers it instead. Use this rarely."
