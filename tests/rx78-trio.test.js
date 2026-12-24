// The bot respects DX Gundam's Last Shooting: finishing a DX inside Range 4 costs the attacker a Strength 5 (Crit +5) shot back.
const assert=require('assert');
const {load}=require('./sim-harness');
const ctx=load(),{GA_CUSTOM:C,GA_ENGINE:E,GA_DATA:D,GA_AI:A}=ctx;
const deck=['return-fire','shield-recovery','federation-shield','saylas-encouragement','formative-strength','federation-fire','dx-federation-shield','formation-defense','last-shooting'];
const zeonDeck=u=>C.autoDeck(u,()=>.5);
function setup(attackerId){
  C.register([{name:'RX',units:['pa-gundam','hero-gundam','dx-gundam'],deck,icon:''},{name:'Z',units:[attackerId,'gundam-vidar','aerial'],deck:zeonDeck([attackerId,'gundam-vidar','aerial']),icon:''},null,null,null]);
  D.map=D.maps['azure-fang'];
  const s=E.setupGame(()=>.5,{fed:'custom-1',zeon:'custom-2'});
  const dx=s.units.find(u=>u.team==='fed'&&u.id.startsWith('dx-gundam')),atk=s.units.find(u=>u.team==='zeon'&&(u.originalId||u.id)===attackerId);
  Object.assign(dx,{zone:'board',q:6,r:6,hp:2});Object.assign(atk,{zone:'board',q:6,r:8,hp:6});
  return {s,dx,atk};
}
const scoreOn=(s,atk,dx)=>Math.max(...A.attacksFrom(s,atk,D,E).filter(c=>c.target?.id===dx.id).map(c=>c.score));
{
  const {s,dx,atk}=setup('wing-zero-ew');
  const open=scoreOn(s,atk,dx);
  s.usedTactics.add('fed:last-shooting');
  const spent=scoreOn(s,atk,dx);
  assert(Number.isFinite(open)&&spent>open+5,`a wounded attacker finishing DX in Range 4 is priced down while Last Shooting is live (${open} vs ${spent})`);
}
{
  const {s,dx,atk}=setup('unicorn-gundam');
  const open=scoreOn(s,atk,dx);
  s.usedTactics.add('fed:last-shooting');
  assert.equal(open,scoreOn(s,atk,dx),'Unicorn bans the Response, so no Last Shooting price');
}
console.log('rx78-trio: ok');
