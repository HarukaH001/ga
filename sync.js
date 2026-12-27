/* Saved teams follow the account: copies the team keys of localStorage to the Pi (/api/sync) and back.
   localStorage stays the working copy, so the game still works offline or as static files.
   First sync on a device merges: a local team whose slot is taken on the server moves to a free slot
   (or, with no free slot, is kept on this device under ga-sync-backup:<key>). Later, newest write wins per key. */
(function(root){
'use strict';
// The games in progress too (ga-save-v1 and :1, :2 = 3 slots, game.js): CONTINUE on any device. Settings too (sound, language, PLAY choices, AI team style, 3/9 presets): they follow the player to every device.
const SYNCED=/^(ga-custom-(slot|draft)-v1:[0-4]|ga-custom-pick-v1:(cc-(p[12]-)?)?[0-4]|ga-cc-pool-v1|ga-volume-v1|ga-play-v1|ga-ai-style-v1|ga-language|ga-pick-presets-v1|ga-drill-v1|ga-save-v1|ga-train-v1|ga-replay-v1|ga-(save|train|replay)-v1:[12])$/, META='ga-sync-v1', LEGACY='ga-custom-teams-v1', SLOT='ga-custom-slot-v1:';
const ls=(()=>{try{return root.localStorage;}catch(_){return null;}})();
if(!ls||!root.fetch||!/^https?:$/.test(root.location?.protocol||''))return;
const P=Storage.prototype,set=P.setItem,rem=P.removeItem,get=k=>P.getItem.call(ls,k);
const write=(k,v)=>v===null?rem.call(ls,k):set.call(ls,k,v);  // raw: server values don't count as local edits
let meta;try{meta=JSON.parse(get(META));}catch(_){}
if(!meta?.dirty)meta={rev:0,dirty:{},first:true};
let first=!!meta.first;  // stays set until a pull succeeds, so an offline first visit still merges later
const saveMeta=()=>{try{set.call(ls,META,JSON.stringify(meta));}catch(_){}};
let timer=0,running=null,again=false;
// Visible sync state (user 2026-12-20): phase + pending keys + when a save arrived from another
// device, broadcast as a `ga-sync` event and readable via GA_SYNC.state() for the game-screen pill.
const state={phase:'idle',at:0,dirty:0,pulled:0};
function setPhase(phase){state.phase=phase;state.at=Date.now();state.dirty=Object.keys(meta.dirty).length;try{root.dispatchEvent(new CustomEvent('ga-sync',{detail:{...state}}));}catch(_){}}
function mark(k){meta.dirty[k]=1;saveMeta();state.dirty=Object.keys(meta.dirty).length;setPhase(running?'syncing':'dirty');clearTimeout(timer);timer=setTimeout(run,600);}
P.setItem=function(k,v){set.call(this,k,v);if(this===ls&&SYNCED.test(k))mark(k);};
P.removeItem=function(k){rem.call(this,k);if(this===ls&&SYNCED.test(k))mark(k);};
const empty=v=>v==null||v==='null';
async function api(body){const r=await fetch('/api/sync'+(body?'':'?since='+meta.rev),body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});if(!r.ok)throw Error('sync '+r.status);return r.json();}
async function pull(){
 const {rev,items}=await api();const changed=[],clash=[];
 // Undo and replay data last: when this device's storage is full they are skipped, never a save or a team.
 const extra=k=>/^ga-(train|replay)-/.test(k);
 for(const [k,v] of Object.entries(items||{}).sort((a,b)=>extra(a[0])-extra(b[0]))){
  if(!SYNCED.test(k))continue;const local=get(k);
  if(local===v)continue;
  if(meta.dirty[k]){if(first&&!empty(v)){if(empty(local)){write(k,v);changed.push(k);delete meta.dirty[k];}else clash.push([k,v,local]);}continue;}  // local edit not pushed yet: it wins
  try{write(k,v);}catch(e){if(!extra(k))throw e;continue;}
  changed.push(k);
 }
 for(const [k,v,local] of clash){  // only on a device's first sync: keep both
  write(k,v);changed.push(k);
  const free=k.startsWith(SLOT)&&[0,1,2,3,4].map(i=>SLOT+i).find(s=>empty(get(s))&&!clash.some(c=>c[0]===s));
  if(free)P.setItem.call(ls,free,local);else{delete meta.dirty[k];try{set.call(ls,'ga-sync-backup:'+k,local);}catch(_){}}
 }
 meta.rev=rev;first=meta.first=false;saveMeta();
 if(changed.some(k=>/^ga-(save|train)-v1/.test(k)))state.pulled=Date.now();
 for(const key of changed)try{root.dispatchEvent(new StorageEvent('storage',{key}));}catch(_){}
}
async function push(){
 for(const k of Object.keys(meta.dirty)){  // one key per request: team icons can be large
  const v=get(k);await api({items:{[k]:v}});
  if(get(k)===v){delete meta.dirty[k];saveMeta();}
 }
}
function run(){if(running){again=true;return running;}running=(async()=>{setPhase('syncing');try{await pull();await push();setPhase('ok');}catch(_){setPhase('offline');/* offline or signed out: retry later */}finally{running=null;if(again){again=false;run();}}})();return running;}
if(first){
 // Old single-key saves become per-slot keys, then every team on this device is offered to the account.
 try{const list=JSON.parse(get(LEGACY));if(Array.isArray(list))list.forEach((t,i)=>{if(i<5&&t&&get(SLOT+i)===null)set.call(ls,SLOT+i,JSON.stringify(t));});}catch(_){}
 for(let i=0;i<ls.length;i++){const k=ls.key(i);if(SYNCED.test(k)&&!empty(get(k)))meta.dirty[k]=1;}
}
run();
root.addEventListener('focus',()=>run());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)run();});
root.GA_SYNC={run,state:()=>({...state})};
})(window);
