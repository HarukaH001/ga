/* Custom squad catalog & storage. Preset data remains unchanged. */
(function(root){
'use strict';
const D=root.GA_DATA||(typeof require==='function'?require('./data'):null);
const KEY='ga-custom-teams-v1', DRAFT_PREFIX='ga-custom-draft-v1:', SLOT_PREFIX='ga-custom-slot-v1:', SLOT_COUNT=5, DEFAULT_ICON='assets/icons/custom-team.svg';
const tags={
'gundam':['The Battle Begins','Amuro Ray','Earth Federation'],'guncannon':['Rookie Artillery','Kai Shiden','Earth Federation'],'guntank':['Tanks Deploy','Hayato Kobayashi','Earth Federation'],'chars-zaku':['The Red Rival','Char Aznable','Zeon'],'zaku-line':['Line Breaker','Zeon'],'zaku-enforcer':['Enforcer','Zeon'],
'wing-zero-ew':['Wing of Destruction','Heero Yuy','G Team'],'gundam-vidar':['Cold Justice','Vidar','Gjallarhorn'],'barbatos-lupus-rex':['Final Stand','Mikazuki Augus','Tekkadan'],'hero-gundam':['Legendary Hero','Amuro Ray','Earth Federation'],'red-comet-zaku':['Fast Encounter','Char Aznable','Zeon'],'gundam-epyon':['Crimson Cataclysm','Zechs Merquise','White Fang','OZ'],
'aerial':['Protective Heroine','Suletta Mercury','Asticassia'],'pharact':['Silent Hunter','Elan Ceres','Asticassia'],'darilbalde':['Frontline Duelist','Guel Jeturk','Asticassia'],'unicorn-gundam':["Laplace’s Guardian",'Banagher Links','Civilian','Earth Federation','Londo Bell'],'delta-plus':['Rapid Response','Riddhe Marcenas','Earth Federation','Londo Bell'],'torohachi':['Petite Mobile Suit','Civilian','Earth Federation','Mass Produced'],'pa-gundam':['Elite Mobile Suit','Amuro Ray','Earth Federation'],'pa-guncannon':['In Position','Kai Shiden','Earth Federation'],'pa-guntank':['Battlefield Bombarder','Hayato Kobayashi','Earth Federation'],'dx-gundam':['Committed to the End','Amuro Ray','Earth Federation'],'dx-guncannon':['Bastion of Fire','Kai Shiden','Earth Federation'],'dx-guntank':['Long-Range Support','Hayato Kobayashi','Earth Federation'],'dx-gm':['Federation Backbone','Earth Federation','Mass Produced'],'dx-ball':['Tactical Pod','Earth Federation','Mass Produced'],'dx-zaku-i':['Early Prototype','Zeon','Mass Produced'],'dx-rick-dom':['Charging Bulwark','Zeon','Mass Produced'],'dx-zeong':["Zeon's Final Weapon",'Char Aznable','Zeon'],'dx-zaku-minelayer':['Minefield Architect','Zeon'],'dx-oggo':['Last Reserves','Zeon','Mass Produced']};
const sig={'protective-shot':'pa-gundam','all-in':'pa-guncannon','bulwark-siege':'pa-guntank','entrenched-position':'guntank','forward-artillery':'guncannon','last-shot-counts':'gundam','rescued-extraction':'zaku-line','iron-grip':'zaku-enforcer','crimson-execution':'red-comet-zaku','sacrificial-overload':'wing-zero-ew'};
const trait={};
for(const id of ['federation-advance','pin-down','three-man-team','white-base-support','federation-fire','dx-federation-shield','formation-defense','formative-strength','saylas-encouragement','built-to-last','return-fire','rookies-momentum','lock-down','shield-recovery','federation-shield'])trait[id]='Earth Federation';
for(const id of ['clean-shot','guerrilla-tactics','through-the-debris','zeonic-devotion','colony-suppression','zaku-ambush-tactics','zeon-fortification','logistics-relay','exploited-chaos','shattered-formation','drive-them-back','sudden-pressure','breaking-line'])trait[id]='Zeon';
for(const id of ['dismantle','drone-assault','interference-pattern','bit-shield','linked-strike'])trait[id]='Asticassia';
for(const id of ['full-system-burn','on-site-integration','salvage-systems','special-ops','target-reacquisition'])trait[id]='Londo Bell';
const units=D.units.filter(u=>Object.hasOwn(tags,u.id));
const tactics=D.tactics.filter(c=>!['secret','gqx'].includes(c.team));
const U=new Map(units.map(u=>[u.id,u])), T=new Map(tactics.map(c=>[c.id,c]));
const isCustom=id=>/^custom-[1-5]$/.test(id||'');
const title=id=>tags[id]?.[0]||'';
const traits=id=>tags[id]?.slice(1)||[];
function requirement(card){const unit=sig[card.id]||card.unitOnly;if(unit)return {kind:'signature',unit,label:title(unit)};if(trait[card.id])return {kind:'trait',label:trait[card.id]};return {kind:'universal',label:'Universal'};}
function eligible(card,ids){const r=requirement(card);return r.kind==='universal'||(r.kind==='signature'?ids.includes(r.unit):ids.some(id=>traits(id).includes(r.label)));}
// 3 units = a 3/9 squad; 4 units = a 4/12 pool (pick 3/9 from it before each game, the rest is the sideboard).
const isPool=t=>t?.units?.length===4;
function unitIssue(ids){if(!Array.isArray(ids)||![3,4].includes(ids.length)||ids.some(id=>!U.has(id)))return 'Select 3 eligible units (or 4 for a 4/12 pool).';if(ids.some((id,i)=>ids.indexOf(id)!==i&&!traits(id).includes('Mass Produced')))return 'Duplicate units require Mass Produced.';return '';}
function deckIssue(ids,deck){const n=ids?.length===4?12:9;if(!Array.isArray(deck)||deck.length!==n||new Set(deck).size!==n)return n===12?'Select 12 different Tactic Cards for a 4-unit pool.':'Select 9 different Tactic Cards.';if(deck.some(id=>!T.has(id)||!eligible(T.get(id),ids)))return 'Deck contains an ineligible card.';return '';}
// Team names are rendered by legacy HTML templates: reject markup delimiters and control characters.
function validName(name){return typeof name==='string'&&name.trim().length>0&&Array.from(name.trim()).length<=30&&!/[<>&"'`\u0000-\u001f\u007f]/.test(name);}
function safeIcon(icon){return typeof icon==='string'&&icon.length<=180000&&(/^data:image\/(?:png|webp|jpeg|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/.test(icon)||/^https:\/\/\S+$/.test(icon));}
function validate(team){if(!team||!validName(team.name))return 'Enter a team name (1–30 characters; no HTML punctuation).';return unitIssue(team.units)||deckIssue(team.units,team.deck)||(team.icon&&!safeIcon(team.icon)?'Invalid team icon.':'');}
function clean(t){return {name:t.name.trim(),units:[...t.units],deck:[...t.deck],icon:t.icon||''};}
function slotKey(i){if(!Number.isInteger(i)||i<0||i>=SLOT_COUNT)throw Error('Invalid slot');return SLOT_PREFIX+i;}
function retained(t){if(!t||typeof t!=="object"||!Array.isArray(t.units)||!Array.isArray(t.deck))return null;return {name:typeof t.name==="string"?t.name:"",units:[...t.units],deck:[...t.deck],icon:safeIcon(t.icon)?t.icon:""};}
function corruptSlot(raw){return {name:'',units:[],deck:[],icon:'',corrupted:true,raw};}
function parseSlot(raw){
 let parsed;try{parsed=JSON.parse(raw);}catch(_){return corruptSlot(raw);}
 if(parsed===null)return null;
 return validate(parsed)?retained(parsed)||corruptSlot(raw):clean(parsed);
}
function loadSlot(i,storage){storage=storage||root.localStorage;const raw=storage.getItem(slotKey(i));
 if(raw!==null&&raw!==undefined)return parseSlot(raw);
 const legacy=storage.getItem(KEY);if(legacy===null||legacy===undefined)return null;
 let list;try{list=JSON.parse(legacy);}catch(_){return corruptSlot(legacy);}
 if(!Array.isArray(list))return corruptSlot(legacy);
 const t=list[i];if(t==null)return null;return validate(t)?retained(t)||corruptSlot(JSON.stringify(t)):clean(t);
}
function load(storage){try{return Array.from({length:SLOT_COUNT},(_,i)=>loadSlot(i,storage));}catch(_){return Array(SLOT_COUNT).fill(null);}}
function same(a,b){return JSON.stringify(a??null)===JSON.stringify(b??null);}
function saveSlot(i,team,storage,expected){storage=storage||root.localStorage;if(team&&validate(team))throw Error('Invalid team');
 const current=loadSlot(i,storage);if(current?.corrupted&&expected===undefined)throw Error('CORRUPTED_SLOT');
 if(expected!==undefined&&!same(current,expected))throw Error('SLOT_CONFLICT');
 storage.setItem(slotKey(i),JSON.stringify(team?clean(team):null));return team?clean(team):null;
}
// Bulk helper retained for tests and legacy migration; UI commits exactly one slot.
function save(slots,storage){storage=storage||root.localStorage;const normalized=Array.from({length:5},(_,i)=>slots[i]?(validate(slots[i])?null:clean(slots[i])):null);if(slots.some((s,i)=>s&&!normalized[i]))throw Error('Invalid team');storage.setItem(KEY,JSON.stringify(normalized));return normalized;}
// A draft is deliberately allowed to be incomplete. Never register it for battle.
function normalizeDraft(entry){
 if(!entry||!entry.team||!Array.isArray(entry.team.units)||!Array.isArray(entry.team.deck))return null;
 const t=entry.team,units=[];
 for(const id of t.units){if(units.length<4&&U.has(id)&&(!units.includes(id)||traits(id).includes('Mass Produced')))units.push(id);}
 const deck=[...new Set(t.deck.filter(id=>T.has(id)&&eligible(T.get(id),units)))].slice(0,12);
 const team={name:typeof t.name==='string'?t.name.slice(0,30):'',units,deck,icon:safeIcon(t.icon)?t.icon:''};
 const requested=Number.isInteger(entry.step)?Math.max(0,Math.min(2,entry.step)):0;
 const step=unitIssue(units)?0:deckIssue(units,deck)?Math.min(requested,1):requested;
 return {team,step};
}
function draftKey(slot){if(!Number.isInteger(slot)||slot<0||slot>=SLOT_COUNT)throw Error('Invalid draft slot');return DRAFT_PREFIX+slot;}
function loadDraft(slot,storage){try{return normalizeDraft(JSON.parse((storage||root.localStorage).getItem(draftKey(slot))||'null'));}catch(_){return null;}}
function saveDraft(slot,entry,storage){const normalized=normalizeDraft(entry);if(!normalized)throw Error('Invalid draft');(storage||root.localStorage).setItem(draftKey(slot),JSON.stringify(normalized));return normalized;}
function clearDraft(slot,storage){(storage||root.localStorage).removeItem(draftKey(slot));}
// Squads registered by other modes (VS CLAUDE, Challenger Cup) are kept; only the 5 slots are rebuilt.
function register(slots){D.customTeams=Object.fromEntries(Object.entries(D.customTeams||{}).filter(([id])=>!isCustom(id)));for(let i=0;i<5;i++){const id=`custom-${i+1}`;delete D.teams[id];delete D.tacticDecks[id];const t=slots[i];if(!t||validate(t)||isPool(t))continue;D.customTeams[id]=clean(t);D.teams[id]={name:t.name,short:t.name,color:'#d9b76a',icon:t.icon||DEFAULT_ICON,phaseTwoTacticDraw:3};D.tacticDecks[id]=[...t.deck];}}
// Classic DEMO cards are not real printed cards, so they are not tournament legal.
const isDemo=c=>/\/classic\//.test(c?.card||'');
function autoDeck(ids,rng=Math.random,{legalOnly=false}={}){const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};const pool=tactics.filter(c=>eligible(c,ids)&&!(legalOnly&&isDemo(c)));return [...shuffle(pool.filter(c=>requirement(c).kind==='signature')), ...shuffle(pool.filter(c=>requirement(c).kind==='trait')), ...shuffle(pool.filter(c=>requirement(c).kind==='universal'))].slice(0,ids.length===4?12:9).map(c=>c.id);}
// A secret 3/9 pick from a 4/12 pool: units and cards must come from the pool, and every card must be usable by the picked units.
function pickIssue(pool,s){if(!Array.isArray(s?.units)||!Array.isArray(s?.deck))return 'Pick 3 units and 9 cards.';if(s.units.length!==3)return 'Pick 3 units.';const left=[...pool.units];for(const id of s.units){const i=left.indexOf(id);if(i<0)return 'Units must come from the pool.';left.splice(i,1);}if(s.deck.some(id=>!pool.deck.includes(id)))return 'Cards must come from the pool.';const bad=s.deck.filter(id=>!T.has(id)||!eligible(T.get(id),s.units));if(bad.length)return `These cards need a unit you did not pick: ${bad.map(id=>`${T.get(id)?.name||id} (needs ${T.has(id)?requirement(T.get(id)).label:'?'})`).join(', ')}.`;return unitIssue(s.units)||deckIssue(s.units,s.deck);}
const api={KEY,SLOT_PREFIX,loadSlot,saveSlot,same,DRAFT_PREFIX,normalizeDraft,loadDraft,saveDraft,clearDraft,SLOT_COUNT,DEFAULT_ICON,units,tactics,U,T,tags,traits,title,isCustom,requirement,eligible,unitIssue,deckIssue,validName,safeIcon,validate,clean,load,save,register,autoDeck,isDemo,isPool,pickIssue};
root.GA_CUSTOM=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
