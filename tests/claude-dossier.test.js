// VS CLAUDE dossier: the engine-computed legal actions of every unit on the board, both sides,
// in activation order, plus the unplayed open-deck cards the opponent could still hold.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),A=require(base+'ai.js'),src=fs.readFileSync(base+'game.js','utf8');
D.map=D.maps['azure-fang'];
D.customTeams={...(D.customTeams||{}),tf:{name:'f',units:['wing-zero-ew','gundam-vidar','hero-gundam'],deck:[]},tz:{name:'z',units:['barbatos-lupus-rex','pharact','gundam-epyon'],deck:[]}};
const state=E.setupGame(()=>.5,{fed:'tf',zeon:'tz'});state.scenarioId='azure-fang';state.garrisons=[];state.energy=[];state.upgrades=[];
state.usedTactics=new Set();state.hands={fed:['systematic-elimination'],zeon:[]};
const c={D,E,A,state,Infinity,Math,Map,aiTeam:'zeon',deckList:t=>t==='fed'?['systematic-elimination','quick-block']:[],
  isUsed:()=>false,getTactic:id=>({name:id,timing:'COMMAND',textEn:'Deal 2 damage to an enemy.'})};
vm.createContext(c);
for(const name of ['dashBonus','claudeReachAttacks','claudeDossier']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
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
assert(wh.every(h=>typeof h.kill==='number'&&typeof h.dmg==='number'&&Array.isArray(h.from)&&h.w&&h.tgt),'each hit: weapon, target, kill %, dmg, from-hex');
assert.deepEqual([wing.q,wing.r],[7,6],'positions restored');
assert.deepEqual([wing.q,wing.r],[7,6],'enemy position restored after reach scan');
assert(wh.some(h=>h.from&&h.from[0]!==wing.q),'hits include after-Advance options');
assert(!enemy.some(u=>u.hits.some(h=>/tactic/i.test(h.w))),'enemy hits use printed weapons only');
assert(Array.isArray(d.enemyCards)&&d.enemyCards.length===2,'unplayed open-deck cards listed');
assert(d.enemyCards.every(k=>typeof k.p==='number'&&k.p>0&&k.t),'each with an in-hand chance and timing');
assert(wh.every(h=>typeof h.gap==='number'&&h.gap>=0),'each enemy hit prices the TL gap it opens');
assert(wh.every(h=>typeof h.sc==='number'),'each hit carries the bot evaluation score');
assert(wh[0].top&&wh.slice(1).every(h=>!h.top),'the bot best is flagged once, first');
console.log('✓ dossier: both sides\' legal actions, activation order, open-deck possible cards');
