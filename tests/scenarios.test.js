// DX01 Operation Lockdown / Operation Gravedigger and OP01 Shattered Vortex: board data and their engine rules.
const assert=require('assert'),base=require('path').resolve(__dirname,'..')+'/';
const D=require(base+'data.js'),E=require(base+'engine.js');
const use=id=>{D.map=D.maps[id];return E.setupGame(()=>.5,{fed:'fed',zeon:'zeon'});};
const counts={"operation-lockdown":{g:7,o:4,u:9,e:2,b:1,i:9},"operation-gravedigger":{g:7,o:3,u:8,e:2,b:1,i:6},"shattered-vortex":{g:7,o:5,u:10,e:2,b:2,i:0}};
for(const [id,c] of Object.entries(counts)){
  const m=D.maps[id],f=m.featureCoordinates,s=use(id);
  for(const t of ['fed','zeon']){assert.equal(f.garrisons[t].length,c.g,`${id} ${t} garrisons`);assert.equal(f.bases.filter(b=>b.team===t).length,c.b,`${id} ${t} bases`);}
  assert.equal(f.objectives.length,c.o);assert.equal(f.upgrades.length,c.u);assert.equal(f.energy.length,c.e);assert.equal((m.impassable||[]).length,c.i);
  assert.equal(s.upgrades.length,c.u,`${id}: every Upgrade hex gets a token`);
  const cells=[...f.bases.map(b=>[b.q,b.r]),...f.garrisons.fed,...f.garrisons.zeon,...f.objectives,...f.upgrades,...f.energy,...(f.interactionPoints||[])];
  const keys=cells.map(([q,r])=>E.key(q,r));
  assert.equal(new Set(keys).size,keys.length,`${id}: two tokens share a hex`);
  for(const [q,r] of cells){assert.ok(E.inBounds(q,r),`${id}: ${q},${r} off the board`);assert.ok(!E.impassableAt(s,q,r),`${id}: token on Impassable ${q},${r}`);}
}
// Impassable: no ending there, no walking through without Hover.
let s=use('operation-lockdown');
let u=s.units.find(x=>x.team==='fed');u.zone='board';u.q=6;u.r=7;
assert.ok(E.impassableAt(s,5,6)&&E.impassableAt(s,6,8));
let reach=E.reachable(s,u,3);
assert.ok(!reach.has(E.key(5,6))&&!reach.has(E.key(6,8)),'cannot end on Impassable');
u.hover=true;reach=E.reachable(s,u,3);assert.ok(!reach.has(E.key(5,6)),'Hover still cannot end on Impassable');
assert.ok(!E.unitLandingHex(s,5,6));
// Minovsky: -2 for a non-adjacent attack with either end inside; not cumulative.
s=use('operation-gravedigger');
const [a,b]=[s.units.find(x=>x.team==='fed'),s.units.find(x=>x.team==='zeon')];
Object.assign(a,{zone:'board',q:7,r:7});Object.assign(b,{zone:'board',q:7,r:10});
assert.equal(E.terrainAt(s,7,7),'minovsky');assert.equal(E.terrainAt(s,7,10),'ground');
assert.equal(E.attackAccuracy(s,a,b),-2);b.q=7;b.r=5;assert.equal(E.attackAccuracy(s,a,b),-2,'both inside: still -2');
b.q=7;b.r=8;assert.equal(E.attackAccuracy(s,a,b),0,'adjacent: no penalty');
// Interaction Point: ending a move there gives 2 Fusion Charges and removes it.
a.q=3;a.r=2;E.pickupAt(s,a);assert.equal(a.fusionCharges,2);assert.equal(s.interactionPoints.length,1);
// Shattered Vortex: contesting an enemy Objective flips it; two Bases to deploy from.
s=use('shattered-vortex');
u=s.units.find(x=>x.team==='fed');Object.assign(u,{zone:'board',q:2,r:5});s.objectives.find(o=>o.number===2).owner='zeon';
const res=E.contestObjectives(s,u).find(r=>r.objective.number===2);
assert.equal(res.action,'captured');assert.equal(res.objective.owner,'fed');
assert.equal(E.teamBases('zeon').length,2);
const z=s.units.find(x=>x.team==='zeon');E.beginDeploy(s,z,E.teamBases('zeon')[1]);assert.deepEqual([z.q,z.r],[14,0]);
D.map=D.maps['sleeping-leviathan'];
console.log('✓ 3 new scenarios: token counts, Impassable, Minovsky, Interaction Points, Vortex contest flip and two Bases');
