// AI prompts read every real unit from its printed English card (card-text.js), so no ability or Critical is left out.
const assert=require('node:assert/strict'),C=require('../custom-teams');require('../card-text');
const T=globalThis.GA_CARD_TEXT,n=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[’']/g,"'").toLowerCase();
for(const u of C.units.filter(u=>!C.isDemo(u))){
  const t=T[u.id];assert(t,`printed text for ${u.id}`);
  for(const w of u.weapons||[])assert(n(t).includes(n(w.name).slice(0,8)),`${u.id}: weapon ${w.name}`);
  for(const k of ['command','command2','response','response2','response3','ongoing','ongoing2'])if(u[k])assert(n(t).includes(n(u[k].name).slice(0,6)),`${u.id}: ${k} ${u[k].name}`);
}
assert.match(T['unicorn-gundam'],/Psycho-Frame Synchrony/);assert.match(T['pa-guntank'],/Coordinated Payload/);assert.match(T['wing-zero-ew'],/Hover/);
console.log('✓ card text covers every real unit');
