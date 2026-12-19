// VS CLAUDE next-activation plan (one plan + AI-chosen variability, no forecast branches)
// and one-answer multi-unit moves.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),src=fs.readFileSync(base+'game.js','utf8');
const state=E.setupGame(()=>.5,{fed:'white-devil',zeon:'zeon'});
for(const h of Object.values(state.board))if(h&&typeof h==='object')h.elevation=0;
state.garrisons=[];state.objectives=[];state.usedTactics=new Set();
const c={D,E,state,aiTeam:'fed',claudeForecastStreak:0,Object,JSON,Math,Set,
  claudeEnemyReach:()=>[],claudeBrief:()=>' | safe',claudeHexNote:(q,r)=>`${q},${r}`,dxTraits:u=>u.team==='fed'?['Earth Federation']:[]};
vm.createContext(c);
for(const name of ['claudeFreeMoveHexes','claudeSnap','claudeNextCheck']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
const put=(id,q,r)=>{const u=state.units.find(u=>u.id===id);assert(u,id);Object.assign(u,{q,r,zone:'board',hp:u.maxHp,statuses:{}});return u;};
const mine=state.units.filter(u=>u.team==='fed'),foes=state.units.filter(u=>u.team==='zeon');
for(const u of state.units)u.zone='reserve';
const me=put(mine[0].id,3,3),ally=put(mine[1].id,5,3),foe=put(foes[0].id,3,8);
// One answer covers every unit a "Each allied ... Moves 1" card moves.
const fm=c.claudeFreeMoveHexes([{id:'federation-advance',textEn:'Each allied Earth Federation unit Moves 1, ignoring Engagement and terrain penalties.'},{id:'x',textEn:'Deal 2 damage.'}],me);
const lines=Object.entries(fm['federation-advance']);
assert.equal(lines.length,2,'both allies listed');assert(!fm.x,'non-move card skipped');
const allyHexes=lines.find(([k])=>k.startsWith(ally.id))[1];assert(allyHexes[0].startsWith('stay'));assert(allyHexes.length>=4,'ally Move 1 hexes listed');
assert.match(lines.find(([k])=>k.startsWith(me.id))[0],/AFTER your Advance/);
// Next-plan check: hard triggers fire on structural changes; the AI's variability choice
// decides how much enemy drift it tolerates.
const snap=()=>c.claudeSnap();
const f={unit:me.id,move:[3,4],expect:[{id:foe.id,to:[3,6]}],variability:'strict',snap:snap()};
foe.q=3;foe.r=6;foe.nextAt+=2;
assert.equal(c.claudeNextCheck(me,f).ok,true,'expected enemy acted where guessed');
foe.r=7;assert.equal(c.claudeNextCheck(me,f).ok,true,'1 hex off is tolerated even strict');
foe.r=9;{const v=c.claudeNextCheck(me,f);assert.equal(v.ok,false);assert.match(v.why.join(),/hexes from your guess/,'strict asks on 2+ hex drift');}
{const g={...f,variability:'flex'};assert.equal(c.claudeNextCheck(me,g).ok,true,'flex ignores drift');}
foe.r=6;
me.hp-=2;assert.equal(c.claudeNextCheck(me,f).ok,true,'a plain wound is not a trigger: the dice paths priced it');me.hp+=2;
state.usedTactics.add('zeon:something');assert.match(c.claudeNextCheck(me,f).why.join(),/Tactics card/);state.usedTactics.clear();
assert.match(c.claudeNextCheck(ally,f).why.join(),/plan was for/);
c.claudeForecastStreak=3;assert.match(c.claudeNextCheck(me,f).why.join(),/review the plan/);c.claudeForecastStreak=0;
const foe2=put(foes[1].id,6,8,{nextAt:5});
assert.match(c.claudeNextCheck(me,f).why.join(),/deployed/,'a unit entering the board is a hard trigger');
state.hands={fed:[],zeon:[]};
const f2={unit:me.id,move:[3,4],expect:[{id:foe.id,to:[3,6]}],variability:'flex',snap:snap()};
foe2.q=7;foe2.nextAt=7;
assert.match(c.claudeNextCheck(me,f2).why.join(),/not in expect/,'an unlisted enemy acting is a hard trigger');
assert.equal(c.claudeNextCheck(me,{...f,move:[11,3]}).ok,false,'unreachable planned hex');
foe.zone='reserve';
assert.match(c.claudeNextCheck(me,f).why.join(),/defeated/);
console.log('✓ Claude next-activation plan and one-answer multi-unit moves');
