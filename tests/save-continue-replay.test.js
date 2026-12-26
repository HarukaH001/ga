// CONTINUE must resume the FULL match history: the save checkpoint persists the replay snapshots
// and the command/dice tape in ga-replay-v1 (synced like the save) and restores them before
// restoreGame, so a finished record still has the whole replay/commands/rand stream.
const fs=require('fs'),path=require('path'),assert=require('assert');
const root=path.resolve(__dirname,'..');
const game=fs.readFileSync(path.join(root,'game.js'),'utf8');
const sync=fs.readFileSync(path.join(root,'sync.js'),'utf8');
const go=fs.readFileSync(path.join(root,'server/internal/history/history.go'),'utf8');
const py=fs.readFileSync(path.join(root,'match_history.py'),'utf8');
const index=fs.readFileSync(path.join(root,'index.html'),'utf8');
assert(/SAVE_KEY="ga-save-v1",REPLAY_KEY="ga-replay-v1"/.test(game),'REPLAY_KEY defined');
assert(/function persistReplay\(\)/.test(game),'persistReplay exists');
assert(/function checkpoint\(idle=false\) \{[\s\S]*?persistReplay\(\);/.test(game),'checkpoint persists replay+commands');
assert(/async function loadReplaySave\(id,slot\)/.test(game),'loadReplaySave exists');
assert(/const restoredReplay=await loadReplaySave\(cur\.g\.state\.startedAt,i\)[\s\S]*?restoreGame\(cur\.body/.test(game),'CONTINUE awaits loadReplaySave before restoreGame');
assert(/dropSlot\(gameSlot\(state\.startedAt\)\)/.test(game),'finish clears the replay stash');
assert(/if\(!CMD\.replay\)\{ replayBuf=\[\]; CMD\.on=true;/.test(game),'new live game starts a fresh replay/command buffer');
assert(/ga-save-v1\|ga-train-v1\|ga-replay-v1/.test(sync),'sync.js syncs ga-replay-v1');
assert(/ga-save-v1\|ga-train-v1\|ga-replay-v1/.test(go),'Go KV accepts ga-replay-v1');
assert(/ga-save-v1\|ga-train-v1\|ga-replay-v1/.test(py),'Python KV accepts ga-replay-v1');
assert(/sync\.js\?v=8/.test(index)&&/game\.js\?v=beta15-7-\d{3}/.test(index),'client cache-bust bumped');
// The stash size cap must stay under the server's 600k KV value limit.
const m=game.match(/REPLAY_SAVE_MAX=(\d+)/);assert(m&&+m[1]<600000,'REPLAY_SAVE_MAX below server KV cap');
console.log('✓ save/continue persists and restores the full replay + command stream');
// Dice tape survives a big replay save: snapshots are thinned before commands/rand are dropped (user 2026-12-25).
{
  const body=game.slice(game.indexOf('  function persistReplay()'),game.indexOf('  async function loadReplaySave('));
  assert(/r\.length>1\?\{\.\.\.p,replay:/.test(body)&&!/i<2\?p\.rand/.test(body),'persistReplay thins snapshots before dropping the dice tape');
  console.log('✓ replay save keeps the dice tape while snapshots can still be thinned');
}
