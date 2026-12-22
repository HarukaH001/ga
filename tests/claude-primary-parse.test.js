// VS CLAUDE: the engine executes the Primary Action the model actually WROTE.
// 2026-12-22: 14 of 35 plans were unreadable ("no action", "A0: Beam Rifle TL4 S6 -> Garrison ...",
// "attack 13,6"), so the engine asked a second question mid-activation and the model re-answered
// the Dash it had already decided. Reading the answer is the engine's job; the choice stays the model's.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),A=require(base+'ai.js'),src=fs.readFileSync(base+'game.js','utf8');
D.map=D.maps['azure-fang'];
D.customTeams={...(D.customTeams||{}),tf:{name:'f',units:['wing-zero-ew','gundam-vidar','hero-gundam'],deck:[]},tz:{name:'z',units:['barbatos-lupus-rex','pharact','gundam-epyon'],deck:[]}};
const state=E.setupGame(()=>.5,{fed:'tf',zeon:'tz'});state.scenarioId='azure-fang';
state.garrisons=[];state.energy=[];state.upgrades=[];state.statuses={};
let attacksRun=[],movesStarted=[],energized=0,logged=[];
const c={D,E,A,state,Infinity,Math,Map,Set,Object,Array,String,JSON,aiTeam:'zeon',mode:null,
  claudePlan:{action:{}},claudeAttackList:[],claudeMeter:new Map(),claudePlanByUnit:new Map(),
  claudeClip:(x,n=110)=>String(x??'').slice(0,n),onBase:()=>false,
  addLog:s=>logged.push(String(s)),
  aiRunAttack:(u,a)=>attacksRun.push(a),
  startMove:()=>{movesStarted.push(1);return true;},
  afterUnitMove:()=>{},scheduleAiResolveMode:()=>{},aiWaitForSettled:()=>{},aiFinishTurn:()=>{},
  rescueGarrison:()=>{},handleAction:a=>{if(a==='energize')energized++;},scheduleAiCallback:()=>{},
  claudeIntentDone:()=>{},AI_PACE:{between:1}};
vm.createContext(c);
const grab=name=>{const start=src.indexOf('  function '+name+'(');assert(start>=0,name);return src.slice(start,src.indexOf('\n  function ',start+1));};
const block=src.slice(src.indexOf('  const claudeFlat='),src.indexOf('  function aiUseAnnihilateFollowUp'));
assert(block.includes('function claudeResolvePrimary')&&block.includes('function claudePrimary'),'resolver block found in game.js');
vm.runInContext(grab('dashBonus')+'\n'+grab('claudeAttacks')+'\n'+grab('claudeIntentKind')+'\n'+block,c);
const put=(id,q,r)=>{const u=state.units.find(u=>u.originalId===id||u.id===id);assert(u,id);Object.assign(u,{q,r,zone:'board',hp:u.maxHp,statuses:{}});return u;};
for(const u of state.units)u.zone='reserve';
const me=put('pharact',5,5),foe=put('wing-zero-ew',5,8);c.claudeAttackUnit=me.id;
me.zone='board';foe.zone='board';
state.activeUnitId=me.id;
const reset=()=>{attacksRun=[];movesStarted=[];energized=0;logged=[];c.claudePlan={action:{}};};

// --- the attack list is real, from the current hex -----------------------------------------
const attacks=c.claudeAttacks(me);
assert(attacks.length,'the unit has at least one legal attack from its hex');
c.claudeAttackList=attacks;
const a0=attacks[0];
const line=`A0: ${a0.weapon.name} TL${a0.weapon.timeline} S${a0.weapon.strength} -> ${a0.target.name||a0.target.id} at ${a0.target.q},${a0.target.r} HP${a0.target.hp} | kill 100% avg 3.0 | if kill: +7 VP`;

// 1. the whole attack line, copied verbatim from the prompt (the most common answer)
reset();
assert(c.claudePrimary(me,line),'a copied attack line is executable');
assert.strictEqual(attacksRun.length,1,'one attack runs');
assert.strictEqual(attacksRun[0].weapon.id,a0.weapon.id,'the same weapon fires');
assert.strictEqual(attacksRun[0].target.id,a0.target.id,'at the same target');

// 2. the id in brackets, as printed for an after-Advance attack ("A0 (from 14,4): ...")
reset();
assert(c.claudePrimary(me,`A0 (from 4,4): ${a0.weapon.name} -> ${a0.target.name||a0.target.id}`),'a bracketed id still reads as A0');
assert.strictEqual(attacksRun[0].target.id,a0.target.id,'same target');

// 3. bare id, unchanged behaviour
reset();
assert(c.claudePrimary(me,'A0'),'bare A0 still works');
assert.strictEqual(attacksRun[0].weapon.id,a0.weapon.id,'bare id resolves to the prompt attack');

// 4. "no action" after an Advance = Energize, not a second question
reset();
assert(c.claudePrimary(me,'no action'),'"no action" is executable');
assert.strictEqual(energized,1,'it ends the activation with Energize');
assert.strictEqual(attacksRun.length,0,'and does not invent an attack');
for(const w of ['none','hold position','move only','skip','wait']){reset();assert(c.claudePrimary(me,w),w+' is executable');assert.strictEqual(energized,1,w+' -> Energize');}

// 5. weapon only: the target is the parameter the engine can fill from what is legal
reset();
assert(c.claudePrimary(me,`attack ${a0.weapon.name}`),'weapon-only attack is executable');
assert.strictEqual(attacksRun[0].weapon.id,a0.weapon.id,'it fires the weapon that was named');
assert(logged.some(s=>/อ่านคำสั่ง/.test(s)),'the interpretation is logged, not silent');

// 6. a hex instead of a target ("attack 13,6")
reset();
assert(c.claudePrimary(me,`attack ${foe.q},${foe.r}`),'attack <hex> is executable');
assert.strictEqual(attacksRun[0].target.id,foe.id,'it attacks the enemy standing on that hex');

// 7. target kept when the planned rotation is gone: same weapon, same target, new line of fire
reset();
const want={...a0,rotation:(a0.rotation??0)+7};
c.claudeAttackList=[want];c.claudeAttackUnit=me.id;
assert(c.claudePrimary(me,'A0'),'an id whose rotation no longer exists still fires');
assert.strictEqual(attacksRun[0].weapon.id,want.weapon.id,'same weapon');
assert.strictEqual(attacksRun[0].target.id,want.target.id,'same target');
c.claudeAttackList=attacks;

// 8. "attack <weapon> at <target hex>" (the "at" spelling)
reset();
assert(c.claudePrimary(me,`attack ${a0.weapon.name} at ${a0.target.q},${a0.target.r}`),'"at" is read like "->"');
assert.strictEqual(attacksRun[0].target.id,a0.target.id,'same target');

// 8b. an explicit target id, the form the engine stores in its own forecasts
reset();
assert(c.claudePrimary(me,`attack ${a0.weapon.name} -> ${foe.id}`),'weapon -> unit id executes');
assert.strictEqual(attacksRun[0].target.id,foe.id,'at that unit');

// 8c. a target that is not on the board is refused, not swapped for another one
reset();
assert.strictEqual(c.claudePrimary(me,`attack ${a0.weapon.name} -> Unicorn Gundam (Destroy Mode)`),false,'a phantom target is refused');
assert(/not on the board/.test(String(c.claudePlan.primaryWhy)),'and the reason names it');
assert.strictEqual(attacksRun.length,0,'nothing else is attacked instead');

// 8d. a real target out of range is refused as well (the replan prompt then prices it)
reset();
const [fq,fr]=[foe.q,foe.r];Object.assign(foe,{q:0,r:0});
assert.strictEqual(c.claudePrimary(me,`attack ${a0.weapon.name} -> ${foe.id}`),false,'an out-of-range target is refused');
assert(/not in range/.test(String(c.claudePlan.primaryWhy)),'the reason says out of range');
assert.strictEqual(attacksRun.length,0,'no other target is shot');
Object.assign(foe,{q:fq,r:fr});

// --- Dash --------------------------------------------------------------------------------
const dashAllow=D.rules.dash.distance+(me.upgrades?.speed||0)+(me.movementBonus||0);
const dashKey=[...E.reachable(state,me,dashAllow).keys()].find(k=>{const [q,r]=E.fromKey(k);return !(q===me.q&&r===me.r);});
assert(dashKey,'there is a Dash hex to test');
const [dq,dr]=E.fromKey(dashKey);
reset();
assert(c.claudePrimary(me,`dash ${dq},${dr}`),'dash q,r executes');
assert.strictEqual(c.aiPreferredTargetKey,dashKey,'it moves to the hex that was asked for');
assert(!logged.some(s=>/ใกล้ที่สุด/.test(s)),'an exact dash hex is not second-guessed');

// 9. a Dash hex out of reach keeps the DECISION (dash) and fixes only the parameter
reset();
assert(c.claudePrimary(me,'dash 99,99'),'an out-of-range dash hex is still a Dash');
const got=c.aiPreferredTargetKey,reachable=E.reachable(state,me,dashAllow);
assert(reachable.has(got),'the engine uses a legal hex');
assert(logged.some(s=>/ใกล้ที่สุด/.test(s)),'and says it changed the hex');

// 10. "dash" with no hex: the engine picks the best spot for the declared Dash
reset();
assert(c.claudePrimary(me,'dash'),'a dash with no hex is executable');
assert(reachable.has(c.aiPreferredTargetKey),'destination is legal');

// --- Garrisons ---------------------------------------------------------------------------
state.garrisons.push({id:'fed-g1',team:'fed',q:7,r:5,hp:1,maxHp:1});
const garrisonAtks=c.claudeAttacks(me).filter(x=>x.target&&!x.target.weapons&&x.target.entityType!=='rws');
assert(garrisonAtks.length,'the Garrison is a legal target');
reset();
assert(c.claudePrimary(me,`attack ${garrisonAtks[0].weapon.name} -> Garrison`),'"-> Garrison" with no hex executes');
assert.strictEqual(attacksRun[0].target.id,'fed-g1','at the Garrison');
reset();
assert(c.claudePrimary(me,'attack Garrison'),'naming only the Garrison is executable');
assert.strictEqual(attacksRun[0].target.id,'fed-g1','at the Garrison');

// 13. a short name, and only when it names exactly one unit
reset();
assert(c.claudePrimary(me,`attack ${a0.weapon.name} -> Wing`),'a short name ("Wing") is read');
assert.strictEqual(attacksRun[0].target.id,foe.id,'at that unit');
const vid=put('gundam-vidar',7,5);
reset();
assert.strictEqual(c.claudePrimary(me,`attack ${a0.weapon.name} -> Gundam`),false,'a name two units answer to is not guessed');
assert(/not on the board/.test(String(c.claudePlan.primaryWhy)),'and the reason says so');
vid.zone='out';

// --- a Dash that the Advance already covers is a wasted activation ------------------------
const advAllow=D.rules.advance.distance+(me.upgrades?.speed||0)+(me.movementBonus||0);
const advKeys=[...E.reachable(state,me,advAllow).keys()].filter(k=>k!==E.key(me.q,me.r));
assert(advKeys.length,'there is an Advance hex to test');
const [aq,ar]=E.fromKey(advKeys[0]);
const plan={primary:`dash ${aq},${ar}`,tactic:null,command:null};
const conv=c.claudeConvertDashPlan(me,plan);
assert(conv&&conv.q===aq&&conv.r===ar,'a Dash to a hex the Advance reaches is converted');
assert.strictEqual(plan.primary,'energize','the Primary Action is given back as Energize');
// The Dash is counted from the NEW hex, so a destination past the Advance range is legitimate.
const inAdvance=E.reachable(state,me,advAllow);
const far=[...E.reachable(state,me,advAllow+dashAllow).keys()].find(k=>k!==E.key(me.q,me.r)&&!inAdvance.has(k));
assert(far,'there is a hex only Advance + Dash reaches');
const [bq,br]=E.fromKey(far),p2={move:[aq,ar],primary:`dash ${bq},${br}`,tactic:null,command:null};
assert.strictEqual(c.claudeConvertDashPlan(me,p2),null,'a Dash past Advance range is kept');
assert.strictEqual(p2.primary,`dash ${bq},${br}`,'and left as written');
const [vq,vr]=E.fromKey(advKeys[1]);
state.energy=[{q:vq,r:vr}];
assert.strictEqual(c.claudeConvertDashPlan(me,{move:[vq,vr],primary:`dash ${aq},${ar}`}),null,'a via-hex that collects Energy is kept');
state.energy=[];
const p3={primary:`dash ${aq},${ar}`,tactic:null,command:1};
assert.strictEqual(c.claudeConvertDashPlan(me,p3),null,'a planned Command (played at the Advance hex) blocks the conversion');
assert.strictEqual(p3.primary,`dash ${aq},${ar}`,'that plan is left exactly as written');
assert.strictEqual(c.claudeResolvePrimary(me,`dash ${me.q},${me.r}`).kind,'energize','a Dash to the hex it already stands on is Energize');

// --- what the engine still refuses --------------------------------------------------------
reset();
assert.strictEqual(c.claudePrimary(me,'teleport behind him'),false,'a non-action is not executed');
assert(/not one of/.test(String(c.claudePlan.primaryWhy)),'and the reason is recorded for the replan prompt');
assert.strictEqual(attacksRun.length,0,'nothing fires on a non-action');
reset();
assert.strictEqual(c.claudePrimary(me,'A9'),false,'an id that is not in this prompt is refused');
assert(/A9/.test(String(c.claudePlan.primaryWhy)),'the reason names the id');
reset();
c.claudeAttackUnit='someone-else';
assert.strictEqual(c.claudePrimary(me,'A0'),false,'an id printed for another unit is refused');
c.claudeAttackUnit=me.id;

// --- the drift audit reads the same grammar ----------------------------------------------
assert.strictEqual(c.claudeIntentKind('A0: Beam Rifle TL4 S6 -> Garrison at 11,2 | kill 100% avg 5.1'),'attack','a copied attack line counts as an attack');
assert.strictEqual(c.claudeIntentKind('attack 13,6'),'attack','attack <hex> counts as an attack');
assert.strictEqual(c.claudeIntentKind('no action'),'energize','"no action" counts as Energize');
assert.strictEqual(c.claudeIntentKind('dash 13,6'),'dash','dash unchanged');

console.log('✓ the engine reads the Primary Action as written: attack line/id/weapon/target hex, no-action, dash with or without a hex');
