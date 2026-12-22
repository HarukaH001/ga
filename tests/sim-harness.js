// Loads the invisible copy of the game (ai-sim-host.js) in Node, and builds small boards for it.
const vm=require('vm'),fs=require('fs'),path=require('path'),root=path.resolve(__dirname,'..');
function load(){
  const ctx=vm.createContext({console,structuredClone,performance,TextEncoder,TextDecoder,URL,URLSearchParams,location:{search:'',hash:'',pathname:'/',origin:'http://x',hostname:'x',protocol:'http:',href:'http://x/'},navigator:{userAgent:'node',language:'th'},history:{replaceState(){}}});
  ctx.self=ctx;
  for(const f of ['ai-sim-host.js','data.js','engine.js','ai.js','custom-teams.js','card-text.js','game.js','ai-routes.js'])vm.runInContext(fs.readFileSync(path.join(root,f),'utf8'),ctx,{filename:f});
  ctx.GA_SIM_TIMERS.clear();
  return ctx;
}
const tag=v=>Object.prototype.toString.call(v),pack=(k,v)=>tag(v)==='[object Set]'?{__set:[...v]}:tag(v)==='[object Map]'?{__map:[...v]}:v;
// place: {"unit-id":[q,r,extra], "z:unit-id":[q,r]} (z: = the zeon seat). The fed unit `active` is acting.
function board(ctx,{fed,zeon,active,place,hand=[],map='azure-fang',unit={},activation={}}){
  const {GA_CUSTOM:C,GA_ENGINE:E,GA_DATA:D}=ctx,team=(units,name)=>({name,units,deck:C.autoDeck(units,()=>.5),icon:''});
  C.register([team(fed,'F'),team(zeon,'Z'),null,null,null]);D.map=D.maps[map];
  const matchFactions={fed:'custom-1',zeon:'custom-2'},s=E.setupGame(()=>.5,matchFactions);
  for(const u of s.units){const p=place[(u.team==='fed'?'':'z:')+(u.originalId||u.id)];if(p)Object.assign(u,{zone:'board',q:p[0],r:p[1]},p[2]);}
  const a=s.units.find(u=>(u.originalId||u.id)===active&&u.team==='fed');Object.assign(a,unit);s.activeUnitId=a.id;s.hands.fed=hand;
  s.activation={advanced:false,actionUsed:false,commandUsed:{},tacticUsed:{fed:false,zeon:false},timelineSpent:0,...activation};
  return JSON.stringify({v:1,state:s,scenario:map,match:{matchFactions},teams:Object.fromEntries(Object.values(matchFactions).map(f=>[f,{team:D.teams[f],deck:D.tacticDecks[f],custom:D.customTeams[f]}]))},pack);
}
module.exports={load,board};
