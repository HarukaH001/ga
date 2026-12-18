// VS CLAUDE forecast (play the guessed next activation without a prompt) and one-answer multi-unit moves.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),src=fs.readFileSync(base+'game.js','utf8');
const state=E.setupGame(()=>.5,{fed:'white-devil',zeon:'zeon'});
for(const h of Object.values(state.board))if(h&&typeof h==='object')h.elevation=0;
state.garrisons=[];state.objectives=[];state.usedTactics=new Set();
const c={D,E,state,aiTeam:'fed',claudeForecastStreak:0,Object,JSON,Math,Set,
  claudeEnemyReach:()=>[],claudeHexStakes:()=>' | safe',claudeHexNote:(q,r)=>`${q},${r}`,dxTraits:u=>u.team==='fed'?['Earth Federation']:[]};
vm.createContext(c);
for(const name of ['claudeFreeMoveHexes','claudeSnap','claudeForecastCheck']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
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
// Forecast tiers.
const snap=()=>c.claudeSnap();
const f={unit:me.id,move:[3,4],expect:{[foe.id]:{to:[3,6],hits:null}},snap:snap()};
foe.q=3;foe.r=6;foe.nextAt+=2;
assert.equal(c.claudeForecastCheck(me,f).tier,'exact');
foe.r=7;assert.equal(c.claudeForecastCheck(me,f).tier,'close','1 hex off');
foe.r=5;const adj=c.claudeForecastCheck(me,f);assert.equal(adj.tier,'off','now next to the planned hex');
foe.q=5;foe.r=8;assert.equal(c.claudeForecastCheck(me,f).tier,'off','2+ hexes off');
foe.q=3;foe.r=6;
me.hp-=2;const hit=c.claudeForecastCheck(me,f);assert.equal(hit.tier,'off');assert.match(hit.why.join(),/hit/);me.hp+=2;
state.usedTactics.add('zeon:something');assert.match(c.claudeForecastCheck(me,f).why.join(),/Tactics card/);state.usedTactics.clear();
assert.match(c.claudeForecastCheck(ally,f).why.join(),/forecast was for/);
c.claudeForecastStreak=2;assert.equal(c.claudeForecastCheck(me,f).tier,'off','streak cap');c.claudeForecastStreak=0;
const g={...f,expect:{}};assert.match(c.claudeForecastCheck(me,g).why.join(),/not in the forecast/);
assert.equal(c.claudeForecastCheck(me,{...f,move:[11,3]}).tier,'off','unreachable planned hex');
console.log('✓ Claude forecast tiers and one-answer multi-unit moves');
