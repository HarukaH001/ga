// VS CLAUDE dossier: the engine-computed legal actions of every unit on the board, both sides,
// in activation order, plus the unplayed open-deck cards the opponent could still hold - and
// the bookkeeping blocks added after the 2026-12-22 loss (closed roster, squad engine, damage
// bank, idle price, role drift, crate equity, upgrade routing, plan ledger, grounding check).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),A=require(base+'ai.js'),src=fs.readFileSync(base+'game.js','utf8');
D.map=D.maps['azure-fang'];
D.customTeams={...(D.customTeams||{}),tf:{name:'f',units:['wing-zero-ew','gundam-vidar','hero-gundam'],deck:[]},tz:{name:'z',units:['barbatos-lupus-rex','pharact','gundam-epyon'],deck:[]}};
const state=E.setupGame(()=>.5,{fed:'tf',zeon:'tz'});state.scenarioId='azure-fang';state.garrisons=[];state.energy=[];state.upgrades=[];
state.usedTactics=new Set();state.hands={fed:['systematic-elimination'],zeon:[]};
const c={D,E,A,state,Infinity,Math,Map,Set,Object,Array,String,JSON,aiTeam:'zeon',deckList:t=>t==='fed'?['systematic-elimination','quick-block']:[],
  isUsed:()=>false,getTactic:id=>({id,name:id,timing:'COMMAND',textEn:'Deal 2 damage to an enemy.'}),
  claudeMeter:new Map(),claudeLedger:[],claudePlanAudit:[],claudePlanByUnit:new Map()};
vm.createContext(c);
const grab=name=>{const start=src.indexOf('  function '+name+'(');assert(start>=0,name);return src.slice(start,src.indexOf('\n  function ',start+1));};
vm.runInContext(grab('dashBonus')+'\n'+grab('claudeReachAttacks'),c);
// claudeDossier and the bookkeeping block that follows it, up to the activation prompt builder
const dstart=src.indexOf('  function claudeDossier('),dend=src.indexOf('  // One prompt plans the whole activation');
assert(dstart>=0&&dend>dstart,'dossier + bookkeeping block found');
vm.runInContext(src.slice(dstart,dend),c);
const put=(id,q,r,x)=>{const u=state.units.find(u=>u.originalId===id||u.id===id);assert(u,id);Object.assign(u,{q,r,zone:'board',hp:u.maxHp,statuses:{}},x);return u;};
for(const u of state.units)u.zone='reserve';
const me=put('pharact',12,7,{nextAt:18}),ally=put('gundam-epyon',11,6,{nextAt:14});
const wing=put('wing-zero-ew',7,6,{nextAt:15}),vid=put('gundam-vidar',6,5,{nextAt:16});
const d=c.claudeDossier(me);
assert(!d.units.some(u=>u.id===me.id),'the active unit is not in its own dossier');
const enemy=d.units.filter(u=>u.side==='enemy'),yours=d.units.filter(u=>u.side==='you');
assert(enemy.some(u=>u.id===wing.id)&&yours.some(u=>u.id===ally.id),'both sides listed');
assert(d.units[0].tl<=d.units[d.units.length-1].tl,'sorted by activation order');
const wh=enemy.find(u=>u.id===wing.id).hits;
assert(wh.length,'enemy hits computed');
assert(wh.every(h=>typeof h.kill==='number'&&typeof h.dmg==='number'&&Array.isArray(h.from)&&h.w&&h.tgt&&h.tgtId),'each hit: weapon, target id+name, kill %, dmg, from-hex');
assert.deepEqual([wing.q,wing.r],[7,6],'positions restored');
assert.deepEqual([wing.q,wing.r],[7,6],'enemy position restored after reach scan');
assert(wh.some(h=>h.from&&h.from[0]!==wing.q),'hits include after-Advance options');
assert(!enemy.some(u=>u.hits.some(h=>/tactic/i.test(h.w))),'enemy hits use printed weapons only');
assert(Array.isArray(d.enemyCards)&&d.enemyCards.length===2,'unplayed open-deck cards listed');
assert(d.enemyCards.every(k=>typeof k.p==='number'&&k.p>0&&k.t),'each with an in-hand chance and timing');
assert(wh.every(h=>typeof h.gap==='number'&&h.gap>=0),'each enemy hit prices the TL gap it opens');
assert(wh.every(h=>typeof h.sc==='number'),'each hit carries the bot evaluation score');
assert(wh[0].top&&wh.slice(1).every(h=>!h.top),'the bot best is flagged once, first');

// --- closed roster: every live unit, both sides, with ids the answer must stay inside -------
assert(Array.isArray(d.roster.units),'roster.units is a list');
const rost=d.roster.units.map(u=>u.id);
assert(rost.includes(me.id)&&rost.includes(wing.id)&&rost.includes(vid.id),'roster carries every live unit, including the active one and the enemy');
assert(d.roster.units.every(u=>u.side==='you'||u.side==='enemy'),'each roster unit is marked you/enemy');
assert(/only units in this game/.test(d.roster.note),'the roster says it is closed');

// --- engine: the squad's combo priced as it stands, not as printed ---------------------------
assert(Array.isArray(d.engine.units),'engine.units is a list');
assert(d.engine.units.every(x=>x.id&&Array.isArray(x.links)),'each engine unit: real id + its links');
assert(d.engine.units.some(x=>x.id===ally.id||x.id===me.id),'the engine prices your own squad');

// --- damage bank: per enemy, what your unspent units can still add, and what it hits back for
assert(Array.isArray(d.bank.rows),'bank.rows is a list');
assert(d.bank.rows.some(r=>r.id===wing.id),'the bank covers each enemy on the board');
for(const r of d.bank.rows){
  assert(typeof r.ready==='number'&&typeof r.enough==='boolean','bank row: ready damage + enough-kill flag');
  for(const p of r.parts){
    assert(p.unit&&p.w&&typeof p.dmg==='number','bank part: unit, weapon, damage');
    assert(typeof p.reply==='string'&&p.reply.length,'bank part prices the target reply (2-ply per pair)');
  }
}

// --- idle price: what a no-damage activation gives up ----------------------------------------
assert(typeof d.idle.bestAttackNow==='string'||d.idle.bestAttackNow===null,'idle.bestAttackNow');
assert(Array.isArray(d.idle.bankedEnergy)&&typeof d.idle.note==='string','idle prices banked Energy and says why it is 0 VP');
assert('energizeSinks' in d.idle&&'handsOver' in d.idle,'idle names the sinks and the enemy activation it hands over');

// --- roles: tactical job read from the kit, plus the counters that show drift ----------------
assert(Array.isArray(d.roles)&&d.roles.length,'roles lists your units');
assert(d.roles.every(r=>r.id&&typeof r.role==='string'&&typeof r.acts==='number'&&typeof r.attacks==='number'),'role row: id, tactical role, activations, attacks');
assert(d.roles.every(r=>!/The Battle Begins|Protective Heroine|Rookie Artillery/.test(r.role)),'the role is tactical, not the printed flavour title');
assert(d.roles.every(r=>typeof r.challenges==='string'&&'closestEnemyHexes' in r),'role row: Challenges taken/offered, closest enemy hexes');

// --- carry map equity + upgrade routing -----------------------------------------------------
assert(d.crates&&Array.isArray(d.crates.carriers)&&Array.isArray(d.crates.ground),'azure-fang exposes crate equity');
assert(d.crates.ground.every(o=>typeof o.vp==='number'&&Array.isArray(o.at)),'ground crates carry VP and a hex');
assert(Array.isArray(d.upgradeValue)&&d.upgradeValue.length,'upgradeValue lists your units');
assert(d.upgradeValue.every(x=>x.id&&Array.isArray(x.value)&&x.value.some(v=>/STRENGTH/.test(v))&&x.value.some(v=>/SPEED/.test(v))),'each unit: what STRENGTH and SPEED are worth on it');

// --- plan ledger / audit surface ------------------------------------------------------------
assert(Array.isArray(d.ledger)&&Array.isArray(d.planAudit),'ledger and planAudit are always present');
c.claudeAudit(ally.id,'attack Beam Rifle -> wing','missed','energized instead');
assert(c.claudeLedgerView().length===0,'the ledger only shows what the model wrote');
c.claudeLedger=[{unit:ally.id,intent:'shoot the crate carrier',target:wing.id}];
assert(c.claudeLedgerView()[0].stale===false,'a live ledger entry is not stale');
c.claudeLedger=[{unit:'wing-zero-ew-fed-9',intent:'charge',target:null}];
assert(c.claudeLedgerView()[0].stale===true,'an entry about a unit that is not in the game is marked stale');

// --- grounding: a name outside the roster is a hallucination, not a plan ---------------------
assert(c.claudeGroundIssue({next:{unit:'wing-zero-ew-fed-9'}}),'phantom next.unit flagged');
assert(c.claudeGroundIssue({next:{unit:wing.id}})===null,'a real id passes');
assert(c.claudeGroundIssue({primary:'attack Beam Rifle -> Gundam Calibarn'}),'phantom attack target flagged');
assert(c.claudeGroundIssue({primary:'attack Beam Rifle -> Garrison'})===null,'a Garrison shot is not a phantom unit');
assert(c.claudeGroundIssue({ledger:[{unit:'calibarn-fed-4',intent:'x',target:null}]}),'phantom ledger unit flagged');

// --- the payload stays a prompt, not a document ---------------------------------------------
const json=JSON.stringify(d);
assert(json.length<24000,`dossier payload ${json.length} chars - keep it readable`);
console.log(`✓ dossier: legal actions both sides + roster/engine/bank/idle/roles/crates/ledger/grounding (${json.length} chars)`);
