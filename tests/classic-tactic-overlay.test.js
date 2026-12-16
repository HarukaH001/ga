const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const D=require('../data'),C=require('../custom-teams'),I=require('../i18n');
const source=fs.readFileSync(path.join(__dirname,'../custom-team-ui.js'),'utf8');
const from=source.indexOf('const classicTacticRects='),to=source.indexOf('function preview(t,',from);
assert(from>=0&&to>from);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ctx=vm.createContext({root:{GA_I18N:I},esc,img:t=>esc(I.cardPath(t.card))});
vm.runInContext(source.slice(from,to)+'\nthis.rects=classicTacticRects;',ctx);
const classic=C.tactics.filter(c=>c.card.includes('/tactics/classic/'));
let count=0;function test(name,fn){fn();count++;console.log('✓ '+name);}
const has=html=>html.includes('ct-preview-classic-en');
test('All 17 Classic tactics use original card image plus escaped English rules in EN mode',()=>{I.setLanguage('en');assert.equal(classic.length,17);assert.equal(Object.keys(ctx.rects).length,classic.length);for(const c of classic){const html=ctx.previewArt(c,true);assert(has(html),c.id);assert(html.includes(esc(c.textEn)),c.id);assert(html.includes(`src="${c.card}"`),c.id);assert(fs.existsSync(path.join(__dirname,'..',c.card)));const [x,y,right,bottom]=ctx.rects[c.id];assert(x>0&&right<750&&right>x&&y>500&&bottom<900&&bottom>y,c.id);}});
test('Thai mode leaves all Classic tactics exactly as original art',()=>{I.setLanguage('th');for(const c of classic)assert.equal(ctx.previewArt(c,true),`<img src="${c.card}" alt="${esc(c.name)}">`);});
test('All non-Classic tactics remain unchanged in EN mode',()=>{I.setLanguage('en');for(const c of D.tactics.filter(c=>!classic.some(x=>x.id===c.id)))assert.equal(ctx.previewArt(c,true),`<img src="${esc(I.cardPath(c.card))}" alt="${esc(c.name)}">`,c.id);for(const u of D.units)assert(!has(ctx.previewArt(u,false)),u.id);});
test('No overlay for a unit-preview call or if an English asset is later supplied',()=>{const c=classic[0];assert(!has(ctx.previewArt(c,false)));const orig=I.cardPath;I.cardPath=()=> 'assets/cards/en/new.webp';try{assert(!has(ctx.previewArt(c,true)));}finally{I.cardPath=orig;}});
test('Preview dispatch is restricted to tactic clicks and status reminders are translated',()=>{assert(source.includes("C.T.get(id),cmd==='preview-tactic',"));assert(ctx.previewArt(classic.find(c=>c.id==='lock-down'),true).includes('Slow:'));assert(ctx.previewArt(classic.find(c=>c.id==='breaking-line'),true).includes('Fracture:'));I.setLanguage('th');});
console.log(`${count} classic overlay checks passed`);
