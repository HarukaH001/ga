"use strict";
const assert = require("node:assert/strict"), C = require("../custom-teams.js");
const { buildSquads, schedule, makeTable } = require("../tools/bot-league.js");
const squads = buildSquads();
assert.equal(new Set(squads.map(s => s.id)).size, squads.length);
for (const s of squads) assert.equal(C.validate({ name: "x", units: s.units, deck: s.deck, icon: "" }), "", s.id);
// Every pairing once per lap; four laps give each pairing both seats on both maps.
const n = 7, lap = n * (n - 1) / 2, at = schedule(n), seen = new Map();
for (let k = 0; k < lap * 4; k++) {
  const g = at(k), pair = [g.a, g.b].sort().join("-");
  if (k % lap === 0) seen.set("lap", new Set());
  assert(!seen.get("lap").has(pair)); seen.get("lap").add(pair);
  if (!seen.has(pair)) seen.set(pair, new Set()); seen.get(pair).add(`${g.a}:${g.map}`);
}
seen.delete("lap"); assert.equal(seen.size, lap); for (const v of seen.values()) assert.equal(v.size, 4);
// The headless table still plays the current game.js to the end, and a seed replays the same game.
(async () => {
  const play = makeTable(), a = squads[0], b = squads[1], r = await play(a, b, "azure-fang", 5);
  assert(r[0] + r[1] > 0); assert.deepEqual(await play(a, b, "azure-fang", 5), r);
  console.log("PASS bot league: legal squads, full round robin, headless game");
})().catch(e => { console.error(e); process.exit(1); });
