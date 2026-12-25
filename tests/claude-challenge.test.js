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
const c={D,E,A,state,Infinity,Math,Map,isAiTeam:t=>t==='zeon',deckList:()=>deck,isUsed:()=>false,getTactic:id=>({name:id}),AIX:null,dxIs:(u,id)=>(u.originalId||u.id)===id};vm.createContext(c);
for(const name of ['dashBonus','weaponRange','claudeEnemyReach','claudeHexStakes','claudeKillAll','claudeChallengeNote','claudeReachAttacks','claudeHexNote']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
const U=id=>state.units.find(u=>u.originalId===id),put=(id,q,r,x)=>Object.assign(U(id),{q,r,zone:'board'},x);
for(const u of state.units)u.zone='reserve';
const gc=put('pa-guncannon',6,6),tank=put('pa-guntank',6,7),dxg=put('dx-gundam',8,6),ai=put('pa-gundam',6,9);
const att=A.attacksFrom(state,ai,D,E).find(a=>a.target===tank&&a.weapon.name==='Beam Rifle');assert(att,'Gundam can shoot Guntank');
// User 2026-12-25: the printed PA01-U02 Guncannon has no Challenge.
const txt=c.claudeChallengeNote(ai,att);
assert(!/Guncannon/.test(txt),'Guncannon [In Position] has no Challenge: '+txt);
assert(!gc.challenge&&gc.response3?.id!=='challenge','no Challenge on the Guncannon card data');
assert(!/Gundam \[Committed/.test(txt),'DX Gundam has no Challenge and no Interception: '+txt);
assert.deepEqual([gc.q,gc.r,tank.q,tank.r],[6,6,6,7],'positions restored');
deck=['interception'];assert(/Gundam \[Committed to the End\] HP\d+ swaps .*with Interception, not played yet/.test(c.claudeChallengeNote(ai,att)),'Interception counted while unplayed');
state.hands.fed=[];assert(!/Committed/.test(c.claudeChallengeNote(ai,att)),'no cards in hand: no Interception');
// The AI side: its Gundam [Elite Mobile Suit] covers an ally in Range 2.
const ph=put('pharact',6,10,{hp:5});state.hands.fed=['x'];
const stakes=c.claudeHexStakes(ph,6,10,c.claudeEnemyReach(ph));
assert(/cover: your Gundam \[Elite Mobile Suit\] HP17 can Challenge/.test(stakes),stakes);
console.log('✓ attack options and hex danger show Challenge swaps (own ability, Interception, cover)');
// User 2026-12-19: "auto is bad, it decides life or death": the AI chooses its own Challenge from full odds.
{
  for(const u of state.units)u.zone='reserve';state.hands={fed:['x'],zeon:['y']};deck=[];
  const g=put('pa-gundam',6,6,{hp:17}),tank=put('pa-guntank',6,8,{hp:3}),foe=put('gundam-epyon',6,9);
  // pa-guntank is on fed in this squad; make it the AI's ally of Gundam for this case
  tank.team=g.team;foe.team=g.team==='fed'?'zeon':'fed';
  let asked=null,answer={use:'C0'};
  Object.assign(c,{featureAt:()=>null,timedOut:()=>false,claudeActive:t=>t===g.team,claudeAsk:(k,p,cb)=>{asked={k,p};cb(answer);},uniCombatBlocked:()=>false,responseCardReady:()=>false,
    addLog(){},renderAll(){},clearAdvanceUndo(){},afterUnitMove:(u,w,cb)=>cb(),showAiTacticCard:(k,cb)=>cb(),useResponse(){},exChoose(){throw new Error('bot rule used');}});
  vm.runInContext(src.slice(src.indexOf('  function exOfferChallenge('),src.indexOf('\n  function ',src.indexOf('  function exOfferChallenge(')+1)),c);
  const w=foe.weapons[0];let targets=[tank],done=false;
  c.exOfferChallenge(foe,targets,()=>done=true,w);
  assert.equal(asked.k,'challenge');assert(/^C0: Gundam \[Elite Mobile Suit\] \(HP 17\/17.*swaps with Guntank .*If you pass: Guntank .*takes it, ~.*kill \d+%\. If you swap: Gundam \[Elite Mobile Suit\] takes it/.test(asked.p.options[0]),asked.p.options[0]);
  assert(/Gundam \[Elite Mobile Suit\] ends at 6,8.*danger/.test(asked.p.options[0]),'new-hex danger shown: '+asked.p.options[0]);
  assert(/AFTER THE SWAP: Gundam \[Elite Mobile Suit\] ends at 6,8.*\(was 6,6\) \| enemies: Gundam Epyon 1 hexes \| attacks from here with no move: .*Gundam Epyon/.test(asked.p.options[0]),'position info: '+asked.p.options[0]);
  assert(done&&targets[0]===g&&g.r===8&&tank.r===6,'swap applied');
  answer={use:null};E.swapChallenge(g,tank);targets=[tank];done=false;c.exOfferChallenge(foe,targets,()=>done=true,w);
  assert(done&&targets[0]===tank&&tank.r===8,'pass keeps the defender');
  console.log('✓ the AI decides its own Challenge with odds for both units');
}
// User 2026-12-25: after the fix, a CONTINUEd game still let the AI's Guncannon Challenge (the save kept the old card copy).
{
  const k={D};vm.createContext(k);const i=src.indexOf('  function syncCardAbilities(');vm.runInContext(src.slice(i,src.indexOf('\n  function ',i+1)),k);
  const old={units:[{id:'pa-guncannon-zeon-2',originalId:'pa-guncannon',challenge:true,response3:{id:'challenge'}},{id:'pa-gundam-fed-1',originalId:'pa-gundam'}]};
  k.syncCardAbilities(old);
  assert(!old.units[0].challenge&&!old.units[0].response3,'stale Challenge dropped on restore');
  assert(old.units[1].challenge&&old.units[1].response3.id==='challenge','printed Challenge kept');
  console.log('✓ a restored save takes the current card abilities');
}
