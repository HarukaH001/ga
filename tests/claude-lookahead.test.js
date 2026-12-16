// VS CLAUDE lookahead: next-activation hits for every unit and activations to each Objective.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js'),A=require(base+'ai.js'),src=fs.readFileSync(base+'game.js','utf8');
const state=E.setupGame(()=>.5,{fed:'white-devil',zeon:'zeon'});
for(const h of Object.values(state.board))if(h&&typeof h==='object')h.elevation=0;
state.garrisons=[];state.energy=[];state.upgrades=[];
const c={D,E,A,state,Infinity,Math,Map};vm.createContext(c);
for(const name of ['dashBonus','claudeNextHits','claudeLookahead']){const start=src.indexOf('  function '+name+'(');assert(start>=0,name);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);}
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
foe.nextAt=12;assert.match(c.claudeLookahead(me).nextActivations[0],/not again this phase/);
console.log('✓ Claude lookahead lists next-activation threats and Objective reach');
