// The AI's route list is made by playing the real game code on an invisible copy (ai-sim-host.js, ai-routes.js).
const assert=require('assert'),{load,board}=require('./sim-harness'),ctx=load(),S=ctx.GA_BRIDGE.sim,E=S.E,A=S.A;
let n=0;const test=(name,f)=>{f();n++;console.log('✓ '+name);};
const open=o=>S.load(board(ctx,o),'fed'),routes=()=>S.routes({ms:60000}).routes,died=(leaves,id)=>leaves.reduce((p,l)=>p+(l.state.units.find(u=>u.id===id).zone==='board'?0:l.p),0);
const alive=(s,id)=>s.units.find(u=>u.id===id),VID='gundam-vidar-zeon-2',EPY='gundam-epyon-zeon-1';
const char=(vidar,extra={})=>open({fed:['red-comet-zaku','aerial','unicorn-gundam'],zeon:['gundam-epyon','gundam-vidar','pa-guntank'],active:'red-comet-zaku',hand:['crimson-execution'],unit:{energy:2},
  place:{'red-comet-zaku':[5,8],aerial:[5,10],'z:gundam-epyon':[5,4],'z:gundam-vidar':[7,6,vidar]},...extra});

test('A plain attack played out on every dice result agrees with the closed-form odds, and never touches the board it was given',()=>{
  const s=char({hp:6}),before=JSON.stringify(s),u=alive(s,s.activeUnitId),t=alive(s,VID),w=u.weapons.find(x=>x.id==='red-comet-bazooka');
  const r=S.command(s,`atk:${w.id}/${VID}`,{cover:.9999}),exact=S.at(s,()=>A.attackOutcomeStats(s,u,t,w,E)).killChance;
  assert(r.covered>.999);assert(Math.abs(died(r.leaves,VID)-exact)<.002,`${died(r.leaves,VID)} vs ${exact}`);assert.equal(JSON.stringify(s),before);
});
test('A command that cannot be played says why, and a missing choice lists the legal ones',()=>{
  const s=char({hp:6});
  assert.throws(()=>S.command(s,'mv:0,0'),e=>e.kind==='illegal'&&/not a legal choice/.test(e.message)&&/7,8/.test(e.message));
  assert.throws(()=>S.command(s,'mv'),e=>e.kind==='need'&&e.need.keys.includes('7,8'));
  assert.throws(()=>S.command(s,'atk:red-comet-heat-hawk/'+VID),e=>e.kind==='illegal');
  assert.throws(()=>S.command(s,'card:limiter-release'),e=>e.kind==='illegal');
});
test('Mystery Upgrades stay hidden: the copy forgets the types and plays all three',()=>{
  const s=char({hp:6});assert(s.upgrades.every(t=>t.type==='unknown'));
  const token=s.upgrades[0];Object.assign(alive(s,s.activeUnitId),{q:token.q,r:token.r});
  const at=[...E.reachable(s,alive(s,s.activeUnitId),2).keys()][0];Object.assign(token,{q:+at.split(',')[0],r:+at.split(',')[1]});
  const r=S.command(s,'mv:'+at);assert.equal(r.leaves.length,3);assert(r.leaves.every(l=>Math.abs(l.p-1/3)<.01));
});
test('Char: Checkmate + Crimson Execution (Dash, Char Kick, free Heat Hawk) + Bazooka with its free Dash is found from the cards alone',()=>{
  char({hp:12});const list=routes(),combo=list.find(r=>/cmd:checkmate/.test(r.cmds.join())&&/crimson-execution\/\d+,\d+\/gundam-vidar-zeon-2/.test(r.cmds.join())&&/^atk:red-comet-/.test(r.cmds.at(-1))&&r.cmds.at(-1).includes(VID));
  assert(combo,list.map(r=>r.cmds.join(' ; ')).join('\n'));
  assert(list.some(r=>r.picks?.some(p=>/Dash/.test(p.on)&&p.options.length>1)),'the free Dash after the Bazooka is offered');
});
test('Char far from Wing Zero: Advance + Crimson Execution + Bazooka is listed although a plain Bazooka also reaches it (online game 83-39)',()=>{
  open({fed:['red-comet-zaku','pa-gundam','gundam-vidar'],zeon:['wing-zero-ew','unicorn-gundam','dx-gundam'],map:'sleeping-leviathan',active:'red-comet-zaku',hand:['crimson-execution'],unit:{energy:1,hp:7},
    place:{'red-comet-zaku':[6,6],'pa-gundam':[5,5],'gundam-vidar':[10,7],'z:wing-zero-ew':[2,3],'z:unicorn-gundam':[7,3],'z:dx-gundam':[6,4]}});
  const l=routes(),r=l.find(r=>/card:crimson-execution\S+wing-zero-ew-zeon-1.* atk:red-comet-bazooka\/wing-zero/.test(r.cmds.join(' ')));
  assert(r&&+/wing-zero-ew-zeon-1 HP12\/VP9: dies (\d+)%/.exec(r.text)[1]>=80,r?.text||l.map(r=>r.cmds.join(' ; ')).join('\n'));
});
test('Barbatos at 2 HP: a Command that costs its last HP (Exertion, Damage 3) does not break the list (AI game 48-67)',()=>{
  for(const activation of [{},{actionUsed:true}]){
    open({fed:['barbatos-lupus-rex','aerial','hero-gundam'],zeon:['gundam-vidar','unicorn-gundam','dx-gundam'],map:'sleeping-leviathan',active:'barbatos-lupus-rex',hand:['annihilate'],unit:{energy:2,hp:2},activation,
      place:{'barbatos-lupus-rex':[2,2],aerial:[4,4],'hero-gundam':[1,5],'z:gundam-vidar':[5,4],'z:unicorn-gundam':[11,6]}});
    assert(routes().length);
  }
});
test("Vidar: Hunter's Edge into a collision (3 damage) is offered, and Epyon's Pull is offered per direction",()=>{
  open({fed:['gundam-vidar','aerial','unicorn-gundam'],zeon:['gundam-epyon','red-comet-zaku','pa-guntank'],active:'gundam-vidar',unit:{energy:2},place:{'gundam-vidar':[5,5],aerial:[5,7],'z:gundam-epyon':[5,4],'z:red-comet-zaku':[8,4]}});
  const hit=S.command(S.base(),'cmd:hunters-edge/5,3').leaves;assert.equal(hit.length,1);assert.equal(alive(hit[0].state,EPY).hp,12);
  assert(/hunters-edge\/(5,3|4,4)/.test(JSON.stringify(routes())),'the Push that ends in a collision is on the list');
  // People play it from 0 Energy (online game 83-39, +10 VP on the last tick): Energize pays for it in the same activation.
  open({fed:['gundam-vidar','aerial','unicorn-gundam'],zeon:['gundam-epyon','red-comet-zaku','pa-guntank'],active:'gundam-vidar',unit:{energy:0},place:{'gundam-vidar':[5,5],aerial:[5,7],'z:gundam-epyon':[5,4,{hp:3}],'z:red-comet-zaku':[8,4]}});
  const paid=routes().find(r=>/energize cmd:hunters-edge/.test(r.cmds.join(' ')));assert(paid&&/gundam-epyon-zeon-1 HP3\/VP\d+: dies 100%/.test(paid.text),paid?.text);
  // The usual turn, with or without Energy: hit, then the free Advance to leave.
  for(const energy of [0,1]){
    open({fed:['gundam-vidar','aerial','unicorn-gundam'],zeon:['gundam-epyon','red-comet-zaku','pa-guntank'],active:'gundam-vidar',unit:{energy},place:{'gundam-vidar':[5,5],aerial:[5,7],'z:gundam-epyon':[5,4],'z:red-comet-zaku':[8,4]}});
    const l=routes();assert(l.some(r=>/^energize cmd:hunters-edge\S+ mv:/.test(r.cmds.join(' '))&&/TL2 attack without a weapon/.test(r.text)),l.map(r=>r.cmds.join(' ; ')).join('\n'));}
  open({fed:['gundam-epyon','aerial','unicorn-gundam'],zeon:['red-comet-zaku','gundam-vidar','pa-guntank'],active:'gundam-epyon',unit:{energy:0},place:{'gundam-epyon':[7,8],aerial:[5,10],'unicorn-gundam':[6,9],'z:red-comet-zaku':[5,4],'z:gundam-vidar':[8,6,{hp:9}]}});
  const pulls=new Set(routes().flatMap(r=>/^atk:epyon-heat-rod\/gundam-vidar-zeon-2\/(.+)$/.exec(r.cmds.at(-1))?.[1]||[]));assert(pulls.size>=2,[...pulls].join());
});
test('Unicorn: Psycho-Frame Synchrony on Wing Zero comes as its own route, with the better odds',()=>{
  open({fed:['wing-zero-ew','aerial','unicorn-gundam'],zeon:['red-comet-zaku','gundam-vidar','pa-guntank'],active:'wing-zero-ew',unit:{energy:2},place:{'wing-zero-ew':[7,8],'unicorn-gundam':[7,9,{energy:2,upgrades:{shield:0,speed:0,strength:3}}],'z:red-comet-zaku':[5,4],'z:gundam-vidar':[8,5]}});
  const list=routes();assert(list.some(r=>/full-power/.test(r.cmds.join())&&/twin-buster-rifle\/r\d\+psycho-frame-synchrony/.test(r.cmds.at(-1))));
});
test('Standing still, short moves and attack-then-Advance are listed on purpose, each with a reason',()=>{
  char({hp:12});const list=routes();
  assert(list.some(r=>r.cmds.length===1&&r.cmds[0]==='energize'),'stand still');assert(list.some(r=>/safest hex/.test(r.text)));
  const stay=list.find(r=>r.cmds.length===1&&r.cmds[0].startsWith('atk:'));assert(stay,'attack without moving');
  const free=[...(stay.ifAlive||[]),...(stay.ifKilled||[]),...(stay.after||[])];assert(free.some(o=>o.do==='end')&&free.some(o=>o.do.startsWith('mv:')),'the unused Advance is offered after the attack');
  assert(list.every(r=>/^R\d+ \[.+\] /.test(r.text)));assert(list.length>=12&&list.length<=30,String(list.length));
});
const charBody=()=>board(ctx,{fed:['red-comet-zaku','aerial','unicorn-gundam'],zeon:['gundam-epyon','gundam-vidar','pa-guntank'],active:'red-comet-zaku',hand:['crimson-execution'],unit:{energy:2},place:{'red-comet-zaku':[5,8],aerial:[5,10],'z:gundam-epyon':[5,4],'z:gundam-vidar':[7,6,{hp:6}]}});
const check=(steps,then=[])=>S.check(charBody(),'fed',{do:steps,then}),ATK=`atk:red-comet-bazooka/${VID}`;
test("The AI's own command ids are played before they are used; an impossible one comes back with the legal choices",()=>{
  assert.match(check(['mv:0,0',ATK]).error,/"mv:0,0".*legal: /);assert.match(check(['mv']).error,/must also name/);assert.match(check([ATK,ATK]).error,/Primary Action/);
  assert.match(check([ATK,'pick:0,0']).error,/not offered/);assert.match(check(['atk:sword/x']).error,/no weapon "sword"/);
  assert.equal(check([ATK]).error,undefined);
});
// Game 2026-12-23 00:58-01:02: three units in a row shot 2 VP Garrisons; the list was mostly Garrison shots and never said what they cost or what the other lines build.
test('Garrison shots: at most two, with their Timeline price; lines that build the next activation say what they prepare',()=>{
  const body=JSON.parse(board(ctx,{fed:['unicorn-gundam','aerial','pa-gundam'],zeon:['gundam-vidar','red-comet-zaku','pa-gundam'],active:'unicorn-gundam',hand:['target-reacquisition'],map:'sleeping-leviathan',unit:{nextAt:9,upgrades:{shield:0,speed:0,strength:2}},
    place:{'unicorn-gundam':[12,3],aerial:[1,7,{nextAt:9,hp:4}],'z:gundam-vidar':[13,10,{nextAt:11}],'z:red-comet-zaku':[0,7,{nextAt:10}],'z:pa-gundam':[7,5,{nextAt:10}]}}));
  body.state.currentTick=9;for(const t of [body.teams['custom-1'],body.teams['custom-1'].custom,body.teams['custom-1'].team])if(t?.deck)t.deck[0]='target-reacquisition';body.state.garrisons.forEach(g=>{g.team=g.team==='fed'?'zeon':'fed';});S.load(JSON.stringify(body),'fed');
  const list=routes(),all=list.map(r=>r.text).join('\n'),shots=list.filter(r=>/^(mv:\S+ )?atk:\S*-g\d+$/.test(r.cmds.join(' ')));
  assert(shots.length&&shots.length<=2,all);assert(shots.every(r=>/\[only a Garrison\]/.test(r.text)&&!r.picks?.length),'named for what it is; no reroll once the roll destroyed it');
  assert(list.some(r=>/costs TL4, next activation tick 13 \| the enemy acts before that: .*@10.*gundam-vidar-zeon-\d@11/.test(r.text)),all);
  assert(list.some(r=>/wait within reach of obj-\d/.test(r.text)&&/energize$/.test(r.cmds.at(-1))),all);
  assert(list.every(r=>/prepares for the next activation/.test(r.text)),all);assert(/1 Energy pays for Psycho-Frame Synchrony/.test(all),all);
  assert(list.some(r=>/beam-magnum\/pa-gundam-zeon-3/.test(r.cmds.at(-1))&&/target-reacquisition/.test(JSON.stringify(r.picks||[]))),'the reroll is still offered against a unit');
});
test('Stakes for AUTO effort: a sure kill leads the other plans by far, a doomed unit shows its risk',()=>{
  const at=(vidar,me={})=>{open({fed:['unicorn-gundam','aerial','pa-gundam'],zeon:['gundam-vidar','red-comet-zaku','pa-gundam'],active:'unicorn-gundam',unit:{nextAt:3,...me},place:{'unicorn-gundam':[7,6],'z:gundam-vidar':vidar}});return S.routes({ms:60000}).stakes;};
  const kill=at([7,4,{hp:1,nextAt:12}]),doomed=at([7,4,{nextAt:4}],{hp:1});
  assert(kill.routes>3&&kill.lead>=5&&kill.die<.5,JSON.stringify(kill));assert(doomed.lead<99&&doomed.die>=.5,JSON.stringify(doomed));
});
test('A route id is read with or without the text of its line behind it',()=>{
  const src=require('fs').readFileSync(require('path').join(__dirname,'../game.js'),'utf8'),at=src.indexOf('  function aiReadAnswer('),read=new Function(src.slice(at,src.indexOf('\n  }\n',at)+5)+'return aiReadAnswer')();
  const list={routes:[{id:'R1',cmds:['energize']},{id:'R10',cmds:['mv:5,5','energize']}]};
  for(const id of ['R10','r10 [pick up a token] mv:5,5 ; energize','R10: go'])assert.deepEqual(read({route:id},list).do,['mv:5,5','energize']);
  assert.match(read({route:'R7'},list).error,/no route "R7"/);
});
test('A follow-up that cannot be played turns into a halt with the reason; good ones and unknown conditions are told apart',()=>{
  const r=check([ATK],[{if:'killed',do:['mv:7,8'],then:[]},{if:'hp<=2',do:['mv:0,0'],then:[]},{if:'when lucky',do:['end'],then:[]},{if:'else',do:['mv:6,8','halt'],then:[]}]);
  assert.equal(r.error,undefined);assert.deepEqual([...r.tree.then.map(b=>b.if)],['killed','hp<=2','else']);
  assert.deepEqual([...r.tree.then[0].do],['mv:7,8']);assert.match(r.tree.then[1].do[0],/^halt .*mv:0,0/);assert.match(r.dropped.join(),/not a condition/);
});
test('Conditions read the target, another unit, a Critical and picked up tokens',()=>{
  const before={me:5,a:8,b:4},s={units:[{id:'me',zone:'board',hp:5,upgrades:{speed:1}},{id:'a',zone:'board',hp:2},{id:'b',zone:'reserve',hp:9}],garrisons:[]},o=S.outcome(s,'me',{cmd:'atk:gun/a',before,crit:true,upgrades:{speed:0}}),is=c=>S.condition(c,o);
  assert.equal(o.on,'a');for(const c of ['alive','hp<=2','hp = 2','killed:b','hp:b<=0','crit && hp<3','got:speed','else'])assert(is(c),c);
  for(const c of ['killed','hp>=3','alive:b','got:shield','hp<=2 && killed','hp:nobody<=5'])assert(!is(c),c);
  assert.equal(S.outcome(s,'me',{cmd:'atk:aoe/r2',before}).on,'a','an AoE speaks about the piece it hurt most');
});
test('Game plan facts: who reaches what, and the pair that makes a kill (Wing Zero with Full Power + Unicorn with 2 Strength)',()=>{
  const fed=['wing-zero-ew','aerial','unicorn-gundam'],b=board(ctx,{fed,zeon:['red-comet-zaku','gundam-vidar','pa-guntank'],active:'wing-zero-ew',place:{},map:'sleeping-leviathan'}),r=S.gameplan(b,'fed',['breaking-blow','quick-block']);
  assert(r.goals.some(g=>/^obj-1 .*8,8: yours .*aerial-fed-2 1st \(Advance \+ Dash\).*enemy .*gundam-vidar-zeon-2 2nd/.test(g)),r.goals[0]);
  const plain=r.bursts.find(l=>/Twin Buster/.test(l)),pair=r.burstsWith2Strength.find(l=>/Twin Buster/.test(l));
  assert.match(pair,/full-power.*psycho-frame-synchrony/);const kill=l=>Math.max(...[...l.matchAll(/dies [<>]?(\d+)%/g)].map(m=>+m[1]));assert(kill(pair)>70&&kill(pair)>kill(plain)+20,`${plain}\n${pair}`);
});
test('Just deployed with nothing in reach: the list still offers the way toward a flag, not only standing on the Base',()=>{
  const b=JSON.parse(board(ctx,{fed:['dx-gundam','aerial','unicorn-gundam'],zeon:['red-comet-zaku','gundam-vidar','pa-guntank'],active:'dx-gundam',place:{},map:'azure-fang'}));
  const base=ctx.GA_ENGINE.teamBases('fed')[0],dx=b.state.units.find(u=>u.id===b.state.activeUnitId);Object.assign(dx,{zone:'board',q:base.q,r:base.r,hasDeployed:true});
  S.load(JSON.stringify(b),'fed');const list=routes();
  assert(list.some(r=>/toward obj-/.test(r.text)),list.map(r=>r.text.slice(0,90)).join('\n'));
  // A refused Dash names where it started and every hex the unit can really end on, with the Advance that gets there.
  const mv=list.find(r=>/^mv:/.test(r.cmds[0])).cmds[0],err=S.check(JSON.stringify(b),'fed',{do:[mv,'dash:99,99'],then:[]}).error;
  assert.match(err,new RegExp(`${mv.slice(3)} is where that step started.*stands at ${base.q},${base.r}; Advance can end on: .*only Advance \\+ Dash reaches: \\d+,\\d+ \\(mv:`),err);
});
test('A next-activation kill names what it pays (VP, and the flag it drops), so a set-up hit is not read as worth nothing',()=>{
  char({hp:6});assert(routes().some(r=>/can hit gundam-vidar-zeon-2 HP\d+ with [^;]*kill [<>]?\d+% \(\+7 VP\)/.test(r.text)));
});
console.log(`${n} AI route checks passed`);
