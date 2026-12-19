// Squad answers from weaker models: whole catalog lines or card names map back to ids.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync(require('path').resolve(__dirname,'..','claude-ai.js'),'utf8');
const start=src.indexOf('  function fixIds(');assert(start>=0);
const units=[{id:'pa-gundam',name:'Gundam'}],tactics=[{id:'neutralize',name:'Neutralize'}];
const c={C:()=>({U:new Map(units.map(u=>[u.id,u])),T:new Map(tactics.map(t=>[t.id,t])),units,tactics}),String,Array};vm.createContext(c);
vm.runInContext(src.slice(start,src.indexOf('\n  globalThis.GA_CLAUDE_FIX_IDS',start))+';this.fixIds=fixIds;',c);
assert.deepEqual(c.fixIds({name:'x',units:['pa-gundam','Gundam ','junk'],deck:['neutralize: Neutralize [Response] needs nothing - ...','neutralize']}),
  {name:'x',units:['pa-gundam','pa-gundam','junk'],deck:['neutralize','neutralize']});
assert.equal(c.fixIds(null),null);
// qwen3.5-9b at 01:55 wrote "hero-s-might" for heros-might (2026-12-20): punctuation-shifted names still map.
const tactics2=[{id:'heros-might',name:"Hero's Might"}];
const c2={C:()=>({U:new Map(units.map(u=>[u.id,u])),T:new Map(tactics2.map(t=>[t.id,t])),units,tactics:tactics2}),String,Array};vm.createContext(c2);
vm.runInContext(src.slice(start,src.indexOf('\n  globalThis.GA_CLAUDE_FIX_IDS',start))+';this.fixIds=fixIds;',c2);
assert.deepEqual(c2.fixIds({units:[],deck:['hero-s-might','Hero s-Might','heros-might: Hero\'s Might [Command] ...']}),{units:[],deck:['heros-might','heros-might','heros-might']});
console.log('✓ AI squad answers map catalog lines and names to ids');
