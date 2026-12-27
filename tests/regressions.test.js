const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),src=fs.readFileSync(base+'game.js','utf8');
// Expose internal AI statistics only in this test VM, not in the shipped API.
const aiContext={module:{exports:{}}};
vm.runInNewContext(fs.readFileSync(base+'ai.js','utf8').replace('const api = {','const api = { attackOutcomeStats,'),aiContext);
const AI=aiContext.module.exports;
function harness(factions={fed:'white-devil',zeon:'zeon'}){
 const state=E.setupGame(()=>.5,factions);state.board.forEach?.(()=>{});
 for(const h of Object.values(state.board))if(h&&typeof h==='object')h.elevation=0;
 state.garrisons=[];state.energy=[];state.upgrades=[];
 const c={D,E,state,online:null,mode:null,movementDraft:null,advanceUndo:null,pendingAttack:null,lastDice:null,menuOpen:false,menuView:'main',
  Math:Object.create(Math),console,renderAll(){},morph(el,html){if(el)el.innerHTML=html;},addLog(){},focusCameraOnUnit(){},attackResolutionBusy:()=>false,clearAdvanceUndo(){return false;},captureAdvanceUndo(){return null;},playDamageFeedback(){},playPickupFeedback(){},playResolvedAttackFeedback(){},
  RND(){return Math.random();},cmdRecord(){},
  playCombatFeedback(){},closeModal(){},scheduleAiResolveMode(){},SFX:{dash(){}},isAiTeam:()=>false,
  teamMeta:()=>({short:'TEST'}),teamName:()=>'',queueHackingSystem(){},offerHackingSystem:(u,cb)=>cb?.(),
  openPostCombatResponses:(a,b,d,i,cb)=>cb?.(),offerOmegaPsycommuMove:(u,r,cb)=>cb?.(),
  finishDefeatedActiveActivation:()=>false,endDefeatedActivation:()=>{},appendDiceRoll:(r,i,l,cb)=>{c.checkDice();cb();},showDiceRoll:(r,l,cb)=>{c.checkDice();cb();},
  checkDice(){const a=c.diceAsked;c.diceAsked=null;if(a?.used)assert.equal(a.used,a.n,a.label);},
  activeUnit:()=>state.units.find(u=>u.id===state.activeUnitId),
  payTimeline:(u,n)=>{E.advanceUnitTimeline(state,u,n);state.activation.timelineSpent+=n;},
  useResponse(){},inHand:()=>false,responseCardReady:()=>false,isUsed:()=>false,getTactic:()=>({id:'iron-grip'}),
  canUseCommandAbility:()=>true,markCommandAbilityUsed(){},markCommand(){},
  grantUpgrade:(u,k,n)=>u.upgrades[k]+=n,
  showCard(){},offerNewtypeReroll:(a,b,w,r,cb)=>cb(),offerAnotherTimeline:(a,b,w,r,cb)=>cb(),
  // Online real dice asks for count() results before each roll: that must be exactly how many dice the roll then uses.
  physicalDice(team,label,count,classify,targets,run){const n=count();if(n)assert(c.physicalKinds(classify).length,label);c.diceAsked={label,n,used:0};run();},
  resolveDisarmReroll:(a,b,w,r,cb)=>{E.resolveDisarmAttack(state,a,b,w,r,()=>.9);cb();},
  showAttackDiceRoll:(r,w,l,cb)=>cb(),offerFederationShield:(a,b,w,r,d,cb)=>cb(),
  resolveSplashDamage:(a,t,w,r,d,cb)=>{cb?.({units:[],garrisons:[]});return {units:[],garrisons:[]};},availablePostCombat:()=>[],
  offerBeforeAttackRollTactics:(a,t,w,cb)=>cb?.(true),offerAfterAttackRollTactics:(a,t,w,r,d,cb)=>cb?.(),offerStrikethrough:(a,t,w,r,cb)=>cb?.(),offerQuickBlock:(a,e,d,cb)=>cb?.(),
  resolveUnitDefeatWithTactics:(u,team,cb,source,order)=>{const defeated=E.defeatUnit(state,u,team,order);cb?.(defeated);return defeated;},
  applyUnitDamagePending:(source,target,amount,label,sourceType='direct')=>{const to={q:target.q,r:target.r};const applied=E.applyDamage(target,amount,{sourceType});const scoringTeam=source?.team&&source.team!==target.team?source.team:(target.team==='fed'?'zeon':'fed');return {source,target,label,sourceType,to,scoringTeam,...applied};},
  resolvePendingUnitDamage:(pending,cb)=>{const defeated=E.defeatUnit(state,pending.target,pending.scoringTeam,pending.penaltyOrder);cb?.({...pending,defeated});},
  damageUnitResolved:(source,target,amount,label,sourceType='direct',cb,order)=>{const to={q:target.q,r:target.r};const applied=E.applyDamage(target,amount,{sourceType});const scoringTeam=source?.team&&source.team!==target.team?source.team:(target.team==='fed'?'zeon':'fed');const defeated=E.defeatUnit(state,target,scoringTeam,order);cb?.({...applied,defeated,to});return {...applied,defeated,to};},
  applyDebuff:(u,k)=>{if(u.weapons)u.statuses[k]=true;},
  claudeActive:()=>false,claudePlan:null,timedOut:()=>false,claudeIntentDone:()=>{},
 };
 vm.createContext(c);
 // RND/cmdRecord are defined INSIDE the context so their Math binds to the context's Math,
 // which the tests override for deterministic rerolls (the game's slices now route all
 // randomness through RND — user 2026-12-20 command recording).
 vm.runInContext('this.RND=function(){if(this.diceAsked)this.diceAsked.used++;return Math.random();}.bind(this);this.cmdRecord=function(){};this.declareAttack=function(){};this.CMD={on:false,replay:false,log:[],tape:[],ti:0,ci:0,cmds:[]};', c);
 // The AI's choices all go through aiDecide; outside the invisible copy (HEADLESS) and with no AI command running (AIX) it is the built-in bot's pick.
 vm.runInContext('var HEADLESS=false,AIX=null;'+src.match(/  const aiKey=[^\n]+\n  const aiSlug=[^\n]+/)[0].replace(/const /g,'var '),c);
 c.load=(...names)=>{for(const name of names){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);let end=src.indexOf('\n  function ',start+1);const asyncEnd=src.indexOf('\n  async function ',start+1);if(asyncEnd>=0&&asyncEnd<end)end=asyncEnd;vm.runInContext(src.slice(start,end),c);}};
 c.load("physicalKinds","diceBy","diceAs","dieText");
 c.load("completeAttack","aiDecide","aiUpgradeChoice","uniCombatBlocked","uniScopedOptions","uniType","uniInRange","uniTargets","rolledDamage","aiRollSettled","uniReacquisition","uniOfferSynchrony","exPermet","exOfferChallenge","exLockdown","offerBeforeAttackRollTacticsCore","offerWeaponAfterRollEffectCore","onBase","exUnitId","paIs","paTossAway","paInspiringPresence","paCoordinatedPayload","paFormativeReady","paSystematicReady","paInterference","paAfterCombat","paSayla","paProtectiveShot","paCommandIssue","paUseTactic","dxIs","dxTraits","dxEF","dxZeon","dxOnBoard","dxAllies","dxOpponent","dxBlocked","dxSurrogate","dxRun","dxBack","dxDraw","dxPayTimeline","dxJudgement","dxCollisionBonus","dxColonySuppression","dxMines","dxMineSupply","dxMineVictims","dxMineCells","dxMineScore","dxDetonate","dxMineMarkup","gdCharges","vortexScenario","vortex","vortexAffects","vortexSpeed","vortexSingularity","vortexCheckNodes","vortexEndActivation","gdDetonateCharges","dxMovementResponses","dxDetonateMines","dxReactiveFire","dxCowardlyReflex","dxZakuAmbush","dxResetChallenge","dxBoldStand","dxBeforeRoll","dxAfterRoll","dxAfterCombat","dxThreePronged","dxDefeatResponse","dxVernier","dxConsumeNextAttack","dxClearActivation","dxCommand","dxUseCommand","dxMovableGarrisonCells","dxMoveGarrison","dxContest","dxAddReinforcement","dxThreeMan","dxCommandIssue","dxUseTactic");
 c.unit=(id,q,r,hp)=>{const u=state.units.find(u=>u.id===id);assert(u,id);Object.assign(u,{q,r,zone:'board',hp:hp??u.maxHp});return u;};return c;
}
function found(name,run){try{run();console.log('✓ '+name);}catch(e){console.error('✗ '+name+'\n'+e.stack);process.exitCode=1;}}
found('Disarmed Hero Vulcan grants no bonus dice and does not keep the dice overlay open',()=>{
 const c=harness();c.load('criticalEffectsActive','offerWeaponAfterRollEffect','keepVulcanDiceOpen');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-enforcer',0,1);a.statuses.disarm=true;const w=a.weapons[0];c.lastDice=E.rollAttack(c.state,a,d,w,()=>.9);const before=c.lastDice.dice.length;assert(!c.keepVulcanDiceOpen(w,c.lastDice));c.offerWeaponAfterRollEffect(a,d,w,()=>{});E.resolveDisarmAttack(c.state,a,d,w,c.lastDice,()=>.9);assert.equal(c.lastDice.dice.length,before);assert(c.lastDice.criticalEffectsDisabled);
});
found('Tail Blade vs Garrison enables Annihilate; Rex Claws alone does not',()=>{
 const c=harness();c.load('resolveGarrisonAttack','consumeCriticalOverdrive');const a=c.unit('barbatos-lupus-rex',0,0);c.state.activeUnitId=a.id;const g1={id:'g1',team:'zeon',q:0,r:1,hp:1};c.state.garrisons=[g1];c.playAttackTargetingFx=()=>{};c.resolveGarrisonAttack(a,g1,a.weapons[0]);assert(c.state.activation.actionUsed);assert.equal(!!a.attackedWithTailBlade,false);
 c.state.activation.actionUsed=false;const g2={id:'g2',team:'zeon',q:1,r:0,hp:1};c.state.garrisons=[g2];c.beginPullToward=(attacker,defender,cb)=>cb();c.resolveGarrisonAttack(a,g2,a.weapons[1]);assert.equal(a.attackedWithTailBlade,true);
});

found('Tail Blade vs Unit enables Annihilate as soon as the attack is committed',()=>{
 const c=harness();c.load('resolveAttack','consumeCriticalOverdrive');const a=c.unit('barbatos-lupus-rex',0,0),d=c.unit('zaku-enforcer',0,2);c.state.activeUnitId=a.id;c.beginPullToward=()=>true;c.resolveAttack(a,d,a.weapons[1]);assert.equal(a.attackedWithTailBlade,true);assert.equal(c.state.activation.actionUsed,true);
});
found('Push does not collect Energy at its destination (p38: movement action only)',()=>{
 const c=harness();c.load('beginPushDirection','afterUnitMove','resolveMovementResponses');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,1);const option=E.pushDirectionOptions(c.state,a,d).find(o=>E.forcedPushStep(c.state,d,o.direction).type==='move');assert(option);c.state.energy=[{q:option.q,r:option.r}];c.beginPushDirection(a,d,1);c.mode.callback(option);assert.equal(d.energy,0);assert.equal(c.state.energy.length,1);assert.equal(d.q,option.q);assert.equal(d.r,option.r);
});
found('Drive Them Back stops damage after Collision defeats the target',()=>{
 const c=harness({fed:'zeon',zeon:'fed'});c.load('useCommandTactic','beginPushDirection','damageUnit');const a=c.unit('zaku-enforcer',0,0),d=c.unit('gundam',0,1,2);c.state.activeUnitId=a.id;const option=E.pushDirectionOptions(c.state,a,d)[0];c.unit('guncannon',option.q,option.r);c.startMove=(n,t,l,cb)=>cb(true);c.afterUnitMove=(u,t,cb)=>cb?.();c.selectEnemy=(u,r,l,cb)=>{cb(d);return true;};c.useCommandTactic({id:'drive-them-back'});c.mode.callback(option);assert.equal(d.zone,'reserve');assert.equal(d.hp,d.maxHp);assert.equal(c.state.vp.fed,d.vp);
});
found('Human Char Kick defeats Enforcer before Iron Grip while paying Dash TL',()=>{
 const c=harness({fed:'rival',zeon:'zeon'});c.load('commitMovementDraft','resolveCharKickTarget','afterUnitMove','resolveMovementResponses','damageUnit');const a=c.unit('red-comet-zaku',0,1,3),d=c.unit('zaku-enforcer',0,2,1);const before=a.nextAt;c.state.activeUnitId=a.id;c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},cost:2,label:'Dash',movementType:'dash',primaryAction:true,charDash:true};c.inHand=()=>true;c.openResponse=(cards,cb)=>cb(cards[0]);c.finishDefeatedActiveActivation=u=>u.zone==='reserve';c.resolveCharKickTarget(a,d);assert.equal(a.zone,'board');assert.equal(a.hp,3);assert.equal(d.zone,'reserve');assert.equal(a.nextAt,before+2);
});
found('English card Char Kick targets one adjacent enemy, not every adjacent enemy',()=>{
 const c=harness({fed:'rival',zeon:'zeon'});c.load('commitMovementDraft','resolveCharKickTarget','afterUnitMove','resolveMovementResponses','damageUnit');
 const a=c.unit('red-comet-zaku',0,1,3),spots=E.neighbors(a.q,a.r),d1=c.unit('zaku-enforcer',spots[0][0],spots[0][1],1),d2=c.unit('zaku-line',spots[1][0],spots[1][1],1);
 c.state.activeUnitId=a.id;c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},cost:0,label:'Critical Dash',movementType:'dash',primaryAction:false,charDash:true};c.inHand=()=>true;
 c.resolveCharKickTarget(a,d1);assert.equal(d1.zone,'reserve');assert.equal(d2.zone,'board');assert.equal(d2.hp,1);
});
found('Epic Shot excludes allied units whose LOS is blocked',()=>{
 const c=harness();const a=c.unit('hero-gundam',0,0),ally=c.unit('wing-zero-ew',0,2),d=c.unit('zaku-enforcer',1,0);c.state.board[E.key(0,1)].elevation=2;assert(!E.hasLineOfSight(c.state,a,ally));const w=D.tactics.find(x=>x.id==='epic-shot').weapon;assert.equal(E.rollAttack(c.state,a,d,w,()=>.5).dice.length,7);assert.equal(AI.attackOutcomeStats(c.state,a,d,w,E).dice,7);c.state.board[E.key(0,1)].elevation=0;assert.equal(E.rollAttack(c.state,a,d,w,()=>.5).dice.length,9);assert.equal(AI.attackOutcomeStats(c.state,a,d,w,E).dice,9);
});
found('Claiming Vengeance is a Gundam Vidar attack and is unavailable to the other Rival units',()=>{
 const card=D.tactics.find(x=>x.id==='claiming-vengeance');assert.equal(card.unitOnly,'gundam-vidar');
 const c=harness({fed:'rival',zeon:'white-devil'});const vidar=c.unit('gundam-vidar',0,0),char=c.unit('red-comet-zaku',1,0),epyon=c.unit('gundam-epyon',2,0);c.state.hands.fed=['claiming-vengeance'];
 assert(AI.tacticAttacksFrom(c.state,vidar,D,E).every(choice=>choice.tactic?.id==='claiming-vengeance'));
 assert.equal(AI.tacticAttacksFrom(c.state,char,D,E).length,0);assert.equal(AI.tacticAttacksFrom(c.state,epyon,D,E).length,0);
});
found('AI checks the next legal Response when the first card in a shared timing window is declined',()=>{
 const c=harness();c.A={shouldUseResponse:card=>card.id==='limiter-release'};c.isAiTeam=()=>true;c.showAiTacticCard=(card,cb)=>{c.chosenResponse=card.id;cb();};c.tacticOwner=card=>card.ownerTeam||'fed';c.load('openResponse');
 let played=null;c.openResponse([{id:'breaking-blow',ownerTeam:'fed'},{id:'limiter-release',ownerTeam:'fed'}],card=>{played=card.id;},()=>{played='skip';},{targets:1,targetUpgrades:0});
 assert.equal(c.chosenResponse,'limiter-release');assert.equal(played,'limiter-release');
});
found('Disarmed Breast Fire retains adjacent Damage +2 but cannot inflict Fracture',()=>{
 const c=harness({fed:'secret',zeon:'fed'});c.load('sharedAoeDiceDisplay','resolveTwinBusterAttack','consumeCriticalOverdrive','criticalEffectsActive','reducedAttackDamage');const a=c.unit('mazinger-z',0,0),d=c.unit('gundam',0,1);c.state.activeUnitId=a.id;a.statuses.disarm=true;c.twinBusterTargets=()=>[d];c.E={...E,rollAttack:(s,a,d,w)=>E.rollAttack(s,a,d,w,()=>.9)};c.resolveTwinBusterAttack(a,a.weapons[1],0);assert.equal(d.hp,d.maxHp-8);assert.equal(d.statuses.fracture,false);
});
found('Reopening Dash preview then Back restores the action; a real action advances Timeline normally',()=>{
 const c=harness();c.load('beginAdjustableMovement','openMovementDraft','completeMove','commitMovementDraft','endActivation','clearActivationTemporaryEffects','cancelMovementDraft','handleAction');const a=c.unit('hero-gundam',0,0);c.state.activeUnitId=a.id;c.state.currentTick=2;a.nextAt=2;c.dashBonus=()=>0;c.resolveBlockedDeployment=()=>{};c.scheduleStartActivation=()=>{};c.attackTargetingBusy=false;
 c.beginAdjustableMovement(a,2,2,'Dash','dash',true);c.completeMove(0,1);assert(c.state.activation.actionUsed);c.openMovementDraft(a);
 // Run the Back button's cancellation callback rather than bypassing it.
 const onCancel=c.mode.onCancel;c.mode=null;if(onCancel)onCancel();assert.equal(c.movementDraft,null);assert.equal(c.state.activation.actionUsed,false);c.endActivation();assert.equal(c.state.activeUnitId,a.id);assert.equal(a.nextAt,2);c.handleAction('energize');c.endActivation();assert.equal(c.state.activeUnitId,null);assert.equal(a.nextAt,4);c.state.currentTick=4;c.state.resolvedThisTick.clear();assert.equal(E.chooseNextUnit(c.state).id,a.id);
});

found('Ordinary Vulcan still adds exactly 2 dice once; Disarm AI no longer budgets bonus dice',()=>{
 const c=harness();c.load('criticalEffectsActive','offerWeaponAfterRollEffect','keepVulcanDiceOpen');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-enforcer',0,1),w=a.weapons[0];c.lastDice=E.rollAttack(c.state,a,d,w,()=>.9);assert(c.keepVulcanDiceOpen(w,c.lastDice));c.offerWeaponAfterRollEffect(a,d,w,()=>{});assert.equal(c.lastDice.dice.length,5);c.offerWeaponAfterRollEffect(a,d,w,()=>{});assert.equal(c.lastDice.dice.length,5);
 a.statuses.disarm=true;const regular=AI.attackOutcomeStats(c.state,a,d,{...w,critical:null},E),vulcan=AI.attackOutcomeStats(c.state,a,d,w,E);assert(Math.abs(regular.expectedIncoming-vulcan.expectedIncoming)<1e-9);
});

found('Disarm reroll creating a Critical still cannot add Vulcan dice',()=>{
 const c=harness();c.load('criticalEffectsActive','offerWeaponAfterRollEffect');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-enforcer',0,1),w=a.weapons[0];a.statuses.disarm=true;c.lastDice=E.rollAttack(c.state,a,d,w,()=>.4);c.offerWeaponAfterRollEffect(a,d,w,()=>{});E.resolveDisarmAttack(c.state,a,d,w,c.lastDice,()=>.9);c.offerWeaponAfterRollEffect(a,d,w,()=>{});assert.equal(c.lastDice.dice.length,3);assert.equal(c.lastDice.criticals,3);
});

found('Surviving shielded Enforcer may use Iron Grip after Char Kick',()=>{
 const c=harness({fed:'rival',zeon:'zeon'});c.load('commitMovementDraft','resolveCharKickTarget','afterUnitMove','resolveMovementResponses','damageUnit');const a=c.unit('red-comet-zaku',0,1,3),d=c.unit('zaku-enforcer',0,2,1);d.upgrades.shield=1;c.state.activeUnitId=a.id;c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},cost:2,label:'Dash',movementType:'dash',primaryAction:true,charDash:true};let responses=0;c.inHand=()=>true;c.openResponse=(cards,cb)=>{responses++;assert.equal(d.inactiveShields,1);cb(cards[0]);};c.finishDefeatedActiveActivation=u=>u.zone==='reserve';c.resolveCharKickTarget(a,d);assert.equal(responses,1);assert.equal(a.zone,'reserve');assert.equal(d.zone,'board');assert.equal(d.hp,1);
});

found('Char Kick against a Garrison precedes movement Responses and runs its follow-up once',()=>{
 const c=harness({fed:'rival',zeon:'zeon'});c.load('commitMovementDraft','resolveCharKickGarrisonTarget','afterUnitMove','damageGarrison');const a=c.unit('red-comet-zaku',0,1);c.state.activeUnitId=a.id;const g={id:'enemy-garrison',team:'zeon',q:0,r:2,hp:1};c.state.garrisons=[g];let continued=0;const events=[];c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},cost:0,label:'Critical Dash',movementType:'dash',primaryAction:false,charDash:true,afterEffects:()=>{continued++;events.push('follow-up');}};const before=a.nextAt;c.resolveMovementResponses=(u,t,cb)=>{assert.equal(c.state.garrisons.length,0);events.push('response');cb();};c.resolveCharKickGarrisonTarget(a,g);assert.equal(c.state.vp.fed,2);assert.equal(a.nextAt,before);assert.equal(c.state.activation.actionUsed,false);assert.equal(continued,1);assert.deepEqual(events,['response','follow-up']);
});

found('Pull does not collect a Shield Upgrade but still triggers its movement Response',()=>{
 const c=harness();c.load('beginPullToward','afterUnitMove','resolveMovementResponses');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,2);const o=E.pullDirectionOptions(c.state,a,d)[0];assert(o);c.state.upgrades=[{q:o.q,r:o.r,type:'shield'}];let count=0;c.resolveMovementResponses=(u,t,cb)=>{assert.equal(u.upgrades.shield,0);count++;cb?.();};c.beginPullToward(a,d,()=>{});c.mode.callback(o);assert.equal(d.upgrades.shield,0);assert.equal(c.state.upgrades.length,1);assert.equal(count,1);
});

found('Push 0 and Pull 0 do not collect items or trigger movement Responses',()=>{
 for(const kind of ['push','pull']){const c=harness();c.load('beginPushDirection','beginPullToward','afterUnitMove');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,2);c.state.energy=[{q:d.q,r:d.r}];c.resolveMovementResponses=()=>{throw Error('zero movement triggered Response');};if(kind==='push')c.beginPushDirection(a,d,2);else c.beginPullToward(a,d);c.mode.stopCallback();assert.equal(d.energy,0);assert.equal(c.state.energy.length,1);}
});

found('Human multi-hex Push: pick every step, then one confirm; Back returns the target to its start',()=>{
 const c=harness();c.load('beginPushDirection','afterUnitMove','resolveMovementResponses');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,1);let done=0;c.beginPushDirection(a,d,2,()=>done++);
 const two=()=>{c.mode.callback(c.mode.pushOptions.find(o=>o.q===0&&o.r===2));c.mode.callback(c.mode.pushOptions.find(o=>o.q===0&&o.r===3));};
 two();assert.equal(c.mode.type,'push-confirm');assert.equal(done,0);c.mode.reset();assert.deepEqual([d.q,d.r],[0,1]);assert.equal(c.mode.type,'push-direction');assert.equal(c.mode.remaining,2);
 two();c.mode.confirm();assert.deepEqual([d.q,d.r],[0,3]);assert.equal(done,1);assert.equal(c.mode,null);
});
found('Push collects nothing at the final hex or a hex passed through',()=>{
 const c=harness();c.load('beginPushDirection','afterUnitMove','resolveMovementResponses');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,1);c.state.energy=[{q:0,r:2}];c.state.upgrades=[{q:0,r:3,type:'strength'}];c.beginPushDirection(a,d,2);c.mode.callback(c.mode.pushOptions.find(o=>o.q===0&&o.r===2));assert.equal(d.energy,0);c.mode.callback(c.mode.pushOptions.find(o=>o.q===0&&o.r===3));assert.equal(d.energy,0);assert.equal(c.state.energy.length,1);assert.equal(d.upgrades.strength,0);
});

found('Drive Them Back still deals its extra damage if Collision is survived',()=>{
 const c=harness({fed:'zeon',zeon:'fed'});c.load('useCommandTactic','beginPushDirection','damageUnit');const a=c.unit('zaku-enforcer',0,0),d=c.unit('gundam',0,1,4);c.state.activeUnitId=a.id;const option=E.pushDirectionOptions(c.state,a,d)[0];c.unit('guncannon',option.q,option.r);c.startMove=(n,t,l,cb)=>cb(true);c.afterUnitMove=(u,t,cb)=>cb?.();c.selectEnemy=(u,r,l,cb)=>{cb(d);return true;};c.useCommandTactic({id:'drive-them-back'});c.mode.callback(option);assert.equal(d.zone,'board');assert.equal(d.hp,1);
});

found('Tail Blade Garrison attack permits a legal Annihilate follow-up with its Energy cost',()=>{
 const c=harness();c.load('resolveGarrisonAttack','consumeCriticalOverdrive','useUnitAbility');const a=c.unit('barbatos-lupus-rex',0,0);c.unit('zaku-enforcer',0,1);c.state.activeUnitId=a.id;a.energy=1;const g={id:'g',team:'zeon',q:1,r:0,hp:1};c.state.garrisons=[g];c.playAttackTargetingFx=()=>{};c.beginPullToward=(attacker,defender,cb)=>cb();c.resolveGarrisonAttack(a,g,a.weapons[1]);let followups=0;c.beginAttack=(w,o)=>{assert.equal(w.id,'rex-claws');assert(o.free);assert(o.required);followups++;};c.useUnitAbility(a);assert.equal(a.energy,0);assert.equal(followups,1);
});

found('Shared Disarm calculation preserves ordinary bonuses and suppresses only weapon Criticals',()=>{
 const c=harness({fed:'secret',zeon:'fed'});const a=c.unit('mazinger-z',0,0),d=c.unit('gundam',0,1);const w={...a.weapons[1],critical:'damage2',criticalOverdrivePerCrit:1};const r=E.attackResultFromDice(c.state,a,d,w,[10,10,1],{criticalEffectsDisabled:true});assert.equal(r.damage,6);assert.equal(r.criticals,2);const enabled=E.attackResultFromDice(c.state,a,d,w,[10,10,1]);assert.equal(enabled.damage,8);
});


found('Attack-prep Commands do not spend Energy after no attack remains',()=>{
 const c=harness();
 c.load('commandUsageMap','commandAbilityUsed','hasPendingAttackOpportunity','attackPrepCommandExpired','canUseCommandAbility','useUnitAbility');
 c.state.activation.actionUsed=true;
 const prep=[
  {id:'wing-zero-ew',team:'fed',energy:1,command:{id:'full-power',energy:1,name:'Full Power'}},
  {id:'red-comet-zaku',team:'fed',energy:1,command:{id:'checkmate',energy:1,name:'Checkmate'}},
  {id:'mazinger-z',team:'fed',energy:1,command:{id:'mazin-power',energy:1,name:'Mazin Power'}},
  {id:'gquuuuuux',team:'fed',energy:1,command:{id:'machu-kira-kira',energy:1,name:'Machu Kira Kira'}},
  {id:'gfred',team:'fed',energy:1,command:{id:'nyaan-focus',energy:1,name:'Nyaan Focus'}}
 ];
 for(const unit of prep)assert.equal(c.canUseCommandAbility(unit,unit.command),false,unit.command.id);
 const wing=c.unit('wing-zero-ew',0,0);wing.energy=1;c.state.activeUnitId=wing.id;
 const before=wing.energy;c.useUnitAbility(wing);assert.equal(wing.energy,before);assert.equal(c.state.activation.commandUsed['full-power'],undefined);
 c.state.activation.actionUsed=false;assert.equal(c.canUseCommandAbility(wing,wing.command),true);
});

found('Checkmate stays available when Crimson Execution still provides a free attack',()=>{
 const c=harness({fed:'rival',zeon:'zeon'});
 c.load('commandUsageMap','commandAbilityUsed','hasPendingAttackOpportunity','attackPrepCommandExpired','canUseCommandAbility');
 const red=c.unit('red-comet-zaku',0,0);red.energy=1;c.state.activeUnitId=red.id;c.state.activation.actionUsed=true;
 c.state.hands.fed=['crimson-execution'];c.state.activation.tacticUsed.fed=false;c.state.usedTactics.delete('fed:crimson-execution');
 assert.equal(c.canUseCommandAbility(red,red.command),true);
 c.state.activation.tacticUsed.fed=true;assert.equal(c.canUseCommandAbility(red,red.command),false);
});

found('Advance preview onto Energy enables an Energy Command before Attack',()=>{
 const c=harness();
 c.load('commandUsageMap','commandAbilityUsed','hasPendingAttackOpportunity','attackPrepCommandExpired','canUseCommandAbility','pendingMovementEnergyGain','canUseCommandAbilityFromMenu','markCommandAbilityUsed','commitMovementDraft','resolveMovementResponses','afterUnitMove','useUnitAbility');
 const a=c.unit('wing-zero-ew',0,1);c.state.activeUnitId=a.id;a.energy=0;a.tempStrength=0;
 c.state.energy=[{q:0,r:1}];
 c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},placed:true,cost:0,label:'Advance',movementType:'advance',primaryAction:false};
 assert.equal(c.canUseCommandAbility(a,a.command),false,'uncommitted Energy must not count as already owned');
 assert.equal(c.pendingMovementEnergyGain(a),1);
 assert.equal(c.canUseCommandAbilityFromMenu(a,a.command),true,'menu should allow a Command that becomes payable when the previewed Move commits');
 c.commitMovementDraft(()=>{});
 assert.equal(a.energy,1,'Energy is collected when the movement commits');
 assert.equal(c.state.energy.length,0);
 c.useUnitAbility(a);
 assert.equal(a.energy,0,'the newly collected Energy can be spent in the same Activation');
 assert.equal(a.tempStrength,3);
});


found('Undo Move restores a committed Advance and a known Energy pickup',()=>{
 const c=harness();
 c.load('clearAdvanceUndo','captureAdvanceUndo','canUndoAdvance','undoAdvanceMove','commitMovementDraft');
 c.afterUnitMove=(u,t,cb)=>cb?.();
 const a=c.unit('wing-zero-ew',0,1);c.state.activeUnitId=a.id;a.energy=0;
 c.state.energy=[{q:0,r:1}];
 c.state.activation.advanced=true;
 c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},placed:true,cost:0,label:'Advance',movementType:'advance',primaryAction:false,activationBefore:{advanced:false,actionUsed:false,timelineSpent:0}};
 c.commitMovementDraft(()=>{});
 assert.equal(a.energy,1);assert.equal(c.state.energy.length,0);assert.equal(c.state.activation.advanced,true);
 assert(c.canUndoAdvance(a));
 c.undoAdvanceMove();
 assert.equal(a.q,0);assert.equal(a.r,0);assert.equal(a.energy,0);assert.equal(c.state.energy.length,1);assert.equal(c.state.activation.advanced,false);assert.equal(c.advanceUndo,null);
});

found('Undo Move is not offered after Advance reveals a Mystery Upgrade',()=>{
 const c=harness();
 c.load('clearAdvanceUndo','captureAdvanceUndo','canUndoAdvance','commitMovementDraft');
 c.afterUnitMove=(u,t,cb)=>cb?.();
 const a=c.unit('wing-zero-ew',0,1);c.state.activeUnitId=a.id;
 c.state.upgrades=[{q:0,r:1,type:'strength'}];
 c.state.activation.advanced=true;
 c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},placed:true,cost:0,label:'Advance',movementType:'advance',primaryAction:false,activationBefore:{advanced:false,actionUsed:false,timelineSpent:0}};
 c.commitMovementDraft(()=>{});
 assert.equal(a.upgrades.strength,1);assert.equal(c.state.upgrades.length,0);assert.equal(c.canUndoAdvance(a),false,'revealing a hidden Mystery Upgrade must lock the move');
});

found('Confirm Move commits a placed Advance draft explicitly and leaves Undo Move available',()=>{
 assert(/confirmAdvance=movementDraft\?\.placed&&movementDraft\.movementType==="advance"/.test(src));
 assert(/action==="confirm-advance"\)\{if\(movementDraft\)commitMovementDraft/.test(src));
 const c=harness();
 c.load('clearAdvanceUndo','captureAdvanceUndo','canUndoAdvance','undoAdvanceMove','commitMovementDraft');
 c.afterUnitMove=(u,t,cb)=>cb?.();
 const a=c.unit('wing-zero-ew',0,1);c.state.activeUnitId=a.id;let rendered=0;c.renderActions=()=>{rendered++;};
 c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},placed:true,cost:0,label:'Advance',movementType:'advance',primaryAction:false,activationBefore:{advanced:false,actionUsed:false,timelineSpent:0}};
 c.commitMovementDraft(()=>{c.menuOpen=true;c.menuView='main';c.renderActions();});
 assert.equal(c.movementDraft,null);assert.equal(rendered,1);assert.equal(c.state.activation.advanced,true);assert(c.canUndoAdvance(a));
 c.undoAdvanceMove();assert.equal(a.q,0);assert.equal(a.r,0);assert.equal(c.advanceUndo,null);
});

found('Confirming a Dash clears any earlier Advance Undo window',()=>{
 const c=harness();
 c.load('clearAdvanceUndo','captureAdvanceUndo','commitMovementDraft');
 c.afterUnitMove=(u,t,cb)=>cb?.();
 const a=c.unit('wing-zero-ew',0,1);c.state.activeUnitId=a.id;
 c.advanceUndo={unitId:a.id,origin:{q:0,r:0,zone:'board'}};
 c.movementDraft={unitId:a.id,origin:{q:0,r:0,zone:'board'},placed:true,cost:2,label:'Dash',movementType:'dash',primaryAction:true,activationBefore:{advanced:true,actionUsed:false,timelineSpent:0}};
 c.commitMovementDraft(()=>{});
 assert.equal(c.advanceUndo,null);assert.equal(c.state.activation.actionUsed,true);
});

found('Iron Grip response window closes Advance Undo before revealing the Response',()=>{
 const c=harness({fed:'white-devil',zeon:'zeon'});
 c.load('clearAdvanceUndo','resolveMovementResponses');
 const a=c.unit('wing-zero-ew',0,1),enforcer=c.unit('zaku-enforcer',0,2);c.state.activeUnitId=a.id;
 c.advanceUndo={unitId:a.id,origin:{q:0,r:0,zone:'board'}};
 c.inHand=(team,id)=>team===enforcer.team&&id==='iron-grip';c.isUsed=()=>false;c.state.activation.tacticUsed[enforcer.team]=false;
 let opened=0;c.openResponse=(cards,onUse,onSkip)=>{opened++;assert.equal(c.advanceUndo,null);onSkip();};
 c.resolveMovementResponses(a,'advance',()=>{},true);
 assert.equal(opened,1);assert.equal(c.advanceUndo,null);
});

found('Beta14.20 Starter 01 Command tactics resolve their confirmed effects',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.load('useCommandTactic');
 const hero=c.unit('hero-gundam',0,0,5);c.state.activeUnitId=hero.id;c.state.rescuedGarrisons.fed=3;hero.energy=0;
 c.useCommandTactic({id:'heros-might'});assert.equal(hero.energy,2);
 const beforeShield=hero.upgrades.shield,beforeStrength=hero.upgrades.strength,beforeSpeed=hero.upgrades.speed;
 c.useCommandTactic({id:'armor-upgrade'});assert.equal(hero.upgrades.shield,beforeShield+1);
 c.useCommandTactic({id:'renewed-power'});assert.equal(hero.upgrades.strength,beforeStrength+1);
 c.useCommandTactic({id:'thrust-boosters'});assert.equal(hero.upgrades.speed,beforeSpeed+1);
 hero.hp=2;hero.maxHp=8;c.useCommandTactic({id:'field-engineers'});assert.equal(hero.hp,6);
 let ghostMoved=false;c.startMove=(n,t,label,cb)=>{assert.equal(n,2);assert.equal(t,0);assert.equal(label,'Ghost Step');ghostMoved=true;cb(true);return true;};c.afterUnitMove=(u,t,cb)=>cb?.();
 c.useCommandTactic({id:'ghost-step'});assert.equal(ghostMoved,true);
 let armorOpts=null,fractured=false;c.selectEnemy=(u,r,label,cb,filter,opts)=>{armorOpts=opts;const target=c.unit('gundam-epyon',0,1);cb(target);fractured=target.statuses.fracture;return true;};
 c.useCommandTactic({id:'armor-shatter'});assert.equal(armorOpts.ignoreLos,true);assert.equal(fractured,true);
});

found('Beta14.20 After Attack Roll tactics apply Strikethrough, Quick Block, and Claiming Vengeance',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.A={};
 c.responseCardReady=()=>true;c.getTactic=(id,team)=>({id,ownerTeam:team});c.openResponse=(cards,onPlay)=>onPlay(cards[0]);c.useResponse=()=>{};c.closeModal=()=>{};c.renderAll=()=>{};
 c.load('offerStrikethrough','offerQuickBlock','offerClaimingVengeanceObjective');
 const a=c.unit('hero-gundam',2,2),d=c.unit('gundam-epyon',2,3);const w={effect:null};const result={damage:0};
 c.offerStrikethrough(a,[d],w,result,()=>{});assert.equal(result.damage,1);assert.equal(w.flatDamageBonus,1);
 c.isAiTeam=()=>true;const reductions={};c.offerQuickBlock(a,[{target:d,result:{damage:4}}],reductions,()=>{});assert.equal(reductions[d.id],3);
 const obj=c.state.objectives[0];Object.assign(obj,{q:d.q,r:d.r,owner:'zeon'});c.offerClaimingVengeanceObjective(a,d,{effect:'claimObjectiveAfterRoll'},()=>{});assert.equal(obj.owner,'fed');
});

found('Beta14.20 Neutralize reduces the chosen defender by 2 and destroys an attacker Upgrade before the roll',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.A={chooseUpgrade:()=> 'strength'};c.isAiTeam=team=>team==='zeon';c.renderAll=()=>{};c.closeModal=()=>{};c.totalUpgrades=u=>Object.values(u.upgrades||{}).reduce((a,b)=>a+b,0);
 c.responseCardReady=(team,id)=>team==='zeon'&&id==='neutralize';c.getTactic=(id,team)=>({id,ownerTeam:team});c.openResponse=(cards,onPlay)=>onPlay(cards[0]);c.useResponse=()=>{};
 c.load('destroyUpgradeToken','chooseUpgradeForTactic','offerBeforeAttackRollTactics');
 const a=c.unit('hero-gundam',0,0),d=c.unit('gundam-epyon',0,1);a.upgrades.strength=1;const beforeHp=a.hp,w={};let continued=false;
 c.offerBeforeAttackRollTactics(a,[d],w,ok=>{continued=ok;});
 assert.equal(a.hp,beforeHp,'Neutralize must not deal direct damage to the attacker');
 assert.equal(a.upgrades.strength,0,'the defender side destroys one attacker Upgrade before the roll');
 assert.equal(w.neutralizeReductionByTarget[d.id],2,'the chosen defender gets Damage -2 for this attack');
 assert.equal(continued,true);
});

found('Beta14.20 Breaking Blow and Iron-Blooded Tenacity use the confirmed owner-choice and defeat-replacement flows',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.A={chooseUpgrade:()=> 'strength'};c.isAiTeam=()=>true;c.renderAll=()=>{};c.closeModal=()=>{};c.totalUpgrades=u=>Object.values(u.upgrades||{}).reduce((a,b)=>a+b,0);
 c.responseCardReady=(team,id)=>id==='breaking-blow';c.getTactic=(id,team)=>({id,ownerTeam:team});c.openResponse=(cards,onPlay,onSkip)=>onPlay(cards[0]);c.useResponse=()=>{};
 c.load('destroyUpgradeToken','chooseUpgradeForTactic','destroyBreakingBlowUpgrades','offerBeforeAttackRollTactics');
 const a=c.unit('hero-gundam',0,0),d=c.unit('gundam-epyon',0,1);d.upgrades.strength=1;const w={};let continued=false;
 c.offerBeforeAttackRollTactics(a,[d],w,ok=>{continued=ok;});assert.equal(w.tacticStrengthBonus,2);assert.equal(d.upgrades.strength,0);assert.equal(continued,true);
 const cLimit=harness({fed:'white-devil',zeon:'rival'});cLimit.responseCardReady=(team,id)=>id==='limiter-release';cLimit.getTactic=(id,team)=>({id,ownerTeam:team});cLimit.openResponse=(cards,onPlay,onSkip)=>onPlay(cards[0]);cLimit.useResponse=()=>{};cLimit.closeModal=()=>{};cLimit.renderAll=()=>{};cLimit.totalUpgrades=u=>Object.values(u.upgrades||{}).reduce((x,y)=>x+y,0);cLimit.load('offerBeforeAttackRollTactics');const la=cLimit.unit('hero-gundam',0,0),ld=cLimit.unit('gundam-epyon',0,1),lw={};cLimit.offerBeforeAttackRollTactics(la,[ld],lw,()=>{});assert.equal(lw.tacticStrengthBonus,3);
 const c2=harness({fed:'white-devil',zeon:'rival'});c2.responseCardReady=(team,id)=>id==='iron-blooded-tenacity';c2.getTactic=(id,team)=>({id,ownerTeam:team});c2.openResponse=(cards,onPlay)=>onPlay(cards[0]);c2.useResponse=()=>{};c2.closeModal=()=>{};c2.renderAll=()=>{};c2.afterUnitMove=(u,t,cb)=>cb?.();let attacked=false;
 c2.startMoveFor=(u,n,cost,label,cb)=>{assert.equal(n,2);cb(true);return true;};c2.beginAttackFor=(u,w,opt)=>{assert.equal(w.id,'rex-claws');assert.equal(opt.free,true);attacked=true;opt.onComplete?.();return true;};
 c2.load('resolveUnitDefeatWithTactics');const barb=c2.unit('barbatos-lupus-rex',1,1);barb.hp=0;let defeated=true;c2.resolveUnitDefeatWithTactics(barb,'zeon',value=>{defeated=value;});assert.equal(barb.hp,1);assert.equal(defeated,false);assert.equal(attacked,true);
});

found('Beta14.20 Sacrificial Overload damages Wing and each current attack target by 2',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.load('resolvePostCombat');c.useResponse=()=>{};c.closeModal=()=>{};c.renderAll=()=>{};
 const wing=c.unit('wing-zero-ew',0,0),d1=c.unit('gundam-epyon',0,1),d2=c.unit('gundam-vidar',1,0);wing.lastAoeTargets=[d1,d2];const hp=[wing.hp,d1.hp,d2.hp];
 c.damageUnitsResolved=(entries,cb)=>{for(const e of entries)E.applyDamage(e.target,e.amount,{sourceType:e.sourceType});cb?.();};let done=false;
 c.resolvePostCombat({id:'sacrificial-overload'},wing,d1,'attacker',()=>{done=true;},[wing]);
 assert.deepEqual([wing.hp,d1.hp,d2.hp],[hp[0]-2,hp[1]-2,hp[2]-2]);assert.equal(done,true);
});

// Functional EX02 command/response checks using real game handlers with a deterministic choice UI.
function witchHarness(){const c=harness({fed:'witch',zeon:'zeon'});c.load('afterUnitMove','resolveMovementResponses','exCommandIssue','exUseTactic','exDeal','exAdjacentDamage','exDroneResponse','exDirect','exEnemyScore','exPlacementScore','damageGarrison');c.totalUpgrades=u=>Object.values(u.upgrades||{}).reduce((a,b)=>a+b,0);c.destroyUpgradeToken=(u,k)=>u.upgrades[k]--;c.markCommand=()=>{c.commits=(c.commits||0)+1};c.exChoose=(side,choices,label,choose,skip)=>choices.length?choose(choices[0]):skip?.();c.exConfirmPermet=(aerial,dice,apply,skip)=>dice.length?apply(dice[0]):skip();c.exSelectHex=(actor,cells,label,choose,skip)=>cells.length?choose(cells[0]):skip?.();c.teamName=t=>t;c.showCard=(card,issue)=>{throw Error(issue)};c.exUnitId=u=>u.originalId||u.id;return c}
found('EX02 Cold Silence, Dismantle and Interference Pattern resolve through Command handlers',()=>{const c=witchHarness(),p=c.unit('pharact',3,3),e=c.unit('zaku-line',3,5);assert(E.placeRws(c.state,E.ownRws(c.state,p),3,4));const t=e.nextAt;c.exUseTactic({id:'cold-silence'},p);assert.equal(e.nextAt,t+1);e.upgrades={shield:2,speed:1,strength:1};c.exUseTactic({id:'dismantle'},p);assert.equal(c.totalUpgrades(e),0);c.exUseTactic({id:'interference-pattern'},p);assert(e.statuses.disarm);assert.equal(c.commits,3)});
found('EX02 Drone Assault can damage Garrisons/RWS and Beam Saber Drones targets Units only',()=>{const c=witchHarness(),d=c.unit('darilbalde',3,3),e=c.unit('zaku-line',3,5);const r=E.ownRws(c.state,d);assert(E.placeRws(c.state,r,3,4));const hp=e.hp;c.exDroneResponse(d,r,()=>{});assert.equal(e.hp,hp-1);e.zone='reserve';c.state.garrisons=[{id:'g',team:'zeon',q:3,r:5,hp:1,maxHp:1}];c.exDroneResponse(d,r,()=>{});assert.equal(c.state.garrisons.length,1);c.exUseTactic({id:'drone-assault'},d);assert.equal(c.state.garrisons.length,0)});
found('EX02 Isvara Assault repositions owner and grants +2 attack Damage',()=>{const c=witchHarness(),d=c.unit('darilbalde',3,3);const r=E.ownRws(c.state,d);assert(E.placeRws(c.state,r,4,4));c.exUseTactic({id:'isvara-assault'},d);assert.equal(E.distance(d,r),1);assert.equal(d.tempDamage,2)});
found('AI: no reroll card for a Garrison the roll already destroyed; the same roll on a surviving unit still asks (game 2026-12-23 01:00)',()=>{
 const c=unicornHarness(),a=c.unit('unicorn-gundam',3,3),d=c.unit('aerial',3,4),w=a.weapons[0],g={id:'fed-g4',team:'zeon',hp:1,q:3,r:4};let asked=0;c.isAiTeam=()=>true;c.responseCardReady=()=>true;c.getTactic=id=>({id});c.openResponse=(cards,play,skip)=>{asked++;skip();};
 const roll=t=>E.attackResultFromDice(c.state,a,t,w,[1,1,8,8]);c.uniReacquisition(a,g,w,roll(g),()=>{});assert.equal(asked,0);
 c.uniReacquisition(a,g,w,{...roll(g),disarmedPending:true},()=>{});assert.equal(asked,1,'a pending Disarm reroll may still undo the hits');
 c.uniReacquisition(a,d,w,roll(d),()=>{});assert.equal(asked,2);
});
found('EX02 Permet Burst consumes Aerial Energy for allied attack and changes a Miss to Critical',()=>{const c=witchHarness(),a=c.unit('aerial',3,3),p=c.unit('pharact',3,4),e=c.unit('zaku-line',3,5);a.energy=1;let result=E.rollAttack(c.state,p,e,p.weapons[0],()=>0);let done=false;c.exPermet(p,e,p.weapons[0],result,()=>done=true);assert(done);assert.equal(a.energy,0);assert.equal(result.criticals,1)});
found('EX02 native Challenge changes the declared target before roll',()=>{const c=witchHarness(),a=c.unit('aerial',3,3),p=c.unit('pharact',3,4),e=c.unit('zaku-line',3,5);let targets=[p],done=false;c.exOfferChallenge(e,targets,()=>done=true);assert(done);assert.equal(targets[0],a);assert.equal(a.r,4);assert.equal(p.r,3)});

// RWS draft is UI-only; confirmation is the single commit point.
function rwsPreviewHarness(){const c=witchHarness();c.claudeCommandHexKey=null;c.load('exSelectHex','exPickHex','exConfirmRwsMove','exAdjustRwsMove','exCancelRwsMove');return c;}
found('EX02 Direct Deploy: preview, change and cancel do not deploy, spend or trigger damage',()=>{
 const c=rwsPreviewHarness(),d=c.unit('darilbalde',3,3),r=E.ownRws(c.state,d);let spends=0,drones=0;c.exDroneResponse=()=>drones++;
 assert(c.exDirect(d,{name:'Direct'},()=>spends++));let choices=[...c.mode.targets].map(k=>c.state.board[k]);assert(choices.length>=2);
 assert(c.exPickHex(choices[0].q,choices[0].r));assert.equal(r.zone,'supply');assert.equal(spends,0);assert.equal(drones,0);
 assert(c.exAdjustRwsMove());assert.equal(c.mode.previewHex,null);assert(c.exPickHex(choices[1].q,choices[1].r));assert(c.exCancelRwsMove());assert.equal(c.mode,null);assert.equal(r.zone,'supply');assert.equal(spends,0);assert.equal(drones,0);
 assert(c.exDirect(d,{name:'Direct'},()=>spends++));assert(c.exPickHex(choices[1].q,choices[1].r));assert(c.exConfirmRwsMove());assert.equal(r.zone,'board');assert.equal(r.q,choices[1].q);assert.equal(r.r,choices[1].r);assert.equal(spends,1);assert.equal(drones,1);assert(!c.exConfirmRwsMove());assert(!c.exCancelRwsMove());
});
found('EX02 Reposition: change destination or cancel leaves the existing RWS unchanged until confirm',()=>{
 const c=rwsPreviewHarness(),a=c.unit('aerial',3,3),r=E.ownRws(c.state,a);assert(E.placeRws(c.state,r,3,4));let spends=0;c.exDirect(a,{name:'Direct'},()=>spends++);let choices=[...c.mode.targets].map(k=>c.state.board[k]);
 c.exPickHex(choices[0].q,choices[0].r);c.exPickHex(choices[1].q,choices[1].r);assert.equal(r.q,3);assert.equal(r.r,4);assert(c.exCancelRwsMove());assert.equal(spends,0);assert.equal(r.r,4);
 c.exDirect(a,{name:'Direct'},()=>spends++);c.exPickHex(choices[1].q,choices[1].r);assert(c.exConfirmRwsMove());assert.equal(r.q,choices[1].q);assert.equal(r.r,choices[1].r);assert.equal(spends,1);
});
found('EX02 Bit Assault: cancel before first confirmation, reselect later destinations without undoing committed moves',()=>{
 const c=rwsPreviewHarness(),a=c.unit('aerial',3,3),p=c.unit('pharact',5,5),r=E.ownRws(c.state,a),r2=E.ownRws(c.state,p);assert(E.placeRws(c.state,r,3,4));assert(E.placeRws(c.state,r2,5,4));let drones=0;c.exDroneResponse=(a,r,done)=>{drones++;done()};c.exAdjacentDamage=(a,r,i,l,done)=>done();
 const pick=(index=0)=>{let h=c.state.board[[...c.mode.targets][index]];c.exPickHex(h.q,h.r);return h;};
 c.exUseTactic({id:'bit-assault',name:'Bit Assault'},a);pick();assert(c.exCancelRwsMove());assert.equal(c.commits,undefined);assert.equal(r.r,4);assert.equal(r2.r,4);assert.equal(drones,0);
 c.exUseTactic({id:'bit-assault',name:'Bit Assault'},a);const h=pick();assert(c.exConfirmRwsMove());assert.equal(c.commits,1);assert.equal(r.q,h.q);assert.equal(r.r,h.r);assert(c.mode.required);pick();assert(c.exAdjustRwsMove());assert(!c.exCancelRwsMove());assert.equal(r2.r,4);const h2=pick(1);assert(c.exConfirmRwsMove());assert.equal(r2.q,h2.q);assert.equal(r2.r,h2.r);assert.equal(c.commits,1);assert.equal(drones,2);assert.equal(c.mode,null);
});
found('EX02 AI Direct still commits automatically, without entering a human preview',()=>{
 const c=rwsPreviewHarness(),a=c.unit('aerial',3,3),r=E.ownRws(c.state,a);c.isAiTeam=()=>true;let spends=0;assert(c.exDirect(a,{name:'Direct'},()=>spends++));assert.equal(r.zone,'board');assert.equal(spends,1);assert.equal(c.mode,null);
});
found('AI Direct uses the hex the AI model picked (game 2026-12-18 21:16: it asked 9,6, bot put 8,6)',()=>{
 const c=rwsPreviewHarness(),a=c.unit('aerial',3,3),r=E.ownRws(c.state,a);c.isAiTeam=()=>true;
 const cells=E.rwsDestinations(c.state,a,r),want=cells.at(-1);c.AIX={team:a.team,verb:'cmd',args:[E.key(want.q,want.r)],n:0,opts:[],picks:[],no:new Set(),rolled:false};
 assert(c.exDirect(a,{name:'Direct'},()=>{}));assert.deepEqual([r.q,r.r],[want.q,want.r]);assert.equal(c.AIX.n,1,'the hex named in the command was used');
});

// RWS feedback and same-attack snapshots (including a primary RWS that returns to Supply).
function rwsSplashHarness(){const c=witchHarness();c.load('criticalEffectsActive','splashUnitTargets','planSplashDamage','resolveSplashDamage','reducedAttackDamage');return c;}
found('RWS feedback: Blocking BIT applies to all splash targets even if central BIT is destroyed first',()=>{
 const c=rwsSplashHarness(),a=c.unit('aerial',3,3),p=c.unit('pharact',2,2),enemy=c.unit('zaku-line',6,6),bit=E.ownRws(c.state,a),corax=E.ownRws(c.state,p);
 assert(E.placeRws(c.state,bit,3,4));assert(E.placeRws(c.state,corax,4,4));const g={id:'friendly-g',team:'fed',q:3,r:5,hp:1,maxHp:1};c.state.garrisons=[g];
 const w={effect:'splash',critical:'splashDamage1'},result={criticals:1},hp=a.hp,logs=[];c.addLog=x=>logs.push(x);
 const plan=c.planSplashDamage(enemy,bit,w,result,{});assert.equal(plan.entries.length,3);assert(plan.entries.every(x=>x.bitReduction===1));
 c.damageGarrison(enemy,bit,1,'Primary hit');assert.equal(bit.zone,'supply');let done=0;c.resolveSplashDamage(enemy,bit,w,result,{},()=>done++,plan);
 assert.equal(done,1);assert.equal(a.hp,hp);assert.equal(corax.zone,'board');assert.equal(g.hp,1);assert.equal(c.state.vp.zeon,2);assert.equal(logs.filter(x=>x.includes('Blocking BIT')).length,3);
});
found('RWS feedback: without BIT, Cracker splash defeats RWS and owner together and grants both VP',()=>{
 const c=rwsSplashHarness(),p=c.unit('pharact',3,3,1),enemy=c.unit('zaku-line',6,6),corax=E.ownRws(c.state,p);assert(E.placeRws(c.state,corax,4,4));
 const g={id:'friendly-g',team:'fed',q:3,r:4,hp:1,maxHp:1};c.state.garrisons=[g];const w={effect:'splash',critical:'splashDamage1'},result={criticals:1};
 const plan=c.planSplashDamage(enemy,g,w,result,{});assert.equal(plan.entries.length,2);c.damageGarrison(enemy,g,1,'Primary hit');c.resolveSplashDamage(enemy,g,w,result,{},()=>{},plan);
 assert.equal(p.zone,'reserve');assert.equal(corax.zone,'supply');assert.equal(c.state.vp.zeon,2+p.vp+2);
});
found('RWS feedback: Corax roll metadata/legend are per target and disappear after reposition',()=>{
 const c=witchHarness();c.load('sharedAoeDiceDisplay','diceTargetLegendHtml','escapeFxText');const a=c.unit('aerial',3,3),p=c.unit('pharact',2,3),e=c.unit('zaku-line',4,4),far=c.unit('zaku-enforcer',8,8),r=E.ownRws(c.state,p);assert(E.placeRws(c.state,r,4,3));
 const w=a.weapons[1];let result=E.attackResultFromDice(c.state,a,e,w,[3]);assert.equal(result.coraxAccuracy,1);assert.equal(result.hits,1);
 let display=c.sharedAoeDiceDisplay(a,w,[3],[e,far]);assert.equal(display.targets[0].coraxAccuracy,1);assert.equal(display.targets[1].coraxAccuracy,0);assert(c.diceTargetLegendHtml(display).includes('CORAX +1 ACC'));
 assert(E.placeRws(c.state,r,6,6));result=E.attackResultFromDice(c.state,a,e,w,[3]);assert.equal(result.coraxAccuracy,0);assert.equal(result.hits,0);
});
found('RWS feedback: status badge distinguishes friendly BIT and enemy Corax, updates on return',()=>{
 const c=harness({fed:'witch',zeon:'witch'});c.load('rwsTargetStatus','rwsStatusBadge');const a=c.unit('aerial-fed',3,3);const p=c.state.units.find(u=>u.team==='zeon'&&u.originalId==='pharact');assert(p);Object.assign(p,{zone:'board',q:6,r:6});const bit=E.ownRws(c.state,a),corax=E.ownRws(c.state,p);assert(E.placeRws(c.state,bit,3,4));assert(E.placeRws(c.state,corax,4,3));
 const status=c.rwsTargetStatus(a);assert.equal(status.bit,1);assert.equal(status.corax,1);assert(c.rwsStatusBadge(a,100,100).includes('BIT · CORAX'));E.returnRws(bit);assert(c.rwsStatusBadge(a,100,100).includes('CORAX LOCK'));E.returnRws(corax);assert.equal(c.rwsStatusBadge(a,100,100),'');
});
found('RWS feedback: confirmed Isvara move displays Response choice, logs damage and excludes non-Units',()=>{
 const c=rwsPreviewHarness(),d=c.unit('darilbalde',3,3),e=c.unit('zaku-line',3,5),r=E.ownRws(c.state,d);let label='',logs=[];c.addLog=x=>logs.push(x);c.exChoose=(side,choices,title,choose)=>{label=title;assert(choices.every(x=>x.weapons));choose(choices[0]);};const hp=e.hp;let commits=0;
 assert(c.exDirect(d,{name:'Direct'},()=>commits++));assert(c.exPickHex(3,4));assert.equal(e.hp,hp);assert(c.exConfirmRwsMove());assert.equal(commits,1);assert.equal(e.hp,hp-1);assert(label.includes('RESPONSE'));assert(logs.some(x=>x.includes('Beam Saber Drones · RESPONSE')));assert.equal(r.zone,'board');
});

found('Rules patch: Water accuracy stacks independently at both endpoints, in Engine and AI',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'}),a=c.unit('wing-zero-ew',3,3),d=c.unit('gundam-epyon',3,4);const w={...a.weapons[0],strength:1};
 for(const [at,dt,expected] of [['ground','ground',0],['ground','water',-1],['water','ground',-1],['water','water',-2]]){
  c.state.board[E.key(a.q,a.r)].terrain=at;c.state.board[E.key(d.q,d.r)].terrain=dt;
  const result=E.attackResultFromDice(c.state,a,d,w,[5,6]);assert.equal(result.accuracy,expected);assert.equal(AI.attackOutcomeStats(c.state,a,d,w,E).accuracy,expected);assert.equal(result.hits,expected===-2?1:2);
 }
});
found('Rules patch: RWS Direct rejects Objective, Energy and Upgrade hexes',()=>{
 const c=rwsPreviewHarness(),a=c.unit('aerial',3,3),r=E.ownRws(c.state,a);const coords=E.neighbors(a.q,a.r).filter(([q,r])=>E.emptyHex(c.state,q,r));assert(coords.length>=3);
 const [x,y,z]=coords;const obj={id:'test-obj',q:x[0],r:x[1],owner:'zeon'},energy={q:y[0],r:y[1]},up={q:z[0],r:z[1],type:'shield'};c.state.objectives=[obj];c.state.energy=[energy];c.state.upgrades=[up];let commits=0;
 assert(c.exDirect(a,{name:'Direct'},()=>commits++));
 for(const [q,r0] of [x,y,z]){assert(!c.mode.targets.has(E.key(q,r0)));assert(!c.exPickHex(q,r0));assert(!E.placeRws(c.state,r,q,r0));assert(E.unitLandingHex(c.state,q,r0));}
 assert.equal(commits,0);assert.equal(r.zone,'supply');assert.equal(obj.owner,'zeon');assert.equal(c.state.energy.length,1);assert.equal(c.state.upgrades.length,1);assert.equal(a.energy,0);assert.equal(a.upgrades.shield,0);assert(!E.emptyHex(c.state,a.q,a.r));
});
found('Rules patch: Breaking Blow resolves against the original defender BEFORE Challenge swap',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',3,5),d=c.unit('pharact',3,4),replacement=c.unit('aerial',3,3);d.upgrades.strength=1;replacement.upgrades.shield=1;c.state.activeUnitId=a.id;
 c.load('offerBeforeAttackRollTactics','destroyBreakingBlowUpgrades','afterUnitMove','resolveMovementResponses');c.totalUpgrades=u=>Object.values(u.upgrades).reduce((n,v)=>n+v,0);c.responseCardReady=(t,id)=>t==='fed'&&id==='breaking-blow';c.getTactic=(id,t)=>({id,ownerTeam:t});c.openResponse=(cards,play)=>play(cards[0]);c.chooseUpgradeForTactic=(side,t,label,next)=>{assert.equal(t,d);t.upgrades.strength--;next();};c.exChoose=(side,pairs,label,choose)=>{assert.equal(d.upgrades.strength,0);choose(pairs[0]);};
 const targets=[d],w={};let finished=false;c.offerBeforeAttackRollTactics(a,targets,w,ok=>{finished=ok;});assert(finished);assert.equal(targets[0],replacement);assert.equal(replacement.upgrades.shield,1);assert.equal(w.tacticStrengthBonus,2);
});
found('Rules patch: active defending side takes Before Attack Roll priority during Return Fire',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',3,5),d=c.unit('pharact',3,4),replacement=c.unit('aerial',3,3);c.state.activeUnitId=d.id;replacement.upgrades.shield=1;
 c.load('offerBeforeAttackRollTactics','destroyBreakingBlowUpgrades','afterUnitMove','resolveMovementResponses');c.totalUpgrades=u=>Object.values(u.upgrades).reduce((n,v)=>n+v,0);c.responseCardReady=(t,id)=>t==='fed'&&id==='breaking-blow';c.getTactic=(id,t)=>({id,ownerTeam:t});c.openResponse=(cards,play)=>play(cards[0]);c.chooseUpgradeForTactic=(side,t,label,next)=>{assert.equal(t,replacement);t.upgrades.shield--;next();};c.exChoose=(side,pairs,label,choose)=>choose(pairs[0]);
 const targets=[d];let ok=false;c.offerBeforeAttackRollTactics(a,targets,{},v=>ok=v);assert(ok);assert.equal(targets[0],replacement);assert.equal(replacement.upgrades.shield,0);
});
found('Rules patch: Isvara Assault opens Iron Grip before granting the Damage buff',()=>{
 const c=witchHarness(),d=c.unit('darilbalde',3,3),enforcer=c.unit('zaku-enforcer',5,5),r=E.ownRws(c.state,d);assert(E.placeRws(c.state,r,4,4));const cells=E.neighbors(r.q,r.r).filter(([q,r])=>E.emptyHex(c.state,q,r)&&E.distance({q,r},enforcer)===1);assert(cells.length);c.state.activeUnitId=d.id;c.exSelectHex=(actor,opts,label,choose)=>choose({q:cells[0][0],r:cells[0][1]});c.inHand=(team,id)=>team===enforcer.team&&id==='iron-grip';let calls=0;const hp=d.hp;c.openResponse=(cards,play)=>{calls++;assert.equal(d.tempDamage||0,0);assert.equal(E.distance(d,enforcer),1);play(cards[0]);};c.exUseTactic({id:'isvara-assault',name:'Isvara Assault'},d);assert.equal(calls,1);assert.equal(d.hp,hp-3);assert.equal(d.tempDamage,2);
});
found('Rules patch: Challenge checks Iron Grip for BOTH swapped units, and destroyed replacement cancels attack',()=>{
 const c=witchHarness(),a=c.unit('aerial',3,3,3),d=c.unit('pharact',3,4),enforcer=c.unit('zaku-enforcer',3,5);c.state.activeUnitId=enforcer.id;
 c.load('offerBeforeAttackRollTactics');c.responseCardReady=()=>false;c.inHand=(team,id)=>team===enforcer.team&&id==='iron-grip';let responses=0;c.openResponse=(cards,play)=>{responses++;play(cards[0]);};
 const targets=[d];let completed=null;c.offerBeforeAttackRollTactics(enforcer,targets,{},v=>completed=v);assert.equal(responses,1);assert.equal(a.zone,'reserve');assert.equal(completed,false);assert.equal(targets.length,0);assert.equal(d.r,3);
 const c2=witchHarness(),a2=c2.unit('aerial',3,3),d2=c2.unit('pharact',3,4),en2=c2.unit('zaku-enforcer',3,2);c2.inHand=(team,id)=>team===en2.team&&id==='iron-grip';let calls=0;const hp=d2.hp;c2.openResponse=(cards,play)=>{calls++;play(cards[0]);};c2.exOfferChallenge(en2,[d2],()=>{});assert.equal(calls,1);assert.equal(d2.hp,hp-3);
});
found('Rules patch: Drive Them Back commits ordinary movement and finishes when no adjacent target exists',()=>{
 const c=harness({fed:'zeon',zeon:'fed'});c.load('useCommandTactic');const a=c.unit('zaku-enforcer',3,3),enemy=c.unit('gundam',10,10);c.state.activeUnitId=a.id;let committed=0,checked=0;c.markCommand=()=>committed++;c.afterUnitMove=(u,t,cb)=>{checked++;cb();};c.selectEnemy=(u,range,hint,callback)=>{assert.equal(E.distance(u,enemy)>1,true);return false;};c.startMove=(n,t,l,cb,opts)=>{assert.equal(n,2);assert.equal(opts.destinationFilter,undefined);assert.equal(opts.allowStay,false);a.r++;cb(true);return true;};c.useCommandTactic({id:'drive-them-back'});assert.equal(committed,1);assert.equal(checked,1);assert.equal(a.r,4);assert.equal(c.mode,null);
});

// EX-01 functional regression coverage.
function unicornHarness(enemy='witch'){
 const c=harness({fed:'unicorn',zeon:enemy});c.load('uniBlitz','uniSupply','uniRescuePath','uniUpgradeChoice','uniCommandIssue','uniUseTactic','uniTransfer','exEnemyScore');c.totalUpgrades=u=>Object.values(u.upgrades||{}).reduce((a,b)=>a+b,0);c.exChoose=(side,choices,label,choose,skip)=>choices.length?choose(choices[0]):skip?.();c.markCommand=()=>c.commits=(c.commits||0)+1;c.isAiTeam=()=>true;c.A={chooseUpgrade:()=> 'shield'};return c;
}
found('EX01 deck and mirror team: three cards per side and unique unit identities',()=>{
 const s=E.setupGame(()=>.5,{fed:'unicorn',zeon:'unicorn'});assert.equal(s.units.length,6);assert.equal(new Set(s.units.map(u=>u.id)).size,6);for(const side of ['fed','zeon']){assert.equal(s.hands[side].length,3);assert.equal(s.tacticDecks[side].length,6);assert.equal(new Set([...s.hands[side],...s.tacticDecks[side]]).size,9);}
});
found('EX01 upgrade-based weapon bonuses and dynamic Hover',()=>{
 const c=unicornHarness(),u=c.unit('unicorn-gundam',3,3),d=c.unit('delta-plus',4,4),t=c.unit('torohachi',2,2),e=c.unit('aerial',4,5);u.upgrades={shield:2,speed:2,strength:2};t.upgrades.shield=5;assert.equal(E.upgradeCriticalDamage(u,u.weapons[1]),4);assert.equal(E.upgradeCriticalDamage(t,t.weapons[0]),4);assert(!E.hasHover(d));d.upgrades.speed=2;assert(E.hasHover(d));assert.equal(E.rollAttack(c.state,d,e,d.weapons[1],()=>.9).dice.length,8);d.upgrades.speed=0;assert(!E.hasHover(d));d.temporaryHover=true;assert(E.hasHover(d));
});
found('EX01 Blitzing Slash counts enemies along route including endpoint once, spends Energy once',()=>{
 const c=unicornHarness(),d=c.unit('delta-plus',3,3),e=c.unit('aerial',4,4),p=c.unit('pharact',9,9),r=E.ownRws(c.state,p);assert(E.placeRws(c.state,r,5,4));const g={id:'enemy-g',team:'zeon',q:3,r:5,hp:1};c.state.garrisons=[g];const path=[{q:3,r:3},{q:3,r:4},{q:4,r:5},{q:3,r:4}];const expected=E.pathAdjacentTargets(path,[e,r,g]);assert.equal(expected.length,3);d.energy=2;const hits=[];c.exDeal=(a,t,n,l,cb)=>{hits.push(t.id);assert.equal(n,1);cb();};let done=0;c.uniBlitz(d,path,()=>done++);assert.equal(done,1);assert.equal(d.energy,1);assert.equal(new Set(hits).size,3);assert.equal(hits.length,3);
});
found('EX01 Critical Rescue resolves all unique Garrison targets along movement and Supply per rescue',()=>{
 const c=unicornHarness(),t=c.unit('torohachi',3,3);const path=[{q:3,r:3},{q:3,r:4},{q:4,r:5},{q:3,r:4}];c.state.garrisons=[{id:'g1',team:'fed',q:3,r:5,hp:1},{id:'g2',team:'fed',q:4,r:4,hp:1},{id:'g3',team:'zeon',q:5,r:4,hp:1}];let done=0;c.uniRescuePath(t,path,()=>done++);assert.equal(done,1);assert.equal(c.state.garrisons.length,1);assert.equal(t.upgrades.shield,2);assert.equal(c.state.vp.fed,2*D.rules.rescue.vp);
});
found('EX01 Grunts Guard covers Garrison and RWS but only one defender, and is suppressed by enemy Unicorn',()=>{
 const c=unicornHarness(),a=c.unit('aerial',3,3),d=c.unit('delta-plus',3,4);const g={id:'g',team:'fed',q:4,r:4,hp:1};const r={id:'r',team:'fed',entityType:'rws',vp:2,zone:'board',hp:1};c.load('offerQuickBlock');c.responseCardReady=(t,id)=>id==='grunts-guard';c.getTactic=id=>({id,name:'Grunt’s Guard'});c.openResponse=(cards,play)=>play(cards[0]);const reductions={};let done=0;c.offerQuickBlock(a,[g,r,d].map(target=>({target,result:{damage:4}})),reductions,()=>done++);assert.equal(done,1);assert.equal(Object.values(reductions).length,1);assert.equal(Object.values(reductions)[0],4);assert(E.gruntEligible(a,g));assert(E.gruntEligible(a,r));assert(!E.gruntEligible(a,{vp:10}));assert(E.responsesBlocked(c.unit('unicorn-gundam',2,2),[a],'zeon'));
});
found('EX01 Swift Appropriation can transfer just Energy; Full System Burn requires Londo Bell',()=>{
 const c=unicornHarness(),d=c.unit('delta-plus',3,3),t=c.unit('torohachi',3,4),u=c.unit('unicorn-gundam',4,4);t.energy=1;const before=d.energy;c.uniUseTactic({id:'swift-appropriation',name:'Swift'},d);assert.equal(t.energy,0);assert.equal(d.energy,before+1);assert.equal(c.commits,1);c.uniUseTactic({id:'full-system-burn',name:'Burn'},t);assert.equal(c.commits,1);assert(!E.hasHover(t));c.uniUseTactic({id:'full-system-burn',name:'Burn'},u);assert.equal(u.movementBonus,3);assert(E.hasHover(u));assert.equal(c.commits,2);
});
found('EX01 Target Reacquisition rerolls misses only and draws for three dice',()=>{
 const c=unicornHarness(),a=c.unit('unicorn-gundam',3,3),d=c.unit('aerial',3,4),w=a.weapons[0];c.responseCardReady=(t,id)=>id==='target-reacquisition';c.getTactic=id=>({id});c.openResponse=(cards,play)=>play(cards[0]);c.Math.random=()=>.99;const result=E.attackResultFromDice(c.state,a,d,w,[1,2,3,10]);const n=c.state.hands.fed.length;let done=0;c.uniReacquisition(a,d,w,result,()=>done++);assert.equal(done,1);assert.deepEqual(Array.from(result.dice),[10,10,10,10]);assert.equal(c.state.hands.fed.length,n+1);
});
found('EX01 Newtype Destroyer response scope suppresses only opposing team and is released after attack',()=>{
 const c=unicornHarness(),u=c.unit('unicorn-gundam',3,3),e=c.unit('aerial',3,4);let done=0;const options=c.uniScopedOptions(e,[u],{onComplete:()=>done++});assert(c.uniCombatBlocked('zeon'));assert(!c.uniCombatBlocked('fed'));options.onComplete();options.onComplete();assert.equal(done,1);assert(!c.uniCombatBlocked('zeon'));
});

// Delta Plus movement and Blitzing Slash are independent: choose the destination
// normally, or explicitly opt into route planning before the same move preview.
function deltaMovementHarness(){
 const c=unicornHarness();c.isAiTeam=()=>false;c.load('beginAdjustableMovement','openMovementDraft','cancelMovementDraft','commitMovementDraft','startMoveFor','completeMove','uniRouteTargets','uniCanPlanBlitz','uniRouteMode','uniRefreshPath','uniPathClick','uniPathConfirm','uniChooseRoute','afterUnitMove','resolveMovementResponses','modeUnit');
 const d=c.unit('delta-plus',3,3),e=c.unit('aerial',5,4);c.state.activeUnitId=d.id;d.energy=0;c.exChoose=(side,choices,label,choose,skip)=>skip?.();return {c,d,e};
}
found('Delta Plus normal Move and Dash use the full legal destination area even without Energy',()=>{
 const {c,d}=deltaMovementHarness();for(const type of ['advance','dash']){const allowance=3,legal=E.reachable(c.state,d,allowance),before=d.nextAt;assert(c.beginAdjustableMovement(d,allowance,type==='dash'?2:0,type==='dash'?'Dash':'Advance',type,type==='dash'));assert.equal(c.mode.type,'move');assert.equal(c.mode.targets.size,legal.size);assert(!c.uniCanPlanBlitz(d,c.mode));const [q,r]=E.fromKey([...legal.keys()][0]);c.completeMove(q,r);assert(c.movementDraft.placed);assert.equal(d.nextAt,before);assert.equal(d.energy,0);assert(c.cancelMovementDraft());assert.equal(d.q,3);assert.equal(d.r,3);}
});
found('Delta Plus normal route is cheapest, never optimized for enemy damage even with Energy',()=>{
 const {c,d}=deltaMovementHarness();d.energy=2;assert(c.beginAdjustableMovement(d,4,0,'Advance','advance',false));assert.equal(c.mode.type,'move');assert(c.uniCanPlanBlitz(d,c.mode));const legal=E.reachable(c.state,d,4);for(const [k,cost] of legal){const [q,r]=E.fromKey(k),path=c.uniChooseRoute(d,c.mode,q,r);assert(path);let last;for(let i=1;i<path.length;i++){last=E.pathSteps(c.state,d,path.slice(0,i),4).find(h=>h.q===path[i].q&&h.r===path[i].r);assert(last);}assert.equal(last.cost,cost);assert(last.canEnd);}
});
found('Delta Plus optional chosen route preserves preview and uses actual route on commit',()=>{
 const {c,d,e}=deltaMovementHarness();d.energy=2;assert(c.beginAdjustableMovement(d,4,0,'Advance','advance',false));c.uniRouteMode(d,c.mode);assert.equal(c.mode.type,'uni-path');const h=c.mode.steps.find(h=>c.mode.original.targets.has(E.key(h.q,h.r)));assert(h);c.uniPathClick(h.q,h.r);assert(c.mode.canEnd);const route=JSON.stringify(c.mode.path);c.uniPathConfirm();assert(c.movementDraft.placed);assert.equal(JSON.stringify(c.movementDraft.path),route);assert.equal(d.energy,2);assert.equal(c.mode,null);let checked=0;c.uniBlitz=(u,path,done)=>{assert.equal(JSON.stringify(path),route);checked++;done();};c.commitMovementDraft();assert.equal(checked,1);assert.equal(c.movementDraft,null);
});
found('Delta Plus can pick up Energy before choosing Blitzing Slash; declining leaves Energy intact',()=>{
 const {c,d,e}=deltaMovementHarness();const legal=E.reachable(c.state,d,4);const target=[...legal.keys()].map(k=>{const [q,r]=E.fromKey(k);return {q,r};}).find(h=>E.distance(h,e)===1);assert(target);c.state.energy=[target];assert(c.beginAdjustableMovement(d,4,0,'Advance','advance',false));assert(c.uniCanPlanBlitz(d,c.mode));c.completeMove(target.q,target.r);assert.equal(d.energy,0);let prompts=0;c.exChoose=(side,choices,label,choose,skip)=>{assert(label.includes('Blitzing Slash'));prompts++;skip();};c.commitMovementDraft();assert.equal(prompts,1);assert.equal(d.energy,1);assert.equal(c.state.energy.length,0);
});
found('Delta Plus tactic move uses ordinary targeting while explicit Critical Rescue still tracks path',()=>{
 const {c,d}=deltaMovementHarness();d.energy=1;assert(c.startMoveFor(d,2,0,'Test Move',()=>{}));assert.equal(c.mode.type,'move');assert(c.startMoveFor(d,5,0,'Critical Rescue',()=>{},{pathTracking:true}));assert.equal(c.mode.type,'uni-path');
});
found('Delta Plus can exit optional route planning without cancelling its original move',()=>{
 const {c,d}=deltaMovementHarness();d.energy=1;c.load('uniPathNormal');assert(c.beginAdjustableMovement(d,3,0,'Advance','advance',false));const original=c.mode;c.uniRouteMode(d,original);c.uniPathClick(c.mode.steps[0].q,c.mode.steps[0].r);c.uniPathNormal();assert.equal(c.mode,original);assert.equal(d.q,3);assert.equal(d.r,3);assert(!c.movementDraft.placed);
});
found('Delta Plus AI without Energy uses a cheapest legal route, not an attack detour',()=>{
 const {c,d}=deltaMovementHarness();c.isAiTeam=()=>true;assert(c.startMoveFor(d,4,0,'Advance',()=>{}));const legal=E.reachable(c.state,d,4);for(const [k,cost] of legal){const [q,r]=E.fromKey(k),path=c.uniChooseRoute(d,c.mode,q,r);let last;for(let i=1;i<path.length;i++){last=E.pathSteps(c.state,d,path.slice(0,i),4).find(h=>h.q===path[i].q&&h.r===path[i].r);assert(last);}assert.equal(last.cost,cost);}
});

function losAttackHarness(){
 const c=harness({fed:'unicorn',zeon:'witch'});
 c.load('attackLosBlockedTargets','attackLosWarningMarker','beginAttackFor','handleHexClick','modeUnit','usesSpecialAoeLine');
 const a=c.unit('unicorn-gundam',4,4),d=c.unit('darilbalde',4,2);
 c.state.activeUnitId=a.id;c.state.board[E.key(4,4)].elevation=2;c.state.board[E.key(4,3)].elevation=2;c.state.board[E.key(4,2)].elevation=1;
 c.attackTargetingBusy=false;c.aiPerforming=false;c.renderBoard=()=>{};c.renderActions=()=>{};
 return {c,a,d,w:a.weapons[1]};
}
found('Unicorn can preview Beam Magnum when Darilbalde is the only enemy and LOS is blocked',()=>{
 const {c,a,d,w}=losAttackHarness();assert(!E.hasLineOfSight(c.state,a,d));assert(c.beginAttackFor(a,w));assert.equal(c.mode.targets.size,0);assert(c.mode.losBlockedTargets.has(E.key(d.q,d.r)));assert(!c.mode.required);
});
found('Clicking a LOS-blocked target only displays a warning; it does not declare or spend an attack',()=>{
 const {c,a,d,w}=losAttackHarness();let declared=0;c.beginAttackFor(a,w,{onDeclare:()=>declared++});const before=JSON.stringify(c.state.activation),tl=a.nextAt,hp=d.hp;
 c.handleHexClick(d.q,d.r);assert.equal(c.mode.losWarningKey,E.key(d.q,d.r));assert.equal(c.mode.type,'attack');assert.equal(declared,0);assert.equal(JSON.stringify(c.state.activation),before);assert.equal(a.nextAt,tl);assert.equal(d.hp,hp);assert.match(c.attackLosWarningMarker(50,50),/LOS BLOCKED/);
});
found('A legal target remains attackable alongside a blocked target',()=>{
 const {c,a,d,w}=losAttackHarness();const other=c.unit('aerial',4,5);let attacked=0;c.SFX.unlock=()=>{};c.resolveAttack=(u,t,weapon)=>{assert.equal(t.id,other.id);attacked++;};assert(c.beginAttackFor(a,w));assert(c.mode.targets.has(E.key(other.q,other.r)));assert(c.mode.losBlockedTargets.has(E.key(d.q,d.r)));c.handleHexClick(d.q,d.r);c.handleHexClick(other.q,other.r);assert.equal(attacked,0);assert.equal(c.mode.pendingKey,E.key(other.q,other.r));c.handleHexClick(other.q,other.r);assert.equal(attacked,1);assert.equal(c.mode,null);
});
found('Ignore LOS weapons do not flag blocked targets and out-of-range targets are not flagged',()=>{
 const {c,a,d,w}=losAttackHarness();assert(c.beginAttackFor(a,{...w,ignoreLos:true}));assert(c.mode.targets.has(E.key(d.q,d.r)));assert.equal(c.mode.losBlockedTargets.size,0);c.mode=null;assert(!c.beginAttackFor(a,{...w,range:1}));assert.equal(c.mode,null);
});
found('AI and required attacks retain the no-legal-target exit',()=>{
 const {c,a,w}=losAttackHarness();assert(!c.beginAttackFor(a,w,{required:true}));assert.equal(c.mode,null);c.isAiTeam=()=>true;assert(!c.beginAttackFor(a,w));assert.equal(c.mode,null);
});
found('Engagement-only restriction is not reported as LOS blocked',()=>{
 const {c,a,d,w}=losAttackHarness();c.state.board[E.key(4,3)].elevation=0;const adjacent=c.unit('aerial',4,5);c.state.board[E.key(adjacent.q,adjacent.r)].elevation=2;assert(E.hasLineOfSight(c.state,a,d));assert(c.beginAttackFor(a,w));assert(!c.mode.targets.has(E.key(d.q,d.r)));assert(!c.mode.losBlockedTargets.has(E.key(d.q,d.r)));
});
found('Garrison and RWS targets can be flagged as LOS blocked',()=>{
 const {c,a,d,w}=losAttackHarness();d.zone='reserve';const g={id:'los-g',team:'zeon',q:4,r:2,hp:1};c.state.garrisons=[g];assert(c.beginAttackFor(a,w));assert(c.mode.losBlockedTargets.has(E.key(4,2)));c.state.garrisons=[];c.mode=null;c.state.rws=[{id:'los-rws',zone:'board',team:'zeon',q:4,r:2,hp:1}];assert(c.beginAttackFor(a,w));assert(c.mode.losBlockedTargets.has(E.key(4,2)));
});

found('Blocked ordinary Advance and Dash keep command menu open and consume nothing',()=>{
 const {c,d}=deltaMovementHarness();for(const [q,r] of E.neighbors(d.q,d.r))c.state.board[E.key(q,r)].elevation=8;
 const before=JSON.stringify(c.state.activation),tl=d.nextAt;let logs=0;c.addLog=()=>logs++;c.menuOpen=false;
 for(const type of ['advance','dash']){assert(!c.beginAdjustableMovement(d,2,2,type,type,type==='dash'));assert.equal(c.mode,null);assert.equal(c.movementDraft,null);assert(c.menuOpen);assert.equal(d.nextAt,tl);assert.equal(JSON.stringify(c.state.activation),before);}
 assert.equal(logs,2);
});
found('Command menu disables blocked Move/Dash but allows Advance to clear Slow',()=>{
 const {c,d}=deltaMovementHarness();for(const [q,r] of E.neighbors(d.q,d.r))c.state.board[E.key(q,r)].elevation=8;
 c.load('renderActions');c.renderCommandStatus=()=>{};const menu={innerHTML:'',classList:{toggle(){}},querySelectorAll:()=>[]};c.$=()=>menu;c.positionCommandMenu=()=>{};c.canUndoAdvance=()=>false;c.dashBonus=()=>0;c.hasOwnGarrisonInRange=()=>false;c.attackPrepCommandExpired=()=>false;c.commandEnergyLabel=()=>'';c.canUseCommandAbilityFromMenu=()=>true;c.isUsed=()=>false;c.menuOpen=true;
 c.renderActions();assert.match(menu.innerHTML,/data-menu-action="advance" disabled/);assert.match(menu.innerHTML,/data-menu-action="dash" disabled/);assert.match(menu.innerHTML,/NO LEGAL HEX/);
 d.statuses.slow=true;c.renderActions();assert.doesNotMatch(menu.innerHTML,/data-menu-action="advance" disabled/);assert.match(menu.innerHTML,/CLEAR SLOW/);
});
found('AI Strength uses exact Engine dice count including weapon Tactic bonus',()=>{
 const c=harness(),a=c.unit('hero-gundam',0,0),d=c.unit('zaku-enforcer',0,1);a.upgrades.strength=1;a.tempStrength=1;
 const w={id:'test',strength:1,range:3,timeline:2,tacticStrengthBonus:2};assert.equal(AI.attackOutcomeStats(c.state,a,d,w,E).dice,5);assert.equal(AI.attackOutcomeStats(c.state,a,d,w,E).dice,E.rollAttack(c.state,a,d,w,()=>.5).dice.length);
});
found('AI flat Damage bonus matches Engine including a missed attack and negative bonus clamp',()=>{
 const c=harness(),a=c.unit('hero-gundam',0,0),d=c.unit('zaku-enforcer',0,1);const w={id:'test',strength:1,range:3,timeline:2};const baseline=AI.attackOutcomeStats(c.state,a,d,w,E);
 for(const bonus of [1,2,-1]){const weapon={...w,flatDamageBonus:bonus};const s=AI.attackOutcomeStats(c.state,a,d,weapon,E);assert(Math.abs(s.expectedIncoming-baseline.expectedIncoming-Math.max(0,bonus))<1e-9);assert.equal(E.rollAttack(c.state,a,d,weapon,()=>0).damage,Math.max(0,bonus));}
});
found('Tactic card label and confirmation share eligibility checks, including unit-only restrictions',()=>{
 const c=harness({fed:'fed',zeon:'zeon'});c.load('getTactic','tacticOwner','inHand','isUsed','commandTacticIssue','tacticPlayIssue','renderHand','handleTactic','exUnitId');const a=c.unit('gundam',0,0),b=c.unit('guntank',0,1);c.state.hands.fed=['entrenched-position'];c.state.activeUnitId=a.id;c.matchMode='2p';c.factionForSide=()=> 'fed';const nodes={};c.$=id=>nodes[id]??=( {innerHTML:'',textContent:'',querySelectorAll:()=>[]} );let confirm;c.showCard=(card,note,cb)=>confirm=cb;
 c.renderHand();assert.match(nodes['#tactic-hand'].innerHTML,/VIEW · UNAVAILABLE/);c.handleTactic('entrenched-position');assert.equal(confirm,null);
 c.state.activeUnitId=b.id;c.renderHand();assert.match(nodes['#tactic-hand'].innerHTML,/VIEW · CONFIRM/);c.handleTactic('entrenched-position');assert.equal(typeof confirm,'function');
 c.state.activation.tacticUsed.fed=true;c.renderHand();assert.match(nodes['#tactic-hand'].innerHTML,/VIEW · UNAVAILABLE/);c.handleTactic('entrenched-position');assert.equal(confirm,null);
});

// ST-01 independent common pool: 3 faction cards + 6 distinct random cards.
function st01Rng(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};}
function st01FullDeck(s,side){return [...s.hands[side],...s.tacticDecks[side],...s.retiredTactics[side]];}
found('ST01 pool contains 12 unique common cards and six distinct team base cards',()=>{
 const white=['epic-shot','sacrificial-overload','iron-blooded-tenacity'],rival=['crimson-execution','war-edge','claiming-vengeance'];
 assert.deepEqual(D.tacticDecks['white-devil'],white);assert.deepEqual(D.tacticDecks.rival,rival);
 assert.equal(D.st01CommonPool.length,12);assert.equal(new Set([...D.st01CommonPool,...white,...rival]).size,18);
 for(const faction of ['white-devil','rival']){assert.equal(E.tacticCardIds(faction).length,15);assert.equal(E.tacticDeckSize(faction),9);for(const id of D.st01CommonPool)assert(E.tacticCardIds(faction).includes(id));}
 for(const id of [...white,...rival,...D.st01CommonPool]){const cards=D.tactics.filter(c=>c.id===id);assert.equal(cards.length,1);assert(cards[0].textEn);assert(fs.existsSync(base+cards[0].card));}
});
found('ST01 randomized decks retain base, draw six unique pool cards, and shuffle all nine',()=>{
 const selections=new Set(),orders=new Set(),initialBaseCounts=new Set(),appearances=new Set();let overlap=false,different=false;
 for(let seed=1;seed<=1000;seed++){
  const factions=seed%2?{fed:'white-devil',zeon:'rival'}:{fed:'rival',zeon:'white-devil'};
  const s=E.setupGame(st01Rng(seed),factions),pools=[];
  for(const side of ['fed','zeon']){
   const faction=factions[side],cards=st01FullDeck(s,side),baseCards=D.tacticDecks[faction],common=cards.filter(id=>D.st01CommonPool.includes(id));
   assert.equal(s.hands[side].length,3);assert.equal(s.tacticDecks[side].length,6);assert.equal(new Set(cards).size,9);assert.equal(common.length,6);assert(baseCards.every(id=>cards.includes(id)));assert(cards.every(id=>E.tacticCardIds(faction).includes(id)));
   selections.add(common.slice().sort().join('|'));orders.add(cards.join('|'));initialBaseCounts.add(s.hands[side].filter(id=>baseCards.includes(id)).length);common.forEach(id=>appearances.add(id));pools.push(common);
  }
  const n=pools[0].filter(id=>pools[1].includes(id)).length;overlap||=n>0;different||=n<6;
 }
 assert(selections.size>500);assert(orders.size>1000);assert.equal(appearances.size,12);assert.equal(initialBaseCounts.size,4);assert(overlap&&different);
});
found('Both ST01 sides can draw the exact same six common cards and retire them independently',()=>{
 const s=E.setupGame(()=>.5,{fed:'white-devil',zeon:'rival'});
 const common=side=>st01FullDeck(s,side).filter(id=>D.st01CommonPool.includes(id)).sort();assert.deepEqual(common('fed'),common('zeon'));
 const same=common('fed')[0];for(const side of ['fed','zeon']){if(!s.hands[side].includes(same)){s.tacticDecks[side]=s.tacticDecks[side].filter(id=>id!==same);s.hands[side].push(same);}}
 assert(E.retireTacticCard(s,'fed',same));assert(s.usedTactics.has('fed:'+same));assert(!s.usedTactics.has('zeon:'+same));assert(s.hands.zeon.includes(same));assert(E.retireTacticCard(s,'zeon',same));assert(s.retiredTactics.fed.includes(same)&&s.retiredTactics.zeon.includes(same));
});
found('Later phases draw from the original nine cards and do not resample the common pool',()=>{
 const s=E.setupGame(st01Rng(42),{fed:'rival',zeon:'white-devil'});
 const original=Object.fromEntries(['fed','zeon'].map(side=>[side,st01FullDeck(s,side).slice().sort()]));
 for(const side of ['fed','zeon'])E.retireTacticCard(s,side,s.hands[side][0]);
 s.phase=2;E.dealTacticHands(s,()=>{throw Error('Unexpected shuffle');});
 for(const side of ['fed','zeon']){assert.equal(s.hands[side].length,5);assert.equal(s.tacticDecks[side].length,3);assert(s.usedTactics.has(side+':'+s.retiredTactics[side][0]),'played cards stay marked after the Phase draw');assert.deepEqual(st01FullDeck(s,side).sort(),original[side]);}
 s.phase=3;E.dealTacticHands(s,()=>{throw Error('Unexpected shuffle');});
 for(const side of ['fed','zeon']){assert.equal(s.hands[side].length,8);assert.equal(s.tacticDecks[side].length,0);assert.deepEqual(st01FullDeck(s,side).sort(),original[side]);}
});
found('Real common Response eligibility and consumption are scoped by side, including identical card ids',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.factionForSide=side=>c.state.factions[side];c.load('factionHasTactic','getTactic','tacticOwner','inHand','isUsed','responseCardReady','useResponse');
 for(const id of D.st01CommonPool){for(const side of ['fed','zeon']){c.state.hands[side]=[id];assert(c.responseCardReady(side,id));assert.equal(c.getTactic(id,side).ownerTeam,side);}}
 c.state.hands.fed=['neutralize'];c.state.hands.zeon=['neutralize'];c.useResponse(c.getTactic('neutralize','fed'));assert(!c.responseCardReady('fed','neutralize'));assert(c.responseCardReady('zeon','neutralize'));c.useResponse(c.getTactic('neutralize','zeon'));assert(!c.responseCardReady('zeon','neutralize'));
 c.state.activation.tacticUsed.fed=false;c.state.hands.fed=['war-edge'];assert(!c.responseCardReady('fed','war-edge'));assert(!c.responseCardReady('fed','quick-block'));
});
found('Both factions can use formerly opposite-faction Command cards and AI scores them',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.load('getTactic','tacticOwner','commandTacticIssue','useCommandTactic');c.exUnitId=u=>u.originalId||u.id;
 const hero=c.unit('hero-gundam',0,0,2),vidar=c.unit('gundam-vidar',0,1,2);
 for(const unit of [hero,vidar]){c.state.activeUnitId=unit.id;const card=c.getTactic('field-engineers',unit.team);c.state.hands[unit.team]=[card.id];assert.equal(c.commandTacticIssue(card,unit),'');assert.equal(AI.chooseCommandTactic(c.state,unit,D,E)?.id,card.id);c.useCommandTactic(card);assert.equal(unit.hp,Math.min(unit.maxHp,6));const power=c.getTactic('renewed-power',unit.team);c.state.hands[unit.team]=[power.id];assert.equal(c.commandTacticIssue(power,unit),'');assert.equal(AI.chooseCommandTactic(c.state,unit,D,E)?.id,power.id);const before=unit.upgrades.strength;c.useCommandTactic(power);assert.equal(unit.upgrades.strength,before+1);}
});
found('Non-ST01 factions retain their fixed decks and Crimson Execution remains available to ZEON',()=>{
 for(const faction of ['fed','zeon','witch','unicorn','gqx','secret']){assert.deepEqual(E.buildTacticDeck(faction,st01Rng(12)).sort(),D.tacticDecks[faction].slice().sort());assert.equal(E.tacticDeckSize(faction),D.tacticDecks[faction].length);}
 assert(E.tacticCardIds('zeon').includes('crimson-execution'));assert(!E.tacticCardIds('zeon').includes('neutralize'));assert(!E.tacticCardIds('witch').includes('breaking-blow'));
});
found('Rival Breaking Blow and White Devil Neutralize resolve together through actual Response eligibility',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.factionForSide=side=>c.state.factions[side];c.load('factionHasTactic','getTactic','tacticOwner','inHand','isUsed','responseCardReady','useResponse','destroyUpgradeToken','chooseUpgradeForTactic','destroyBreakingBlowUpgrades','offerBeforeAttackRollTactics');
 c.A=AI;c.isAiTeam=()=>true;c.totalUpgrades=u=>Object.values(u.upgrades||{}).reduce((a,b)=>a+b,0);const a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1);c.state.activeUnitId=a.id;a.upgrades.strength=1;d.upgrades.shield=1;
 c.state.hands.fed=['neutralize'];c.state.hands.zeon=['breaking-blow'];c.openResponse=(cards,play,skip,context)=>{const card=cards.find(x=>AI.shouldUseResponse(x,context));card?play(card):skip();};
 const w={};let complete=false;c.offerBeforeAttackRollTactics(a,[d],w,ok=>complete=ok);assert(complete);assert.equal(w.tacticStrengthBonus,2);assert.equal(w.neutralizeReductionByTarget[d.id],2);assert.equal(a.upgrades.strength,0);assert.equal(d.upgrades.shield,0);assert(c.state.usedTactics.has('fed:neutralize'));assert(c.state.usedTactics.has('zeon:breaking-blow'));
});
found('Rival Strikethrough and White Devil Quick Block resolve together using actual side ownership',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.factionForSide=side=>c.state.factions[side];c.load('factionHasTactic','getTactic','tacticOwner','inHand','isUsed','responseCardReady','useResponse','offerStrikethrough','offerQuickBlock');c.isAiTeam=()=>true;c.openResponse=(cards,play,skip,context)=>{const card=cards.find(x=>AI.shouldUseResponse(x,context));card?play(card):skip();};
 const a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1,5);c.A=AI;c.state.activeUnitId=a.id;c.state.hands.fed=['quick-block'];c.state.hands.zeon=['strikethrough'];const result={damage:4},w={},reductions={};
 c.offerStrikethrough(a,[d],w,result,()=>{});c.offerQuickBlock(a,[{target:d,result}],reductions,()=>{});assert.equal(result.damage,5);assert.equal(w.flatDamageBonus,1);assert.equal(reductions[d.id],3);assert(c.state.usedTactics.has('fed:quick-block'));assert(c.state.usedTactics.has('zeon:strikethrough'));
});
found('Ghost Step cannot be confirmed with no legal destination, but remains playable once a hex opens',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});c.load('getTactic','tacticOwner','inHand','isUsed','commandTacticIssue','tacticPlayIssue','renderHand','handleTactic','exUnitId');
 const a=c.unit('hero-gundam',0,0),enemy=c.unit('gundam-vidar',0,1);c.state.activeUnitId=a.id;c.state.hands.fed=['ghost-step'];c.state.board[E.key(0,0)].terrain='water';
 c.matchMode='2p';c.factionForSide=()=> 'white-devil';const nodes={};c.$=id=>nodes[id]??={innerHTML:'',textContent:'',querySelectorAll:()=>[]};let confirm;c.showCard=(card,note,cb)=>confirm=cb;
 assert.equal(E.reachable(c.state,a,2).size,0);c.renderHand();assert.match(nodes['#tactic-hand'].innerHTML,/VIEW · UNAVAILABLE/);c.handleTactic('ghost-step');assert.equal(confirm,null);assert(c.state.hands.fed.includes('ghost-step'));
 c.state.board[E.key(0,0)].terrain='ground';assert(E.reachable(c.state,a,2).size>0);c.renderHand();assert.match(nodes['#tactic-hand'].innerHTML,/VIEW · CONFIRM/);c.handleTactic('ghost-step');assert.equal(typeof confirm,'function');
});
found('AI Command selection falls back to the next eligible card instead of abandoning the entire hand',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'});const a=c.unit('hero-gundam',0,0,2);c.unit('gundam-vidar',0,1);c.state.activeUnitId=a.id;c.state.hands.fed=['field-engineers','armor-upgrade','limiter-release'];
 assert.equal(AI.chooseCommandTactic(c.state,a,D,E).id,'field-engineers');assert.equal(AI.chooseCommandTactic(c.state,a,D,E,card=>card.id!=='field-engineers').id,'armor-upgrade');assert.equal(AI.chooseCommandTactic(c.state,a,D,E,()=>false),null);
});
found('All 138 unit, tactic and RWS card paths and their unit/RWS icons resolve after asset reorganization',()=>{
 const cards=[...D.units,...D.tactics,...Object.values(D.rwsTypes)];cards.push(D.zeongHead,...Object.values(D.reinforcements));assert.equal(cards.length,141);assert.equal(new Set(cards.map(c=>c.card)).size,141);
 for(const card of cards){assert(fs.existsSync(base+card.card),card.card);if(card.icon)assert(fs.existsSync(base+card.icon),card.icon);}
 for(const side of ['red','blue'])for(const kind of ['base','garrison'])assert(fs.existsSync(base+`assets/tokens/${kind}-${side}.png`));
 for(const kind of ['shield','speed','strength','fracture','slow','disarm','energy','mystery'])assert(fs.existsSync(base+`assets/tokens/${kind}.png`));
});
found('Every supported ordered team matchup initializes on every map with valid decks, unique unit ids and side-owned RWS',()=>{
 const original=D.map;let count=0;
 try{for(const map of Object.values(D.maps)){D.map=map;for(const fed of Object.keys(D.teams))for(const zeon of Object.keys(D.teams)){
  if(fed===zeon&&!['witch','unicorn','pa01'].includes(fed))continue;
  const s=E.setupGame(st01Rng(++count),{fed,zeon});assert.equal(s.units.length,6);assert.equal(new Set(s.units.map(u=>u.id)).size,6);
  for(const side of ['fed','zeon']){const faction=s.factions[side],deck=st01FullDeck(s,side);assert.equal(deck.length,E.tacticDeckSize(faction));assert.equal(new Set(deck).size,deck.length);assert(deck.every(id=>E.tacticCardIds(faction).includes(id)));assert.equal(s.hands[side].length,3);assert.equal(s.units.filter(u=>u.team===side).length,3);}
  for(const rws of s.rws)assert(s.units.some(u=>u.id===rws.ownerId&&u.team===rws.team));
  assert(s.garrisons.every(g=>E.inBounds(g.q,g.r)));assert(s.objectives.every(o=>E.inBounds(o.q,o.r)));
 }}}finally{D.map=original;}assert.equal(count,75*Object.keys(D.maps).length);
});

// Beta15.3: scenario-specific objectives, action timing, and download archive.
function azureHarness(factions={fed:'white-devil',zeon:'zeon'}){
 const previous=D.map;D.map=D.maps['azure-fang'];let c;try{c=harness(factions);}finally{D.map=previous;}
 // The existing engine derives geometry from the selected map; these tests use interior cells common to both maps.
 c.state.objectives=[{id:'obj-1',number:1,q:0,r:1,owner:null,carrierId:null,vp:5},{id:'obj-2',number:2,q:0,r:3,owner:null,carrierId:null,vp:5}];return c;
}
found('Beta15.3 Sleeping Leviathan official objective coordinates and VP',()=>{
 const previous=D.map;D.map=D.maps['sleeping-leviathan'];try{const s=E.setupGame(()=>.5);assert.deepEqual(s.objectives.map(o=>[o.number,o.q,o.r,o.vp]),[[1,8,8,5],[2,6,5,5],[3,1,6,8],[4,13,6,8]]);s.objectives[0].owner='fed';s.objectives[2].owner='fed';s.objectives[3].owner='zeon';E.scoreObjectives(s);assert.deepEqual(s.vp,{fed:13,zeon:8});E.scoreObjectives(s);assert.deepEqual(s.vp,{fed:26,zeon:16});}finally{D.map=previous;}
});
found('Beta15.3 Azure Fang does not contest, adjacent cannot pick up, exact tile ignores enemies',()=>{
 const c=azureHarness(),u=c.unit('wing-zero-ew',0,0),enemy=c.unit('zaku-line',1,0);assert.equal(E.pickupObjective(c.state,u),null);assert.equal(E.contestObjectives(c.state,u).length,0);u.r=1;const o=E.pickupObjective(c.state,u);assert(o);assert.equal(o.owner,'fed');assert.equal(o.carrierId,u.id);assert.equal(E.carriedObjective(c.state,enemy),null);E.scoreObjectives(c.state);assert.equal(c.state.vp.fed,5);
});
found('Beta15.3 Azure Fang one per unit, movement sync, drop and pickup by enemy',()=>{
 const c=azureHarness(),u=c.unit('wing-zero-ew',0,1),enemy=c.unit('zaku-line',1,0);const o=E.pickupObjective(c.state,u);u.r=3;E.syncObjective(c.state,u);assert.equal(o.r,3);assert.equal(E.pickupObjective(c.state,u),null);assert.equal(c.state.objectives[1].owner,null);E.dropObjective(c.state,u);assert.equal(o.owner,null);assert.equal(o.carrierId,null);enemy.r=3;enemy.q=0;assert.equal(E.pickupObjective(c.state,enemy),o);assert.equal(o.owner,'zeon');
});
found('Beta15.3 committed Advance picks up a crate and Undo restores both position and objective',()=>{
 const c=azureHarness();c.load('clearAdvanceUndo','captureAdvanceUndo','canUndoAdvance','undoAdvanceMove','commitMovementDraft');c.afterUnitMove=(u,t,cb)=>cb?.();const u=c.unit('wing-zero-ew',0,1);c.state.activeUnitId=u.id;c.movementDraft={unitId:u.id,origin:{q:0,r:0,zone:'board'},placed:true,cost:0,label:'Advance',movementType:'advance',primaryAction:false,activationBefore:{advanced:false,actionUsed:false,timelineSpent:0}};c.commitMovementDraft(()=>{});assert(E.carriedObjective(c.state,u));assert(c.undoAdvanceMove());assert.equal(u.r,0);assert.equal(E.carriedObjective(c.state,u),null);assert.equal(c.state.objectives[0].owner,null);assert.equal(c.state.objectives[0].r,1);
});
found('Beta15.3 committed Dash drops at starting hex, can pick up different crate at destination',()=>{
 const c=azureHarness();c.load('clearAdvanceUndo','captureAdvanceUndo','commitMovementDraft');c.afterUnitMove=(u,t,cb)=>cb?.();const u=c.unit('wing-zero-ew',0,1);c.state.activeUnitId=u.id;const o=E.pickupObjective(c.state,u);u.r=3;c.movementDraft={unitId:u.id,origin:{q:0,r:1,zone:'board'},placed:true,cost:2,label:'Dash',movementType:'dash',primaryAction:true,activationBefore:{advanced:true,actionUsed:false,timelineSpent:0}};c.commitMovementDraft();assert.equal(o.r,1);assert.equal(o.carrierId,null);assert.equal(E.carriedObjective(c.state,u).number,2);
});
found('Beta15.3 Push drops at starting hex and does not pick up destination crate',()=>{
 const c=azureHarness();c.load('beginPushDirection','afterUnitMove','resolveMovementResponses');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,1);const o=E.pickupObjective(c.state,d);c.state.objectives[1].r=2;c.beginPushDirection(a,d,1);c.mode.callback(c.mode.pushOptions.find(x=>x.q===0&&x.r===2));assert.equal(d.r,2);assert.equal(o.r,1);assert.equal(o.owner,null);assert.equal(E.carriedObjective(c.state,d),null);assert.equal(c.state.objectives[1].owner,null);
});
found('Beta15.3 Pull drops at starting hex and Pull 0 preserves carried crate',()=>{
 const c=azureHarness();c.load('beginPullToward','afterUnitMove','resolveMovementResponses');const a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,3);const o=E.pickupObjective(c.state,d);c.beginPullToward(a,d);c.mode.stopCallback();assert.equal(E.carriedObjective(c.state,d),o);const dest=E.pullDirectionOptions(c.state,a,d).find(x=>x.q===0&&x.r===2);assert(dest);c.beginPullToward(a,d);c.mode.callback(dest);assert.equal(d.r,2);assert.equal(o.r,3);assert.equal(o.owner,null);
});
found('Beta15.3 defeat drops objective at defeat hex and removes it from phase VP',()=>{
 const c=azureHarness(),u=c.unit('wing-zero-ew',0,1);const o=E.pickupObjective(c.state,u);u.hp=0;assert(E.defeatUnit(c.state,u,'zeon'));assert.equal(o.owner,null);assert.equal(o.r,1);assert.equal(o.carrierId,null);E.scoreObjectives(c.state);assert.equal(c.state.vp.fed,0);
});
found('Beta15.3 Claiming Vengeance after all misses steals carried objective regardless of damage',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'});c.load('offerClaimingVengeanceObjective','offerAfterAttackRollTactics');const a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1);c.isAiTeam=()=>true;const o=E.pickupObjective(c.state,d);const w=D.tactics.find(x=>x.id==='claiming-vengeance').weapon;const result=E.rollAttack(c.state,a,d,w,()=>0);assert.equal(result.damage,0);let called=0;c.offerAfterAttackRollTactics(a,d,w,result,{},()=>called++);assert.equal(called,1);assert.equal(o.carrierId,a.id);assert.equal(o.owner,'fed');assert.equal(o.r,0);assert.equal(E.carriedObjective(c.state,d),null);assert.equal(d.hp,d.maxHp);
});
found('Beta15.3 Claiming Vengeance cannot acquire a second crate and AI values eligible steal',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'});const a=c.unit('gundam-vidar',0,1),d=c.unit('hero-gundam',0,3);const first=E.pickupObjective(c.state,a),second=E.pickupObjective(c.state,d);assert(first&&second);assert.equal(E.objectiveCandidates(c.state,a,d).length,0);E.dropObjective(c.state,a);assert(E.objectiveCandidates(c.state,a,d).includes(second));c.state.hands.fed=['claiming-vengeance'];assert(AI.tacticAttacksFrom(c.state,a,D,E).some(x=>x.target.id===d.id));
});
found('Beta15.3 AI prefers exact unclaimed crate tile, weights Leviathan 8 VP objectives',()=>{
 const c=azureHarness(),u=c.unit('wing-zero-ew',0,0);assert.equal(AI.objectiveOpportunityAt(c.state,u,0,0,D,E).score,0);assert.equal(AI.objectiveOpportunityAt(c.state,u,0,1,D,E).action,'capture');assert(AI.positionScore(c.state,u,0,1,D,E)>AI.positionScore(c.state,u,0,0,D,E));c.state.scenarioId='sleeping-leviathan';const o=c.state.objectives[0];o.vp=5;const low=AI.objectiveOpportunityAt(c.state,u,0,1,D,E).score;o.vp=8;assert(AI.objectiveOpportunityAt(c.state,u,0,1,D,E).score>low);
});
found('Beta15.3 card ZIP dynamically includes 126 public Thai cards only (DX01 included)',()=>{
 const Z=require(base+'card-download.js'),paths=Z.cardPaths(D);assert.equal(paths.length,126);assert.equal(paths.filter(p=>p.includes('/units/')).length,31);assert.equal(paths.filter(p=>p.includes('/tactics/')).length,92);assert.equal(paths.filter(p=>p.includes('/rws/')).length,3);assert(paths.every(p=>fs.existsSync(base+p)&&!p.includes('/secret/')&&!p.includes('/gqx/')));assert.equal(Z.crc32(new TextEncoder().encode('123456789')),0xcbf43926);
});

// AI tuning: reproduce the flat long-range movement scores and resource waste.
found('AI Vidar advances toward distant supply crates on Normal and Hard, not idle Energize',()=>{
 for(const aiMode of ['normal','hard']){
  const c=azureHarness({fed:'rival',zeon:'white-devil'});c.state.aiMode=aiMode;
  const a=c.unit('gundam-vidar',0,0),enemy=c.unit('hero-gundam',10,8);
  c.state.objectives=[{id:'obj-1',q:9,r:8,owner:null,carrierId:null,vp:5}];
  c.A=AI;c.state.activeUnitId=a.id;c.AI_PACE={between:0};c.scheduleAiCallback=cb=>cb();c.aiPreferredTargetKey=null;
  let selected=false;c.startMove=(allowance,cost,label)=>{selected=true;assert.equal(label,'Advance');return true;};c.load('aiAdvance');
  c.aiAdvance(a,()=>{});assert(selected);const [q,r]=E.fromKey(c.aiPreferredTargetKey);assert(E.reachable(c.state,a,3).has(c.aiPreferredTargetKey));assert(E.distance({q,r},c.state.objectives[0])<E.distance(a,c.state.objectives[0]));
 }
});
found('AI Vidar pursues enemy carrier when no loose supply remains',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',10,8);
 c.state.objectives=[{id:'obj-1',q:d.q,r:d.r,owner:d.team,carrierId:d.id,vp:5}];
 const best=AI.chooseMove(c.state,a,E.reachable(c.state,a,3).keys(),D,E,true);assert(E.distance(best,d)<E.distance(a,d));
});
found('AI keeps situational tactics on a healthy safe unit and still heals significant damage',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0);
 c.state.hands.fed=['armor-upgrade','field-engineers','renewed-power'];assert.equal(AI.chooseCommandTactic(c.state,a,D,E),null);
 a.hp-=4;assert.equal(AI.chooseCommandTactic(c.state,a,D,E).id,'field-engineers');
});
found('AI Attack tactic has a card opportunity cost and Claiming Vengeance still prioritizes a steal',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1);
 c.state.hands.fed=['claiming-vengeance'];c.state.objectives=[];
 const ordinary=AI.chooseAttack(c.state,a,D,E);assert(ordinary);assert(AI.tacticAttacksFrom(c.state,a,D,E)[0].score<ordinary.score);
 c.state.objectives=[{id:'obj-1',q:d.q,r:d.r,owner:d.team,carrierId:d.id,vp:5}];assert(AI.tacticAttacksFrom(c.state,a,D,E)[0].score>AI.chooseAttack(c.state,a,D,E).score);
});
found('AI holds damage response against overkill or absorbed damage, uses it to save a unit or score a kill',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1,5);
 const v=(damage,delta)=>AI.damageCardValue(d,damage,delta,E,c.state);
 assert(!AI.shouldUseResponse({id:'strikethrough'},{strikethroughValue:v(7,1)}));assert(AI.shouldUseResponse({id:'strikethrough'},{strikethroughValue:v(4,1)}));
 assert(!AI.shouldUseResponse({id:'quick-block'},{blockValue:v(12,-3)}));assert(AI.shouldUseResponse({id:'quick-block'},{blockValue:v(5,-3)}));
 d.upgrades.shield=3;assert(!AI.shouldUseResponse({id:'quick-block'},{blockValue:v(2,-3)}));
});
found('AI conserves Limiter Release against a nearly certain ordinary kill',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1,1),w=a.weapons[1];
 const value=AI.attackBoostValue(c.state,a,[d],w,E,3);assert(!AI.shouldUseResponse({id:'limiter-release'},{attackBoostValue:value}));
 d.hp=d.maxHp;assert(AI.shouldUseResponse({id:'limiter-release'},{attackBoostValue:AI.attackBoostValue(c.state,a,[d],w,E,3)}));
});
found('AI never spends TL4/expensive single-target AoE on a lone Garrison on Normal or Hard',()=>{
 for(const aiMode of ['normal','hard']){
  const c=azureHarness({fed:'white-devil',zeon:'zeon'}),s=c.state;s.aiMode=aiMode;s.objectives=[];
  const a=c.unit('wing-zero-ew',4,4),tbr=a.weapons.find(w=>w.id==='twin-buster-rifle');
  s.garrisons=[];const spot=E.aoeRawPattern(a,0,tbr).find(h=>E.inBounds(h.q,h.r)&&E.distance(a,h)>1&&E.hasTwinBusterLine(s,a,h,tbr));
  s.garrisons=[{id:'g1',team:'zeon',q:spot.q,r:spot.r,hp:1,maxHp:1}];
  assert(!AI.attacksFrom(s,a,D,E).some(ch=>ch.weapon.id==='twin-buster-rifle'),`${aiMode}: Twin Buster must not be fired at a lone Garrison`);
  const near=E.neighbors(a.q,a.r)[0];s.garrisons=[{id:'g1',team:'zeon',q:near[0],r:near[1],hp:1,maxHp:1}];
  assert(AI.attacksFrom(s,a,D,E).some(ch=>ch.weapon.id==='wing-beam-saber'),`${aiMode}: cheap attack on a Garrison is still allowed`);
 }
});
found('Provider-agent attack list still exposes the rules-legal TL4 Garrison shot that the deterministic bot suppresses',()=>{
 const c=azureHarness({fed:'white-devil',zeon:'zeon'}),s=c.state;s.objectives=[];
 const a=c.unit('wing-zero-ew',4,4),tbr=a.weapons.find(w=>w.id==='twin-buster-rifle');
 const spot=E.aoeRawPattern(a,0,tbr).find(h=>E.inBounds(h.q,h.r)&&E.distance(a,h)>1&&E.hasTwinBusterLine(s,a,h,tbr));
 s.garrisons=[{id:'g1',team:'zeon',q:spot.q,r:spot.r,hp:1,maxHp:1}];
 assert(!AI.attacksFrom(s,a,D,E).some(ch=>ch.weapon.id==='twin-buster-rifle'),'bot list suppresses the wasteful shot');
 assert(AI.attacksFrom(s,a,D,E,{includeBlockedGarrison:true}).some(ch=>ch.weapon.id==='twin-buster-rifle'),'agent list still includes the legal shot');
});
found('Garrison TL4 exceptions: destruction-count gameplan, Hacking System benefit, late score flip, or an AoE that also hits a Unit',()=>{
 const c=azureHarness({fed:'white-devil',zeon:'zeon'}),s=c.state;s.objectives=[];
 const a=c.unit('wing-zero-ew',4,4),tbr=a.weapons.find(w=>w.id==='twin-buster-rifle');
 const spot=E.aoeRawPattern(a,0,tbr).find(h=>E.inBounds(h.q,h.r)&&E.distance(a,h)>1&&E.hasTwinBusterLine(s,a,h,tbr));
 s.garrisons=[{id:'g1',team:'zeon',q:spot.q,r:spot.r,hp:1,maxHp:1}];s.aiMode='hard';
 const hasTbr=()=>AI.attacksFrom(s,a,D,E).some(ch=>ch.weapon.id==='twin-buster-rifle');
 s.hands.fed=['systematic-elimination'];assert(hasTbr(),'Systematic Elimination still needs Garrison defeats below 3');
 s.destroyedGarrisons.fed=3;assert(!hasTbr(),'once the Garrison count is met, stop paying TL4 for them');
 s.hands.fed=[];
 s.phase=2;s.round=9;s.vp={fed:10,zeon:11};assert(hasTbr(),'late 2 VP flips a one-point deficit');
 s.vp={fed:5,zeon:20};assert(!hasTbr(),'when the 2 VP cannot flip the score, do not attack');
 s.phase=1;s.round=1;s.vp={fed:0,zeon:0};const enemy=s.units.find(u=>u.team==='zeon'&&!u.rwsType);Object.assign(enemy,{q:4,r:2,zone:'board',hp:enemy.maxHp});
 s.garrisons=[{id:'g1',team:'zeon',q:5,r:2,hp:1,maxHp:1}];
 assert(AI.attacksFrom(s,a,D,E).some(ch=>ch.weapon.id==='twin-buster-rifle'&&(ch.aoeTargets||[]).includes(enemy.id)),'Twin Buster hitting an enemy Unit plus a Garrison is still allowed');
});

// HARD strategic layer: board-visible projected scoring, no changes to NORMAL.
found('HARD projects both sides phase VP, including Leviathan weighted flags and no loose supply VP',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),u=c.unit('gundam-vidar',0,1),d=c.unit('hero-gundam',0,3);
 E.pickupObjective(c.state,u);E.pickupObjective(c.state,d);c.state.vp={fed:20,zeon:10};c.state.phase=2;c.state.round=9;c.state.aiMode='hard';
 let p=AI.strategicContext(c.state,'fed',E);assert.equal(p.projected.fed,25);assert.equal(p.projected.zeon,15);assert.equal(p.posture,'defend');assert.equal(p.remaining,1);assert(p.urgency>.8);
 E.dropObjective(c.state,u);p=AI.strategicContext(c.state,'fed',E);assert.equal(p.projected.fed,20);assert.equal(p.posture,'defend');
 c.state.scenarioId='sleeping-leviathan';c.state.objectives[0].owner='zeon';c.state.objectives[0].vp=8;c.state.objectives[1].vp=5;c.state.vp={fed:12,zeon:12};p=AI.strategicContext(c.state,'fed',E);assert.equal(p.projected.zeon,25);assert.equal(p.posture,'attack');
});
found('HARD all crates carried and no garrisons: trailing Vidar closes on enemy carriers; leading distant noncarrier need not chase',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',10,8),b=c.unit('wing-zero-ew',12,9);
 c.state.objectives=[{id:'o1',q:d.q,r:d.r,owner:d.team,carrierId:d.id,vp:5},{id:'o2',q:b.q,r:b.r,owner:b.team,carrierId:b.id,vp:5}];c.state.aiMode='hard';c.state.phase=2;c.state.round=8;c.state.vp={fed:0,zeon:10};
 const reachable=E.reachable(c.state,a,3);let best=AI.chooseMove(c.state,a,reachable.keys(),D,E,true);assert(E.distance(best,d)<E.distance(a,d));
 c.state.vp={fed:30,zeon:0};best=AI.chooseMove(c.state,a,reachable.keys(),D,E,true);assert.equal(best.q,a.q);assert.equal(best.r,a.r);
});
found('HARD leading supply carrier chooses retreat over moving closer to enemy; no dash dropping the flag',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',4,4),d=c.unit('hero-gundam',4,7);
 c.state.objectives=[{id:'o1',q:a.q,r:a.r,owner:a.team,carrierId:a.id,vp:5}];c.state.aiMode='hard';c.state.phase=2;c.state.round=9;c.state.vp={fed:15,zeon:0};
 const best=AI.chooseMove(c.state,a,E.reachable(c.state,a,3).keys(),D,E,true);assert(E.distance(best,d)>E.distance(a,d));
 assert.notEqual(AI.strategicPrimary(c.state,a,null,{q:1,r:1,score:1000},0,D,E),'dash');
});
found('HARD focus target is shared and favors weakened enemy, prioritizes enemy carrier when trailing',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',4,4),ally=c.unit('gundam-epyon',3,4),d=c.unit('hero-gundam',4,5,1),b=c.unit('wing-zero-ew',5,5);
 c.state.aiMode='hard';c.state.phase=2;c.state.round=9;c.state.objectives=[];c.state.vp={fed:0,zeon:10};assert.equal(AI.strategicContext(c.state,a.team,E).focus.id,d.id);assert.equal(AI.chooseAttack(c.state,a,D,E).target.id,d.id);
 d.hp=d.maxHp;c.state.objectives=[{id:'o1',q:b.q,r:b.r,owner:b.team,carrierId:b.id,vp:5}];assert.equal(AI.strategicContext(c.state,ally.team,E).focus.id,b.id);
});
found('HARD late phase preserves safe carrier tactics and weighs a legal Claiming Vengeance steal',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1);c.state.aiMode='hard';c.state.phase=2;c.state.round=10;c.state.vp={fed:0,zeon:10};c.state.objectives=[{id:'o1',q:d.q,r:d.r,owner:d.team,carrierId:d.id,vp:5}];c.state.hands.fed=['claiming-vengeance'];const choice=AI.tacticAttacksFrom(c.state,a,D,E)[0];assert(choice.score>AI.chooseAttack(c.state,a,D,E).score);assert.notEqual(AI.strategicPrimary(c.state,a,choice,{q:1,r:0,score:1000},0,D,E),'dash');
 c.state.objectives=[{id:'o1',q:a.q,r:a.r,owner:a.team,carrierId:a.id,vp:5}];c.state.vp={fed:20,zeon:0};d.q=10;d.r=8;c.state.hands.fed=['thrust-boosters','armor-upgrade'];c.state.activation.advanced=true;assert.equal(AI.chooseCommandTactic(c.state,a,D,E),null);
});
found('HARD primary can reposition instead of low-value attack but respects a high-value finish; NORMAL opts out',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,0),d=c.unit('hero-gundam',0,1);c.state.aiMode='hard';c.state.objectives=[];const dash={q:1,r:0,score:100};
 assert.equal(AI.strategicPrimary(c.state,a,{score:10,killChance:0,target:d},dash,0,D,E),'dash');assert.equal(AI.strategicPrimary(c.state,a,{score:10,killChance:.9,target:d},dash,0,D,E),null);c.state.aiMode='normal';assert.equal(AI.strategicPrimary(c.state,a,{score:10,killChance:0,target:d},dash,0,D,E),null);
});
found('HARD actual primary chooses Energize instead of dropping a safe carried crate',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',0,1),d=c.unit('hero-gundam',10,8);E.pickupObjective(c.state,a);c.state.objectives=[c.state.objectives[0],{id:'o2',q:d.q,r:d.r,owner:d.team,carrierId:d.id,vp:5}];c.state.aiMode='hard';c.state.phase=2;c.state.round=9;c.state.vp={fed:30,zeon:0};c.state.activeUnitId=a.id;c.A=AI;c.dashBonus=()=>0;c.AI_PACE={between:0};c.scheduleAiCallback=cb=>cb();let acted=null;c.handleAction=x=>acted=x;c.aiFinishTurn=()=>{};c.startMove=()=>{throw Error('carrier must not Dash');};c.load('aiTakePrimary');c.aiTakePrimary(a);assert.equal(acted,'energize');assert(E.carriedObjective(c.state,a));
});
found('HARD coordination assigns a nearby unladen ally to threatened carrier; choice uses no private hand',()=>{
 const c=azureHarness({fed:'rival',zeon:'white-devil'}),a=c.unit('gundam-vidar',4,4),escort=c.unit('gundam-epyon',3,2),d=c.unit('hero-gundam',4,8);c.state.objectives=[{id:'o1',q:a.q,r:a.r,owner:a.team,carrierId:a.id,vp:5},{id:'o2',q:d.q,r:d.r,owner:d.team,carrierId:d.id,vp:5}];c.state.aiMode='hard';c.state.phase=2;c.state.round=8;c.state.vp={fed:20,zeon:0};
 const opts=E.reachable(c.state,escort,3);const best=AI.chooseMove(c.state,escort,opts.keys(),D,E,true);assert(E.distance(best,a)<=E.distance(escort,a));
 const before=JSON.stringify(best);Object.defineProperty(c.state.hands,'zeon',{get(){throw Error('AI read opponent hand');}});assert.equal(JSON.stringify(AI.chooseMove(c.state,escort,opts.keys(),D,E,true)),before);
});

// Beta15.4 rules compliance additions.
found('Initial cross-team TL tie rolls D10, rerolls a tie, and preserves initiative',()=>{
 const c=harness({fed:'witch',zeon:'witch'});let seq=[.4,.4,.1,.9],n=0;const roll=E.rollInitialInitiative(c.state,()=>seq[n++]);assert.equal(roll.winner,'zeon');assert.equal(roll.rolls.length,2);assert.equal(E.chooseNextUnit(c.state).team,'zeon');assert.equal(E.rollInitialInitiative(c.state,()=>{throw Error('reroll after decision')}),roll);c.state.lastActivatedTeam='zeon';assert.equal(E.chooseNextUnit(c.state).team,'fed');
});
found('Initial initiative is not always Player 1 across both mirror match teams',()=>{
 for(const faction of ['witch','unicorn']){let wins={fed:0,zeon:0};for(let i=0;i<100;i++){const c=harness({fed:faction,zeon:faction});const roll=E.rollInitialInitiative(c.state,st01Rng(i*1234567+48291));wins[roll.winner]++;assert.equal(E.chooseNextUnit(c.state).team,roll.winner);}assert(wins.fed>30&&wins.zeon>30,JSON.stringify(wins));console.log('  '+faction+' initiative '+JSON.stringify(wins));}
});
found('Initial same-team TL stack can be ordered by player and retained after setup',()=>{
 const c=harness({fed:'fed',zeon:'witch'});c.load('chooseInitialStackOrder');c.state.units.filter(u=>u.team==='fed').forEach(u=>u.nextAt=2);c.exChoose=(side,choices,label,choose)=>{assert.equal(side,'fed');assert(label.includes('STACK ORDER'));choose(choices.at(-1));};let done=0;c.chooseInitialStackOrder(()=>done++);assert.equal(done,1);const units=c.state.units.filter(u=>u.team==='fed').sort((a,b)=>a.timelineSeq-b.timelineSeq);assert.equal(units[0].id,'guntank');c.state.currentTick=2;c.state.lastActivatedTeam='zeon';assert.equal(E.chooseNextUnit(c.state).id,units[0].id);
});
found('Full System Burn adds 3 to Advance but not ordinary Dash in player/AI paths',()=>{
 const {c,d}=deltaMovementHarness();d.movementBonus=3;d.temporaryHover=true;c.dashBonus=()=>0;for(const h of Object.values(c.state.board)){h.terrain='ground';h.elevation=0;}c.state.objectives=[];c.state.garrisons=[];const dash=E.reachable(c.state,d,D.rules.dash.distance),advance=E.reachable(c.state,d,D.rules.advance.distance+d.movementBonus);assert.equal(Math.max(...[...dash.keys()].map(k=>{const [q,r]=E.fromKey(k);return E.distance(d,{q,r});})),2);assert.equal(Math.max(...[...advance.keys()].map(k=>{const [q,r]=E.fromKey(k);return E.distance(d,{q,r});})),6);assert(!/dash\.distance\s*\+\s*dashBonus\(unit\)\s*\+\s*\(unit\.movementBonus/.test(src));
});
found('Challenge accepts a Garrison or RWS defender and refuses non-unit swap onto another token',()=>{
 const c=witchHarness(),a=c.unit('aerial',3,3),enemy=c.unit('zaku-line',3,5);c.state.objectives=[];const g={id:'g',team:a.team,q:3,r:4,hp:1,maxHp:1};c.state.garrisons=[g];const targets=[g];assert(E.challengePairs(c.state,targets,a.team,true).length);c.exOfferChallenge(enemy,targets,()=>{});assert.equal(targets[0],a);assert.equal(g.r,3);assert.equal(a.r,4);c.state.garrisons=[];a.q=3;a.r=3;const p=c.unit('pharact',4,4),r=E.ownRws(c.state,p);assert(E.placeRws(c.state,r,3,4));const targets2=[r];assert(E.challengePairs(c.state,targets2,a.team,true).length);c.state.energy=[{q:3,r:3}];assert.equal(E.challengePairs(c.state,targets2,a.team,true).length,0);c.state.energy=[];c.exOfferChallenge(enemy,targets2,()=>{});assert.equal(targets2[0],a);assert.equal(r.r,3);assert.equal(a.r,4);
});
found('Garrison and RWS attack redirects to replacement Unit flow without charging again',()=>{
 for(const kind of ['garrison','rws']){const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',3,5),d=c.unit('aerial',3,3);c.state.objectives=[];c.load('resolveGarrisonAttack','resolveAttack','consumeCriticalOverdrive');const g=kind==='garrison'?{id:'g',team:'zeon',q:3,r:4,hp:1,maxHp:1}:E.ownRws(c.state,d);if(kind==='garrison')c.state.garrisons=[g];else assert(E.placeRws(c.state,g,3,4));let called=0,rolled=0;c.playAttackTargetingFx=o=>o.onComplete();c.offerBeforeAttackRollTactics=(attacker,targets,weapon,cb)=>{called++;E.swapChallenge(d,g);targets[0]=d;cb(true);};c.showAttackDiceRoll=()=>{rolled++;};const tl=a.nextAt;c.resolveGarrisonAttack(a,g,a.weapons[0]);assert.equal(called,1);assert.equal(rolled,1);assert.equal(c.pendingAttack.defender,d);assert.equal(a.nextAt,tl+a.weapons[0].timeline);assert.equal(g.hp,1);}
});
found('Enemy Isvara Beam Saber Drones choice belongs to its side and can be declined',()=>{
 const c=harness({fed:'witch',zeon:'witch'});c.load('exDroneResponse','exEnemyScore');c.state.objectives=[];const a=c.unit('aerial-fed',3,3),d=c.unit('darilbalde-zeon',4,4),r=E.ownRws(c.state,d);assert(E.placeRws(c.state,r,3,4));let done=0;c.exChoose=(side,targets,label,choose,skip)=>{assert.equal(side,'zeon');assert(targets.includes(a));assert.equal(typeof skip,'function');skip();};const hp=a.hp;c.exDroneResponse(a,r,()=>done++);assert.equal(a.hp,hp);assert.equal(done,1);
});
found('Shackle Claw can choose stay without spending Timeline or triggering movement',()=>{
 const c=witchHarness(),a=c.unit('darilbalde',3,3),d=c.unit('zaku-line',3,5);let done=0;c.state.activeUnitId=a.id;c.load('offerWeaponAfterRollEffectCore','startMoveFor','completeMove');c.state.objectives=[];c.state.energy=[{q:a.q,r:a.r}];c.afterUnitMove=(u,t,cb,moved)=>{assert(!moved);cb();};const tl=a.nextAt;c.offerWeaponAfterRollEffectCore(a,d,a.weapons[0],()=>done++);assert(c.mode.allowStay&&c.mode.required);assert(c.mode.targets.size>0);c.completeMove(a.q,a.r);assert.equal(done,1);assert.equal(a.nextAt,tl);assert.equal(a.energy,0);assert.equal(c.state.energy.length,1);assert.equal(c.mode,null);
});
found('Isvara Assault lands on and collects Energy or Upgrade tokens despite RWS Empty Hex rule',()=>{
 for(const kind of ['energy','upgrades']){const c=witchHarness(),d=c.unit('darilbalde',3,3),r=E.ownRws(c.state,d);c.state.objectives=[];assert(E.placeRws(c.state,r,4,4));const [q,x]=E.neighbors(r.q,r.r).find(([q,r])=>E.unitLandingHex(c.state,q,r));c.state[kind]=[{q,r:x,type:'strength'}];c.exSelectHex=(actor,cells,label,choose)=>{assert(cells.some(h=>h.q===q&&h.r===x));choose({q,r:x});};c.exUseTactic({id:'isvara-assault',name:'Isvara Assault'},d);assert.equal(c.state[kind].length,0);assert.equal(kind==='energy'?d.energy:d.upgrades.strength,1);assert.equal(d.tempDamage,2);}
});
found('Breast Fire five-hex pattern matches the printed custom diagram in all six rotations and AI',()=>{
 const c=harness({fed:'secret',zeon:'fed'}),u=c.unit('mazinger-z',5,5);c.load('twinBusterRawPattern');const w=u.weapons[1];for(let rotation=0;rotation<6;rotation++){const pattern=c.twinBusterRawPattern(u,rotation,w);assert.equal(pattern.length,5);assert.equal(new Set(pattern.map(h=>E.key(h.q,h.r))).size,5);assert.equal(pattern.filter(h=>E.distance(u,h)===1).length,2);}assert(/engine\.aoeRawPattern\(/.test(fs.readFileSync(base+'ai.js','utf8')));
});

// Beta15.6.3: SP ignores pieces, not elevation or enemy Bases (Core pp.20,25).
found('SP LOS elevation matrix is symmetric and checks both endpoints',()=>{
 const c=harness(),s=c.state,a={q:5,r:5,team:'fed'},b={q:7,r:5,team:'zeon'};
 const middle=E.lineVariants(a,b).map(p=>p[1]);assert.equal(middle.length,2);
 for(let ae=0;ae<=3;ae++)for(let be=0;be<=3;be++)for(let me=0;me<=3;me++){
  s.board[E.key(a.q,a.r)].elevation=ae;s.board[E.key(b.q,b.r)].elevation=be;
  for(const h of middle)s.board[E.key(h.q,h.r)].elevation=me;
  const high=Math.max(ae,be),expected=!(me>high||(ae!==be&&me===high));
  assert.equal(E.hasTwinBusterLine(s,a,b),expected,`${ae}/${me}/${be}`);
  assert.equal(E.hasTwinBusterLine(s,b,a),expected,`reverse ${ae}/${me}/${be}`);
 }
});
found('SP at a shared hex edge may use either clear path, but not two blocked paths',()=>{
 const c=harness(),s=c.state,a={q:5,r:5,team:'fed'},b={q:7,r:5,team:'zeon'};
 s.board['5,5'].elevation=2;s.board['7,5'].elevation=1;s.board['6,5'].elevation=2;s.board['6,6'].elevation=2;
 assert(!E.hasTwinBusterLine(s,a,b));s.board['6,5'].elevation=1;assert(E.hasTwinBusterLine(s,a,b));
 s.board['6,5'].elevation=2;s.board['6,6'].elevation=1;assert(E.hasTwinBusterLine(s,a,b));
});
found('SP ignores enemy Units and Garrisons but normal LOS still checks them',()=>{
 const c=harness(),s=c.state,a={q:5,r:5,team:'fed'},b={q:7,r:5,team:'zeon'};
 c.unit('zaku-line',6,5);s.garrisons=[{id:'block-g',team:'zeon',q:6,r:6,hp:1}];
 assert(!E.hasLineOfSight(s,a,b));assert(E.hasTwinBusterLine(s,a,b));
 s.board['6,5'].elevation=1;s.board['6,6'].elevation=1;assert(!E.hasTwinBusterLine(s,a,b));
});
found('SP still checks enemy Base and respects explicit Ignore LOS and adjacency',()=>{
 const c=harness(),s=c.state,a={q:6,r:0,team:'fed'},b={q:8,r:0,team:'zeon'};
 assert(E.inBounds(a.q,a.r)&&E.inBounds(b.q,b.r));assert(!E.hasTwinBusterLine(s,a,b));
 assert(E.hasTwinBusterLine(s,{...a,team:'zeon'},b));assert(E.hasTwinBusterLine(s,a,b,{ignoreLos:true}));
 assert(E.hasTwinBusterLine(s,a,{q:7,r:0,team:'zeon'}));
});
for(const spec of [
 {name:'Twin Buster Rifle',faction:'white-devil',id:'wing-zero-ew',weapon:D.units.find(u=>u.id==='wing-zero-ew').weapons.find(w=>w.aoe)},
 {name:'War Edge',faction:'rival',id:'gundam-epyon',weapon:D.tactics.find(t=>t.id==='war-edge').weapon},
 {name:'God Drill',faction:'secret',id:'mechazawa',weapon:D.tactics.find(t=>t.id==='god-drill').weapon},
 {name:'Breast Fire',faction:'secret',id:'mazinger-z',weapon:D.units.find(u=>u.id==='mazinger-z').weapons.find(w=>w.aoe)}
])found(`${spec.name}: preview, target selection, attack resolution and AI exclude terrain-blocked Char`,()=>{
 const c=harness({fed:spec.faction,zeon:spec.faction==='rival'?'zeon':'rival'}),s=c.state;
 c.load('twinBusterRawPattern','twinBusterPattern','twinBusterPreview','twinBusterTargets','resolveTwinBusterAttack','consumeCriticalOverdrive');
 const a=c.unit(spec.id,5,5),b=c.unit(spec.faction==='rival'?'chars-zaku':'red-comet-zaku',7,5),w=spec.weapon;
 a.weapons=[w];s.board['5,5'].elevation=2;s.board['7,5'].elevation=1;s.board['6,5'].elevation=2;s.board['6,6'].elevation=2;
 const rotations=Array.from({length:6},(_,i)=>i).filter(i=>c.twinBusterPattern(a,i,w).some(h=>h.q===b.q&&h.r===b.r));assert(rotations.length);
 for(const i of rotations){const p=c.twinBusterPreview(a,i,w);assert(p.blocked.some(h=>h.q===b.q&&h.r===b.r));assert(!c.twinBusterTargets(a,i,w).includes(b));}
 for(const difficulty of ['normal','hard']){s.aiMode=difficulty;assert(!AI.attacksFrom(s,a,D,E).some(x=>x.aoeTargets?.includes(b.id)));}
 let reject=0;c.beginTwinBusterAttack=()=>{reject++;};const hp=b.hp,tl=a.nextAt;a.nextAttackCriticalOverdrive=true;
 c.resolveTwinBusterAttack(a,w,rotations[0]);assert.equal(reject,1);assert.equal(b.hp,hp);assert.equal(a.nextAt,tl);assert(a.nextAttackCriticalOverdrive);
 s.board['6,5'].elevation=1;assert(c.twinBusterTargets(a,rotations[0],w).includes(b));
 assert(AI.attacksFrom(s,a,D,E).some(x=>x.aoeTargets?.includes(b.id)));
});
found('Twin Buster mixed AoE resolves damage on a clear target only, leaving blocked target untouched',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'}),s=c.state;
 c.load('twinBusterRawPattern','twinBusterPattern','twinBusterPreview','twinBusterTargets','resolveTwinBusterAttack','consumeCriticalOverdrive','sharedAoeDiceDisplay','criticalEffectsActive','reducedAttackDamage');
 const a=c.unit('wing-zero-ew',5,5),blocked=c.unit('red-comet-zaku',7,5),w=a.weapons.find(w=>w.aoe);
 s.activeUnitId=a.id;s.board['5,5'].elevation=2;s.board['7,5'].elevation=1;s.board['6,5'].elevation=2;s.board['6,6'].elevation=2;
 const rotation=Array.from({length:6},(_,i)=>i).find(i=>c.twinBusterPattern(a,i,w).some(h=>h.q===7&&h.r===5));
 const near=c.twinBusterPattern(a,rotation,w).find(h=>E.distance(a,h)===1);
 const clear=c.unit('gundam-vidar',near.q,near.r);
 assert(c.twinBusterTargets(a,rotation,w).includes(clear));assert(!c.twinBusterTargets(a,rotation,w).includes(blocked));
 c.E={...E,rollAttack:(s,a,d,w)=>E.rollAttack(s,a,d,w,()=>.9)};
 const hp=blocked.hp,clearHp=clear.hp;c.resolveTwinBusterAttack(a,w,rotation);
 assert.equal(blocked.hp,hp);assert(clear.hp<clearHp);
});
found('Mixed defense window exposes all four cards and applies only the selected reduction',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',3,3),d=c.unit('aerial',3,4),r=E.ownRws(c.state,d);a.vp=99;assert(E.placeRws(c.state,r,4,4));
 c.A=AI;c.load('offerQuickBlock');c.responseCardReady=(team,id)=>['quick-block','bit-shield','grunts-guard','federation-shield'].includes(id);c.getTactic=(id,team)=>({id,ownerTeam:team});let calls=0,done=0;const reductions={[d.id]:1};
 c.openResponse=(cards,play,skip,context)=>{assert.deepEqual(Array.from(cards,x=>x.id),['quick-block','bit-shield','grunts-guard','federation-shield']);assert(context.responseContexts['bit-shield']);calls++;play(cards[1]);};c.useResponse=()=>{};c.offerQuickBlock(a,[{target:d,result:{damage:8}}],reductions,()=>done++);assert.equal(calls,1);assert.equal(done,1);assert.equal(reductions[d.id],5);
});
found('Invalid Grunt’s Guard cannot hide another valid defensive Response',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',3,3),d=c.unit('aerial',3,4);a.vp=1;d.vp=20;c.A=AI;c.load('offerQuickBlock');c.responseCardReady=(team,id)=>['quick-block','bit-shield','grunts-guard','federation-shield'].includes(id);c.getTactic=(id,team)=>({id,ownerTeam:team});let done=0;c.openResponse=(cards,play,skip)=>{assert(!cards.some(x=>x.id==='grunts-guard'));skip();};c.offerQuickBlock(a,[{target:d,result:{damage:5}}],{},()=>done++);assert.equal(done,1);
});
found('Grunt’s Guard remains available on lower-VP RWS even if Quick Block is in hand',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',3,3),d=c.unit('aerial',3,4),r=E.ownRws(c.state,d);a.vp=99;assert(E.placeRws(c.state,r,4,4));c.A=AI;c.load('offerQuickBlock');c.responseCardReady=(team,id)=>['quick-block','bit-shield','grunts-guard','federation-shield'].includes(id);c.getTactic=(id,team)=>({id,ownerTeam:team});const reductions={};c.openResponse=(cards,play)=>{assert.deepEqual(Array.from(cards,x=>x.id),['grunts-guard']);play(cards[0]);};c.offerQuickBlock(a,[{target:r,result:{damage:3}}],reductions,()=>{});assert.equal(reductions[r.id],4);
});
found('AI chooses the highest-benefit legal defensive Response instead of first card',()=>{
 const c=harness();c.A=AI;c.isAiTeam=()=>true;c.tacticOwner=card=>card.ownerTeam;c.showAiTacticCard=(card,cb)=>cb();c.load('openResponse');let chosen;c.openResponse(['quick-block','bit-shield','grunts-guard'].map(id=>({id,ownerTeam:'zeon'})),card=>chosen=card.id,()=>chosen='skip',{responseContexts:{'quick-block':{blockValue:30,responsePriority:30},'bit-shield':{blockValue:75,responsePriority:75},'grunts-guard':{blockValue:40,responsePriority:40}}});assert.equal(chosen,'bit-shield');
});
found('No second defensive card when Tactic already used in current activation',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',3,3),d=c.unit('aerial',3,4);c.A=AI;c.load('offerQuickBlock');c.responseCardReady=()=>false;c.openResponse=()=>assert.fail('Response should not open');let done=0;c.offerQuickBlock(a,[{target:d,result:{damage:5}}],{},()=>done++);assert.equal(done,1);
});

// Beta15.7.4 FAQ 3/28/45/46 and launch checks.
found('FAQ 3 independently chooses mixed sides at multiple LOS crossings on both maps',()=>{
 const original=D.map;try{for(const map of Object.values(D.maps)){D.map=map;const c=harness(),s=c.state,a=c.unit('hero-gundam',0,1),b=c.unit('zaku-line',4,1);c.unit('zaku-enforcer',1,0);c.unit('chars-zaku',3,1);assert.equal(E.lineVariants(a,b).length,4);assert(E.hasLineOfSight(s,a,b));assert(E.hasLineOfSight(s,b,a));for(const h of [{q:1,r:0},{q:3,r:1}])s.board[E.key(h.q,h.r)].elevation=1;assert(E.hasTwinBusterLine(s,a,b));s.board['1,1'].elevation=1;assert(!E.hasTwinBusterLine(s,a,b));}}finally{D.map=original;}
});
found('FAQ 28 Cold Silence keeps original stack order and appends to occupied destination',()=>{
 const c=harness({fed:'witch',zeon:'unicorn'});c.load('exUseTactic');const p=c.unit('pharact',3,3),d=c.unit('delta-plus',3,5),u=c.unit('unicorn-gundam',4,4),t=c.unit('torohachi',0,0);c.state.objectives=[];assert(E.placeRws(c.state,E.ownRws(c.state,p),3,4));Object.assign(d,{nextAt:5,timelineSeq:2});Object.assign(u,{nextAt:5,timelineSeq:3});Object.assign(t,{nextAt:6,timelineSeq:4});c.state.timelineSeqCounter=6;c.exCommandIssue=()=>'';c.markCommand=()=>{};c.exUseTactic({id:'cold-silence'},p);assert.equal(d.nextAt,6);assert.equal(u.nextAt,6);assert(t.timelineSeq<d.timelineSeq&&d.timelineSeq<u.timelineSeq);
});
found('FAQ 45 Material Transfer reactivates moved shields, not retained shields',()=>{
 const c=unicornHarness(),t=c.unit('torohachi',3,3),d=c.unit('delta-plus',3,4);t.upgrades.shield=0;d.upgrades.shield=3;d.inactiveShields=3;c.uniTransfer(t,d,()=>{});assert.equal(t.upgrades.shield,2);assert.equal(t.inactiveShields,0);assert.equal(d.upgrades.shield,1);assert.equal(d.inactiveShields,1);assert.equal(E.applyDamage(t,1).taken,0);
});
found('Core p38 Swift Appropriation reactivates stolen Shield',()=>{
 const c=unicornHarness(),d=c.unit('delta-plus',3,3),e=c.unit('aerial',3,4);e.upgrades.shield=1;e.inactiveShields=1;c.uniUseTactic({id:'swift-appropriation',name:'Swift'},d);assert.equal(e.upgrades.shield,0);assert.equal(e.inactiveShields,0);assert.equal(d.upgrades.shield,1);assert.equal(d.inactiveShields,0);assert.equal(E.applyDamage(d,1).taken,0);
});
found('FAQ 46 Bit Assault resolves both lethal RWS hits before either owner returns to Reserve',()=>{
 const c=harness({fed:'witch',zeon:'witch'});c.load('exUseTactic');const a=c.state.units.find(u=>u.team==='fed'&&u.rwsType==='bit-stave'),b=c.state.units.find(u=>u.team==='zeon'&&u.rwsType==='bit-stave');Object.assign(a,{q:3,r:3,zone:'board',hp:1});Object.assign(b,{q:7,r:3,zone:'board',hp:1});const ra=E.ownRws(c.state,a),rb=E.ownRws(c.state,b);c.state.objectives=[];assert(E.placeRws(c.state,ra,4,3));assert(E.placeRws(c.state,rb,6,3));c.exCommandIssue=()=>'';c.exSelectHex=(actor,cells,label,choose,skip,score,r)=>choose(r===ra?{q:7,r:4}:{q:3,r:4});c.exChoose=(side,choices,label,choose)=>choose(choices[0]);c.exEnemyScore=()=>0;c.exDroneResponse=(actor,r,done)=>done();c.exPlacementScore=()=>0;c.markCommand=()=>{};let checked=0;const old=c.resolvePendingUnitDamage;c.resolvePendingUnitDamage=(hit,done)=>{if(!checked++)assert.equal(a.hp+b.hp,0);old(hit,done);};c.exUseTactic({id:'bit-assault',name:'Bit Assault'},a);assert.equal(a.zone,'reserve');assert.equal(b.zone,'reserve');assert.equal(c.state.vp.fed,b.vp);assert.equal(c.state.vp.zeon,a.vp);assert.equal(checked,2);
});
found('All three deployed RWS types are transparent to ordinary and SP LOS',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),a=c.unit('hero-gundam',0,1),b=c.unit('aerial',2,1);c.state.objectives=[];for(const r of c.state.rws){Object.assign(r,{q:1,r:0,zone:'board'});}const other={id:'block',q:1,r:1,team:'zeon',hp:1};c.state.garrisons=[other];assert(E.hasLineOfSight(c.state,a,b));assert(E.hasTwinBusterLine(c.state,a,b));
});
found('Core p44 tied VP goes to last activating team; unequal VP ignores last activation',()=>{
 for(const team of ['fed','zeon']){assert.equal(E.winnerByVp({vp:{fed:25,zeon:25},lastActivatedTeam:team}),team);assert.equal(E.winnerByVp({vp:{fed:26,zeon:25},lastActivatedTeam:team}),'fed');assert.equal(E.winnerByVp({vp:{fed:25,zeon:26},lastActivatedTeam:team}),'zeon');}
});
found('SP shared attack snapshots Blocking BIT before destroying BIT Stave and preserves its owner reduction',()=>{
 const c=harness({fed:'white-devil',zeon:'witch'}),s=c.state;c.load('twinBusterRawPattern','twinBusterPattern','twinBusterPreview','twinBusterTargets','resolveTwinBusterAttack','consumeCriticalOverdrive','sharedAoeDiceDisplay','criticalEffectsActive','reducedAttackDamage','damageGarrison');const a=c.unit('wing-zero-ew',5,5),w=a.weapons.find(w=>w.aoe);s.activeUnitId=a.id;s.objectives=[];const cells=c.twinBusterPattern(a,0,w);const h=cells.find(x=>E.distance(a,x)===1),next=cells.find(x=>E.distance(a,x)>1&&E.distance(h,x)===1);assert(h&&next);const target=c.unit('aerial',next.q,next.r),bit=E.ownRws(s,target);assert(E.placeRws(s,bit,h.q,h.r));assert(c.twinBusterTargets(a,0,w).includes(bit));assert(c.twinBusterTargets(a,0,w).includes(target));c.E={...E,rollAttack:(s,a,d,w)=>E.rollAttack(s,a,d,w,()=>.9)};const before=target.hp,damage=E.attackResultFromDice(s,a,target,w,E.rollAttack(s,a,target,w,()=>.9).dice).damage;assert(damage>1);target.hp=target.maxHp=damage; c.resolveTwinBusterAttack(a,w,0);assert.equal(bit.zone,'supply');assert.equal(target.zone,'board');assert.equal(target.hp,1);assert.equal(s.vp.fed,bit.vp);
});

// Beta15.7.5 — true polygon LOS and simultaneous defeat stack order.
found('LOS counts every crossed interior hex, including Claude corner-cut case, in both directions',()=>{
 const old=D.map;try{D.map=D.maps['sleeping-leviathan'];const s=E.setupGame(()=>.5);s.units=[];s.garrisons=[];const a={q:0,r:0,team:'fed'},b={q:1,r:7,team:'zeon'};for(const h of Object.values(s.board))h.elevation=0;s.board['1,3'].elevation=1;
 assert(E.lineVariants(a,b).every(path=>path.some(h=>h.q===1&&h.r===3)));assert(!E.hasLineOfSight(s,a,b));assert(!E.hasTwinBusterLine(s,a,b));assert(!E.hasLineOfSight(s,b,a));s.board['1,3'].elevation=0;assert(E.hasLineOfSight(s,a,b));
 }finally{D.map=old;}
});
found('FAQ 22 reversed defeat processing preserves original same-side stack and existing destination stack',()=>{
 const c=harness({fed:'white-devil',zeon:'unicorn'}),s=c.state,a=c.unit('unicorn-gundam',3,4,0),b=c.unit('delta-plus',3,5,0),t=c.unit('torohachi',3,6);
 Object.assign(a,{nextAt:5,timelineSeq:5});Object.assign(b,{nextAt:5,timelineSeq:4});Object.assign(t,{nextAt:7,timelineSeq:6});s.timelineSeqCounter=6;
 const order=E.reserveDefeatOrder(s,[a,b]);assert(E.defeatUnit(s,a,'fed',order));assert(E.defeatUnit(s,b,'fed',order));assert.equal(a.nextAt,7);assert.equal(b.nextAt,7);assert(t.timelineSeq<b.timelineSeq&&b.timelineSeq<a.timelineSeq);s.currentTick=7;s.lastActivatedTeam='fed';assert.equal(E.chooseNextUnit(s),t);s.resolvedThisTick.add(t.id);assert.equal(E.chooseNextUnit(s),b);
});
found('SP/AoE actual attack retains stack order even when targets appear reversed',()=>{
 const c=harness({fed:'white-devil',zeon:'unicorn'}),s=c.state;c.load('resolveTwinBusterAttack','consumeCriticalOverdrive','sharedAoeDiceDisplay','criticalEffectsActive','reducedAttackDamage','damageGarrison');const a=c.unit('wing-zero-ew',5,5),w=a.weapons.find(w=>w.aoe),x=c.unit('unicorn-gundam',5,6,1),y=c.unit('delta-plus',5,7,1);s.activeUnitId=a.id;s.objectives=[];c.twinBusterTargets=()=>[x,y];Object.assign(x,{nextAt:5,timelineSeq:5});Object.assign(y,{nextAt:5,timelineSeq:4});s.timelineSeqCounter=6;c.E={...E,rollAttack:(s,a,d,w)=>E.rollAttack(s,a,d,w,()=>.9)};c.resolveTwinBusterAttack(a,w,0);assert.equal(x.zone,'reserve');assert.equal(y.zone,'reserve');assert.equal(x.nextAt,7);assert.equal(y.nextAt,7);assert(y.timelineSeq<x.timelineSeq);
});
found('Bit Assault multiple same-side casualties preserve the original stack',()=>{
 const c=harness({fed:'witch',zeon:'witch'});c.load('exUseTactic');const s=c.state,a=s.units.find(u=>u.team==='fed'&&u.rwsType==='bit-stave'),f=s.units.find(u=>u.team==='fed'&&u.rwsType==='corax'),x=s.units.find(u=>u.team==='zeon'&&u.rwsType==='bit-stave'),y=s.units.find(u=>u.team==='zeon'&&u.rwsType==='corax');Object.assign(a,{q:3,r:2,zone:'board'});Object.assign(f,{q:4,r:2,zone:'board'});Object.assign(x,{q:3,r:5,zone:'board',hp:1,nextAt:5,timelineSeq:6});Object.assign(y,{q:7,r:5,zone:'board',hp:1,nextAt:5,timelineSeq:5});s.timelineSeqCounter=6;s.objectives=[];const ra=E.ownRws(s,a),rf=E.ownRws(s,f);assert(E.placeRws(s,ra,3,3));assert(E.placeRws(s,rf,4,3));c.exCommandIssue=()=>'';c.exSelectHex=(actor,cells,label,choose,skip,score,r)=>choose(r===ra?{q:3,r:6}:{q:7,r:6});c.exChoose=(side,choices,label,choose)=>choose(choices[0]);c.exEnemyScore=()=>0;c.exDroneResponse=(actor,r,done)=>done();c.exPlacementScore=()=>0;c.markCommand=()=>{};c.exUseTactic({id:'bit-assault',name:'Bit Assault'},a);assert.equal(x.zone,'reserve');assert.equal(y.zone,'reserve');assert.equal(x.nextAt,7);assert.equal(y.nextAt,7);assert(y.timelineSeq<x.timelineSeq);
});
found('Multi-target direct effect applies HP losses before defeat and retains turn order',()=>{
 const c=harness({fed:'white-devil',zeon:'unicorn'}),s=c.state,a=c.unit('wing-zero-ew',0,0),x=c.unit('unicorn-gundam',0,1,1),y=c.unit('delta-plus',0,2,1);Object.assign(x,{nextAt:5,timelineSeq:5});Object.assign(y,{nextAt:5,timelineSeq:4});s.timelineSeqCounter=6;c.load('damageUnitsResolved');const resolve=c.resolvePendingUnitDamage;let seen=0;c.resolvePendingUnitDamage=(hit,done)=>{if(!seen++)assert.equal(x.hp+y.hp,0);resolve(hit,done);};let done=false;c.damageUnitsResolved([x,y].map(target=>({source:a,target,amount:2,label:'Sudden Pressure',sourceType:'tactic'})),()=>done=true);assert(done);assert.equal(x.zone,'reserve');assert.equal(y.zone,'reserve');assert(y.timelineSeq<x.timelineSeq);
});
found('Tenacity at HP 0 waits for response; accepting restores 1 HP without VP or TL penalty',()=>{
 const c=harness({fed:'white-devil',zeon:'rival'}),s=c.state,b=c.unit('barbatos-lupus-rex',2,2,0),x=c.unit('wing-zero-ew',2,3,0);c.load('resolveUnitDefeatWithTactics');c.responseCardReady=(team,id)=>id==='iron-blooded-tenacity';c.getTactic=(id,team)=>({id,ownerTeam:team});let accept,skip;c.openResponse=(cards,onPlay,onSkip)=>{accept=()=>onPlay(cards[0]);skip=onSkip;};c.startMoveFor=(u,n,cost,label,cb)=>{cb(true);return true;};c.afterUnitMove=(u,t,cb)=>cb();c.beginAttackFor=(u,w,opt)=>{opt.onComplete();return true;};const old={nextAt:b.nextAt,seq:b.timelineSeq,vp:s.vp.zeon};let done=false;c.resolveUnitDefeatWithTactics(b,'zeon',defeated=>{assert(!defeated);done=true;},null,E.reserveDefeatOrder(s,[b,x]));assert.equal(b.hp,0);assert.equal(b.zone,'board');assert(!done);assert.equal(typeof accept,'function');accept();assert(done);assert.equal(b.hp,1);assert.equal(b.nextAt,old.nextAt);assert.equal(b.timelineSeq,old.seq);assert.equal(s.vp.zeon,old.vp);
});
found('Cracker splash penalty order shares central target original timeline position',()=>{
 const c=rwsSplashHarness(),s=c.state,a=c.unit('zaku-enforcer',4,4),x=c.unit('aerial',3,4,1),y=c.unit('pharact',3,5,1);Object.assign(x,{nextAt:5,timelineSeq:4});Object.assign(y,{nextAt:5,timelineSeq:5});s.timelineSeqCounter=6;const w={effect:'splash',critical:'splashDamage1'},result={criticals:1};const plan=c.planSplashDamage(a,x,w,result,{});assert(plan.adjacentUnits.includes(y));E.applyDamage(x,1);c.resolveSplashDamage(a,x,w,result,{},()=>{},plan);assert.equal(y.zone,'reserve');assert(E.defeatUnit(s,x,a.team,plan.penaltyOrder));assert(x.timelineSeq<y.timelineSeq);
});

found('RWS VP: all three types score 2 when defeated, but living RWS returned by owner loss score no additional VP',()=>{for(const type of ['bit-stave','corax','isvara']){const c=harness({fed:'witch',zeon:'rival'}),s=c.state,u=s.units.find(u=>u.rwsType===type);Object.assign(u,{q:3,r:3,zone:'board',hp:0});const r=E.ownRws(s,u);assert.equal(r.vp,2);s.objectives=[];assert(E.placeRws(s,r,3,4));assert(E.defeatUnit(s,u,'zeon'));assert.equal(s.vp.zeon,u.vp);assert.equal(r.zone,'supply');assert(E.placeRws(s,r,3,4));r.hp=0;assert(E.defeatRws(s,r));assert.equal(s.vp.zeon,u.vp+2);assert(!E.defeatRws(s,r));}});

found('Char Kick includes adjacent enemy RWS of all three types, excluding allied, distant and Supply RWS',()=>{
 for(const [faction,id] of [['rival','red-comet-zaku'],['zeon','chars-zaku']]){
  const c=harness({fed:faction,zeon:'witch'}),s=c.state,a=c.unit(id,5,5);c.load('adjacentCharKickTargets');
  const remotes=s.rws.filter(r=>r.team==='zeon');const spots=E.neighbors(a.q,a.r);assert.equal(remotes.length,3);
  remotes.forEach((r,i)=>Object.assign(r,{zone:'board',q:spots[i][0],r:spots[i][1],hp:1}));
  const friendly={...remotes[0],id:'friendly',team:'fed',q:spots[3][0],r:spots[3][1]};s.rws.push(friendly);
  const distant={...remotes[0],id:'distant',q:0,r:0},supply={...remotes[0],id:'supply',zone:'supply'};s.rws.push(distant,supply);
  const got=c.adjacentCharKickTargets(a);assert.equal(got.rws.length,3);for(const r of remotes)assert(got.all.includes(r));for(const r of [friendly,distant,supply])assert(!got.all.includes(r));
 }
});
found('Char Kick paid and free Dash select each enemy RWS on the board, award 2 VP once and finish in order',()=>{
 for(const [faction,id] of [['rival','red-comet-zaku'],['zeon','chars-zaku']])for(const type of ['bit-stave','corax','isvara'])for(const cost of [0,2]){
  const c=harness({fed:faction,zeon:'witch'}),s=c.state,a=c.unit(id,5,5),r=s.rws.find(x=>x.rwsType===type);c.load('adjacentCharKickTargets','offerCharKickDraft','resolveCharKickGarrisonTarget','resolveCharKickTarget','commitMovementDraft','afterUnitMove','damageGarrison','handleHexClick');
  const hex=E.neighbors(5,5)[0];Object.assign(r,{zone:'board',q:hex[0],r:hex[1],hp:1});s.activeUnitId=a.id;s.objectives=[];const before=a.nextAt,vp=s.vp.fed,events=[];
  c.modeUnit=()=>a;c.attackTargetingBusy=false;c.aiPerforming=false;c.movementDraft={unitId:a.id,origin:{q:5,r:4,zone:'board'},cost,label:cost?'Dash':'Bazooka Critical Dash',movementType:'dash',primaryAction:!!cost,charDash:true,afterEffects:()=>events.push('finish')};
  c.resolveMovementResponses=(u,t,cb)=>{assert.equal(r.zone,'supply');events.push('response');cb();};assert(c.offerCharKickDraft(a));assert(c.mode.targets.has(E.key(r.q,r.r)));c.renderBoard=c.renderActions=()=>{};c.handleHexClick(r.q,r.r);assert.equal(r.zone,'board','first tap only marks the target');c.handleHexClick(r.q,r.r);
  assert.equal(r.zone,'supply');assert.equal(s.vp.fed,vp+2);assert.equal(a.nextAt,before+cost);assert.equal(s.activation.actionUsed,!!cost);assert.deepEqual(events,['response','finish']);assert(!c.resolveCharKickGarrisonTarget(a,r));assert.equal(s.vp.fed,vp+2);
 }
});
found('AI selects enemy RWS-only Char Kick and executes through the board path',()=>{
 const c=harness({fed:'rival',zeon:'witch'}),s=c.state,a=c.unit('red-comet-zaku',5,5),r=s.rws.find(x=>x.rwsType==='bit-stave');const h=E.neighbors(a.q,a.r)[0];Object.assign(r,{q:h[0],r:h[1],zone:'board',hp:1});s.objectives=[];s.activeUnitId=a.id;
 c.load('adjacentCharKickTargets','afterUnitMove','resolveCharKickGarrisonTarget','damageGarrison','handleHexClick');c.modeUnit=()=>a;c.attackTargetingBusy=false;c.aiPerforming=true;c.isAiTeam=()=>true;let complete=0;c.resolveMovementResponses=(u,t,cb)=>cb();c.afterUnitMove(a,'dash',()=>complete++,true);assert.equal(c.mode.type,'char-kick');const chosen=AI.chooseModeTarget(s,a,c.mode,D,E);assert.equal(chosen.q,r.q);assert.equal(chosen.r,r.r);c.handleHexClick(chosen.q,chosen.r);assert.equal(r.zone,'supply');assert.equal(s.vp.fed,2);assert.equal(complete,1);
});

// Beta15.7.16 Response confirmation: use real game callbacks and a minimal DOM double.
function permetModalHarness(factions={fed:'witch',zeon:'zeon'}){
 const c=harness(factions);c.load('exConfirmPermet');
 const mockButton=(dataset={})=>({dataset,disabled:false,attrs:{},classList:{toggle(){}},setAttribute(k,v){this.attrs[k]=v;},addEventListener(k,fn){this[k]=fn;},press(){if(!this.disabled)this.click?.();}});
 const m={dataset:{},classList:{add(){}},querySelectorAll(sel){return this.dice;},querySelector(sel){return {'[data-permet-confirm]':this.confirm,'[data-permet-skip]':this.skip,'[data-permet-status]':this.status}[sel];},set innerHTML(html){this.html=html;this.dice=[...html.matchAll(/data-permet-die="(\d+)"/g)].map(x=>mockButton({permetDie:x[1]}));this.confirm=mockButton();this.confirm.disabled=true;this.skip=mockButton();this.status={};}};
 c.ensureModal=()=>m;c.lockResolutionModal=()=>{};c.closeModal=()=>{};return {c,m};
}
found('Permet: preview changes selection only; confirm spends exactly one Energy and resumes exactly once',()=>{
 const {c,m}=permetModalHarness(),a=c.unit('aerial',3,3),p=c.unit('pharact',3,4),d=c.unit('zaku-line',3,5),w=p.weapons[0];a.energy=2;const result=E.attackResultFromDice(c.state,p,d,w,[1,2,10]);let done=0;c.exPermet(p,d,w,result,()=>done++);assert(m.html.includes('After use: <strong>1'));assert(m.html.includes('permet-source-icon'));assert(m.html.includes('assets/icons/icon-aerial.png'));assert(m.html.includes('Already Critical'));assert.equal(m.dice.length,2);assert(m.confirm.disabled);m.confirm.press();assert.equal(done,0);m.dice[0].press();m.dice[1].press();assert.equal(a.energy,2);assert.deepEqual(result.dice,[1,2,10]);assert(!m.confirm.disabled);m.confirm.press();m.confirm.press();m.skip.press();assert.equal(a.energy,1);assert.deepEqual(result.dice,[1,10,10]);assert.equal(done,1);
});
found('Permet: Skip after selecting leaves Energy and dice unchanged, and same roll cannot offer again',()=>{
 const {c,m}=permetModalHarness(),a=c.unit('aerial',3,3),p=c.unit('pharact',3,4),d=c.unit('zaku-line',3,5),w=p.weapons[0];a.energy=2;const result=E.attackResultFromDice(c.state,p,d,w,[1,2]);let done=0;c.exPermet(p,d,w,result,()=>done++);m.dice[0].press();m.skip.press();m.confirm.press();assert.equal(a.energy,2);assert.deepEqual(result.dice,[1,2]);assert.equal(done,1);c.ensureModal=()=>{throw Error('same roll offered twice');};c.exPermet(p,d,w,result,()=>done++);assert.equal(done,2);
});
found('Permet: LOS, range, Energy and opponent Unicorn suppress the window without spending',()=>{
 const {c}=permetModalHarness({fed:'witch',zeon:'unicorn'}),a=c.unit('aerial',0,0),p=c.unit('pharact',0,2),d=c.unit('delta-plus',1,2),u=c.unit('unicorn-gundam',1,3),w=p.weapons[0];let done=0;a.energy=2;c.ensureModal=()=>{throw Error('illegal response');};const roll=t=>E.attackResultFromDice(c.state,p,t,w,[1,2]);c.state.board[E.key(0,1)].elevation=2;assert(!E.hasLineOfSight(c.state,a,p));c.exPermet(p,d,w,roll(d),()=>done++);c.state.board[E.key(0,1)].elevation=0;a.q=5;a.r=5;c.exPermet(p,d,w,roll(d),()=>done++);a.q=0;a.r=0;a.energy=0;c.exPermet(p,d,w,roll(d),()=>done++);a.energy=2;c.exPermet(p,u,w,roll(u),()=>done++);assert.equal(done,4);assert.equal(a.energy,2);
});
found('Permet: AoE shared roll gets one conversion, while a fresh attack roll in the same activation may spend again',()=>{
 const {c,m}=permetModalHarness(),a=c.unit('aerial',3,3),p=c.unit('pharact',3,4),d=c.unit('zaku-line',3,5),e=c.unit('zaku-enforcer',4,5),w=p.weapons[0];a.energy=2;p.lastAoeTargets=[d,e];c.sharedAoeDiceDisplay=(u,w,dice,targets)=>targets.map(t=>({id:t.id,dice:[...dice]}));let done=0;const first=E.attackResultFromDice(c.state,p,d,w,[1,2]);first.sharedThreshold=true;c.exPermet(p,d,w,first,()=>done++);m.dice[0].press();m.confirm.press();assert.equal(a.energy,1);assert.equal(first.aoeDisplay.length,2);assert.equal(first.aoeDisplay[1].dice[0],10);c.exPermet(p,d,w,first,()=>done++);assert.equal(a.energy,1);const second=E.attackResultFromDice(c.state,p,d,w,[1,2]);c.exPermet(p,d,w,second,()=>done++);m.dice[1].press();m.confirm.press();assert.equal(a.energy,0);assert.deepEqual(second.dice,[1,10]);assert.equal(done,3);
});
found('Aerial Beam Sabers repeat is a distinct free attack and removes only its repeat critical effect',()=>{
 const c=witchHarness(),a=c.unit('aerial',3,3),d=c.unit('zaku-line',3,4),w=a.weapons.find(w=>w.critical==='aerialRepeat');c.load('criticalEffectsActive','resolveAfterCombatCriticalCore');let repeat,options,done=0;c.beginAttackFor=(u,w,o)=>{assert.equal(u,a);repeat=w;options=o;return true;};c.resolveAfterCombatCriticalCore(a,d,w,{criticals:1},()=>done++);assert.equal(repeat.timeline,0);assert.equal(repeat.critical,null);assert.equal(options.free,true);assert.equal(options.required,true);options.onComplete();assert.equal(done,1);
});
found('Char Kick: Back preserves the original paid or free Dash, recalculates targets and commits only the final selection',()=>{
 for(const [faction,id] of [['rival','red-comet-zaku'],['zeon','chars-zaku']])for(const [label,cost] of [['Dash',2],['Bazooka Critical Dash',0],['Crimson Dash',0]]){
 const c=harness({fed:faction,zeon:'witch'}),s=c.state,a=c.unit(id,5,5),d=c.unit('aerial',5,7),r=E.ownRws(s,d);Object.assign(r,{q:7,r:5,zone:'board',hp:1});s.activeUnitId=a.id;s.objectives=[];for(const h of Object.values(s.board)){h.terrain='plain';h.elevation=0;}
 c.load('beginAdjustableCharDash','beginAdjustableMovement','openMovementDraft','cancelMovementDraft','completeMove','adjacentCharKickTargets','offerCharKickDraft','backCharKickDraft','commitMovementDraft','resolveCharKickGarrisonTarget','afterUnitMove','damageGarrison');
 const next=a.nextAt,hp=d.hp,energy=a.energy,events=[];s.activation.actionUsed=!cost;c.resolveMovementResponses=(u,t,cb)=>{events.push('response');cb();};
 assert(c.beginAdjustableCharDash(a,cost,label,()=>events.push('finish'),{primaryAction:!!cost,onCommit:()=>events.push('commit'),onCancel:()=>events.push('cancel')}));const draft=c.movementDraft,originalTargets=[...c.mode.targets];assert(draft.charDash);assert(c.mode.targets.has(E.key(5,6)));c.completeMove(5,6);assert.equal(c.mode.type,'char-kick');assert(c.mode.targets.has(E.key(d.q,d.r)));c.mode.onCancel();assert.equal(c.movementDraft,draft);assert.equal(c.mode.type,'move');assert.deepEqual([a.q,a.r],[5,5]);assert.deepEqual([...c.mode.targets],originalTargets);assert.equal(s.activation.actionUsed,!cost);assert.equal(a.nextAt,next);assert.equal(a.energy,energy);assert.equal(d.hp,hp);assert.deepEqual(events,[]);
 c.completeMove(6,5);assert.equal(c.mode.type,'char-kick');assert(c.mode.targets.has(E.key(r.q,r.r)));assert(!c.mode.targets.has(E.key(d.q,d.r)));assert(c.backCharKickDraft(a));c.completeMove(6,5);assert.equal(c.mode.type,'char-kick');assert(c.resolveCharKickGarrisonTarget(a,r));assert.equal(r.zone,'supply');assert.equal(d.hp,hp);assert.equal(a.nextAt,next+cost);assert.equal(c.movementDraft,null);assert.deepEqual(events,['commit','response','finish']);
 }
});
found('Char Kick: Back after an adjacent preview can select a non-adjacent hex and then reopen the same Dash',()=>{
 const c=harness({fed:'rival',zeon:'witch'}),s=c.state,a=c.unit('red-comet-zaku',5,5),d=c.unit('aerial',5,7);s.activeUnitId=a.id;for(const h of Object.values(s.board)){h.terrain='plain';h.elevation=0;}c.load('beginAdjustableCharDash','beginAdjustableMovement','openMovementDraft','cancelMovementDraft','completeMove','adjacentCharKickTargets','offerCharKickDraft','backCharKickDraft');assert(c.beginAdjustableCharDash(a,2,'Dash',null,{primaryAction:true}));c.completeMove(5,6);assert.equal(c.mode.type,'char-kick');c.backCharKickDraft(a);c.completeMove(4,5);assert.equal(c.mode,null);assert(c.movementDraft.charDash);c.openMovementDraft(a);c.completeMove(5,6);assert.equal(c.mode.type,'char-kick');assert(c.mode.targets.has(E.key(d.q,d.r)));
});
found('Newtype Destroyer lock remains until resolution ends even if AoE target list changes; allied Response remains allowed',()=>{
 const c=harness({fed:'witch',zeon:'unicorn'}),a=c.unit('aerial',3,3),u=c.unit('unicorn-gundam',3,4),d=c.unit('delta-plus',4,4);const targets=[u,d];const scoped=c.uniScopedOptions(a,targets,{});assert(c.uniCombatBlocked('fed'));assert(!c.uniCombatBlocked('zeon'));targets.shift();assert(c.uniCombatBlocked('fed'));scoped.onComplete();assert(!c.uniCombatBlocked('fed'));
});
found('A deployed unit is on the board at its Base, can act, but cannot end its activation there (p12)',()=>{
 const c=harness();c.load('endActivation');const u=c.state.units.find(x=>x.team==='fed');E.beginDeploy(c.state,u);assert.equal(u.zone,'board');assert(c.onBase(u));
 c.state.activeUnitId=u.id;c.state.status='playing';c.state.activation.actionUsed=true;c.endActivation();assert.equal(c.state.activeUnitId,u.id);
 const n=E.neighbors(u.q,u.r).find(([q,r])=>E.unitLandingHex(c.state,q,r));u.q=n[0];u.r=n[1];assert(!c.onBase(u));
});
found('Disarm re-rolls Criticals as well as Hits, single and shared (p28: four or greater is a hit)',()=>{
 const c=harness(),a=c.unit('hero-gundam',0,0),d=c.unit('zaku-line',0,1),w=a.weapons[0];
 for(const shared of [false,true]){a.statuses.disarm=true;const r=E.rollAttack(c.state,a,d,w,()=>.95);r.dice=[10,5,1];r.results=['critical','hit','miss'];r.disarmedPending=true;
  const out=shared?E.resolveSharedDisarmAttack(c.state,a,[d],w,r,()=>.15):E.resolveDisarmAttack(c.state,a,d,w,r,()=>.15);assert.deepEqual(out.disarmRerolled,[0,1]);assert.deepEqual(out.dice,[2,2,1]);}
});
found('Corax Hold In Position Accuracy +1 applies to every AoE target if any target is adjacent (p27)',()=>{
 const c=witchHarness(),p=c.unit('pharact',3,3),near=c.unit('zaku-line',5,5),far=c.unit('chars-zaku',8,8);assert(E.placeRws(c.state,E.ownRws(c.state,p),5,6));
 const w={...p.weapons[0]};assert.equal(E.attackAccuracy(c.state,p,far,w),0);w.aoeTargets=[near,far];assert.equal(E.attackAccuracy(c.state,p,far,w),1);assert.equal(E.attackResultFromDice(c.state,p,far,w,[3]).results[0],'hit');
});
found('Real ST01 cards: Zaku Bazooka Dash is an Effect on every attack, Critical Damage +2; Epyon Beam Sword Critical Damage +1',()=>{
 const c=harness({fed:'rival',zeon:'zeon'});c.load('resolveAfterCombatCriticalCore','offerCharFreeDash','criticalEffectsActive');const a=c.unit('red-comet-zaku',3,3),d=c.unit('zaku-line',3,4);const w=a.weapons.find(x=>x.id==='red-comet-bazooka');
 assert.equal(w.name,'Zaku Bazooka');assert.equal(w.critical,'damage2');let dashes=0,done=0;c.beginAdjustableCharDash=(u,cost,label,cb)=>{assert.equal(cost,0);dashes++;cb();return true;};
 c.resolveAfterCombatCriticalCore(a,d,w,{criticals:0,hits:3,damage:3},()=>done++);assert.equal(dashes,1);assert.equal(done,1);
 assert.equal(E.attackResultFromDice(c.state,a,d,w,[10,1]).damage,3);
 const e=c.state.units.find(u=>u.id==='gundam-epyon');assert.equal(e.weapons.find(x=>x.id==='epyon-beam-sword').critical,'damage1');
});
found('Checkmate destroys the Upgrade at After Attack Roll, before damage, not after',()=>{
 const body=name=>{const s=src.indexOf('  function '+name+'(');return src.slice(s,src.indexOf('\n  function ',s+1));};
 assert(/offerWeaponAfterRollEffect\(attacker,defender,weapon,\(\)=>offerCheckmateUpgrade\(/.test(body('resolveAttack')));assert(!/offerCheckmateUpgrade/.test(body('finishAttack')));
});
found('PA01 SP footprints match the printed cards and Twin Buster is unchanged',()=>{
 const u={q:5,r:5},k=(w,rot=0)=>E.aoeRawPattern(u,rot,{aoe:w}).map(h=>E.key(h.q,h.r));
 assert.equal(k('paCannon').length,4);assert.equal(k('bopMissile').length,7);assert.equal(k('twinBuster').length,9);assert.equal(k('warEdge').length,5);
 for(let r=0;r<6;r++){assert.equal(E.distance(u,E.aoeRawPattern(u,r,{aoe:'paCannon'})[0]),1);assert.equal(new Set(k('bopMissile',r)).size,7);}
 assert.equal(E.aoeRawPattern(u,0,{aoe:'paCannon'}).filter(h=>E.distance(u,h)===1).length,1);
});
found('PA01 Guncannon Firing Line: Accuracy +1 and Strength +1 until it moves this activation',()=>{
 const c=harness({fed:'pa01',zeon:'zeon'}),g=c.unit('pa-guncannon',3,3),d=c.unit('zaku-line',3,5),w=g.weapons[1];c.state.activationSerial=4;
 assert.equal(E.attackAccuracy(c.state,g,d,w),1);assert.equal(E.attackStrengthBonus(c.state,g,d,w),1);
 g.movedSerial=4;assert.equal(E.attackAccuracy(c.state,g,d,w),0);assert.equal(E.attackStrengthBonus(c.state,g,d,w),0);
});
found('PA01 Guncannon Beam Rifle also targets each enemy adjacent to the target in one shared attack',()=>{
 const c=harness({fed:'pa01',zeon:'zeon'});c.load('resolveAttack');const g=c.unit('pa-guncannon',3,3),d=c.unit('zaku-line',3,6),n=c.unit('zaku-enforcer',3,7),far=c.unit('chars-zaku',9,9);let got=null;
 c.resolveTwinBusterAttack=(a,w,rot,o)=>{got=o.fixedTargets;};c.resolveAttack(g,d,g.weapons[1]);assert.deepEqual(got.map(t=>t.id),[d.id,n.id]);
});
found('PA01 Stunning Shot moves each unit target up 1 Timeline for Energy 1; Interference gives Accuracy -2',()=>{
 const c=harness({fed:'pa01',zeon:'zeon'});c.exChoose=(o,opts,l,choose)=>choose(opts[0]);const g=c.unit('pa-guncannon',3,3),d=c.unit('zaku-line',3,5);g.energy=1;const before=d.nextAt;
 let done=0;c.paAfterCombat(g,[d],g.weapons[1],{criticals:0},0,()=>done++);assert.equal(done,1);assert.equal(g.energy,0);assert.notEqual(d.nextAt,before);
 const w={...g.weapons[1]};const acc=E.attackAccuracy(c.state,d,g,w);w.tacticAccuracyBonus=-2;assert.equal(E.attackAccuracy(c.state,d,g,w),acc-2);
});
// ---- DX01 (Deluxe Set 01) ----
function dxHarness(fedUnits,zeonUnits){
 D.customTeams={'custom-1':{name:'A',units:fedUnits,deck:[]},'custom-2':{name:'B',units:zeonUnits,deck:[]}};
 D.teams['custom-1']={name:'A',short:'A'};D.teams['custom-2']={name:'B',short:'B'};
 const c=harness({fed:'custom-1',zeon:'custom-2'});
 c.dx=(id,side,q,r)=>{const u=c.state.units.find(u=>u.originalId===id&&u.team===side);assert(u,id);Object.assign(u,{q,r,zone:'board'});return u;};
 c.GA_CUSTOM=require(base+'custom-teams.js');return c;
}
found('DX01 engine passives: Accuracy +1, Hyper Bazooka vs 9+ VP, Entrenched, Basic Model, Fueled, Damage +5',()=>{
 const c=dxHarness(['dx-gm','dx-gundam','dx-guntank'],['dx-zeong','dx-zaku-i','dx-oggo']),s=c.state;s.objectives=[];
 const gm=c.dx('dx-gm','fed',3,3),gun=c.dx('dx-gundam','fed',5,5),tank=c.dx('dx-guntank','fed',8,8),zeong=c.dx('dx-zeong','zeon',3,5),zaku=c.dx('dx-zaku-i','zeon',8,9);
 const spray=gm.weapons[0];assert.equal(E.attackAccuracy(s,gm,zeong,spray)-E.attackAccuracy(s,gm,zeong,gm.weapons[1]),1);
 const baz=gun.weapons[1];assert.equal(E.attackStrengthBonus(s,gun,zeong,baz),3);assert.equal(E.attackStrengthBonus(s,gun,zaku,baz),0);
 assert.equal(E.attackStrengthBonus(s,tank,zaku,tank.weapons[1]),0);assert(E.pushDirectionOptions(s,zaku,tank).length);
 s.objectives=[{id:'o',q:8,r:7,owner:null}];assert.equal(E.attackStrengthBonus(s,tank,zaku,tank.weapons[1]),2);
 assert.equal(E.pushDirectionOptions(s,zaku,tank).length,0);assert.equal(E.pullDirectionOptions(s,zaku,tank).length,0);assert(E.pushDirectionOptions(s,gun,tank).length);
 const t0=gm.nextAt,z0=zaku.nextAt;gm.hp=0;E.defeatUnit(s,gm,'zeon');assert.equal(gm.nextAt,t0+1);zaku.hp=0;E.defeatUnit(s,zaku,'fed');assert.equal(zaku.nextAt,z0+1);
 tank.zone='reserve';tank.energy=0;E.beginDeploy(s,tank);assert.equal(tank.energy,1);
 const r=E.attackResultFromDice(s,gun,zeong,{strength:1,critical:'damage5'},[10]);assert.equal(r.damage,6);
});
found('DX01 Zeong: Emergency Escape keeps Zeong undefeated as Zeong Head; Head defeat gives 9 VP, Timeline penalty and Zeong in Reserve (FAQ Q.42)',()=>{
 const c=dxHarness(['dx-gundam'],['dx-zeong']),s=c.state;const z=c.dx('dx-zeong','zeon',3,3);z.energy=2;z.upgrades.shield=1;z.statuses.slow=true;
 c.exChoose=(o,opts,l,choose)=>choose(opts[0]);c.queueUnitStateFx=()=>{};let out=null;z.hp=0;const vp=s.vp.fed,tl=z.nextAt;
 assert(c.dxDefeatResponse(z,'fed',d=>out=d,null,null));assert.equal(out,false);assert.equal(z.zone,'board');assert.equal(z.name,'Zeong Head');assert.equal(z.hp,3);assert.equal(z.energy,1);assert.equal(z.upgrades.shield,1);assert(z.statuses.slow);assert.equal(s.vp.fed,vp);assert.equal(z.nextAt,tl);
 assert.equal(c.dxDefeatResponse(z,'fed',()=>{},null,null),false);
 z.hp=0;E.defeatUnit(s,z,'fed');assert.equal(s.vp.fed,vp+9);assert.equal(z.nextAt,tl+2);assert.equal(z.zone,'reserve');assert.equal(z.name.startsWith('Zeong'),true);assert.equal(z.zeongHead,false);assert.equal(z.hp,13);assert.equal(z.weapons.length,2);
});
found('DX01 Reinforcements join the Reserve at the end of the next round and leave the game when defeated (FAQ Q.47/Q.109)',()=>{
 const c=dxHarness(['dx-ball'],['dx-oggo']),s=c.state;const ball=c.dx('dx-ball','fed',3,3);s.currentTick=4;const before=s.units.length;
 c.dxAddReinforcement(ball,{name:'Ball Reinforcements'});assert.equal(s.units.length,before+1);const r=s.units.at(-1);
 assert.equal(r.hp,5);assert.equal(r.reinforcement,true);assert.equal(r.zone,'reserve');assert.equal(r.nextAt,5);assert.equal(r.originalId,'dx-ball');
 Object.assign(r,{zone:'board',q:4,r:4,hp:0});const vp=s.vp.zeon;E.defeatUnit(s,r,'zeon');assert.equal(s.vp.zeon,vp+5);assert.equal(r.removedFromGame,true);assert.equal(r.nextAt,Infinity);
});
found('DX01 Judgement of Zeon adds 1 to non-combat Damage only, from Zeong or Zeon allies within 4 hexes',()=>{
 const c=dxHarness(['dx-gundam'],['dx-zeong','dx-zaku-i','dx-oggo']),s=c.state;const z=c.dx('dx-zeong','zeon',3,3),k=c.dx('dx-zaku-i','zeon',3,6),o=c.dx('dx-oggo','zeon',12,10),g=c.dx('dx-gundam','fed',4,4);
 assert.equal(c.dxJudgement(z,g,'tactic'),1);assert.equal(c.dxJudgement(k,g,'collision'),1);assert.equal(c.dxJudgement(o,g,'ability'),0);assert.equal(c.dxJudgement(z,g,'attack'),0);assert.equal(c.dxJudgement(z,k,'tactic'),0);
});
found('DX01 Space Mines: every mine an enemy ends a move next to detonates at once for 2 Damage to each enemy (FAQ Q.143)',()=>{
 const c=dxHarness(['dx-gundam','dx-guncannon'],['dx-zaku-minelayer']),s=c.state;const m=c.dx('dx-zaku-minelayer','zeon',0,0),g=c.dx('dx-gundam','fed',5,5),gc=c.dx('dx-guncannon','fed',5,7);m.mineSupply=4;
 s.dxMines=[{id:'a',team:'zeon',ownerId:m.id,q:5,r:4},{id:'b',team:'zeon',ownerId:m.id,q:6,r:5},{id:'c',team:'zeon',ownerId:m.id,q:10,r:10}];
 c.damageUnitsResolved=(entries,cb)=>{for(const e of entries){e.target.hp-=e.amount;}cb();};c.damageGarrison=()=>({});
 let done=0;const hp=g.hp;c.dxDetonateMines(g,()=>done++);assert.equal(done,1);assert.equal(g.hp,hp-4);assert.equal(gc.hp,gc.maxHp);assert.deepEqual(s.dxMines.map(x=>x.id),['c']);assert.equal(m.mineSupply,6);
});
found('DX01 Formation Defense reduces every defender; Defensive Matrix only for Timeline 3 or less; Federation Shield (DX) gives a Shield',()=>{
 const c=dxHarness(['dx-gundam','dx-gm','dx-ball'],['dx-zaku-i']),a=c.dx('dx-zaku-i','zeon',3,3),d1=c.dx('dx-gm','fed',3,4),d2=c.dx('dx-ball','fed',4,4);
 c.A=AI;c.load('offerQuickBlock');c.getTactic=(id,team)=>({id,ownerTeam:team,name:id});c.useResponse=()=>{};
 let ids=[];c.responseCardReady=(t,id)=>['formation-defense','defensive-matrix','dx-federation-shield'].includes(id);
 c.openResponse=(cards,play)=>{ids=cards.map(x=>x.id);play(cards.find(x=>x.id==='formation-defense'));};
 const red={};c.offerQuickBlock(a,[{target:d1,result:{damage:4}},{target:d2,result:{damage:4}}],red,()=>{},{timeline:4});
 assert.deepEqual(ids,['dx-federation-shield','formation-defense']);assert.equal(red[d1.id],3);assert.equal(red[d2.id],3);
 c.openResponse=(cards,play)=>{ids=cards.map(x=>x.id);play(cards.find(x=>x.id==='dx-federation-shield'));};const red2={};const sh=d1.upgrades.shield;
 c.offerQuickBlock(a,[{target:d1,result:{damage:4}}],red2,()=>{},{timeline:3});assert(ids.includes('defensive-matrix'));assert.equal(red2[d1.id],2);assert.equal(d1.upgrades.shield,sh+1);
});
// Mark's game 2026-12-18: a Response named as the activation Tactic is refused; a Crit repeat attack starts from the printed weapon.
{const fn=src.slice(src.indexOf('  function commandTacticIssue('),src.indexOf('\n  function ',src.indexOf('  function commandTacticIssue(')+1));
 assert.match(fn,/card\.timing==="RESPONSE"\)return/,'Response cards are refused as Command Tactics');
 assert(!src.includes('beginAttack(weapon,{free:true'),'repeat attacks must not reuse the boosted weapon copy');
 assert.equal((src.match(/beginAttackFor\(attacker,attacker\.weapons\.find\(w=>w\.id===weapon\.id\)\|\|weapon,\{free:true/g)||[]).length,1);}
found('Bot DX Gundam uses Federation Icon to move the ally that gains most, and only that Command',()=>{
 const c=harness({fed:'dx01',zeon:'zeon'});c.A=AI;c.GA_CUSTOM=require(base+'custom-teams.js');c.load('exUnitId','dxTraits','dxEF','dxAllies','aiFederationIconGain','aiFederationIconAlly');
 const dx=c.unit('dx-gundam',6,6),gc=c.unit('dx-guncannon',6,9);c.unit('zaku-line',6,2);
 const best=c.aiFederationIconAlly(dx);
 assert(best&&best.ally===gc&&best.gain>=6,'Guncannon walks up toward the fight');
 gc.q=dx.q;gc.r=dx.r+1;const stay=c.aiFederationIconGain(dx,gc);assert(Number.isFinite(stay),'gain is priced');
 dx.command={...dx.command,id:'other'};assert.equal(c.aiFederationIconAlly(dx),null,'only Federation Icon');
});
found('Disarm rerolls after the attacker\'s own After Attack Roll abilities (rulebook p36)',()=>{
 // A miss that Disarm makes must stay a miss: Inspiring Presence / Toss Away come first in both attack chains.
 const chains=src.split('\n').filter(l=>l.includes('resolveDisarmReroll(')&&l.includes('paInspiringPresence('));
 assert.equal(chains.length,2,'single-target and shared-roll chains');
 for(const l of chains)assert(l.indexOf('paInspiringPresence(')<l.indexOf('resolveDisarmReroll('),l.slice(0,120));
});
found('Handguns Critical repeat is made by Vidar even on the enemy turn (Counter Attack), not by the active unit',()=>{
 // Game 20261225-104047: Vidar's Counter Attack crit repeated as Wing Zero shooting Vidar with Handguns.
 const c=harness({fed:'rival',zeon:'zeon'});c.load('criticalEffectsActive','resolveAfterCombatCriticalCore');
 const v=c.unit('gundam-vidar',3,3),enemy=c.unit('zaku-line',3,4);c.state.activeUnitId=enemy.id;const w=v.weapons.find(x=>x.critical==='repeatAtTimeline0');
 let who,done=0;c.beginAttackFor=(u,weapon,o)=>{who=u;assert.equal(o.free,true);assert.equal(weapon.critical,null);o.onComplete();return true;};c.beginAttack=()=>{throw Error('used the active unit');};
 v.handgunRepeatUsed=true;c.resolveAfterCombatCriticalCore(v,enemy,w,{criticals:1},()=>done++);assert.equal(who,v);assert.equal(done,1);
});
found('Bot Dash destinations: a shot it cannot take this turn counts a quarter',()=>{
 // Game 20261225-110123: Epyon Dashed (primary spent) onto 6,5 beside a 1 HP Wing Zero and three enemies, contest 1-3, and died.
 const c=harness({fed:'rival',zeon:'zeon'});c.state.aiMode='hard';const a=c.unit('gundam-epyon',3,3),d=c.unit('zaku-line',3,4,1);
 const now=AI.positionScore(c.state,a,3,3,D,E),after=AI.positionScore(c.state,a,3,3,D,E,{afterAction:true});assert(after<now,`${after} < ${now}`);
});
found('Bot Zaku picks its Char Kick after a Dash on the opponent\'s turn, where no bot turn is running',()=>{
 const c=harness({fed:'zeon',zeon:'rival'});c.load('afterUnitMove','resolveMovementResponses','adjacentCharKickTargets');const z=c.unit('red-comet-zaku',3,3),foe=c.unit('zaku-line',3,4);c.state.activeUnitId=foe.id;
 let asked=0;c.scheduleAiResolveMode=()=>asked++;c.isAiTeam=t=>t===z.team;c.afterUnitMove(z,'dash',()=>{},true);assert.equal(c.mode.type,'char-kick');assert.equal(asked,1);
 c.mode=null;c.isAiTeam=()=>false;c.afterUnitMove(z,'dash',()=>{},true);assert.equal(asked,1);
});
found('An active unit defeated by someone else\'s attack ends its activation, but not while another step is pending',()=>{
 const c=harness({fed:'zeon',zeon:'rival'});c.load('endDefeatedActivation');const active=c.unit('red-comet-zaku',3,3),other=c.unit('zaku-line',3,4);c.state.activeUnitId=active.id;
 const ended=[];c.finishDefeatedActiveActivation=u=>{if(u?.id!==c.state.activeUnitId||u.zone!=='reserve')return false;ended.push(u.id);return true;};
 c.$=()=>null;c.claudeWaiting=c.aiResponsePending=c.aiEffectPending=false;c.mode=null;let busy=false;c.attackResolutionBusy=()=>busy;
 c.completeAttack(other,'x');assert.deepEqual(ended,[]);
 active.zone='reserve';busy=true;c.completeAttack(other,'x');assert.deepEqual(ended,[]);
 busy=false;c.mode={type:'move'};c.completeAttack(other,'x');assert.deepEqual(ended,[]);
 c.mode=null;let ran=0;c.completeAttack(other,'x',()=>ran++);assert.equal(ran,1);assert.deepEqual(ended,[active.id]);
});
found('Online real dice: each group of faces with one result is one row, split by target when an AoE needs different faces',()=>{
 const c=harness();
 const rows=(...acc)=>JSON.parse(JSON.stringify(c.physicalKinds(f=>acc.map(a=>E.classifyAttackDie(f,a,9))))).map(k=>`${k.from}-${k.to} ${k.key}`);
 assert.deepEqual(rows(0),['4-8 hit','9-10 critical']);
 assert.deepEqual(rows(3),['2-8 hit','9-10 critical']);
 assert.deepEqual(rows(-6),['9-10 critical']);
 assert.deepEqual(rows(0,-1),['4-4 hit,miss','5-8 hit,hit','9-10 critical,critical']);
});

found('Online real dice asks for the right number of dice on a Disarm reroll, single and AoE',()=>{
 for(const shared of [false,true]){
  const c=harness({fed:'fed',zeon:'zeon'});c.load('resolveDisarmReroll','sharedAoeDiceDisplay');
  const a=c.unit('gundam',0,0),d=c.unit('zaku-enforcer',0,1),w=a.weapons[0];a.statuses.disarm=true;
  const r=E.rollAttack(c.state,a,d,w,()=>.95);r.dice[0]=1;r.results[0]='miss';r.sharedThreshold=shared;a.lastAoeTargets=[d];
  let asked=null;const check=c.checkDice;c.checkDice=()=>{asked={...c.diceAsked};check();};let done=0;
  c.resolveDisarmReroll(a,d,w,r,()=>done++);
  assert.equal(done,1);assert.equal(asked.label,'DISARM');assert.equal(asked.n,r.dice.length-1);assert.equal(asked.used,asked.n);
 }
});
