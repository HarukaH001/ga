// Cross-device save pill: the sync states visible on the game screen (sync.js -> game.js).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync(require('path').resolve(__dirname,'..')+'/game.js','utf8');
const c={Date,console,$:()=>null,addEventListener:()=>{},setInterval:()=>{},globalThis:{GA_SYNC:undefined}};
vm.createContext(c);
const start=src.indexOf('  function syncPillText(');
assert(start>=0,'syncPillText exists');
vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);
const f=c.syncPillText,now=Date.now();
assert.deepEqual(f({phase:'ok',dirty:0}),{t:'☁ ซิงก์แล้ว',c:'ok'});
assert.deepEqual(f({phase:'ok',dirty:2}),{t:'☁ รอซิงก์',c:'wait'});
assert.deepEqual(f({phase:'syncing',dirty:1}),{t:'⟳ ซิงก์…',c:'busy'});
assert.deepEqual(f({phase:'offline',dirty:1}),{t:'☁ ออฟไลน์ · เซฟเฉพาะเครื่องนี้',c:'off'});
assert.deepEqual(f({phase:'ok',dirty:0,pulled:now}),{t:'☁ รับเซฟจากอีกเครื่องแล้ว',c:'pulled'},'a fresh arrival from another device wins');
assert.deepEqual(f({phase:'ok',dirty:0,pulled:now-20000}),{t:'☁ ซิงก์แล้ว',c:'ok'},'an old arrival falls back to the synced state');
assert.equal(f(null),null,'no sync module (static host): nothing shown');
assert.equal(f({phase:'idle'}),null,'before the first sync: nothing claimed yet');
console.log('✓ sync pill states');
