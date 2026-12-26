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
  // League games that used to crash or stall: an attack inside another attack, and an active unit defeated by someone else's attack or mine.
  const squad = id => squads.find(s => s.id === id);
  for (const [x, y, seed] of [
    ["barbatos-lupus-rex+red-comet-zaku+wing-zero-ew", "dx-ball+gundam-epyon+pa-gundam", -2113710371],
    ["darilbalde+dx-zeong+gundam-vidar", "barbatos-lupus-rex+dx-ball+dx-gm", -940494313],
    ["aerial+delta-plus+dx-guncannon", "aerial+dx-zaku-i+dx-zaku-minelayer", 911154424],
    ["dx-guntank+pa-gundam+red-comet-zaku", "dx-gm+dx-gundam+pharact", 1323098673],
    ["dx-rick-dom+dx-zaku-minelayer+unicorn-gundam", "delta-plus+dx-gundam+unicorn-gundam", 402140617],
  ]) await play(squad(x), squad(y), "sleeping-leviathan", seed);
  console.log("PASS bot league: legal squads, full round robin, headless game");
})().catch(e => { console.error(e); process.exit(1); });
