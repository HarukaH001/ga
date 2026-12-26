/* Five-slot custom team editor. All data stays on this browser. */
(function(root){
'use strict';
const C=root.GA_CUSTOM,D=root.GA_DATA;
const tr=(en,th)=>root.GA_I18N?.language==='en'?en:th;
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const img=t=>esc(root.GA_I18N?.cardPath(t.card)||t.card);
let slots=C.load(),choose,drawer,dialog,lockedSlot=null,slot=0,draft=null,step=0,filter='all',kind='all',search='',legalOnly=false,pending=false;
const drafts=Array.from({length:5},(_,i)=>C.loadDraft(i));
let draftStored=true,draftConflict=false,draftBase=null,savedBase=null;
const unsavedDrafts=new Set(),conflictedDrafts=new Set();
C.register(slots);
const button=(label,action,extra='')=>`<button type="button" data-ct="${action}" ${extra}>${label}</button>`;
const icon=t=>esc(t?.icon||C.DEFAULT_ICON);
const maxDeck=()=>draft.units.length===4?12:9;
const issues={'Select 3 eligible units (or 4 for a 4/12 pool).':'กรุณาเลือกยูนิต 3 ตัว (หรือ 4 ตัวสำหรับทีม 4/12)','Select 12 different Tactic Cards for a 4-unit pool.':'ทีม 4 ยูนิตต้องเลือก Tactic Card ไม่ซ้ำกันให้ครบ 12 ใบ','Pick 3 units.':'เลือกยูนิต 3 ตัว','Units must come from the pool.':'ยูนิตต้องมาจากทีม 4/12','Cards must come from the pool.':'การ์ดต้องมาจากทีม 4/12','Duplicate units require Mass Produced.':'ใช้ยูนิตซ้ำได้เฉพาะ Mass Produced','Select 9 different Tactic Cards.':'กรุณาเลือก Tactic Card ที่ไม่ซ้ำกันให้ครบ 9 ใบ','Deck contains an ineligible card.':'มีการ์ดที่ไม่ตรงเงื่อนไขของทีม','Enter a team name (1–30 characters; no HTML punctuation).':'กรุณาตั้งชื่อทีม 1–30 ตัวอักษร โดยไม่ใช้อักขระ HTML','Invalid team icon.':'ไอคอนทีมไม่ถูกต้อง'};
function promptGame(message,onYes=null){const p=document.createElement('dialog');p.className='ct-confirm-dialog';p.dataset.noLocalize='';p.innerHTML=`<p>${esc(message)}</p><div class="ct-confirm-actions">${onYes?`<button type="button" data-no>${tr('Cancel','ยกเลิก')}</button>`:''}<button type="button" data-yes>${onYes?tr('Confirm','ยืนยัน'):tr('OK','ตกลง')}</button></div>`;document.body.append(p);p.querySelector('[data-yes]').onclick=()=>{p.close();onYes?.();};p.querySelector('[data-no]')?.addEventListener('click',()=>p.close());p.addEventListener('close',()=>p.remove());p.showModal();}
function error(s){const el=dialog.querySelector('.ct-error');const text=tr(s,issues[s]||s);if(el)el.textContent=text;else promptGame(text);}
function persist(i,team,expected=slots[i]){try{const committed=C.saveSlot(i,team,undefined,expected);slots[i]=committed;syncSlots();C.register(slots);refresh();return true;}catch(e){promptGame(e.message==='SLOT_CONFLICT'?tr('This slot changed in another tab. Reopen team selection before saving.','สล็อตนี้ถูกแก้ในอีกแท็บ กรุณากลับเข้าหน้าเลือกทีมก่อนบันทึก'):tr('Could not save. Browser storage may be full or disabled.','บันทึกไม่สำเร็จ พื้นที่เบราว์เซอร์อาจเต็มหรือถูกปิดใช้งาน'));return false;}}
function syncSlots(){for(let i=0;i<5;i++){try{if(lockedSlot!==`custom-${i+1}`)slots[i]=C.loadSlot(i);if((!draft||slot!==i)&&!unsavedDrafts.has(i))drafts[i]=C.loadDraft(i);}catch(_){/* retain in-memory data on storage access failure */}}}
function draftNotice(){return draftConflict?tr('Draft changed in another tab — this edit is in memory only','ร่างถูกแก้ในอีกแท็บ — เก็บการแก้ไขนี้ในหน่วยความจำเท่านั้น'):draftStored?tr('Draft saved automatically','เซฟร่างอัตโนมัติแล้ว'):tr('Draft kept in memory only — browser storage unavailable','เก็บร่างในหน่วยความจำเท่านั้น — ไม่สามารถเซฟในเบราว์เซอร์');}
function checkpoint(){if(!draft)return;const entry=C.normalizeDraft({team:draft,step});drafts[slot]=entry;try{if(draftConflict||!C.same(C.loadDraft(slot),draftBase)){draftConflict=true;throw Error('DRAFT_CONFLICT');}C.saveDraft(slot,entry);draftBase=entry;draftStored=true;unsavedDrafts.delete(slot);conflictedDrafts.delete(slot);}catch(e){draftStored=false;unsavedDrafts.add(slot);if(draftConflict)conflictedDrafts.add(slot);}const note=dialog?.querySelector('.ct-draft-note');if(note){note.textContent=draftNotice();note.classList.toggle('warning',!draftStored);}}
function forgetDraft(i,expected=drafts[i]){try{if(!C.same(C.loadDraft(i),expected))throw Error('DRAFT_CONFLICT');C.clearDraft(i);drafts[i]=null;unsavedDrafts.delete(i);conflictedDrafts.delete(i);return true;}catch(e){promptGame(tr('Could not clear the stored draft; it may have changed in another tab.','ล้างร่างไม่สำเร็จ อาจถูกแก้ในอีกแท็บ'));return false;}}
function refresh(opts){if(opts){lockedSlot=opts.lockedSlot;syncSlots();C.register(slots);}if(!drawer)return;const open=drawer.open;drawer.innerHTML=`<summary><strong>${tr('MY CUSTOM TEAMS','MY CUSTOM TEAMS · ทีมของฉัน')}</strong><span>${slots.filter(Boolean).length}/5</span></summary><div class="ct-slots">${slots.map((t,i)=>{const lock=lockedSlot===`custom-${i+1}`,d=drafts[i];return `<article class="ct-slot"><small>SLOT 0${i+1}</small><button type="button" data-ct-play="${i}" class="ct-slot-main"><img src="${icon(t||d?.team)}" alt="" onerror="this.onerror=null;this.src='assets/icons/custom-team.svg'"><strong>${t?.corrupted?tr('CORRUPTED DATA','ข้อมูลเสียหาย'):t?esc(t.name):d?tr('RESUME DRAFT','จัดทีมต่อ'):tr('+ CREATE','+ สร้างทีม')}</strong>${t?`<span>${C.isPool(t)?'4/12 · ':''}${esc(t.units.map(id=>C.U.get(id)?.name||id).join(' · '))}</span>`:d?`<span>${esc(d.team.name)} · ${d.team.units.length}/${d.team.units.length===4?4:3} · ${d.team.deck.length}/${d.team.units.length===4?12:9}</span>`:''}${t&&C.validate(t)?`<small class="ct-required-edit">${t.corrupted?tr('Stored data cannot be read','ไม่สามารถอ่านข้อมูลที่เซฟไว้ได้'):tr('REQUIRED EDIT','ต้องแก้ไขทีม')}</small>`:''}${d?`<small class="ct-slot-draft">${tr('DRAFT','มีร่าง')}</small>`:''}</button><div class="ct-slot-tools">${t?`${button(d?tr('RESUME EDIT','แก้ไขต่อ'):tr('EDIT','แก้ไข'),`edit:${i}`,lock?'disabled':'')}${t.corrupted?'':button(tr('VIEW','ดู'),`view:${i}`)}${button(tr('COPY','คัดลอก'),`copy:${i}`,C.validate(t)?'disabled':'')}${!C.validate(t)&&C.isPool(t)?button(tr('3/9 PRESETS','PRESET 3/9'),`presets:${i}`):''}${button(tr('DELETE','ลบ'),`delete:${i}`,lock?'disabled':'')}`:''}${d?button(tr('DISCARD DRAFT','ลบร่าง'),`discard:${i}`,lock?'disabled':''):''}</div></article>`;}).join('')}</div>`;drawer.open=open;}
function openEditor(i){if(lockedSlot===`custom-${i+1}`)return;slot=i;draftBase=C.loadDraft(i);savedBase=slots[i];draftConflict=conflictedDrafts.has(i);draftStored=!unsavedDrafts.has(i);if(!unsavedDrafts.has(i))drafts[i]=draftBase;const saved=drafts[i];draft=saved?{...saved.team,units:[...saved.team.units],deck:[...saved.team.deck]}:slots[i]?C.normalizeDraft({team:slots[i],step:0}).team:{name:'',units:[],deck:[],icon:''};step=saved?.step||0;filter='all';kind='all';search='';checkpoint();render();if(!dialog.open)dialog.showModal();}
const demoOrder=c=>Number(C.isDemo(c));
const legalBox=()=>`<label class="ct-legal"><input type="checkbox" id="ct-legal" ${legalOnly?'checked':''}> ${tr('Tournament legal only','เฉพาะที่ใช้แข่งได้')}</label>`;
function unitPool(){return C.units.filter(u=>!(legalOnly&&C.isDemo(u))).filter(u=>!search||`${u.name} ${C.tags[u.id].join(' ')}`.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>demoOrder(a)-demoOrder(b));}
function tacticPool(){return C.tactics.filter(c=>!(legalOnly&&C.isDemo(c))).filter(c=>{const eligible=C.eligible(c,draft.units),r=C.requirement(c);return (filter==='all'||filter==='rec'&&eligible&&r.kind!=='universal'||filter==='available'&&eligible||filter==='selected'&&draft.deck.includes(c.id))&&(kind==='all'||c.timing===kind)&&(!search||(`${c.name} ${r.label}`).toLowerCase().includes(search.toLowerCase()));}).sort((a,b)=>{const rank=c=>!C.eligible(c,draft.units)?3:{signature:0,trait:1,universal:2}[C.requirement(c).kind];return demoOrder(a)-demoOrder(b)||rank(a)-rank(b);});}
function tacticTile(c){const r=C.requirement(c),ok=C.eligible(c,draft.units),selected=draft.deck.includes(c.id);return `<article class="ct-card ${selected?'selected':''} ${ok?'':'locked'}"><button class="ct-preview" data-ct="preview-tactic:${c.id}"><img loading="lazy" src="${img(c)}" alt="${esc(c.name)}"></button><strong>${esc(c.name)}</strong><small>${c.timing}</small><small class="ct-tag ${ok?r.kind:'locked'}">${ok?r.kind==='universal'?tr('UNIVERSAL','ทั่วไป'):tr('★ RECOMMENDED','★ แนะนำ'):tr('🔒 LOCKED','🔒 เลือกไม่ได้')} · ${esc(r.label)}</small>${button(selected?tr('REMOVE','เอาออก'):tr('ADD','เพิ่ม'),`toggle:${c.id}`,!ok||!selected&&draft.deck.length>=maxDeck()?'disabled':'')}</article>`;}
// Keep the existing scroll container, card nodes and lazy-loaded images alive.
// Adjust by the position of an existing visible card if the deck chips reflow.
function updateTacticSelection(action){
 const body=dialog.querySelector('.ct-body'),grid=body.querySelector('.ct-tactic-grid'),chips=body.querySelector('.ct-deck-chips');
 const scroll=body.scrollTop,chipScroll=chips.scrollLeft,top=body.getBoundingClientRect().top,bottom=body.getBoundingClientRect().bottom;
 const tiles=Array.from(grid.querySelectorAll('.ct-card'));
 const visible=tiles.filter(tile=>{const r=tile.getBoundingClientRect();return r.bottom>top&&r.top<bottom;});
 const active=document.activeElement,activeAction=active?.dataset?.ct;
 const activeTile=active?.closest('.ct-card');
 const target=visible.find(tile=>tile.querySelector('[data-ct^="toggle:"]')?.dataset.ct===action);
 const anchors=[...new Set([target,...visible].filter(Boolean))].map(tile=>({tile,y:tile.getBoundingClientRect().top}));
 const count=draft.deck.length;
 dialog.querySelector('.ct-live-count strong').innerHTML=`${count}<span>/${maxDeck()}</span>`;
 dialog.querySelector('.ct-footer-count').textContent=`${count}/${maxDeck()}`;
 body.querySelector('.ct-deck>div:first-child strong').textContent=`TACTIC DECK ${count}/${maxDeck()}`;
 chips.innerHTML=draft.deck.map(id=>`<button type="button" data-ct="toggle:${id}">${esc(C.T.get(id)?.name||id)} ×</button>`).join('');
 chips.scrollLeft=chipScroll;
 // Only the Selected filter changes membership when a card is added/removed.
 if(filter==='selected'){
   const pool=tacticPool(),wanted=new Set(pool.map(c=>c.id));
   const existing=new Map(tiles.map(tile=>[tile.querySelector('[data-ct^="toggle:"]').dataset.ct.slice(7),tile]));
   for(const [id,tile] of existing)if(!wanted.has(id)){tile.remove();existing.delete(id);}
   grid.querySelector(':scope > p')?.remove();
   for(let i=0;i<pool.length;i++){
     const c=pool[i];let tile=existing.get(c.id);
     if(!tile){const template=document.createElement('template');template.innerHTML=tacticTile(c);tile=template.content.firstElementChild;}
     if(grid.children[i]!==tile)grid.insertBefore(tile,grid.children[i]||null);
   }
   if(!pool.length)grid.innerHTML=`<p>${tr('No matching cards','ไม่พบการ์ด')}</p>`;
 }
 for(const tile of grid.querySelectorAll('.ct-card')){
   const btn=tile.querySelector('[data-ct^="toggle:"]'),id=btn.dataset.ct.slice(7),selected=draft.deck.includes(id),ok=C.eligible(C.T.get(id),draft.units);
   tile.classList.toggle('selected',selected);
   btn.textContent=selected?tr('REMOVE','เอาออก'):tr('ADD','เพิ่ม');
   btn.disabled=!ok||(!selected&&count>=maxDeck());
 }
 // Restore keyboard focus without pulling the page to the chip row or footer.
 if(activeAction&&!active?.isConnected){const replacement=Array.from((activeTile?grid:chips).querySelectorAll('[data-ct]')).find(b=>b.dataset.ct===activeAction&&!b.disabled);(replacement||body.querySelector('#ct-filter'))?.focus({preventScroll:true});}
 const anchor=anchors.find(a=>a.tile.isConnected);
 body.scrollTop=anchor?body.scrollTop+anchor.tile.getBoundingClientRect().top-anchor.y:scroll;
}
// Re-render but put the already decoded <img> nodes back, so picking a unit doesn't make every card image flash.
// Unit step: render into a scratch element, then swap in only the squad bar and each card's state/buttons.
function patchUnits(){const real=dialog,tmp=document.createElement('div');dialog=tmp;try{render();}finally{dialog=real;}
 const oldCards=real.querySelectorAll('.ct-unit-grid .ct-card'),newCards=tmp.querySelectorAll('.ct-unit-grid .ct-card'),bar=real.querySelector('.ct-picked');
 if(!bar||oldCards.length!==newCards.length){keepImages(render);return;}
 const icons=new Map([...bar.querySelectorAll('img')].map(i=>[i.src,i])),nb=tmp.querySelector('.ct-picked');
 nb.querySelectorAll('img').forEach(n=>{const o=icons.get(n.src);if(o){icons.delete(n.src);n.replaceWith(o);}});bar.replaceWith(nb);
 oldCards.forEach((o,i)=>{o.className=newCards[i].className;o.querySelector('.ct-unit-actions').replaceWith(newCards[i].querySelector('.ct-unit-actions'));});
 real.querySelector('.ct-error').textContent='';}
function keepImages(fn){const old=new Map();dialog.querySelectorAll('img').forEach(i=>{if(!old.has(i.src))old.set(i.src,i);});fn();dialog.querySelectorAll('img').forEach(n=>{const o=old.get(n.src);if(o&&o!==n){o.className=n.className;o.alt=n.alt;n.replaceWith(o);old.delete(n.src);}});}
function render(){
 const units=draft.units.map(id=>C.U.get(id));
 const heading=[tr('SELECT UNITS','เลือกยูนิต'),tr('SELECT TACTICS','เลือก Tactic'),tr('TEAM SETTINGS','ตั้งค่าทีม')][step];
 const header=`<header class="ct-head"><div><small>CUSTOM TEAM / SLOT 0${slot+1}</small><h2>${heading}</h2><small class="ct-draft-note ${draftStored?'':'warning'}" role="status">${draftNotice()}</small></div>${step===1?`<div class="ct-live-count" aria-label="Tactic Cards"><small>TACTIC</small><strong>${draft.deck.length}<span>/${maxDeck()}</span></strong></div>`:''}${button('×','close','aria-label="Close"')}</header><div class="ct-steps">${['UNIT','TACTIC','SAVE'].map((t,i)=>`<span class="${i===step?'current':''}">${i+1} · ${t}</span>`).join('')}</div>`;
 const picked=step<2?`<section class="ct-picked"><strong>${tr('SQUAD','ทีม')} ${units.length}/${units.length===4?4:3}</strong><div>${units.map((u,i)=>`<button type="button" data-ct="remove-unit:${i}" ${step!==0?'disabled':''} title="${esc(u.name)}"><img src="${esc(u.icon)}" alt=""><span>${esc(u.name)}</span>${step===0?`<small class="ct-remove-label">${tr('REMOVE','นำออก')} ×</small>`:''}</button>`).join('')}${Array.from({length:Math.max(0,3-units.length)},()=>'<span class="ct-empty">+</span>').join('')}${step===0&&units.length===3?`<span class="ct-empty" title="4/12">+4</span>`:''}</div>${step===0?`<small>${tr('3 units = 3/9 team. 4 units = 4/12 pool: before each game you pick 3/9 and the rest is your sideboard.','3 ยูนิต = ทีม 3/9 · 4 ยูนิต = ทีม 4/12 ก่อนเล่นแต่ละเกมจะเลือก 3/9 ที่เหลือเป็น sideboard')}</small>`:''}</section>`:'';
 let body='';
 if(step===0){body=`<div class="ct-filters"><input id="ct-search" value="${esc(search)}" placeholder="${tr('Search unit / tag','ค้นหายูนิต / Tag')}">${legalBox()}</div><div class="ct-grid ct-unit-grid">${unitPool().map(u=>{const count=draft.units.filter(x=>x===u.id).length,can=draft.units.length<4&&(!count||C.traits(u.id).includes('Mass Produced'));return `<article class="ct-card ${count?'selected':''}"><button class="ct-preview${['fed','zeon'].includes(u.team)?' ct-demo-preview':''}" data-ct="preview-unit:${u.id}"><img loading="lazy" src="${img(u)}" alt="${esc(u.name)}">${['fed','zeon'].includes(u.team)?'<span class="ct-demo-watermark">DEMO</span>':''}</button><strong>${esc(u.name)}</strong><small>${esc(C.tags[u.id].join(' · '))}</small><small>HP ${u.hp} · VP ${u.vp} · TL ${u.tl}</small><div class="ct-unit-actions">${button(`${tr('ADD','เพิ่ม')}${count?' ('+count+')':''}`,`add-unit:${u.id}`,can?'':'disabled')}${count?button(tr('REMOVE','นำออก'),`remove-unit:${draft.units.lastIndexOf(u.id)}`,'class="ct-remove"'):''}</div></article>`;}).join('')}</div>`;}
 if(step===1){const pool=tacticPool();
 body=`<section class="ct-deck"><div><strong>TACTIC DECK ${draft.deck.length}/${maxDeck()}</strong>${button(tr('AUTO BUILD','จัดอัตโนมัติ'),'auto')}${button(tr('CLEAR','ล้าง'),'clear')}</div><div class="ct-deck-chips">${draft.deck.map(id=>`<button type="button" data-ct="toggle:${id}">${esc(C.T.get(id)?.name||id)} ×</button>`).join('')}</div></section><div class="ct-filters"><select id="ct-filter" aria-label="Card filter">${[['all',tr('All','ทั้งหมด')],['rec',tr('Recommended','แนะนำ')],['available',tr('Available','เลือกได้')],['selected',tr('Selected','เลือกแล้ว')]].map(([v,l])=>`<option value="${v}" ${filter===v?'selected':''}>${l}</option>`).join('')}</select><select id="ct-kind" aria-label="Card type">${['all','ATTACK','COMMAND','RESPONSE'].map(v=>`<option value="${v}" ${kind===v?'selected':''}>${v==='all'?tr('All types','ทุกประเภท'):v}</option>`).join('')}</select><input id="ct-search" value="${esc(search)}" placeholder="${tr('Search card / tag','ค้นหาการ์ด / Tag')}">${legalBox()}</div><div class="ct-grid ct-tactic-grid">${pool.map(tacticTile).join('')||`<p>${tr('No matching cards','ไม่พบการ์ด')}</p>`}</div>`;}
 if(step===2){body=`<div class="ct-settings"><div><img class="ct-icon-preview" src="${icon(draft)}" alt="Team icon"><label>${tr('Upload square icon','อัปโหลดไอคอนทีม')}<input type="file" id="ct-icon" accept="image/png,image/jpeg,image/webp"></label>${button(tr('DEFAULT ICON','ไอคอนเดิม'),'default-icon')}</div><label>${tr('Team name','ชื่อทีม')}<input id="ct-name" maxlength="30" value="${esc(draft.name)}" placeholder="${tr('Name your team','ตั้งชื่อทีม')}"></label><small>${tr('Square 256 × 256. Center crop and resize automatically.','รูปสี่เหลี่ยม 256 × 256 ครอปตรงกลางและย่ออัตโนมัติ')}</small><p>✓ ${draft.units.length} UNITS · ${draft.deck.length} TACTICS</p><small>${tr('Saved on this browser only. Clearing site data may remove saved teams.','บันทึกในเบราว์เซอร์นี้เท่านั้น การล้างข้อมูลเว็บไซต์อาจทำให้ทีมที่เซฟไว้หาย')}</small></div>`;}
 dialog.innerHTML=`${header}<div class="ct-body">${picked}${body}</div><p class="ct-error" role="alert"></p><footer class="ct-footer">${button(step?tr('BACK','ย้อนกลับ'):tr('EXIT','ออก'),step?'back':'close')}${step===1?`<strong class="ct-footer-count">${draft.deck.length}/${maxDeck()}</strong>`:''}${button(step===2?tr('SAVE TEAM','บันทึกทีม'):tr('NEXT','ถัดไป'),step===2?'save':'next','class="ct-primary"')}</footer>`;
 dialog.querySelector('#ct-name')?.addEventListener('input',e=>{draft.name=e.target.value;checkpoint();});
 dialog.querySelector('#ct-icon')?.addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;pending=true;try{draft.icon=await raster(f);checkpoint();render();}catch(err){error(err.message);}finally{pending=false;}});
 dialog.querySelector('#ct-filter')?.addEventListener('change',e=>{filter=e.target.value;render();});dialog.querySelector('#ct-legal')?.addEventListener('change',e=>{legalOnly=e.target.checked;render();});dialog.querySelector('#ct-kind')?.addEventListener('change',e=>{kind=e.target.value;render();});dialog.querySelector('#ct-search')?.addEventListener('input',e=>{if(e.isComposing)return;search=e.target.value;const start=e.target.selectionStart,end=e.target.selectionEnd,scroll=dialog.querySelector('.ct-body').scrollTop;render();const field=dialog.querySelector('#ct-search');field.focus({preventScroll:true});field.setSelectionRange(start,end);dialog.querySelector('.ct-body').scrollTop=scroll;});dialog.querySelector('#ct-search')?.addEventListener('compositionend',e=>{e.target.dispatchEvent(new Event('input'));});
}
async function raster(file){if(file.size>15*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error(tr('Choose PNG, JPG or WebP up to 15 MB.','เลือกรูป PNG, JPG หรือ WebP ไม่เกิน 15 MB'));const url=URL.createObjectURL(file);try{const im=new Image();im.src=url;try{await im.decode();}catch(_){throw Error(tr('Could not decode image. Choose a valid PNG, JPG or WebP.','ไม่สามารถอ่านรูปภาพได้ กรุณาเลือกไฟล์ PNG, JPG หรือ WebP ที่ถูกต้อง'));}const s=Math.min(im.naturalWidth,im.naturalHeight);if(!s)throw Error(tr('Invalid image','รูปภาพไม่ถูกต้อง'));const cv=document.createElement('canvas');cv.width=cv.height=256;cv.getContext('2d').drawImage(im,(im.naturalWidth-s)/2,(im.naturalHeight-s)/2,s,s,0,0,256,256);let out=cv.toDataURL('image/webp',.82);if(!C.safeIcon(out))out=cv.toDataURL('image/png');if(!C.safeIcon(out))throw Error(tr('Image is too large after resizing.','ภาพมีขนาดใหญ่เกินไป'));return out;}finally{URL.revokeObjectURL(url);}}
// The Classic DEMO art has no EN variant. Each 750 × 1050 card has its own
// description rectangle, measured on the original art (not the thumbnail).
const classicTacticRects={
 'breaking-line':[50,628,735,882,'#131929'],
 'built-to-last':[54,630,730,840,'#201d30'],
 'drive-them-back':[65,642,730,845,'#050d1a'],
 'entrenched-position':[78,587,725,830,'#191932'],
 'exploited-chaos':[55,686,730,844,'#0b1628'],
 'federation-shield':[62,650,730,812,'#051223'],
 'forward-artillery':[70,608,730,830,'#19142b'],
 'iron-grip':[76,646,730,790,'#58190d'],
 'last-shot-counts':[58,645,735,884,'#1a1939'],
 'lock-down':[50,570,735,858,'#201d32'],
 'logistics-relay':[65,655,730,825,'#101721'],
 'rescued-extraction':[65,648,730,850,'#051330'],
 'return-fire':[60,628,730,872,'#010a13'],
 'rookies-momentum':[55,598,730,820,'#101624'],
 'shattered-formation':[50,638,735,879,'#0c131d'],
 'shield-recovery':[62,644,730,825,'#091723'],
 'sudden-pressure':[57,665,735,865,'#080e1a']
};
// Classic unit cards are landscape (600x400 or 595x397). Rectangles are
// measured on the original cards; keep the printed names, stats and art.
const classicUnitLayouts={
 'guncannon':{size:[595,397],weapons:[
  [17,195,294,265,[['Critical','Apply Slow to the target. (Its next Move is 0 hexes.)']]],
  [308,190,580,265,[['Critical',''],['After Combat Damage','You may Dash at TL 0, then Rescue 1 adjacent allied Garrison at TL 0.']]]],
  abilities:[[18,291,204,383,'command'],[216,291,395,376,'ongoing']]},
 'gundam':{size:[600,400],weapons:[
  [15,184,300,276,[['After Attack Roll','Destroy 1 Shield Upgrade on the target.'],['Critical',''],['After Combat Damage','Gain 1 Strength Upgrade.']]],
  [315,226,581,275,[['Critical','Damage +2.']]]],
  abilities:[[18,302,206,388,'command'],[215,302,395,386,'ongoing']]},
 'guntank':{size:[600,400],weapons:[
  [17,184,304,278,[['','Damage +1 when attacking an enemy on or adjacent to an Objective.'],['Critical',''],['After Combat Damage','Apply Fracture to the target. (If an attack deals 3 or more damage, take 3 additional damage.)']]],
  [318,183,593,278,[['','Ignore Line of Sight.'],['Critical','Apply Slow to the target. (Its next Move is 0 hexes.)']]]],
  abilities:[[18,301,207,388,'command'],[217,301,396,388,'ongoing']]},
 'chars-zaku':{size:[600,400],weapons:[
  [18,197,294,277,[['Critical',''],['After Combat Damage','Apply Fracture to the target. (If an attack deals 3 or more damage, take 3 additional damage.)']]],
  [313,198,580,275,[['Critical',''],['After Combat Damage','You may Dash at TL 0.']]]],
  abilities:[[24,302,205,375,'command'],[216,302,390,375,'ongoing'],[402,302,578,371,'response']]},
 'zaku-line':{size:[595,397],weapons:[
  [13,184,287,272,[['After Combat Damage','Deal Damage 0 to each enemy adjacent to the target.'],['Critical','Damage +1 to those adjacent enemies.']]],
  [303,227,584,271,[['Critical','Damage +1 for each Garrison you have rescued.']]]],
  abilities:[[16,300,196,381,'command'],[208,300,385,381,'response']]},
 'zaku-enforcer':{size:[600,400],weapons:[
  [12,233,297,277,[['Critical','Push the target 2 hexes.']]],
  [311,191,594,276,[['After Attack Roll','Destroy 1 Upgrade on the target.'],['Critical','Apply Slow to the target. (Its next Move is 0 hexes.)']]]],
  abilities:[[10,305,198,387,'command'],[206,305,393,387,'ongoing']]}
};
const classicUnitReminders={
 'guncannon':{command:'Fracture: If an attack deals 3 or more damage to the unit, it takes 3 additional damage.'},
 'guntank':{ongoing:'A normal hit on 4+ becomes a hit on 3+.'},
 'zaku-enforcer':{ongoing:'Roll 1 additional die.'}
};
function classicUnitPreview(t,image){
 const layout=classicUnitLayouts[t.id];
 if(!layout||!t.card.startsWith('assets/cards/units/classic/')||root.GA_I18N?.language!=='en'||root.GA_I18N.cardPath(t.card)!==t.card)return image;
 const [w,h]=layout.size,pct=(v,total)=>(v/total*100).toFixed(4)+'%';
 const box=(r,body,kind)=>{const [x,y,right,bottom]=r;return `<div lang="en" class="ct-unit-en-text ct-unit-en-${kind}" style="left:${pct(x,w)};top:${pct(y,h)};width:${pct(right-x,w)};height:${pct(bottom-y,h)}">${body}</div>`;};
 const tag=(label)=>label?`<b class="ct-unit-en-tag ${label==='Critical'?'critical':label==='COMMAND'?'command':label==='ONGOING'?'ongoing':label==='RESPONSE'?'response':label==='After Attack Roll'?'roll':'combat'}">${esc(label)}</b>`:'';
 const weapons=layout.weapons.map(r=>box(r,r[4].map(([label,text])=>`<div>${tag(label)}${text?`<span>${esc(text)}</span>`:''}</div>`).join(''),'weapon'));
 const abilities=layout.abilities.map(r=>{const kind=r[4],a=t[kind],reminder=classicUnitReminders[t.id]?.[kind];return box(r,`<div>${tag(kind.toUpperCase())}${kind==='command'?`<b class="ct-unit-en-energy">Energy ${esc(a.energy)}</b>`:''}</div><div>${esc(a.textEn)}</div>${reminder?`<small>${esc(reminder)}</small>`:''}`,'ability');});
 return `<div class="ct-preview-unit-en" style="aspect-ratio:${w}/${h}">${image}${weapons.join('')}${abilities.join('')}</div>`;
}
function previewArt(t,isTactic){
 const image=`<img src="${img(t)}" alt="${esc(t.name)}">`;
 if(!isTactic)return classicUnitPreview(t,image);
 const rect=isTactic&&root.GA_I18N?.language==='en'&&t.card.startsWith('assets/cards/tactics/classic/')&&root.GA_I18N.cardPath(t.card)===t.card&&t.textEn&&classicTacticRects[t.id];
 if(!rect)return image;
 const [x,y,right,bottom,color]=rect;
 // Preserve the status reminders printed on these two Thai DEMO cards.
 const reminder={'lock-down':'Slow: This unit can Move 0 hexes on its next activation.','breaking-line':'Fracture: If this unit takes 3 or more damage from a single attack, it takes 3 additional damage.'}[t.id];
 const pct=(value,total)=>(value/total*100).toFixed(4)+'%';
 const style=`left:${pct(x,750)};top:${pct(y,1050)};width:${pct(right-x,750)};height:${pct(bottom-y,1050)};background:${color}`;
 return `<div class="ct-preview-classic-en">${image}<div class="ct-classic-en-text" lang="en" style="${style}"><span>${esc(t.textEn)}${reminder?`<small class="ct-classic-en-reminder">${esc(reminder)}</small>`:''}</span></div></div>`;
}
// View-only list of a saved team (user 2026-12-24): tap a card to enlarge it.
function viewTeam(t){
 if(!t)return;
 const units=t.units.map(id=>C.U.get(id)).filter(Boolean),deck=t.deck.map(id=>C.T.get(id)).filter(Boolean);
 const tile=(c,k,i)=>`<button type="button" class="ct-view-card" data-view="${k}:${i}"><img loading="lazy" src="${img(c)}" alt="${esc(c.name)}"><small>${esc(c.name)}</small></button>`;
 const v=document.createElement('dialog');
 v.className='ct-view-dialog';v.dataset.noLocalize='';
 v.innerHTML=`<header><h2>${esc(t.name)}</h2><button type="button" data-view-close aria-label="${tr('Close','ปิด')}">×</button></header><small>${units.length} UNITS · ${deck.length} TACTICS</small><div class="ct-view-grid ct-view-units">${units.map((c,i)=>tile(c,'u',i)).join('')}</div><div class="ct-view-grid ct-view-tactics">${deck.map((c,i)=>tile(c,'t',i)).join('')}</div>`;
 v.addEventListener('click',e=>{if(e.target.closest('[data-view-close]'))return v.close();const b=e.target.closest('[data-view]');if(!b)return;const [k,i]=b.dataset.view.split(':');preview(k==='u'?units[i]:deck[i],k==='t',k==='u'?units:deck);});
 v.addEventListener('close',()=>v.remove());
 document.body.append(v);v.showModal();
}
function preview(t,isTactic=false,pool=[t]){
 if(!t)return;
 const cards=pool.some(card=>card.id===t.id)?pool.slice():[t];
 let index=cards.findIndex(card=>card.id===t.id),gesture=null;
 const p=document.createElement('dialog');
 p.className=`ct-preview-dialog ${isTactic?'ct-preview-tactic':'ct-preview-unit'}`;
 p.dataset.noLocalize='';
 p.innerHTML=`<div class="ct-preview-nav"><button type="button" data-preview-prev aria-label="${tr('Previous card','การ์ดก่อนหน้า')}">‹</button><span data-preview-index aria-live="polite"></span><button type="button" data-preview-next aria-label="${tr('Next card','การ์ดถัดไป')}">›</button><button type="button" data-preview-close aria-label="${tr('Close','ปิด')}">×</button></div><div class="ct-preview-stage"></div>`;
 const stage=p.querySelector('.ct-preview-stage'),counter=p.querySelector('[data-preview-index]'),prev=p.querySelector('[data-preview-prev]'),next=p.querySelector('[data-preview-next]');
 function renderPreview(){
  const card=cards[index];
  p.setAttribute('aria-label',card.name);
  const others=isTactic?[]:D.otherCards(card);
  stage.classList.toggle('has-other',others.length>0);
  stage.innerHTML=previewArt(card,isTactic)+others.map(c=>`<img class="ct-preview-other" loading="lazy" src="${img(c)}" alt="${esc(c.name)}">`).join('');
  counter.textContent=`${index+1}/${cards.length}`;
  prev.disabled=next.disabled=cards.length<=1;
 }
 function navigate(delta){
  if(cards.length<=1)return;
  index=(index+delta+cards.length)%cards.length;
  renderPreview();
 }
 prev.onclick=()=>navigate(-1);
 next.onclick=()=>navigate(1);
 p.querySelector('[data-preview-close]').onclick=()=>p.close();
 p.addEventListener('keydown',e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();navigate(e.key==='ArrowLeft'?-1:1);}
 });
 stage.addEventListener('pointerdown',e=>{
  if(e.pointerType==='mouse'||e.isPrimary===false){gesture=null;return;}
  gesture={id:e.pointerId,x:e.clientX,y:e.clientY};
 });
 stage.addEventListener('pointerup',e=>{
  if(!gesture||gesture.id!==e.pointerId)return;
  const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;gesture=null;
  if(Math.abs(dx)>=45&&Math.abs(dx)>Math.abs(dy)*1.35)navigate(dx<0?1:-1);
 });
 stage.addEventListener('pointercancel',()=>{gesture=null;});
 renderPreview();
 document.body.append(p);
 p.addEventListener('close',()=>p.remove());
 p.showModal();
}
function closeEditor(){if(pending)return;checkpoint();dialog.close();draft=null;refresh();}
function editAction(action){if(pending)return;const [cmd,id]=action.split(':');if(cmd==='close'){closeEditor();return;}if(cmd==='preview-unit'||cmd==='preview-tactic'){preview(cmd==='preview-unit'?C.U.get(id):C.T.get(id),cmd==='preview-tactic',cmd==='preview-tactic'?tacticPool():unitPool());return;}if(cmd==='back'){step=Math.max(0,step-1);search="";checkpoint();render();return;}if(cmd==='next'){const issue=step===0?C.unitIssue(draft.units):C.deckIssue(draft.units,draft.deck);if(issue){error(issue);return;}step++;search="";checkpoint();render();return;}if(cmd==='save'){const issue=C.validate(draft);if(issue){error(issue);return;}if(draftConflict){error(tr('Draft changed in another tab. Save is blocked to protect both versions.','ร่างถูกแก้ในอีกแท็บ จึงระงับการบันทึกเพื่อป้องกันข้อมูลทับกัน'));return;}const commit=()=>{if(persist(slot,C.clean(draft),savedBase)){forgetDraft(slot,draftBase);draft=null;dialog.close();refresh();}};if(slots[slot])promptGame(slots[slot].corrupted?tr('Overwrite corrupted data? This will replace the original stored data.','บันทึกทับข้อมูลเสียหายหรือไม่? ข้อมูลเดิมจะถูกแทนที่'):tr('Overwrite this slot?','บันทึกทับสล็อตนี้หรือไม่?'),commit);else commit();return;}
 const body=dialog.querySelector('.ct-body'),scroll=body?.scrollTop||0;
 if(cmd==='add-unit'){if(draft.units.length<4&&(!draft.units.includes(id)||C.traits(id).includes('Mass Produced')))draft.units.push(id);}
 if(cmd==='remove-unit')draft.units.splice(Number(id),1);
 if(['add-unit','remove-unit'].includes(cmd)){const invalid=draft.deck.filter(cid=>!C.eligible(C.T.get(cid),draft.units));draft.deck=draft.deck.filter(cid=>!invalid.includes(cid));checkpoint();patchUnits();if(invalid.length)error(`${tr('Removed incompatible cards','นำการ์ดที่ไม่ตรงเงื่อนไขออก')}: ${invalid.map(cid=>C.T.get(cid).name).join(', ')}`);dialog.querySelector('.ct-body').scrollTop=scroll;return;}
 if(cmd==='toggle'){if(draft.deck.includes(id))draft.deck=draft.deck.filter(x=>x!==id);else if(draft.deck.length<maxDeck()&&C.eligible(C.T.get(id),draft.units))draft.deck.push(id);}
 if(cmd==='auto')draft.deck=C.autoDeck(draft.units,Math.random,{legalOnly});if(cmd==='clear')draft.deck=[];if(cmd==='default-icon')draft.icon='';checkpoint();if(step===1&&['toggle','auto','clear'].includes(cmd)){updateTacticSelection(action);return;}render();dialog.querySelector('.ct-body').scrollTop=scroll;
}
// 3/9 pick from a 4/12 pool; the leftover unit and cards are the sideboard. Resolves {units,deck} or null.
const PICK_PREFIX='ga-custom-pick-v1:',PRESETS='ga-pick-presets-v1';
// Saved 3/9 plans per pool (e.g. one per scenario): one tap fills the pick. Keyed by the pool's cards, so every mode finds them.
const poolKey=pool=>[...pool.units].sort().join(',')+'|'+[...pool.deck].sort().join(',');
const loadPresets=()=>{try{return JSON.parse(localStorage.getItem(PRESETS))||{};}catch(_){return {};}};
function pick(pool,{key=null,title='',intro='',check=null,map='',manage=false}={}){return new Promise(resolve=>{
 const maps=[...document.querySelectorAll('#scenario-select [data-scenario] strong')].map(x=>x.textContent.trim());
 const pk=poolKey(pool),presets=()=>(loadPresets()[pk]||[]).filter(x=>!C.pickIssue(pool,x));
 const savePresets=list=>{const all=loadPresets();all[pk]=list;try{localStorage.setItem(PRESETS,JSON.stringify(all));}catch(_){}};
 let s={units:[],deck:[]};try{if(key!==null)s=JSON.parse(localStorage.getItem(PICK_PREFIX+key))||s;}catch(_){}
 if(!Array.isArray(s.units)||!Array.isArray(s.deck)||C.pickIssue(pool,s))s={units:[],deck:[]};
 const p=document.createElement('dialog');p.className='custom-team-editor ct-pick-dialog';p.dataset.noLocalize='';document.body.append(p);
 const tile=(t,isUnit,i)=>{const on=isUnit?s.units.includes(t.id):s.deck.includes(t.id),ok=isUnit||C.eligible(t,s.units);return `<article class="ct-card ${on?'selected':''} ${ok?'':'locked'}"><button class="ct-preview" data-pk="${isUnit?'pu':'pt'}:${t.id}"><img loading="lazy" src="${img(t)}" alt="${esc(t.name)}"></button><strong>${esc(t.name)}</strong>${isUnit?`<small>HP ${t.hp} · VP ${t.vp} · TL ${t.tl}</small>`:`<small>${t.timing} · ${esc(C.requirement(t).label)}</small>`}${button(on?tr('REMOVE','เอาออก'):tr('PICK','เลือก'),'',`data-pk="${isUnit?'u':'d'}:${isUnit?i:t.id}"`)}</article>`;};
 const presetRow=()=>`<div class="ct-presets"><small>PRESET</small>${presets().map((x,i)=>`<span class="ct-preset ${map&&x.map===map?'match':''}"><button type="button" data-pk="preset:${i}">${esc(x.name)}${map&&x.map===map?' ★':''}</button><button type="button" data-pk="unpreset:${i}" aria-label="${tr('Delete preset','ลบ preset')}">×</button></span>`).join('')||`<em>${tr('none yet: pick 3/9, then save','ยังไม่มี: เลือก 3/9 แล้วกดบันทึก')}</em>`}${map?'':`<select class="ct-preset-map" aria-label="${tr('For scenario','สำหรับด่าน')}"><option value="">${tr('Any scenario','ทุกด่าน')}</option>${maps.map(m=>`<option>${esc(m)}</option>`).join('')}</select>`}<input class="ct-preset-name" maxlength="24" placeholder="${esc(map||tr('Preset name','ชื่อ preset'))}" aria-label="${tr('Preset name','ชื่อ preset')}"><button type="button" data-pk="savepreset">${tr('💾 SAVE','💾 บันทึก')}</button></div>`;
 const draw=msg=>{p.innerHTML=`<header class="ct-head"><div><small>${esc(pool.name||'4/12')}</small><h2>${title||tr('PICK 3/9 · REST IS SIDEBOARD','เลือก 3/9 · ที่เหลือเป็น SIDEBOARD')}</h2>${intro}</div><div class="ct-live-count"><small>UNIT ${s.units.length}/3</small><strong>${s.deck.length}<span>/9</span></strong></div></header>${presetRow()}<div class="ct-body"><div class="ct-grid ct-unit-grid">${pool.units.map((id,i)=>tile(C.U.get(id),true,i)).join('')}</div><div class="ct-grid ct-tactic-grid">${pool.deck.map(id=>tile(C.T.get(id),false)).join('')}</div></div><p class="ct-error" role="alert">${esc(msg||'')}</p><footer class="ct-footer">${manage?`<strong class="ct-footer-count">${s.units.length}/3 · ${s.deck.length}/9</strong>${button(tr('DONE','เสร็จ'),'','data-pk="cancel" class="ct-primary"')}`:`${button(tr('CANCEL','ยกเลิก'),'','data-pk="cancel"')}<strong class="ct-footer-count">${s.units.length}/3 · ${s.deck.length}/9</strong>${button(tr('CONFIRM','ยืนยัน'),'','data-pk="ok" class="ct-primary"')}`}</footer>`;};
 // A pick only flips classes, labels and counts in place: re-rendering every card image made the screen flash.
 const update=presetsToo=>{
  p.querySelectorAll('[data-pk^="u:"]').forEach(b=>{const on=picked.includes(Number(b.dataset.pk.slice(2)));b.closest('.ct-card').classList.toggle('selected',on);b.textContent=on?tr('REMOVE','เอาออก'):tr('PICK','เลือก');});
  p.querySelectorAll('[data-pk^="d:"]').forEach(b=>{const id=b.dataset.pk.slice(2),on=s.deck.includes(id),card=b.closest('.ct-card');card.classList.toggle('selected',on);card.classList.toggle('locked',!C.eligible(C.T.get(id),s.units));b.textContent=on?tr('REMOVE','เอาออก'):tr('PICK','เลือก');});
  p.querySelector('.ct-live-count').innerHTML=`<small>UNIT ${s.units.length}/3</small><strong>${s.deck.length}<span>/9</span></strong>`;
  p.querySelector('.ct-footer-count').textContent=`${s.units.length}/3 · ${s.deck.length}/9`;
  p.querySelector('.ct-error').textContent='';
  if(presetsToo){const keep=p.querySelector('.ct-preset-map')?.value;p.querySelector('.ct-presets').outerHTML=presetRow();if(keep!==undefined&&p.querySelector('.ct-preset-map'))p.querySelector('.ct-preset-map').value=keep;}
 };
 const fail=issue=>{p.querySelector('.ct-error').textContent=tr(issue,issues[issue]||issue);};
 // Units are toggled by pool position so Mass Produced duplicates stay distinct.
 let picked=[];for(const id of s.units)picked.push(pool.units.findIndex((u,j)=>u===id&&!picked.includes(j)));
 const done=v=>{resolve(v);p.close();};
 p.addEventListener('click',e=>{const b=e.target.closest('[data-pk]');if(!b)return;e.preventDefault();const [cmd,id]=b.dataset.pk.split(':'),scroll=p.querySelector('.ct-body').scrollTop;
  if(cmd==='cancel')return done(null);
  if(cmd==='pu'||cmd==='pt')return preview(cmd==='pu'?C.U.get(id):C.T.get(id),cmd==='pt');
  if(cmd==='ok'){const issue=C.pickIssue(pool,s)||check?.(s)||'';if(issue){fail(issue);return;}if(key!==null)try{localStorage.setItem(PICK_PREFIX+key,JSON.stringify(s));}catch(_){}return done({units:[...s.units],deck:[...s.deck]});}
  if(cmd==='preset'){const x=presets()[Number(id)];if(x){s={units:[...x.units],deck:[...x.deck]};picked=[];for(const u of s.units)picked.push(pool.units.findIndex((v,j)=>v===u&&!picked.includes(j)));}}
  if(cmd==='unpreset'){const list=presets();list.splice(Number(id),1);savePresets(list);}
  if(cmd==='savepreset'){const issue=C.pickIssue(pool,s);if(issue){fail(issue);return;}const tag=map||p.querySelector('.ct-preset-map')?.value||'',name=(p.querySelector('.ct-preset-name').value.trim()||tag||`Preset ${presets().length+1}`).slice(0,24);savePresets([...presets().filter(x=>x.name!==name),{name,map:tag,units:[...s.units],deck:[...s.deck]}]);}
  if(cmd==='u'){const i=Number(id);picked=picked.includes(i)?picked.filter(x=>x!==i):picked.length<3?[...picked,i]:picked;s.units=picked.map(j=>pool.units[j]);s.deck=s.deck.filter(c=>C.eligible(C.T.get(c),s.units));}
  if(cmd==='d')s.deck=s.deck.includes(id)?s.deck.filter(x=>x!==id):s.deck.length<9?[...s.deck,id]:s.deck;
  update(cmd==='preset'||cmd==='unpreset'||cmd==='savepreset');});
 p.addEventListener('cancel',e=>{e.preventDefault();done(null);});p.addEventListener('close',()=>p.remove());
 draw();p.showModal();});}
let pickCount=0;
// Registers a pick under its own id so both players can pick from the same pool.
function registerPick(pool,s){const id=`custom-pick-${++pickCount}`,t={...C.clean(pool),units:[...s.units],deck:[...s.deck],pool:{units:[...pool.units],deck:[...pool.deck]}};D.customTeams[id]=t;D.teams[id]={name:t.name,short:t.name,color:'#d9b76a',icon:t.icon||C.DEFAULT_ICON,phaseTwoTacticDraw:3};D.tacticDecks[id]=[...t.deck];return id;}
function init(onChoose){choose=onChoose;drawer=document.querySelector('#custom-team-drawer');dialog=document.querySelector('#custom-team-editor');if(!drawer||!dialog)return;drawer.addEventListener('click',e=>{const play=e.target.closest('[data-ct-play]');if(play){const i=Number(play.dataset.ctPlay);const t=slots[i];if(t&&!C.validate(t)){if(!C.isPool(t))choose(`custom-${i+1}`);else pick(t,{key:i}).then(s=>{if(s)choose(registerPick(t,s));});}else openEditor(i);return;}const b=e.target.closest('[data-ct]');if(!b||b.disabled)return;const [cmd,n]=b.dataset.ct.split(':'),i=Number(n);if(cmd==='edit')openEditor(i);if(cmd==='view'){viewTeam(slots[i]);return;}if(cmd==='delete')promptGame(slots[i]?.corrupted?tr('Delete corrupted data?','ลบข้อมูลที่เสียหายหรือไม่?'):tr('Delete this team?','ลบทีมนี้หรือไม่?'),()=>{if(persist(i,null)){forgetDraft(i);refresh();}});if(cmd==='presets'){pick(slots[i],{title:tr('3/9 PRESETS · PLAN PER SCENARIO','PRESET 3/9 · วางแผนแต่ละด่าน'),manage:true});return;}if(cmd==='copy'){const j=slots.findIndex((x,j)=>!x&&!drafts[j]);if(j>=0){persist(j,C.clean(slots[i]),null);}else promptGame(tr('All 5 slots are full.','สล็อตเต็มทั้ง 5 ช่อง'));}if(cmd==='discard')promptGame(tr('Discard this draft? Saved team will not be changed.','ลบร่างนี้หรือไม่? ทีมที่บันทึกแล้วจะไม่เปลี่ยน'),()=>{if(conflictedDrafts.has(i)){unsavedDrafts.delete(i);conflictedDrafts.delete(i);drafts[i]=C.loadDraft(i);}else forgetDraft(i);refresh();});});dialog.addEventListener('click',e=>{const b=e.target.closest('[data-ct]');if(b&&!b.disabled){e.preventDefault();e.stopPropagation();editAction(b.dataset.ct);}});dialog.addEventListener('close',()=>{if(!dialog.open&&draft){checkpoint();draft=null;refresh();}});dialog.addEventListener('cancel',e=>{e.preventDefault();closeEditor();});root.addEventListener('storage',e=>{if(e.key===null||e.key===C.KEY||e.key.startsWith(C.SLOT_PREFIX)||e.key.startsWith(C.DRAFT_PREFIX)){if(dialog.open)return;const picker=drawer.closest('.faction-select')||document.querySelector('#faction-select');if(picker?.classList.contains('show')){syncSlots();C.register(slots);refresh();}}});document.querySelectorAll('[data-ga-lang]').forEach(b=>b.addEventListener('click',()=>queueMicrotask(()=>refresh())));initTeamBuilder();refresh();}
// Home TEAM BUILDER: borrow the same slot list into its own dialog; a tap on a slot edits it instead of starting a game.
function initTeamBuilder(){const tb=document.querySelector('#team-builder-dialog'),btn=document.querySelector('#title-team-builder');if(!tb||!btn)return;const home=drawer.parentNode,next=drawer.nextSibling;btn.onclick=()=>{syncSlots();C.register(slots);tb.append(drawer);drawer.open=true;refresh();tb.showModal();};tb.querySelector('[data-tb-close]').onclick=()=>tb.close();tb.addEventListener('close',()=>home.insertBefore(drawer,next));tb.addEventListener('click',e=>{const play=e.target.closest('[data-ct-play]');if(play){e.stopPropagation();openEditor(Number(play.dataset.ctPlay));}},true);}
root.GA_CUSTOM_UI={init,refresh,preview,viewTeam,confirm:promptGame,pick,registerPick,slots:()=>slots};
})(window);
