// Timed drills: a recorded board is started and judged by the game's own rules, and the dashboard numbers add up.
const assert=require('assert'),fs=require('fs'),vm=require('vm'),path=require('path'),{load,board}=require('./sim-harness'),ctx=load(),S=ctx.GA_BRIDGE.sim;
let n=0;const test=(name,f)=>{f();n++;console.log('✓ '+name);};
const body=()=>{const b=JSON.parse(board(ctx,{fed:['unicorn-gundam','aerial','hero-gundam'],zeon:['pa-gundam','gundam-vidar','dx-gundam'],map:'sleeping-leviathan',active:'unicorn-gundam',place:{'unicorn-gundam':[7,8],aerial:[5,10],'z:pa-gundam':[11,6,{hp:6}],'z:gundam-vidar':[3,3]}}));
  const u=b.state.units.find(x=>x.id===b.state.activeUnitId);b.state.activeUnitId=null;b.state.currentTick=u.nextAt=5;b.state.units.forEach(x=>{if(x!==u)x.nextAt=6;});return JSON.stringify(b);};
const started=S.start(body(),'fed'),foe=JSON.parse(started).state.units.find(u=>u.originalId==='pa-gundam'||u.id.startsWith('pa-gundam'));
test('A saved board starts the right activation, and only for the side it belongs to',()=>{
  assert.match(JSON.parse(started).state.activeUnitId,/^unicorn-gundam/);
  assert.throws(()=>S.start(body(),'zeon'),/not this side/);
});
test('A plan is played out in the order given; a step that cannot be played is named',()=>{
  const x=S.answer(started,'fed',[{do:'atk',weapon:'beam-magnum',q:foe.q,r:foe.r},{do:'mv',q:8,r:8}]);
  assert.equal(String(x.end),'8,8');assert.equal(x.hits[0].id,foe.id);assert(x.hits[0].dies>.3&&x.hits[0].avg>5);assert.equal(x.tl,4);
  assert.equal(S.answer(started,'fed',[{do:'mv',q:8,r:8},{do:'mv',q:0,r:0}]).error,1);
  assert.equal(S.answer(started,'fed',[{do:'atk',weapon:'beam-magnum',q:0,r:0}]).error,0);
});
test('The other plans are legal and differ in target or end hex',()=>{
  const l=S.drill(started,'fed');assert(l.length>1&&l.length<=4);assert.equal(new Set(l.map(x=>x.hits.map(h=>h.id)+'|'+x.end)).size,l.length);
});
const el=()=>({dataset:{},classList:{add(){},remove(){},contains:()=>false}}),P={console,document:{head:{appendChild(){}},body:el(),createElement:el,querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}},MutationObserver:class{observe(){}}};
P.globalThis=P;vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../practice.js'),'utf8'),P);
const T=P.GA_PRACTICE._test,turn=(i,p,r,ms,changed=[])=>({i,p,r,ms,unit:'<b>U',changed});
const game={id:'g1',saved:'2026-12-27 10:00:00',mode:'ai',scenarioName:'S',winner:'zeon',vp:{fed:1,zeon:2},sides:{fed:{player:'bot'},zeon:{player:'human'}},turns:{fed:{ms:5,p1:5,turns:[]},zeon:{ms:200000,p1:20000,turns:[turn(1,1,1,300000),turn(4,1,5,20000),turn(9,2,3,90000,['hit','flag'])]}}};
test('The dashboard reads the side the player had and escapes names',()=>{
  const g=T.mineOf(game);assert.equal(g.side,'zeon');assert.equal(T.mineOf({...game,mode:'hotseat'}),null);
  const html=T.dashboardHtml([g],[{ok:true,ms:12000},{ok:false,ms:30000}]);
  assert(html.includes('3:20')&&html.includes('ตอบทัน 50%')&&html.includes('โดนยิง + ธงเปลี่ยนมือ')&&!html.includes('<b>U'));
  assert(T.dashboardHtml([],[]).includes('ยังไม่มีเกม'));
});
test('Drills come from slow or changed turns, not the first deployment, and not the ones just done',()=>{
  const g=T.mineOf(game);
  assert.deepEqual([...T.pool([g])].map(t=>t.i),[9]);
  assert.deepEqual([...T.pool([g],[{id:'g1',i:9}])].map(t=>t.i),[4,9]);
  assert.equal(T.draw(T.pool([g]),()=>.999).i,9);
});
console.log(n+' tests passed');
