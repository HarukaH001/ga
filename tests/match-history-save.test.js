// Regression: buildRecord is async (replay gzip). The finish detector used to forget
// `await`, so rec was a Promise, rec.mode/scenario/winner were undefined, the empty-shell
// guard returned early and no finished game was ever POSTed to /api/history.
const assert=require('assert'), fs=require('fs'), vm=require('vm'), path=require('path');
const D=require('../data.js');
const src=fs.readFileSync(path.resolve(__dirname,'../match-history.js'),'utf8');
const state={status:'playing',scenarioId:'sleeping-leviathan',winner:null,vp:{fed:0,zeon:0},training:false,units:[],factions:{fed:'fed',zeon:'zeon'},retiredTactics:{fed:[],zeon:[]},hands:{fed:[],zeon:[]},history:['start'],activationSerial:1,startedAt:Date.now()-1234};
const posts=[];
const fetchMock=async(url,opts={})=>{
  if(url==='/api/history'&&opts.method==='POST'){posts.push(JSON.parse(opts.body));return {ok:true,status:200,json:async()=>({id:'saved-1'})};}
  if(url==='/api/history')return {ok:true,status:200,json:async()=>[]};
  return {ok:true,status:200,json:async()=>({ok:true,stored:1})};
};
const intervals=[];
const el=()=>({dataset:{},classList:{add(){},remove(){},toggle(){}},style:{},appendChild(){},querySelector(){return null},querySelectorAll(){return []},remove(){},innerHTML:''});
const documentStub={
  head:{appendChild(){}},body:{appendChild(){},classList:{contains:()=>false}},
  createElement:el,querySelector(){return null},querySelectorAll(){return []},addEventListener(){}
};
const ctx={console,Math,Date,JSON,Promise,Uint8Array,TextEncoder,TextDecoder,Response,Blob,atob,btoa,setTimeout,clearTimeout,
  setInterval:(fn,ms)=>{intervals.push({fn,ms});return intervals.length;},clearInterval(){},
  fetch:fetchMock,document:documentStub,addEventListener(){},navigator:{},URL};
ctx.globalThis=ctx;ctx.window=ctx;
ctx.GA_DATA={...D,teams:{fed:{name:'E.F.S.F',short:'EFF'},zeon:{name:'ZEON',short:'ZEON'}},customTeams:{},tacticCardIds:()=>['tactic-a']};
ctx.GA_ENGINE={tacticCardIds:()=>['tactic-a']};
ctx.GA_BRIDGE={
  state:()=>state,
  matchInfo:()=>({mode:'ai',aiMode:'hard',humanTeam:'fed',aiTeam:'zeon',ccClock:false,ccEnforce:false}),
  claudeMatch:()=>false,
  replayLog:()=>[{n:1,body:'snapshot'}],
  gzipText:async t=>'z'+t,
  cmdDump:()=>({log:[{t:'move',unit:'u1',to:[1,2],label:'Advance'}],tape:[0.5,0.7]})
};
vm.createContext(ctx);
vm.runInContext(src,ctx);
(async()=>{
  await new Promise(r=>setTimeout(r,10));
  const main=intervals.find(x=>x.ms===700);
  assert(main,'the 700ms finish detector must be registered');
  await main.fn(); // observe playing
  Object.assign(state,{status:'finished',winner:'fed',vp:{fed:12,zeon:7},units:[{id:'u1',originalId:'hero-gundam',team:'fed',name:'Gundam',hp:5,maxHp:15,zone:'board'}],phaseHands:{1:{fed:['tactic-a'],zeon:[]},2:{fed:[],zeon:[]}},history:['start','end']});
  await main.fn();
  assert.equal(posts.length,1,'a finished game must be POSTed to /api/history');
  const rec=posts[0].record;
  assert(rec&&typeof rec==='object'&&typeof rec.then!=='function','record must be the awaited object, not a Promise');
  assert.equal(rec.mode,'ai');assert.equal(rec.aiMode,'hard');assert.equal(rec.winner,'fed');assert.equal(rec.scenario,'sleeping-leviathan');
  assert.deepEqual(rec.vp,{fed:12,zeon:7});assert(rec.sides.fed&&rec.sides.zeon,'both sides saved');
  assert.equal(rec.sides.fed.units[0],'hero-gundam');assert.deepEqual(rec.log,['start','end']);
  assert.equal(rec.commands.length,1,'command stream saved');assert.deepEqual(rec.rand,[0.5,0.7],'dice tape saved');
  assert(rec.replay&&rec.replay.startsWith('z'),'gzipped replay snapshots saved');assert(rec.phaseHands&&rec.phaseHands[1],'phase hands saved');
  await main.fn();
  assert.equal(posts.length,1,'the same finished game must not be saved twice');
  // Online: two people, even with the Challenger Cup clock on; it was saved as an AI game (claude vs claude) before 2026-12-24.
  documentStub.body.dataset={onlineSeat:'zeon'};ctx.GA_BRIDGE.matchInfo=()=>({mode:'hotseat',humanTeam:null,aiTeam:null,ccClock:true});
  state.status='playing';await main.fn();state.status='finished';await main.fn();
  const net=posts[1].record;assert.deepEqual([net.mode,net.sides.zeon.player,net.sides.fed.player],['online','human','friend']);
  // The 4/12 pool behind a 3/9 pick is saved with the game, so copying the team brings all of it.
  const pool={units:['a','b','c','d'],deck:['x','y']};ctx.GA_DATA.customTeams={'custom-pick-1':{name:'P',units:['a','b','c'],deck:['x'],pool}};state.factions={fed:'custom-pick-1',zeon:'zeon'};
  state.status='playing';await main.fn();state.status='finished';await main.fn();
  assert.deepEqual(posts[2].record.sides.fed.pool,pool);assert.equal(posts[2].record.sides.zeon.pool,undefined);
  console.log('✓ match history awaits buildRecord and saves every finished game once');
})().catch(e=>{console.error('✗ match history save\n'+e.stack);process.exit(1);});
