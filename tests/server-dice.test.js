// Server dice (user 2026-12-25): game.js takes dice from the /api/dice pool; Math.random only while the pool is empty.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync(require('path').resolve(__dirname,'..','game.js'),'utf8');
const start=src.indexOf('  const DICE_POOL=');const end=src.indexOf('  function RND()');
assert(start>0&&end>start,'pool code found');
(async()=>{
  let calls=0;
  const c={HEADLESS:false,location:{protocol:'https:'},Math,Array,
    fetch:url=>{calls++;assert.equal(url,'/api/dice?n=256');return Promise.resolve({ok:true,json:()=>Promise.resolve({r:Array.from({length:256},(_,i)=>i/256).concat([1,-1,'x'])})});}};
  vm.createContext(c);c.globalThis=c;
  vm.runInContext(src.slice(start,end)+';this.take=serverRandom;this.fb=()=>diceFallbacks;this.pool=()=>DICE_POOL.length;',c);
  assert.equal(calls,1,'pool is filled at load');
  await new Promise(r=>setTimeout(r,0));
  assert.equal(c.pool(),256,'bad values (1, -1, text) are dropped');
  assert.equal(c.take(),0);assert.equal(c.take(),1/256);assert.equal(c.fb(),0,'no fallback while the pool has numbers');
  for(let i=0;i<127;i++)c.take();
  assert.equal(calls,2,'refills once below 128');
  c.fetch=()=>{calls++;return Promise.reject(new Error('offline'));};
  for(let i=0;i<300;i++){const v=c.take();assert(v>=0&&v<1);}
  assert(c.fb()>0,'empty pool falls back to Math.random');
  console.log('✓ server dice pool: fill, refill, filter, fallback');
})().catch(e=>{console.error(e);process.exit(1);});
