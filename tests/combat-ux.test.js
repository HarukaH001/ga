const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const D=require('../data.js'),E=require('../engine.js');
const source=fs.readFileSync(path.join(__dirname,'../game.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../styles.css'),'utf8');
let count=0;
function test(name,run){run();count++;console.log('✓ '+name);}
function fixture(){
 const state=E.setupGame(()=>.52,{fed:'white-devil',zeon:'rival'});
 const a=state.units.find(u=>u.id==='wing-zero-ew'),d=state.units.find(u=>u.team==='zeon');
 Object.assign(a,{zone:'board',q:3,r:3});Object.assign(d,{zone:'board',q:3,r:4});
 state.garrisons=[];state.activeUnitId=a.id;state.activation={advanced:false,actionUsed:false,tacticUsed:{fed:false,zeon:false},commandUsed:{},timelineSpent:0};
 for(const h of Object.values(state.board)){h.elevation=0;h.terrain='plain';}
 const menu={innerHTML:'',classList:{toggle(){}},querySelectorAll:()=>[],querySelector:()=>null};
 const c={D,E,state,mode:null,menuOpen:true,menuView:'main',movementDraft:null,advanceUndo:null,GA_I18N:{language:'en'},$ :()=>menu,
  isAiTeam:()=>false,modeUnit:()=>c.mode?.unitId?state.units.find(u=>u.id===c.mode.unitId):a,activeUnit:()=>a,renderAll(){},renderCommandStatus(){},positionCommandMenu(){},addLog(){},focusCameraOnUnit(){},attackResolutionBusy:()=>false,assetPath:x=>x,uniCanPlanBlitz:()=>false,commandEnergyLabel:()=>'',canUseCommandAbilityFromMenu:()=>true,attackPrepCommandExpired:()=>false,hasOwnGarrisonInRange:()=>false,dashBonus:()=>0,isUsed:()=>false,
  twinBusterDirectionAnchor:(a,i)=>({q:2+i,r:2}),twinBusterTargets:()=>[d],twinBusterPreview:()=>({visible:[d],blocked:[]}),resolveTwinBusterAttack:()=>assert.fail('preview must not fire')};
 vm.createContext(c);c.load=(...names)=>{for(const name of names){const a=source.indexOf('  function '+name+'('),b=source.indexOf('\n  function ',a+1);assert(a>=0,name);vm.runInContext(source.slice(a,b),c);}};
 c.load('onBase','unitMapEffects','responseStatusHtml','canUndoAdvance','cancelMovementDraft','renderActions','beginTwinBusterAttack','previewTwinBusterDirection');return {c,state,a,d,menu};
}
test('Twin Buster direction selection exposes Back before direction buttons and returns to weapons',()=>{
 const {c,a,menu,state}=fixture();const w=a.weapons.find(w=>/Twin Buster/i.test(w.name));assert(c.beginTwinBusterAttack(a,w));assert.equal(c.mode.returnMenu,'weapons');c.renderActions();assert(menu.innerHTML.indexOf('id="cancel-mode"')<menu.innerHTML.indexOf('data-aoe-rotation'));assert.match(menu.innerHTML,/command-nav/);assert.equal(state.activation.actionUsed,false);
});
test('Twin Buster preview Back restores original direction mode without firing',()=>{
 const {c,a,state}=fixture();const w=a.weapons.find(w=>/Twin Buster/i.test(w.name));c.beginTwinBusterAttack(a,w);const original=c.mode;assert(c.previewTwinBusterDirection(0));assert.equal(c.mode.type,'aoe-confirm');c.mode.onCancel();assert.equal(c.mode,original);assert.equal(state.activation.actionUsed,false);
});
test('Mandatory follow-up direction cannot be cancelled',()=>{const {c,a,menu}=fixture();const w=a.weapons.find(w=>/Twin Buster/i.test(w.name));c.beginTwinBusterAttack(a,w,{required:true});c.renderActions();assert(!menu.innerHTML.includes('id="cancel-mode"'));});
test('Placed Advance draft has Undo before Move; cancel restores the original hex and flags',()=>{
 const {c,state,a,menu}=fixture();const origin={q:3,r:3,zone:'board'},old=a.energy;Object.assign(a,{q:4,r:3});state.activation.advanced=true;c.movementDraft={unitId:a.id,movementType:'advance',label:'Advance',placed:true,origin,activationBefore:{advanced:false,actionUsed:false,timelineSpent:0}};c.renderActions();assert(menu.innerHTML.indexOf('data-menu-action="cancel-advance"')<menu.innerHTML.indexOf('data-menu-action="advance"'));assert(c.cancelMovementDraft());assert.equal(a.q,3);assert.equal(a.r,3);assert.equal(a.energy,old);assert.equal(state.activation.advanced,false);assert.equal(c.movementDraft,null);
});
test('Committed undo remains blocked while resolving combat, and no draft bypasses it',()=>{const {c,a}=fixture();c.advanceUndo={unitId:a.id};assert(c.canUndoAdvance(a));c.attackResolutionBusy=()=>true;assert(!c.canUndoAdvance(a));c.attackResolutionBusy=()=>false;c.movementDraft={unitId:a.id};assert(!c.canUndoAdvance(a));});
test('Response inspection shows attacker before pending attack exists, counts active/face-down shields and zero upgrades',()=>{
 const {c,state,a,d}=fixture();a.upgrades={shield:2,speed:1,strength:0};a.inactiveShields=1;a.energy=3;a.statuses.slow=true;const before=JSON.stringify(state);const html=c.responseStatusHtml({attacker:a,defenders:[d]},null,d.team);assert.match(html,/ATTACKER/);assert.match(html,/DEFENDER/);assert.match(html,/Shield ×1/);assert.match(html,/Shield \(face down\) ×1/);assert.match(html,/Speed ×1/);assert.match(html,/NO UPGRADES/);assert.match(html,/Slow/);assert.equal(JSON.stringify(state),before);assert(!html.includes('data-menu-action'));assert(!html.includes('<button'));
});
test('Response status has Thai labels and excludes reserve units',()=>{const {c,state,a,d}=fixture();c.GA_I18N.language='th';const html=c.responseStatusHtml({attacker:a,defenders:[d]},null,d.team);assert.match(html,/ผู้โจมตี/);assert.match(html,/ไม่มีอัปเกรด/);assert(!html.includes(state.units.find(u=>u.zone==='reserve').name));});
test('Engagement is symmetric for adjacent enemy Units at the same level, not at unequal levels',()=>{const {state,a,d}=fixture();assert(E.engagedEnemies(state,a).includes(d));assert(E.engagedEnemies(state,d).includes(a));assert.equal(E.movementBudget(state,a,3),2);state.board[E.key(d.q,d.r)].elevation=1;assert.equal(E.engagedTargets(state,a).length,0);assert.equal(E.engagedTargets(state,d).length,0);assert.equal(E.movementBudget(state,a,3),3);});
test('Engagement refreshes on move and Garrison remains an engaging target; reserve does not engage',()=>{const {state,a,d}=fixture();d.q=6;d.r=6;assert.equal(E.engagedTargets(state,a).length,0);const g={id:'g',team:d.team,q:3,r:4};state.garrisons.push(g);assert(E.engagedGarrisons(state,a).includes(g));state.garrisons=[];d.q=3;d.r=4;d.zone='reserve';assert.equal(E.engagedTargets(state,a).length,0);});
test('Persistent engagement marker is emitted in final overlay and navigation stays sticky',()=>{assert.match(source,/data-engaged-unit=/);assert.match(source,/engaged-overlay-layer/);assert.match(css,/\.command-dock \.command-nav\s*\{ position:sticky/);});
console.log(`${count} combat UX checks passed`);
