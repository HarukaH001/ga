// User 2026-12-19: the human's Guncannon [In Position] used Challenge and the AI never saw it coming.
// Attack options must say which enemy can swap in (own Challenge, or Interception while unplayed) and the odds against it;
// the AI's own hex danger must list its Challenge cover.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),A=require(base+'ai.js'),src=fs.readFileSync(base+'game.js','utf8');
D.map=D.maps['azure-fang'];
D.customTeams={...(D.customTeams||{}),tf:{name:'f',units:['pa-guncannon','pa-guntank','dx-gundam'],deck:[]},tz:{name:'z',units:['pa-gundam','gundam-epyon','pharact'],deck:[]}};
const state=E.setupGame(()=>.5,{fed:'tf',zeon:'tz'});state.scenarioId='azure-fang';state.garrisons=[];state.energy=[];state.upgrades=[];state.hands={fed:['x'],zeon:['y']};
let deck=[];
const c={D,E,A,state,Infinity,Math,Map,isAiTeam:t=>t==='zeon',deckList:()=>deck,isUsed:()=>false,getTactic:id=>({name:id}),dxIs:(u,id)=>(u.originalId||u.id)===id};vm.createContext(c);
for(const name of ['dashBonus','weaponRange','claudeEnemyReach','claudeHexStakes','claudeChallengeNote','claudeAttackText']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
const U=id=>state.units.find(u=>u.originalId===id),put=(id,q,r,x)=>Object.assign(U(id),{q,r,zone:'board'},x);
for(const u of state.units)u.zone='reserve';
const gc=put('pa-guncannon',6,6),tank=put('pa-guntank',6,7),dxg=put('dx-gundam',8,6),ai=put('pa-gundam',6,9);
const att=A.attacksFrom(state,ai,D,E).find(a=>a.target===tank&&a.weapon.name==='Beam Rifle');assert(att,'Gundam can shoot Guntank');
const txt=c.claudeAttackText(att,0,ai);
assert(/enemy may CHALLENGE before the roll: Guncannon \[In Position\] HP12 swaps onto 6,7 and takes this attack instead of Guntank/.test(txt),txt);
assert(/its own Challenge ability; vs it ~\d/.test(txt),txt);
assert(!/Gundam \[Committed/.test(txt),'DX Gundam has no Challenge and no Interception: '+txt);
assert.deepEqual([gc.q,gc.r,tank.q,tank.r],[6,6,6,7],'positions restored');
deck=['interception'];assert(/Gundam \[Committed to the End\] HP\d+ swaps .*with Interception, not played yet/.test(c.claudeAttackText(att,0,ai)),'Interception counted while unplayed');
state.hands.fed=[];assert(!/Committed/.test(c.claudeAttackText(att,0,ai)),'no cards in hand: no Interception');
// The AI side: its Gundam [Elite Mobile Suit] covers an ally in Range 2.
const ph=put('pharact',6,10,{hp:5});state.hands.fed=['x'];
const stakes=c.claudeHexStakes(ph,6,10,c.claudeEnemyReach(ph));
assert(/cover: your Gundam \[Elite Mobile Suit\] HP17 can Challenge/.test(stakes),stakes);
console.log('✓ attack options and hex danger show Challenge swaps (own ability, Interception, cover)');
