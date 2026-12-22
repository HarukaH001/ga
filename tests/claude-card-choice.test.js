// VS CLAUDE Response answers: models copy the whole offered line or the card name instead of the bare id
// (5 of 25 plays read as a pass, audit 2026-12-22). The named card must be found, anything else is a pass.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const src=fs.readFileSync(require('path').resolve(__dirname,'..')+'/game.js','utf8');
const start=src.indexOf('  function claudeCardChoice(');assert(start>=0,'claudeCardChoice');
const c={String};vm.createContext(c);vm.runInContext(src.slice(start,src.indexOf('\n  function ',start+1)),c);
const cards=[{id:'quick-block',name:'Quick Block'},{id:'counter-attack',name:'Counter Attack'}];
const pick=use=>c.claudeCardChoice(cards,use)?.id??null;
assert.equal(pick('quick-block'),'quick-block');
assert.equal(pick('counter-attack: Counter Attack [RESPONSE After Combat Damage] - Make an attack.'),'counter-attack');
assert.equal(pick(' Quick Block '),'quick-block');
for(const no of [null,undefined,'','pass','bit-shield','quick'])assert.equal(pick(no),null,String(no));
assert(src.includes('claudeCardChoice(aiCards,answer?.use)'),'the Response window uses it');
console.log('claude-card-choice: ok');
