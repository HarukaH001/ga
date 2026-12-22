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
test("Vidar: Hunter's Edge into a collision (3 damage) is offered, and Epyon's Pull is offered per direction",()=>{
  open({fed:['gundam-vidar','aerial','unicorn-gundam'],zeon:['gundam-epyon','red-comet-zaku','pa-guntank'],active:'gundam-vidar',unit:{energy:2},place:{'gundam-vidar':[5,5],aerial:[5,7],'z:gundam-epyon':[5,4],'z:red-comet-zaku':[8,4]}});
  const hit=S.command(S.base(),'cmd:hunters-edge/5,3').leaves;assert.equal(hit.length,1);assert.equal(alive(hit[0].state,EPY).hp,12);
  assert(/hunters-edge\/(5,3|4,4)/.test(JSON.stringify(routes())),'the Push that ends in a collision is on the list');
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
console.log(`${n} AI route checks passed`);
