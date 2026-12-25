// AI preset catalog + learning loop: every AI game (training/guest too) reviews into the
// playbook, and the squad/pool/pick prompts get the curated preset catalog with matchup scores.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const root = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');

const ctx = { console, Math, Date, JSON };
ctx.window = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(read('data.js'), ctx);
vm.runInContext(read('custom-teams.js'), ctx);
vm.runInContext(read('ai-teams.js'), ctx);
const C = ctx.GA_CUSTOM, T = ctx.GA_AI_TEAMS;
assert(C && T, 'GA_CUSTOM and GA_AI_TEAMS load');
assert(T.squads.length >= 10, 'enough preset squads');
assert(T.pools.length >= 4, 'enough preset pools');
assert(new Set(T.squads.map(s => s.id)).size === T.squads.length, 'preset ids unique');
assert(new Set(T.squads.map(s => s.name)).size === T.squads.length, 'preset names unique');

for (const s of T.squads) {
  const issue = C.validate({ name: s.name, units: s.units, deck: s.deck, icon: '' });
  assert.equal(issue, '', `legal preset ${s.id}: ${issue}`);
  assert.equal(s.units.length, 3); assert.equal(s.deck.length, 9);
  assert.equal(new Set(s.deck).size, 9, `${s.id} unique deck`);
  assert(s.style && s.synergy && s.synergy.length > 30, `${s.id} has a synergy note`);
  assert(s.record && typeof s.record.wins === 'number' && s.record.losesTo.length === s.record.losses, `${s.id} record counts`);
  assert.equal(s.record.wins + s.record.losses, T.squads.length - 1, `${s.id} plays every other preset`);
  assert(s.vsHistory && typeof s.vsHistory.winRate === 'number', `${s.id} history score`);
  assert(typeof s.score === 'number' && s.score >= 0 && s.score <= 1, `${s.id} score`);
}
for (const p of T.pools) {
  const issue = C.validate({ name: p.name, units: p.units, deck: p.deck, icon: '' });
  assert.equal(issue, '', `legal pool ${p.id}: ${issue}`);
  assert(C.isPool({ units: p.units }), `${p.id} is a 4/12 pool`);
  assert(Array.isArray(p.picks), `${p.id} picks list`);
}
// Every pool with a preset pick has at least one legal preset from it.
for (const p of T.pools) {
  const legal = T.forPool(p);
  assert(legal.length >= 1, `${p.id} exposes a legal preset pick`);
  for (const s of legal) {
    assert(T.byId[s.id] || T.pools.some(q => (q.alts || []).some(a => a.id === s.id)), 'forPool returns a known preset or simulated alt');
    assert.equal(C.pickIssue(p, s), '', `${s.id} is a legal 3/9 pick from ${p.id}`);
  }
  for (const id of p.picks) assert(legal.some(s => s.id === id), `${p.id} pick ${id} is legal`);
}
// Challenger Cup variety (user 2026-12-25): many distinct pools, each generated one carries a legal simulated alt pick.
assert(T.pools.length >= 15, `enough pools for variety (${T.pools.length})`);
assert.equal(new Set(T.pools.map(p => T.keyOf(p.units))).size, T.pools.length, 'pool unit sets unique');
for (const p of T.pools.filter(p => p.id.startsWith('gen-'))) assert(p.alts?.length && T.forPool(p).some(s => s.id === p.alts[0].id), `${p.id} alt is pickable`);
// Known history opponent (the human's Wing Zero + Vidar + Unicorn) maps to counters and sorted recommendations.
const f = T.forSquad(['wing-zero-ew', 'gundam-vidar', 'unicorn-gundam']);
assert.equal(f.opponentKey, 'gundam-vidar+unicorn-gundam+wing-zero-ew');
assert(f.opponentGames > 0 && f.counters.length > 0, 'history opponent has counters');
assert.equal(f.squads.length, T.squads.length);
for (let i = 1; i < f.squads.length; i++) {
  assert((f.squads[i - 1].vsOpponent ?? -1) >= (f.squads[i].vsOpponent ?? -1), 'recommendations sorted by matchup');
}
assert.equal(T.forSquad([]).counters.length, 0, 'unknown opponent has no fake counters');

// The AI may not re-register its last 3 pools or replay its last 3 units.
assert(/freshPoolIssue/.test(read('claude-ai.js')) && /freshPickIssue/.test(read('claude-ai.js')), 'recent-pool and recent-pick refusals wired');
// Client wiring: review fires for every AI game (training included) at finish, with retry queue.
const claude = read('claude-ai.js');
assert(!/claudeMatch\(\)\s*&&\s*!st\.training/.test(claude), 'training is no longer skipped');
assert(/document\.addEventListener\("ga-game-finished"/.test(claude), 'reviews fire on finish event');
assert(/REVIEW_Q\s*=/.test(claude) && /flushReviews/.test(claude), 'reviews persist and retry');
assert(/claudePreset/.test(claude) && /training:\s*!!st\.training/.test(claude), 'review carries training/preset');
assert(/presets:\s*presets/.test(claude), 'squad payload carries presets');
assert(/presetPools:\s*\(T\(\)\?\.pools/.test(claude), 'pool payload carries presetPools');
assert(/pickPresets/.test(claude) && /x\.id === ans\?\.preset/.test(claude), 'pick resolves preset ids');
assert(/T\(\)\?\.byId\?\.\[ans\.preset\]/.test(claude), 'squad resolves preset ids');
// The catalog is a base, not a cage: AI may choose a preset and return a modified squad/pool/review.
assert(/presetEdited/.test(claude) && /claudePresetEdited/.test(claude), 'modified preset base is tracked in review');
assert(/if \(ans\?\.pool\) return \{ value: ans\.pool/.test(claude), 'pool can adapt a presetPool');
assert(/if \(ans\?\.squad\) return \{ value: ans\.squad/.test(claude), 'pick can adapt a preset');
assert(/preset && !ans\?\.squad/.test(claude) && /presetEdited = true/.test(claude), 'squad can adapt a preset');
assert(/if \(sq && preset\)/.test(claude), 'modified squad keeps its base preset id');
const game = read('game.js');
assert(/dispatchEvent\(new CustomEvent\("ga-game-finished"/.test(game), 'game dispatches finish event');
assert(game.indexOf('ga-game-finished') < game.indexOf('await wait(1500)'), 'finish event fires before the result modal wait');
const index = read('index.html');
assert(index.indexOf('ai-teams.js') > 0 && index.indexOf('ai-teams.js') < index.indexOf('claude-ai.js'), 'ai-teams.js loads before claude-ai.js');
const prompts = read('server/internal/ai/prompts.go'), py = read('remote_server.py');
for (const [name, src] of [['Go', prompts], ['Python', py]]) {
  assert(/presetPools/.test(src) && /"preset"/.test(src), `${name} prompts mention preset ids`);
  assert(/ADAPT it/.test(src) && /"review":/.test(src), `${name} prompts let AI review and adapt a chosen preset`);
  assert(!/copy that pool exactly|copy it exactly/.test(src), `${name} prompts no longer force an exact preset copy`);
  assert(/Reconstructed|reconstructed/.test(src), `${name} review handles reconstructed games`);
  assert(!/training[^\n]*never|teaches the playbook nothing/i.test(src), `${name} review does not exclude training`);
}
const goReview = read('server/internal/ai/state.go');
assert(/data\["decisions"\]/.test(goReview), 'Review accepts the game\'s own decisions (backfill)');
assert(/review: notes updated by/.test(goReview) && /review FAILED/.test(goReview), 'Review logs success and failure');
const router = read('server/internal/httpapi/router.go');
assert(!/skipped.*guest game/.test(router), 'review route is not owner/guest gated');
console.log('✓ AI preset catalog, review loop and prompts are wired');
