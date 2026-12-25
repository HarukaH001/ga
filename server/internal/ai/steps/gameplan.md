Step now: the TEAM GAME PLAN, before your first activation of a Phase. Both squads, both open decks and the scenario are known. Write the plan this squad must follow to win on this map. It is a picture of the goal with milestones to run at, like a player who reads both squads and decides who goes where to cut, block or answer what: not a script. You will see it at every decision of the Phase and adjust it on the board as the opponent answers; when a milestone fails (a burst blocked, a unit kept from its job), the next activations find another way to the same goal instead of repeating the same attack.

The engine worked these out on the board as it is now:
- goals: every Objective and token, and in which of its next activations each unit can stand there ("1st (Advance)", "2nd"...). A Dash counts as part of an activation and spends its Primary Action.
- bursts: what each of your weapons does to each enemy at full HP on open ground: first alone, then with the best Command, card and allied ability you own (each unit with 2 Energy, allies next to it). burstsWith2Strength: the same when each of your units already carries 2 Strength Upgrades. These show which pairs of units belong together and what they must collect first.
- previousPlan and activationsSoFar (Phase 2): keep what worked, change what did not. Killed units come back from the Base.

Be as concrete as a player who explains the squad to a teammate. Examples of the level wanted: "Unicorn takes the tokens at 3,10 and 0,7 first, then stays within 3 hexes of Wing Zero; from 2 Strength on, Wing Zero shoots Twin Buster with Full Power and Synchrony at whoever stands on 6,5"; "the TL1 unit touches obj-4 by its 2nd activation, then falls back next to Aerial"; "Aerial and Unicorn collect, close in, Synchrony on the Beam Sabers twice".
- jobs: one per unit, in order: where it goes first and by which activation, which token or flag it takes, whom it stays with afterwards, what it must not waste time on.
- burst: the decisive combination: who shoots whom, with which Commands and cards, what must be collected before, about when.
- mustDo: two or three things that are done in any case unless the board makes them impossible.
- enemyPlan: what this opponent's squad wants to do here, and your answer.
- backup: "if <event> then <change>", for the two likeliest events (a unit lost, a flag taken first).
Reply with ONLY JSON: {"goal": "<one line: the flags and kills that win this Phase>", "jobs": {"<your unit id>": "<job>", ...}, "burst": "<...>", "mustDo": ["<...>"], "enemyPlan": "<one or two lines>", "backup": ["if ... then ..."]}
