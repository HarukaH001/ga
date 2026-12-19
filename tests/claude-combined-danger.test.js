// Game 2026-12-19 09:43: Pharact (11 HP, crate) saw Wing Zero 2% / 49% with Systematic Elimination and stayed;
// Wing Zero + Vidar both act before it again, so the hex must show the combined odds (~80% with the card).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),A=require(base+'ai.js'),src=fs.readFileSync(base+'game.js','utf8');
D.map=D.maps['azure-fang'];
D.customTeams={...(D.customTeams||{}),tf:{name:'f',units:['wing-zero-ew','gundam-vidar','hero-gundam'],deck:[]},tz:{name:'z',units:['barbatos-lupus-rex','pharact','gundam-epyon'],deck:[]}};
const state=E.setupGame(()=>.5,{fed:'tf',zeon:'tz'});state.scenarioId='azure-fang';state.garrisons=[];state.energy=[];state.upgrades=[];state.hands={fed:['x','y'],zeon:[]};
const c={D,E,A,state,Infinity,Math,Map,isAiTeam:t=>t==='zeon',deckList:t=>t==='fed'?['systematic-elimination','quick-block']:[],isUsed:()=>false,getTactic:id=>({name:id})};vm.createContext(c);
for(const name of ['dashBonus','weaponRange','claudeEnemyReach','claudeKillAll','claudeHexStakes']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
const U=id=>state.units.find(u=>u.originalId===id),put=(id,q,r,x)=>Object.assign(U(id),{q,r,zone:'board'},x);
const ph=put('pharact',12,7,{hp:11,nextAt:18}),wing=put('wing-zero-ew',7,6,{nextAt:15,energy:0}),vid=put('gundam-vidar',6,5,{nextAt:16,energy:1});
wing.upgrades={...wing.upgrades,strength:1,shield:1};vid.upgrades={...vid.upgrades,strength:1};
for(const id of ['hero-gundam','barbatos-lupus-rex','gundam-epyon'])U(id).zone='reserve';
state.objectives.forEach(o=>Object.assign(o,{owner:null,carrierId:null}));
const [o1,,o3]=state.objectives;Object.assign(o1,{owner:'fed',carrierId:vid.id,q:vid.q,r:vid.r});Object.assign(o3,{owner:'fed',carrierId:wing.id,q:wing.q,r:wing.r});
const reach=c.claudeEnemyReach(ph),stay=c.claudeHexStakes(ph,12,7,reach);
const m=/COMBINED: Wing Gundam Zero \[EW\] \+ Gundam Vidar all act before you \(tick 18\+\): kill (\d+)%, (\d+)% if Wing Gundam Zero \[EW\] also plays systematic-elimination/.exec(stay);
assert(m,stay);assert(+m[1]>20&&+m[2]>=75,`combined odds ${m[1]}% / ${m[2]}%`);
assert.deepEqual({q:ph.q,r:ph.r},{q:12,r:7},'position restored');
ph.nextAt=15;assert(!/COMBINED/.test(c.claudeHexStakes(ph,12,7,reach)),'Vidar acts after us: no combined line');
assert(!/COMBINED/.test(c.claudeHexStakes(ph,14,7,reach)),'safe hex has no combined line');
console.log('✓ hex danger combines every enemy that acts before the unit, with their best unplayed Tactic');
