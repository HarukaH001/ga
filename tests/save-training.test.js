// Game save / training checkpoints: a state with Sets and Maps survives the JSON round trip (game.js packReplacer/unpackReviver).
const fs=require('fs'),assert=require('assert'),src=fs.readFileSync(require('path').resolve(__dirname,'../game.js'),'utf8');
const grab=name=>src.match(new RegExp(`const ${name}=.*;`))[0];
const {packReplacer,unpackReviver}=new Function(grab('packReplacer')+grab('unpackReviver')+'return {packReplacer,unpackReviver};')();
const E=require('../engine.js'),state=E.setupGame(Math.random,{fed:'fed',zeon:'zeon'});
state.usedTactics.add('fed:x');state.extra=new Map([['a',1]]);
const back=JSON.parse(JSON.stringify(state,packReplacer),unpackReviver);
assert(back.usedTactics instanceof Set&&back.usedTactics.has('fed:x')&&back.resolvedThisTick instanceof Set);
assert(back.extra instanceof Map&&back.extra.get('a')===1);
assert.deepStrictEqual(JSON.parse(JSON.stringify(back,packReplacer)),JSON.parse(JSON.stringify(state,packReplacer)));
console.log('✓ save round trip keeps Sets and Maps');
