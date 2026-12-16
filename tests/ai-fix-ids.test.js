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
console.log('✓ AI squad answers map catalog lines and names to ids');
