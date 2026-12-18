// AI must not end its activation while its attack is still resolving (e.g. the
// defender's Counter Attack after Combat Damage), even in silent gaps between modals.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync(require('path').resolve(__dirname,'..','game.js'),'utf8');
const start=src.indexOf('  function aiWaitForSettled(');const end=src.indexOf('\n  function ',start+1);
const unit={id:'ai',team:'zeon'};const queue=[];
const c={state:{activeUnitId:'ai'},isAiTeam:()=>true,claudeWaiting:false,mode:null,$:()=>null,
  diceAnimationTimer:null,pendingAttack:null,transitionBusy:false,aiResponsePending:false,aiEffectPending:false,attackTargetingBusy:false,
  aiAttackResolving:true,aiBusy:true,AI_WATCHDOG_ATTEMPTS:12,AI_PACE:{poll:1,between:1,target:1},
  scheduleAiCallback:cb=>queue.push(cb),addLog(){},renderAll(){},closeModal(){},clearAttackTargetingFx(){},aiFinishTurn(){c.finished=true;},scheduleAiResolveMode(){}};
vm.createContext(c);vm.runInContext(src.slice(start,end),c);
let nextCalled=false;
c.aiWaitForSettled(unit,()=>{nextCalled=true;});
for(let i=0;i<5;i++)queue.shift()();
assert.equal(nextCalled,false,'AI moved on while its attack was still resolving');
// A human Response modal mid-chain resets the watchdog, so a slow human is never cut off.
c.$=()=>({classList:{contains:()=>true}});for(let i=0;i<40;i++)queue.shift()();
assert.equal(c.finished,undefined,'watchdog ended the turn while a Response modal was open');
c.$=()=>null;c.aiAttackResolving=false;queue.shift()();queue.shift()();
assert.equal(nextCalled,true,'AI never continued after the attack resolved');
console.log('✓ AI waits for post-combat Responses before ending its activation');
