// Bug report 2026-12-18 "no card draw at new phase": the draw is idempotent per Phase and the hand UI rebuilds when it differs from state.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const D=require('../data.js'),E=require('../engine.js');
const source=fs.readFileSync(path.join(__dirname,'../game.js'),'utf8');
const state=E.setupGame(()=>.52,{fed:'white-devil',zeon:'rival'});
const kids=[];const hand={_gaNodes:null,set innerHTML(h){kids.length=0;for(const m of h.matchAll(/data-card="([^"]+)"/g))kids.push({dataset:{card:m[1]}});},get childNodes(){return kids;},querySelectorAll:()=>kids};
const zones={innerHTML:''};
const c={D,E,state,online:null,matchMode:'hotseat',humanTeam:null,$:s=>s==='#tactic-hand'?hand:s==='#zone-piles'?zones:{textContent:''},activeUnit:()=>state.units[0],teamName:t=>t,teamMeta:()=>({short:'x'}),factionForSide:t=>state.factions[t],
 getTactic:id=>D.tactics.find(t=>t.id===id)||{id,name:id,card:''},isUsed:()=>false,isAiTeam:()=>false,tacticPlayIssue:()=>'',addLog(){},morph(){/* simulate a stale patch: do nothing */},GA_I18N:null};
vm.createContext(c);
for(const name of ['dealPendingPhaseTwoTactics','renderHand']){const a=source.indexOf('  function '+name+'('),b=source.indexOf('\n  function ',a+1);assert(a>=0,name);vm.runInContext(source.slice(a,b),c);}
state.phase=2;
assert.deepEqual({...c.dealPendingPhaseTwoTactics()},{fed:3,zeon:3});
assert.deepEqual({...c.dealPendingPhaseTwoTactics()},{fed:0,zeon:0},'second call draws nothing');
assert.equal(state.hands.fed.length,6);
c.renderHand();
assert.deepEqual(kids.map(k=>k.dataset.card),state.hands[state.units[0].team],'stale hand DOM is rebuilt from state');
state.retiredTactics.zeon.push('x');c.renderHand();
assert.match(zones.innerHTML,/zeon<\/b> HAND 6 · <button type="button" data-discard="zeon">DISCARD 1/,'both hand counts and discard piles show');
console.log('✓ phase draw is idempotent and the hand UI self-heals');
