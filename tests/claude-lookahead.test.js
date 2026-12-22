// VS CLAUDE lookahead: next-activation hits for every unit and activations to each Objective.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),A=require(base+'ai.js'),src=fs.readFileSync(base+'game.js','utf8');
const state=E.setupGame(()=>.5,{fed:'white-devil',zeon:'zeon'});
for(const h of Object.values(state.board))if(h&&typeof h==='object')h.elevation=0;
state.garrisons=[];state.energy=[];state.upgrades=[];
const c={D,E,A,state,Infinity,Math,Map,isAiTeam:t=>t==='fed',deckList:()=>[],isUsed:()=>false,getTactic:id=>({name:id})};vm.createContext(c);
for(const name of ['dashBonus','weaponRange','claudeReachAttacks','claudeNextHits','claudeLookahead','claudeEnemyReach','claudeHexStakes','claudeResponseStakes']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
const put=(id,q,r)=>{const u=state.units.find(u=>u.id===id);assert(u,id);Object.assign(u,{q,r,zone:'board',hp:u.maxHp});return u;};
const me=put('hero-gundam',3,3),foe=put('zaku-enforcer',3,6);foe.nextAt=4;me.nextAt=2;
state.objectives=[{id:'obj-1',q:3,r:4,owner:null,carrierId:null,vp:5},{id:'obj-2',q:3,r:12,owner:'zeon',carrierId:null,vp:8}];
const at={q:foe.q,r:foe.r},view=c.claudeLookahead(me);
assert.deepEqual({q:foe.q,r:foe.r},at,'enemy position restored');
assert.match(view.now,/tick 1; Phase 1 ends after tick 10/);
const enemy=view.nextActivations.find(l=>l.startsWith('enemy'));
assert.match(enemy,/acts tick 4: can then hit Gundam \[Hero/,'enemy threat on our unit is listed');
assert(!view.nextActivations.some(l=>l.includes('your Hero')),'active unit is not listed');
assert.match(view.objectives[0],/obj-1 \(5 VP\).*held by nobody: your .*already there/,'adjacent counts on Sleeping Leviathan');
assert.match(view.objectives[1],/held by enemy/);
assert.match(view.ifNothingChanges,/give you 0 VP and the enemy 8 VP at Phase end: 0-8$/);
foe.nextAt=12;assert.match(c.claudeLookahead(me).nextActivations[0],/not again this phase/);
foe.nextAt=4;
// Hex stakes: the enemy's best hit on us at a hex, and the flags it contests.
const reach=c.claudeEnemyReach(me),near=c.claudeHexStakes(me,3,5,reach),far=c.claudeHexStakes(me,3,0,reach);
assert.deepEqual({q:me.q,r:me.r,fq:foe.q,fr:foe.r},{q:3,r:3,fq:3,fr:6},'positions restored');
assert.match(near,/contests obj-1 \(5 VP, open\)/,'adjacent hex contests the flag');
assert.match(near,/danger \(your HP \d+\): Zaku.*acts tick 4.*~\d+\.\d dmg, kill \d+%/,'enemy hit on that hex is priced');
assert.match(far,/safe: no enemy can attack or push you here/,'out of reach is safe');
assert(!/contests/.test(far));
assert.match(c.claudeHexStakes(me,3,5,reach),/engages Zaku/,'adjacent same elevation engages');assert(!/engages/.test(far));
assert.match(c.claudeLookahead(me).nextActivations[0],/moves \d+ \(\+\d+ Dash\)/,'enemy reach listed');
// Response timing: HP after the hit, follow-up threats at that HP, Unicorn ban, defender untouched.
const hp=me.hp,rs=c.claudeResponseStakes(me,3);
assert.equal(rs.hpLeft,hp-3);assert.equal(me.hp,hp,'defender HP restored');
assert.match(rs.threatsHere,/Zaku.*kill \d+%/,'follow-up attacker listed');assert.equal(rs.enemiesThatBanYourResponses,'none');
assert.equal(c.claudeResponseStakes(me,hp).hpLeft,0,'lethal hit flagged');assert.equal(c.claudeResponseStakes(foe,1),undefined,'only the AI side');
foe.originalId='unicorn-gundam';assert.match(c.claudeResponseStakes(me,3).enemiesThatBanYourResponses[0],/no Response card/,'Newtype Destroyer flagged');delete foe.originalId;
// Mark's game 2026-12-18: free Command move, push + collision, repeat on Crit and open-deck boosts count as danger.
{const v=state.units.find(u=>u.team==='zeon'&&u.zone!=='board')||foe;
 Object.assign(foe,{command:{name:"Hunter's Edge",energy:1,textEn:'Push 2 an adjacent enemy and deal [Damage 1] to it.'},command2:{name:'Alaya',energy:0,textEn:'If you control 2 or more Objectives, Move 2 and this unit gains [Strength +1] this activation.'},energy:1});
 const plain=c.claudeEnemyReach(me)[0];assert.equal(plain.freeMove,2);assert.equal(plain.freeStrength,1);assert(plain.push,'push Command found');
 c.deckList=()=>['limiter-release'];state.hands=state.hands||{};const hand=state.hands.zeon;state.hands.zeon=['x'];
 const r2=c.claudeEnemyReach(me);assert.equal(r2[0].boost.str,3);
 const hp0=me.hp;me.hp=2;const st=c.claudeHexStakes(me,3,5,r2);me.hp=hp0;
 assert.match(st,/free Move 2 \(\+1 Strength\)/);assert.match(st,/limiter-release \(\+3 Strength, not played yet\)/);assert.match(st,/Push you.*LETHAL/);
 assert.deepEqual({q:foe.q,r:foe.r,ts:foe.tempStrength||0},{q:3,r:6,ts:0},'enemy restored');assert(foe.weapons.every(w=>!w.tacticStrengthBonus),'weapons restored');
 state.hands.zeon=hand;c.deckList=()=>[];delete foe.command;delete foe.command2;foe.energy=0;void v;}
// Game 2026-12-18 21:16: an AoE prices each target at its own full damage, flags clumped allies, and Full Power (no Move) counts.
{const mate=state.units.find(u=>u.team===me.team&&u!==me);Object.assign(mate,{q:4,r:3,zone:'board'});
 Object.assign(foe,{command:{name:'Full Power',energy:1,textEn:'This unit gains [Strength +3] this activation.'},energy:1});
 const fr=c.claudeEnemyReach(me);assert.equal(fr[0].freeStrength,3);assert.equal(fr[0].strengthName,'Full Power');
 const realA=c.A;c.A={attacksFrom:()=>[{weapon:{name:'Twin Buster Rifle'},target:mate,aoeTargets:[mate.id,me.id],expectedDamage:20,killChance:.9,perTarget:{[mate.id]:{dmg:10,kill:.9},[me.id]:{dmg:10,kill:.5}}}]};
 const st=c.claudeHexStakes(me,3,5,fr);c.A=realA;mate.zone='reserve';delete foe.command;foe.energy=0;
 assert.match(st,/Twin Buster Rifle ~10\.0 dmg, kill 50%/,'full per-target damage and kill');assert.match(st,/with Full Power \(\+3 Strength\)/);assert.match(st,/also hits your .* for full damage/);}
// Game 2026-12-19 04:18: a Pull from range 2 drops the AI's carried crate, even at kill 0%.
{const sid=state.scenarioId;state.scenarioId='azure-fang';const crate={id:'obj-2',q:me.q,r:me.r,owner:me.team,carrierId:me.id,vp:5};state.objectives.push(crate);
 const realA=c.A,rod={name:'Heat Rod',preAttack:'pull1'};c.A={attacksFrom:()=>[{weapon:rod,target:me,expectedDamage:2,killChance:0}]};
 const st=c.claudeHexStakes(me,3,4,c.claudeEnemyReach(me));
 c.A={attacksFrom:()=>[{weapon:{name:'Beam Sword'},target:me,expectedDamage:2,killChance:0}]};const plain=c.claudeHexStakes(me,3,4,c.claudeEnemyReach(me));
 c.A=realA;state.objectives.pop();state.scenarioId=sid;
 assert.match(st,/Heat Rod Pull makes you DROP your carried crate \(-5 VP/,'pull on a carrier flagged');assert(!/DROP/.test(plain),'no pull, no drop note');}
console.log('✓ Claude lookahead lists next-activation threats, Objective reach and hex danger');
