(function () {
  "use strict";
  const D = window.GA_DATA;
  const E = window.GA_ENGINE;
  const A = window.GA_AI;
  const $ = selector => document.querySelector(selector);
  // Command recording (user 2026-12-20: replay must be able to RE-RUN a game, not only show it):
  // every die roll and every player decision is captured. Live games push draws onto the tape and
  // choices onto the log; a replay consumes them in the same order, so the same game replays to
  // the same result. The record carries both (match-history buildRecord -> commands/rand).
  const CMD = { on: false, replay: false, log: [], tape: [], ti: 0 };
  // SIM: the dice branch being explored by the invisible copy of the game (ai-sim-host.js). AIX: the AI command being carried
  // out, in that copy or in the real match (see "AI commands" below).
  const HEADLESS = !!globalThis.GA_HEADLESS;
  let SIM = null, AIX = null;
  // RND: THE one randomness source for this game. Never call Math.random directly.
  // Online match (online.js): both browsers run this same game from one seed and replay each other's clicks.
  let online=null;  // {seat:"fed"|"zeon", rng:uint32}
  function seededRandom(){ // mulberry32: its whole state is one number, so a resync can carry it
    let t=online.rng=(online.rng+0x6D2B79F5)>>>0;
    t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;
  }
  function RND() {
    if(SIM)return (simDie()-.5)/10;
    if(AIX)AIX.rolled=true;
    if(online)return seededRandom();
    if (!CMD.on) return Math.random();
    if (CMD.replay) {
      if (CMD.ti >= CMD.tape.length) return Math.random(); // tape exhausted: degrade, never crash
      return CMD.tape[CMD.ti++];
    }
    const v = Math.random();
    CMD.tape.push(v);
    return v;
  }
  function cmdRecord(entry) {
    if (CMD.on && !CMD.replay) CMD.log.push(entry);
  }
  // Update an element to new HTML by patching only what changed: renderAll used to rebuild the board, hand, timeline and
  // unit card on every action, so every image reloaded and every animation restarted (the screen flashed). Elements updated
  // this way take clicks through one delegated listener, never per-node listeners added after a render.
  // Top-level nodes someone else appended (combat FX on the board) are left alone: they remove themselves.
  function morph(el, html) {
    if (!el) return;
    const t = document.createElement("template");
    const svg = el instanceof SVGElement;
    t.innerHTML = svg ? `<svg>${html}</svg>` : html;
    const mine = el._gaNodes ? [...el.childNodes].filter(n => el._gaNodes.has(n)) : [...el.childNodes];
    el._gaNodes = new Set(syncNodes(el, svg ? t.content.firstChild : t.content, mine));
  }
  function syncNodes(dst, src, olds = [...dst.childNodes]) {
    const news = [...src.childNodes];
    const out = news.map((n, i) => {
      const o = olds[i];
      if (!o) return dst.appendChild(n);
      if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) { dst.replaceChild(n, o); return n; }
      if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return o; }
      for (const a of [...o.attributes]) if (!n.hasAttributeNS(a.namespaceURI, a.localName)) o.removeAttributeNS(a.namespaceURI, a.localName);
      for (const a of [...n.attributes]) if (o.getAttributeNS(a.namespaceURI, a.localName) !== a.value) o.setAttributeNS(a.namespaceURI, a.name, a.value);
      syncNodes(o, n);
      return o;
    });
    for (let i = news.length; i < olds.length; i++) olds[i].remove();
    return out;
  }
  let state;
  let mode = null;
  let pendingAttack = null;
  let lastDice = null;
  let menuOpen = false;
  let menuView = "main";
  let contextAnchor = null;
  let contextGesture = null;
  let diceAnimationTimer = null;
  let diceRollInterval = null;
  let activationResumeTimer = null;
  let transitionBusy = false;
  let gameEpoch = 0;
  let matchMode = "hotseat";
  let matchAiMode = "normal";
  let humanTeam = null;
  let aiTeam = null;
  // VS CLAUDE: Claude plays the AI side. It decides each activation through GA_CLAUDE
  // (claude-ai.js); the built-in AI still carries out the clicks and fills any gap.
  let claudeMatch = false, claudeForecast = null, claudeForecastStreak = 0, claudePlan = null, claudeWaiting = false, claudeAttackList = [], claudeAttackUnit = null, ccClock = false, ccEnforce = false;
  // Per-game memory for the model's own team plan (2026-12-22): role meters, the intents it
  // wrote for each unit, and an audit of intents that never happened. Not rules - the model
  // still chooses; these only make its own promises and their outcome visible next turn.
  const claudeMeter = new Map();
  let claudeLedger = [], claudePlanAudit = [], claudePlanByUnit = new Map();
  let matchFactions = { fed:"fed", zeon:"zeon" };
  let selectedScenarioId = D.map?.id || "sleeping-leviathan";
  let aiThinkingTimer = null;
  let aiBusy = false;
  let aiPerforming = false;
  let aiPreferredTargetKey = null;
  let claudeCommandHexKey = null; // hex the AI model picked for its Command (BIT Stave Direct etc.); used once by exSelectHex
  let aiResponsePending = false;
  let aiEffectPending = false;
  // True from the AI's attack declaration until the whole attack (post-combat Responses such as Counter Attack included) resolves.
  let aiAttackResolving = false;
  let attackTargetingBusy = false;
  let targetingFxTimer = null;
  let targetingFxFrame = null;
  let targetingFxFailsafeTimer = null;
  let targetingFxGroup = null;
  let targetingFxCompletion = null;
  let movementDraft = null;
  let advanceUndo = null;
  let responseModalRestoreFocus = null;
  let soundMuted = false;
  // SETTING > Sound: music and SFX levels (0-1) scale each player's base volume; kept per browser.
  const VOLUME_KEY = "ga-volume-v1";
  let volume = { music: 1, sfx: 1 };
  try { volume = { ...volume, ...JSON.parse(localStorage.getItem(VOLUME_KEY) || "{}") }; } catch (_) { /* defaults */ }
  soundMuted = !!volume.muted; // mute and battle song are kept with the levels (and follow the account via sync.js)
  const saveSound = () => { volume.muted = soundMuted; volume.song = BGM.getSelection(); try { localStorage.setItem(VOLUME_KEY, JSON.stringify(volume)); } catch (_) { /* private mode */ } };
  // Music plays only while the page is visible and focused: paused on hide/blur, the same tracks resume on return.
  const musicTracks = new Set(), pausedAway = new Set();
  const focused = () => !document.hidden && document.hasFocus();
  const musicAway = () => musicTracks.forEach(a => { if (!a.paused) { a.pause(); pausedAway.add(a); } });
  const musicBack = () => { if (!focused()) return; pausedAway.forEach(a => a.play()?.catch?.(() => {})); pausedAway.clear(); };
  document.addEventListener("visibilitychange", () => document.hidden ? musicAway() : musicBack());
  window.addEventListener("blur", musicAway);
  window.addEventListener("focus", musicBack);
  let losInspection = { enabled:false };
  // Game save + TRAINING (see packGame below); declared here because resetGame/renderAll use them.
  const SAVE_KEY="ga-save-v1",REPLAY_KEY="ga-replay-v1",REPLAY_SAVE_MAX=590000,MAX_UNDO=60,MAX_PINS=8;
  let trainingNext=false,undoStack=[],pins=[],idleTimer=0;
  const packReplacer=(k,v)=>v instanceof Set?{__set:[...v]}:v instanceof Map?{__map:[...v]}:v;
  const unpackReviver=(k,v)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===1?("__set" in v?new Set(v.__set):"__map" in v?new Map(v.__map):v):v;
  const AI_PACE = Object.freeze({ firstTurn: 1450, turnStart: 1200, target: 650, poll: 900, between: 620, finish: 820 });
  const AI_WATCHDOG_ATTEMPTS = 12;

  function activeUnit() { return state.units.find(unit => unit.id === state.activeUnitId); }
  function commandUsageMap() {
    const activation=state?.activation;
    if(!activation)return {};
    if(!activation.commandUsed||typeof activation.commandUsed!=="object"||Array.isArray(activation.commandUsed))activation.commandUsed={};
    return activation.commandUsed;
  }
  function commandAbilityUsed(ability) { return !!(ability?.id&&commandUsageMap()[ability.id]); }
  function hasPendingAttackOpportunity(unit) {
    if(!state?.activation?.actionUsed)return true;
    // Checkmate can still matter after the Primary Action if Red Comet can still
    // make Crimson Execution's free Heat Hawk attack in this activation.
    if((unit?.originalId||unit?.id)==="red-comet-zaku"){
      const owner=unit.team;
      const crimsonReady=state.hands?.[owner]?.includes("crimson-execution")&&!state.usedTactics?.has(`${owner}:crimson-execution`)&&!state.activation.tacticUsed?.[owner];
      if(crimsonReady)return true;
    }
    return false;
  }
  function attackPrepCommandExpired(unit,ability) {
    return ["full-power","checkmate","mazin-power","machu-kira-kira","nyaan-focus"].includes(ability?.id)&&!hasPendingAttackOpportunity(unit);
  }
  function canUseCommandAbility(unit,ability) { return !!ability&&!commandAbilityUsed(ability)&&unit.energy>=Math.max(0,ability.energy||0)&&!attackPrepCommandExpired(unit,ability); }
  function pendingMovementEnergyGain(unit) {
    const draft=movementDraft;
    if(!unit||!draft?.placed||draft.unitId!==unit.id)return 0;
    return state?.energy?.some(item=>item.q===unit.q&&item.r===unit.r)?1:0;
  }
  function canUseCommandAbilityFromMenu(unit,ability) {
    if(!ability||commandAbilityUsed(ability)||attackPrepCommandExpired(unit,ability))return false;
    if(ability.id==="hunters-edge"&&!E.allEnemies(state,unit).some(enemy=>E.distance(unit,enemy)===1))return false;
    return unit.energy+pendingMovementEnergyGain(unit)>=Math.max(0,ability.energy||0);
  }
  function commandEnergyLabel(unit,ability) {
    const cost=Math.max(0,ability?.energy||0);
    if(!cost)return "COMMAND";
    const pending=pendingMovementEnergyGain(unit);
    return pending&&unit.energy<cost&&unit.energy+pending>=cost?`⚡${cost} · AFTER MOVE`:`⚡${cost}`;
  }
  function clearAdvanceUndo(unit=null) {
    if(!advanceUndo)return false;
    if(unit&&advanceUndo.unitId!==unit.id)return false;
    advanceUndo=null;
    return true;
  }
  function captureAdvanceUndo(unit,draft) {
    if(!unit||!draft||draft.movementType!=="advance"||draft.origin?.zone!=="board"||isAiTeam(unit.team))return null;
    return {
      unitId:unit.id,
      origin:{q:draft.origin.q,r:draft.origin.r,zone:draft.origin.zone},
      energy:unit.energy,
      upgrades:{...unit.upgrades},
      inactiveShields:unit.inactiveShields||0,
      nextAt:unit.nextAt,
      activation:{
        advanced:!!(draft.activationBefore?.advanced),
        actionUsed:!!(draft.activationBefore?.actionUsed),
        timelineSpent:Number(draft.activationBefore?.timelineSpent)||0
      },
      objectives:(state.objectives||[]).map(item=>({...item})),
      energyTokens:(state.energy||[]).map(item=>({...item})),
      upgradeTokens:(state.upgrades||[]).map(item=>({...item})),
      log:[...(state.log||[])],
      justDeployedUnitId:state.justDeployedUnitId
    };
  }
  function canUndoAdvance(unit) {
    return !!(advanceUndo&&unit&&advanceUndo.unitId===unit.id&&state?.activeUnitId===unit.id&&unit.zone==="board"&&!movementDraft&&!mode&&!attackResolutionBusy());
  }
  function undoAdvanceMove() {
    const unit=activeUnit();
    if(!canUndoAdvance(unit))return false;
    const snapshot=advanceUndo;
    advanceUndo=null;
    unit.q=snapshot.origin.q;unit.r=snapshot.origin.r;unit.zone=snapshot.origin.zone;
    unit.energy=snapshot.energy;unit.upgrades={...snapshot.upgrades};unit.inactiveShields=snapshot.inactiveShields;unit.nextAt=snapshot.nextAt;
    if(snapshot.objectives)state.objectives=snapshot.objectives.map(item=>({...item}));
    state.energy=snapshot.energyTokens.map(item=>({...item}));
    state.upgrades=snapshot.upgradeTokens.map(item=>({...item}));
    state.activation.advanced=snapshot.activation.advanced;
    state.activation.actionUsed=snapshot.activation.actionUsed;
    state.activation.timelineSpent=snapshot.activation.timelineSpent;
    state.justDeployedUnitId=snapshot.justDeployedUnitId;
    state.log=[...snapshot.log];
    mode=null;menuOpen=true;menuView="main";
    addLog(`${unit.name} ใช้ UNDO MOVE — ย้อน Advance กลับตำแหน่งเดิม`);
    renderAll();
    focusCameraOnUnit(unit);
    return true;
  }
  function markCommandAbilityUsed(ability) { if(ability?.id)commandUsageMap()[ability.id]=true; }
  function factionForSide(team) { return state?.factions?.[team] || matchFactions[team] || team; }
  function teamMeta(team) { return D.teams[factionForSide(team)] || D.teams[team]; }
  function teamName(team) { return teamMeta(team).name; }
  const SIDE_COLORS = Object.freeze({ blue:"#36b7ff", red:"#ff405a" });
  function sidePalette(team) { return E.matchSidePalette(state?.factions||matchFactions,team); }
  function sideColor(team) { return SIDE_COLORS[sidePalette(team)]; }
  function addLog(message) { state.log.unshift(message); state.log = state.log.slice(0, 14); (state.history||=[]).push(`P${state.phase} R${state.round}: ${message}`); }
  function totalUpgrades(unit) { return Object.values(unit.upgrades).reduce((a,b) => a+b, 0); }
  function getTactic(id,ownerTeam=null) {
    const card=D.tactics.find(item => item.id === id);
    return card&&ownerTeam?{...card,ownerTeam}:card;
  }
  function tacticOwner(card,fallback=null) { return card?.ownerTeam||fallback||activeUnit()?.team; }
  function factionHasTactic(side,id) { return E.tacticCardIds(factionForSide(side)).includes(id); }
  function isUsed(id,team=null) { return team ? state.usedTactics.has(`${team}:${id}`) : ["fed","zeon"].some(side=>state.usedTactics.has(`${side}:${id}`)); }
  function inHand(team,id) { return state.hands?.[team]?.includes(id); }
  function responseCardReady(team,id) {
    return !!team&&factionHasTactic(team,id)&&inHand(team,id)&&!isUsed(id,team)&&!state.activation.tacticUsed[team];
  }

  // EX-02 selections are explicit effects, not standard movement or extra activations.
  // Scope the Newtype lock to the attack resolution, including nested movement/defeat Responses.
  function uniCombatBlocked(team){return (state.uniCombatScopes||[]).some(scope=>E.responsesBlocked(scope.attacker,scope.targets,team));}
  function uniScopedOptions(attacker,targets,options){
    if(options.uniScoped||![attacker,...targets].some(u=>(u?.originalId||u?.id)==="unicorn-gundam"))return options;
    const scope={attacker,targets:[...targets]};(state.uniCombatScopes||(state.uniCombatScopes=[])).push(scope);let finished=false;
    return {...options,uniScoped:true,onComplete:()=>{if(finished)return;finished=true;state.uniCombatScopes=(state.uniCombatScopes||[]).filter(x=>x!==scope);options.onComplete?.();}};
  }
  function uniInRange(actor,target,range){return E.distance(actor,target)<=range&&E.hasLineOfSight(state,actor,target);}
  function uniTargets(unit){return state.units.filter(t=>t!==unit&&t.zone==="board"&&uniInRange(unit,t,3));}
  function uniType(unit,id){return (unit?.originalId||unit?.id)===id;}
  function uniRouteTargets(unit,label){return label==="Critical Rescue"?state.garrisons.filter(g=>g.team===unit.team):uniType(unit,"delta-plus")?E.allEnemies(state,unit):[];}
  // Route planning for Blitzing Slash is optional; normal Move/Dash keeps the
  // shared destination selection and preview flow. Energy can be picked up at the endpoint.
  function uniCanPlanBlitz(unit,original){
    return uniType(unit,"delta-plus")&&!isAiTeam(unit.team)&&!uniCombatBlocked(unit.team)&&original?.type==="move"&&original.targets.size>0&&E.allEnemies(state,unit).length>0&&(unit.energy>0||state.energy.some(h=>original.targets.has(E.key(h.q,h.r))));
  }
  function uniRouteMode(unit,original){
    const path=[{q:unit.q,r:unit.r}];mode={...original,type:"uni-path",original,path,pathCost:0};uniRefreshPath(unit);menuOpen=true;renderAll();return true;
  }
  function uniRefreshPath(unit){
    const opts=mode.original.reachOptions||{};const steps=E.pathSteps(state,unit,mode.path,mode.original.allowance,opts);
    mode.steps=steps;mode.targets=new Set(steps.map(h=>E.key(h.q,h.r)));mode.affected=E.pathAdjacentTargets(mode.path,uniRouteTargets(unit,mode.original.label));
    const end=mode.path.at(-1);mode.canEnd=mode.path.length>1&&mode.original.targets.has(E.key(end.q,end.r));
  }
  function uniPathClick(q,r){const unit=modeUnit(),step=mode.steps.find(h=>h.q===q&&h.r===r);if(!step)return;mode.path.push({q,r});mode.pathCost=step.cost;uniRefreshPath(unit);renderAll();}
  function uniPathBack(){if(mode.path.length<=1)return;const unit=modeUnit();mode.path.pop();let cost=0;for(let i=1;i<mode.path.length;i++){const next=mode.path[i];cost=E.pathSteps(state,unit,mode.path.slice(0,i),mode.original.allowance,mode.original.reachOptions||{}).find(h=>h.q===next.q&&h.r===next.r)?.cost||0;}mode.pathCost=cost;uniRefreshPath(unit);renderAll();}
  function uniPathConfirm(){if(!mode?.canEnd)return;const {path,original}=mode,end=path.at(-1);mode=original;mode.selectedPath=path;completeMove(end.q,end.r);}
  function uniPathNormal(){if(mode?.type!=="uni-path"||mode.original.label==="Critical Rescue")return;mode=mode.original;menuOpen=true;renderAll();}
  function uniPathCancel(){const original=mode.original;mode=null;menuOpen=true;menuView=original.returnMenu||"main";original.onCancel?.();renderAll();}
  function uniChooseRoute(unit,original,q,r){
    const opts=original.reachOptions||{},destination={q,r};
    if(original.label==="Critical Rescue"||(uniType(unit,"delta-plus")&&isAiTeam(unit.team)&&unit.energy>0&&!uniCombatBlocked(unit.team)))return E.bestMovementPath(state,unit,original.allowance,opts,destination,uniRouteTargets(unit,original.label))||E.shortestMovementPath(state,unit,original.allowance,opts,destination);
    return E.shortestMovementPath(state,unit,original.allowance,opts,destination);
  }
  function uniBlitz(unit,path,done){
    if(!uniType(unit,"delta-plus")||unit.zone!=="board"||unit.energy<1||uniCombatBlocked(unit.team)){done();return;}
    const targets=E.pathAdjacentTargets(path,E.allEnemies(state,unit));if(!targets.length){done();return;}
    const play=()=>{clearAdvanceUndo(unit);unit.energy--;addLog(`Blitzing Slash: Damage 1 × ${targets.length}`);const queue=targets.slice().sort((a,b)=>Number(b.entityType==="rws")-Number(a.entityType==="rws"));const next=()=>{const t=queue.shift();if(!t){renderAll();done();return;}if(t.weapons&&t.zone!=="board"||t.entityType==="rws"&&t.zone!=="board"||!t.weapons&&!t.entityType&&!state.garrisons.includes(t)){next();return;}exDeal(unit,t,1,"Blitzing Slash",next);};next();};
    clearAdvanceUndo(unit);if(isAiTeam(unit.team)){play();return;}
    exChoose(unit.team,[{name:`Damage 1 × ${targets.length} (${targets.map(t=>t.name||"Garrison").join(", ")})`}],"Blitzing Slash · Energy 1",play,done,undefined,undefined,"Skip Ability");
  }
  function uniSupply(unit,done){if(!uniType(unit,"torohachi")||unit.zone!=="board"||uniCombatBlocked(unit.team)){done();return;}const play=()=>{grantUpgrade(unit,"shield",1);addLog("Supply: Shield Upgrade +1");renderAll();done();};if(isAiTeam(unit.team)){play();return;}exChoose(unit.team,[{name:"Shield Upgrade +1"}],"Supply · After Rescue",play,done,undefined,undefined,"Skip Ability");}
  function uniRescuePath(unit,path,done){
    const targets=E.pathAdjacentTargets(path,state.garrisons.filter(g=>g.team===unit.team));const next=()=>{const target=targets.shift();if(!target||unit.zone!=="board"){renderAll();done();return;}if(!state.garrisons.includes(target)){next();return;}state.garrisons=state.garrisons.filter(g=>g!==target);state.vp[unit.team]+=D.rules.rescue.vp;E.recordGarrisonRescue(state,unit);addLog(`Critical Rescue: +${D.rules.rescue.vp} VP`);uniSupply(unit,next);};next();
  }
  function uniUpgradeChoice(unit,types,label,done,skip=null){exChoose(unit.team,types.map(type=>({name:type.toUpperCase(),type})),label,x=>done(x.type),skip,x=>x.name,x=>A.chooseUpgrade(unit,false)===x.type?2:1);}
  function uniTransfer(unit,target,spend){
    const types=["shield","speed","strength"],initial={...unit.upgrades},totals=Object.fromEntries(types.map(t=>[t,(unit.upgrades[t]||0)+(target.upgrades[t]||0)])),draft={...initial};
    const apply=()=>{spend();for(const t of types){const delta=draft[t]-initial[t];if(delta>0)E.transferUpgrade(target,unit,t,delta);else if(delta<0)E.transferUpgrade(unit,target,t,-delta);}addLog(`Material Transfer: ${unit.name} ↔ ${target.name}`);closeModal();renderAll();};
    if(isAiTeam(unit.team)){
      const splits=[];for(let a=0;a<=totals.shield;a++)for(let b=0;b<=totals.speed;b++)for(let c=0;c<=totals.strength;c++)splits.push({id:`shield${a}-speed${b}-strength${c}`,shield:a,speed:b,strength:c});
      aiDecide(unit.team,"Material Transfer: keep",splits,splits.find(x=>x.strength===0&&x.speed===Math.min(1,totals.speed)&&x.shield===Math.min(2,totals.shield)),x=>{Object.assign(draft,{shield:x.shield,speed:x.speed,strength:x.strength});apply();});return;
    }
    const modal=ensureModal();modal.dataset.owner=unit.team;const render=()=>{modal.innerHTML=`<div class="modal-card"><span class="eyebrow">MATERIAL TRANSFER</span><h2>${unit.name} ↔ ${target.name}</h2><p>จัดสรร Upgrade โดยยอดรวมแต่ละประเภทไม่เปลี่ยน</p>${types.map(t=>`<div class="modal-actions"><button class="action-btn" data-transfer="${t}:1" ${draft[t]>=totals[t]?"disabled":""}>‹</button><span>${draft[t]} · ${t.toUpperCase()} · ${totals[t]-draft[t]}</span><button class="action-btn" data-transfer="${t}:-1" ${draft[t]<=0?"disabled":""}>›</button></div>`).join("")}<div class="modal-actions"><button class="primary-btn" data-transfer-confirm>Confirm</button><button class="action-btn" data-transfer-cancel>Cancel</button></div></div>`;modal.classList.add("show");lockResolutionModal(modal);modal.querySelectorAll("[data-transfer]").forEach(b=>b.onclick=()=>{const [t,d]=b.dataset.transfer.split(":");draft[t]=Math.max(0,Math.min(totals[t],draft[t]+Number(d)));render();});modal.querySelector("[data-transfer-confirm]").onclick=apply;modal.querySelector("[data-transfer-cancel]").onclick=()=>{closeModal();renderAll();};};render();
  }
  function uniCommandIssue(card,unit){
    if(card.id==="full-system-burn"&&!unit.londoBell)return "Londo Bell only";
    if(card.id==="special-ops"&&!state.units.some(t=>t.team===unit.team&&t.zone==="board"&&t.londoBell))return "No Londo Bell unit on battlefield";
    if(card.id==="psycho-frame-overload"&&(!totalUpgrades(unit)||!E.allEnemies(state,unit).some(t=>uniInRange(unit,t,2))))return "No eligible enemy / Upgrade";
    if(card.id==="swift-appropriation"&&!uniTargets(unit).some(t=>t.energy||totalUpgrades(t)))return "No eligible unit";
    if(card.id==="critical-rescue"&&!E.reachable(state,unit,5).size)return "No legal movement";
    return "";
  }
  function uniUseTactic(card,unit){
    if(uniCommandIssue(card,unit))return;const commit=()=>markCommand(card),types=["shield","speed","strength"];
    if(card.id==="psycho-frame-overload"){exChoose(unit.team,E.allEnemies(state,unit).filter(t=>uniInRange(unit,t,2)),card.name,t=>{commit();exDeal(unit,t,totalUpgrades(unit),card.name,()=>renderAll());},()=>renderAll(),t=>t.name||"Garrison",exEnemyScore);return;}
    if(card.id==="critical-rescue"){startMoveFor(unit,5,0,card.name,moved=>{if(!moved)return;commit();const path=unit.lastMovePath||[{q:unit.q,r:unit.r}];afterUnitMove(unit,"tactic",()=>uniRescuePath(unit,path,()=>renderAll()),moved);},{pathTracking:true});return;}
    if(card.id==="swift-appropriation"){exChoose(unit.team,uniTargets(unit).filter(t=>t.energy||totalUpgrades(t)),card.name,t=>{const eligible=types.filter(k=>t.upgrades[k]>0);const take=k=>{commit();if(t.energy>0){t.energy--;unit.energy++;}if(k){E.transferUpgrade(t,unit,k,1);if(typeof queueUnitStateFx==="function")queueUnitStateFx(unit,"upgrade",`+${k.toUpperCase()}`);}renderAll();};if(eligible.length)uniUpgradeChoice(unit,eligible,card.name,take,()=>renderAll());else take(null);},()=>renderAll(),t=>`${t.name} · E${t.energy} · U${totalUpgrades(t)}`,t=>Number(t.team!==unit.team)*10+totalUpgrades(t)+t.energy);return;}
    if(card.id==="on-site-integration"){uniUpgradeChoice(unit,types,card.name,t=>{commit();grantUpgrade(unit,t,1);renderAll();},()=>renderAll());return;}
    if(card.id==="salvage-systems"){commit();unit.hp=Math.min(unit.maxHp,unit.hp+3);if(unit.hp===unit.maxHp)unit.energy++;renderAll();return;}
    if(card.id==="full-system-burn"){commit();unit.movementBonus=(unit.movementBonus||0)+3;unit.temporaryHover=true;renderAll();return;}
    if(card.id==="special-ops"){
      const allies=state.units.filter(t=>t.team===unit.team&&t.zone==="board"&&t.londoBell),draft=[];const choose=()=>{const remaining=allies.filter(t=>!draft.some(x=>x.unit===t)),available=types.filter(t=>!draft.some(x=>x.type===t));const finish=()=>{if(draft.length){commit();draft.forEach(x=>grantUpgrade(x.unit,x.type,1));}renderAll();};if(!remaining.length||!available.length||draft.length>=3){finish();return;}exChoose(unit.team,remaining,card.name,t=>uniUpgradeChoice(t,available,card.name,k=>{draft.push({unit:t,type:k});choose();},choose),finish,t=>t.name,t=>t.vp);};choose();return;
    }
  }
  function uniOfferSynchrony(attacker,targets,weapon,done){
    if(uniCombatBlocked(attacker.team)||E.responsesBlocked(attacker,targets,attacker.team)){done();return;}
    const sources=state.units.filter(u=>uniType(u,"unicorn-gundam")&&u!==attacker&&u.team===attacker.team&&u.zone==="board"&&u.energy>0&&u.upgrades.strength>0&&uniInRange(u,attacker,3));
    if(!sources.length){done();return;}
    exChoose(attacker.team,sources,"Psycho-Frame Synchrony · Energy 1",u=>{u.energy--;weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+u.upgrades.strength;addLog(`Psycho-Frame Synchrony: Strength +${u.upgrades.strength}`);renderAll();done();},done,u=>`${u.name} +${u.upgrades.strength}`,u=>u.upgrades.strength,"Skip Ability");
  }
  function uniReacquisition(attacker,defender,weapon,result,done){
    if(!result||result.reacquisitionOffered){done();return;}result.reacquisitionOffered=true;
    const targets=result.sharedThreshold?(attacker.lastAoeTargets||[defender]):[defender];
    if((state.factions?.[attacker.team]!=="unicorn"&&!state.hands?.[attacker.team]?.includes("target-reacquisition"))||E.responsesBlocked(attacker,targets,attacker.team)||!responseCardReady(attacker.team,"target-reacquisition")){done();return;}
    const classifications=targets.map(t=>E.attackResultFromDice(state,attacker,t,weapon,result.dice).results);
    const choices=result.dice.map((d,i)=>i).filter(i=>classifications.every(r=>r[i]==="miss"));if(!choices.length){done();return;}
    const card=getTactic("target-reacquisition",attacker.team),apply=indices=>{if(!indices.length){done();return;}useResponse(card);const dice=[...result.dice];indices.forEach(i=>dice[i]=Math.floor(RND()*10)+1);const fresh=E.attackResultFromDice(state,attacker,defender,weapon,dice,{criticalEffectsDisabled:result.criticalEffectsDisabled});Object.assign(result,{dice:fresh.dice,results:fresh.results,hits:fresh.hits,criticals:fresh.criticals,damage:fresh.damage,criticalBonusDamage:fresh.criticalBonusDamage});if(result.sharedThreshold)result.aoeDisplay=sharedAoeDiceDisplay(attacker,weapon,result.dice,targets);if(indices.length>=3&&state.tacticDecks[attacker.team].length){state.hands[attacker.team].push(state.tacticDecks[attacker.team].shift());addLog("Target Reacquisition: Draw 1");}lastDice=result;addLog(`Target Reacquisition: Reroll ${indices.length}`);renderAll();showDiceRoll(result,"TARGET REACQUISITION",done,{sharedThreshold:!!result.sharedThreshold,aoeDisplay:result.aoeDisplay,manualClose:!isAiTeam(attacker.team),aiRoll:isAiTeam(attacker.team)});};
    openResponse([card],()=>{closeModal();if(isAiTeam(attacker.team)){apply(choices);return;}const selected=new Set(choices),modal=ensureModal();modal.dataset.owner=attacker.team;modal.innerHTML=`<div class="modal-card newtype-modal"><h2>Target Reacquisition</h2><p>เลือก Miss ที่ต้องการทอยใหม่</p><div class="reroll-picker">${choices.map(i=>`<button class="selected" data-reacq="${i}"><span class="die miss">${result.dice[i]}</span><small>Die ${i+1}</small></button>`).join("")}</div><div class="modal-actions"><button class="primary-btn" data-reacq-confirm>Confirm Reroll</button><button class="action-btn" data-reacq-cancel>Cancel</button></div></div>`;modal.classList.add("show");lockResolutionModal(modal);modal.querySelectorAll("[data-reacq]").forEach(b=>b.onclick=()=>{const i=Number(b.dataset.reacq);if(selected.has(i))selected.delete(i);else selected.add(i);b.classList.toggle("selected",selected.has(i));});modal.querySelector("[data-reacq-confirm]").onclick=()=>{closeModal();apply([...selected]);};modal.querySelector("[data-reacq-cancel]").onclick=()=>{closeModal();done();};},done,{attacker,defenders:targets,misses:choices.length,damage:result.damage});
  }
  function exUnitId(unit){return unit?.originalId||unit?.id;}
  function exChoose(owner,options,label,onChoose,onSkip=null,format=x=>x.name||`${x.q},${x.r}`,score=x=>0,skipLabel="‹ Back / Skip"){
    if(!options.length){if(onSkip)onSkip();return false;}
    if(onSkip&&timedOut(owner)){onSkip();return false;} // OPRG 6.9.7: no discretionary decisions at 0:00
    if(CMD.on&&CMD.replay){ // a re-run answers from the recorded stream; a mismatch hands control back
      const cmd=CMD.cmds[CMD.ci];
      if(cmd&&cmd.t==="choose"&&cmd.label===label){
        CMD.ci++;
        if(cmd.skip){onSkip?.();return true;}
        const i=Math.min(Math.max(cmd.i||0,0),options.length-1);
        onChoose(options[i]);return true;
      }
      CMD.replay=false;CMD.stopped="choice mismatch at "+label;
    }
    if(HEADLESS||isAiTeam(owner)){aiDecide(owner,label,options,options.slice().sort((a,b)=>score(b)-score(a))[0],x=>x?onChoose(x):onSkip(),{skip:!!onSkip});return true;}
    const modal=ensureModal();modal.dataset.owner=owner;
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">${label}</span><h2>เลือก / SELECT</h2><div class="modal-actions">${options.map((x,i)=>`<button class="primary-btn" data-ex-choice="${i}">${format(x)}</button>`).join("")}${onSkip?`<button class="action-btn" data-ex-skip>${skipLabel}</button>`:""}</div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelectorAll("[data-ex-choice]").forEach(btn=>btn.addEventListener("click",()=>{closeModal();const i=Number(btn.dataset.exChoice);cmdRecord({t:"choose",label,keys:options.map(x=>String(x.id??format(x))),i});onChoose(options[i]);}));
    modal.querySelector("[data-ex-skip]")?.addEventListener("click",()=>{closeModal();cmdRecord({t:"choose",label,keys:options.map(x=>String(x.id??format(x))),skip:true});onSkip();});return true;
  }
  function exSelectHex(actor,cells,label,onChoose,onCancel=null,score=null,previewRws=null){
    if(!cells.length){if(onCancel)onCancel();return false;}
    if(CMD.on&&CMD.replay){ // a re-run picks the recorded hex; a mismatch hands control back
      const cmd=CMD.cmds[CMD.ci];
      if(cmd&&cmd.t==="hex"&&cmd.label===label){
        CMD.ci++;
        const picked=cells.find(h=>E.key(h.q,h.r)===cmd.pick);
        if(picked){onChoose(picked);return true;}
      }
      CMD.replay=false;CMD.stopped="hex mismatch at "+label;
    }
    if(isAiTeam(actor.team)){const picked=claudeCommandHexKey&&cells.find(h=>E.key(h.q,h.r)===claudeCommandHexKey);claudeCommandHexKey=null;if(picked){onChoose(picked);return true;}const choice=cells.slice().sort((a,b)=>(score?score(b)-score(a):A.positionScore(state,actor,b.q,b.r,D,E)-A.positionScore(state,actor,a.q,a.r,D,E)))[0];aiDecide(actor.team,label,cells,choice,h=>h?onChoose(h):onCancel(),{skip:!!onCancel&&/\(2\/2\)/.test(label)});return true;}
    mode={type:"ex-hex",unitId:actor.id,targets:new Set(cells.map(h=>E.key(h.q,h.r))),hint:label,callback:onChoose,onCancel,required:!onCancel,returnMenu:"main",previewRws,previewHex:null};menuOpen=true;renderAll();return true;
  }
  // Selecting an RWS destination is a draft; only Confirm invokes the effect.
  function exPickHex(q,r){
    if(mode?.type!=="ex-hex"||!mode.targets.has(E.key(q,r)))return false;
    if(mode.previewRws){mode.previewHex={q,r};renderAll();return true;}
    const cb=mode.callback,rec={t:"hex",label:mode.hint,keys:[...mode.targets],pick:E.key(q,r)};mode=null;cmdRecord(rec);cb({q,r});renderAll();return true;
  }
  function exConfirmRwsMove(){
    if(mode?.type!=="ex-hex"||!mode.previewRws||!mode.previewHex)return false;
    const draft=mode,hex=draft.previewHex;
    if(!draft.targets.has(E.key(hex.q,hex.r))||!E.emptyHex(state,hex.q,hex.r)){draft.previewHex=null;renderAll();return false;}
    mode=null;draft.callback(hex);renderAll();return true;
  }
  function exAdjustRwsMove(){
    if(mode?.type!=="ex-hex"||!mode.previewRws)return false;
    mode.previewHex=null;renderAll();return true;
  }
  function exCancelRwsMove(){
    if(mode?.type!=="ex-hex"||!mode.previewRws||mode.required)return false;
    const onCancel=mode.onCancel,back=mode.returnMenu||"main";
    mode=null;menuOpen=true;menuView=back;onCancel?.();renderAll();return true;
  }
  function exEnemyScore(target){return (target.hp===1?30:0)+(target.vp||2)*3+Math.max(0,(target.maxHp||1)-target.hp);}
  function exDeal(source,target,amount,label,done=()=>{}){
    if(target.entityType==="rws"||!target.weapons){damageGarrison(source,target,amount,label);renderAll();done();return;}
    if(target.zone!=="board"){done();return;}
    damageUnitResolved(source,target,amount,label,"ability",done);
  }
  function exAdjacentDamage(actor,rws,includeAll,label,done){
    if(rws.zone!=="board"){done();return;}
    const targets=(includeAll?E.allEnemies(state,rws):E.livingEnemies(state,rws)).filter(t=>E.distance(rws,t)===1);
    if(!targets.length){done();return;}
    exChoose(actor.team,targets,label,t=>exDeal(rws,t,1,label,done),null,t=>t.name||"Garrison",exEnemyScore);
  }
  function exDroneResponse(actor,rws,done){
    if(rws.rwsType!=="isvara"||rws.zone!=="board"||uniCombatBlocked(rws.team)){done();return;}
    const targets=E.livingEnemies(state,rws).filter(t=>E.distance(rws,t)===1);
    if(!targets.length){done();return;}
    exChoose(rws.team,targets,`BEAM SABER DRONES · ${rws.team==="fed"?"PLAYER 1":"PLAYER 2"} · RESPONSE · DAMAGE 1`,target=>{
      addLog(`Beam Saber Drones · RESPONSE: ${target.name} · Damage 1`);
      exDeal(rws,target,1,"Beam Saber Drones",()=>{renderAll();done();});
    },done,t=>`${t.name} · Damage 1`,exEnemyScore,"Skip Ability");
  }
  function exPlacementScore(actor,rws,h){
    const friends=state.units.filter(u=>u.team===rws.team&&u.zone==="board"), foes=E.livingEnemies(state,rws);
    const nearFriends=friends.filter(u=>E.distance(u,h)===1).length,nearFoes=foes.filter(u=>E.distance(u,h)===1).length;
    const distanceToFoe=foes.length?Math.min(...foes.map(u=>E.distance(u,h))):9;
    const distanceToFriend=friends.length?Math.min(...friends.map(u=>E.distance(u,h))):9;
    let value=rws.rwsType==="bit-stave"?nearFriends*16+nearFoes*2-distanceToFriend:nearFoes*18+nearFriends*2-distanceToFoe;
    if(rws.team!==actor.team)value=-value-nearFoes*12;return value;
  }
  function exDirect(unit,ability,spend){
    const remote=E.ownRws(state,unit),cells=E.rwsDestinations(state,unit,remote);
    if(!cells.length){addLog(`${ability.name}: ไม่มีช่องว่างใน Range / LOS`);renderAll();return false;}
    return exSelectHex(unit,cells,ability.name,h=>{
      if(!E.placeRws(state,remote,h.q,h.r)){renderAll();return;}
      spend();addLog(`${ability.name}: ${remote.name} → ${h.q},${h.r}`);renderAll();exDroneResponse(unit,remote,()=>renderAll());
    },()=>renderAll(),h=>exPlacementScore(unit,remote,h),remote);
  }
  function exCommandIssue(card,unit){
    if(!unit?.rwsType&&(!state.factions?.[unit?.team]?.startsWith("custom-")||!["dismantle","drone-assault"].includes(card.id)))return "Asticassia unit required";
    const remote=E.ownRws(state,unit),allies=E.deployedRws(state,unit.team),enemies=E.livingEnemies(state,unit);
    if(card.id==="bit-assault"&&!E.deployedRws(state).length)return "No deployed RWS";
    if(card.id==="cold-silence"&&(!remote||remote.zone!=="board"||!enemies.some(t=>E.distance(remote,t)===1)))return "No enemy unit adjacent to Corax";
    if(card.id==="isvara-assault"&&(!remote||remote.zone!=="board"||!E.neighbors(remote.q,remote.r).some(([q,r])=>E.unitLandingHex(state,q,r))))return "No legal landing hex adjacent to Íśvara";
    if(card.id==="dismantle"&&!enemies.some(t=>totalUpgrades(t)>0&&allies.some(r=>E.distance(r,t)===1)))return "No upgraded enemy unit adjacent to allied RWS";
    if(card.id==="drone-assault"&&!allies.some(r=>E.allEnemies(state,r).some(t=>E.distance(r,t)===1)))return "No adjacent enemy";
    if(card.id==="interference-pattern"&&!enemies.some(t=>E.distance(unit,t)<=3&&E.hasLineOfSight(state,unit,t)))return "No enemy unit in Range 3";
    return "";
  }
  function exUseTactic(card,unit){
    const issue=exCommandIssue(card,unit);if(issue){showCard(card,issue);return;}
    const remote=E.ownRws(state,unit),allies=E.deployedRws(state,unit.team),enemies=E.livingEnemies(state,unit);
    const commit=()=>markCommand(card),finish=()=>renderAll();
    if(card.id==="cold-silence"){commit();E.advanceTimelineGroup(state,enemies.filter(t=>E.distance(remote,t)===1),1);finish();return;}
    if(card.id==="interference-pattern"){commit();enemies.filter(t=>E.distance(unit,t)<=3&&E.hasLineOfSight(state,unit,t)).forEach(t=>applyDebuff(t,"disarm"));finish();return;}
    if(card.id==="dismantle"){
      const targets=enemies.filter(t=>totalUpgrades(t)>0&&allies.some(r=>E.distance(r,t)===1));
      exChoose(unit.team,targets,card.name,t=>{commit();for(const k of ["shield","speed","strength"])while(t.upgrades[k]>0)destroyUpgradeToken(t,k,card.name);finish();},finish,t=>`${t.name} · ${totalUpgrades(t)} upgrades`,totalUpgrades);return;
    }
    if(card.id==="isvara-assault"){
      const cells=E.neighbors(remote.q,remote.r).filter(([q,r])=>E.unitLandingHex(state,q,r)).map(([q,r])=>({q,r}));
      exSelectHex(unit,cells,card.name,h=>{
        commit();const moved=unit.q!==h.q||unit.r!==h.r;unit.q=h.q;unit.r=h.r;
        // Reposition is movement. Resolve the opposing response before applying the remainder.
        afterUnitMove(unit,"reposition",()=>{if(unit.zone==="board"){unit.tempDamage=(unit.tempDamage||0)+2;addLog(`${card.name}: Damage +2 this activation`);}finish();},moved);
      },finish);return;
    }
    if(card.id==="drone-assault"){
      commit();const queue=allies.slice();const next=()=>{const r=queue.shift();if(!r){finish();return;}exAdjacentDamage(unit,r,true,card.name,next);};next();return;
    }
    if(card.id==="bit-assault"){
      const queue=E.deployedRws(state).slice(),moved=[];let committed=false;
      const resolve=()=>{const drones=moved.slice(),damage=moved.slice(),entries=[];
        const nextDamage=()=>{const r=damage.shift();if(!r){
          // All targets are chosen before any damage or defeat is resolved (FAQ 46).
          const pending=new Map();for(const {source,target} of entries){const hit=applyUnitDamagePending(source,target,1,card.name,"ability");const prev=pending.get(target.id);if(prev){prev.taken+=hit.taken;prev.blocked+=hit.blocked;}else pending.set(target.id,hit);}
          const queue=[...pending.values()];const order=E.reserveDefeatOrder(state,queue.filter(hit=>hit.target.hp<=0).map(hit=>hit.target));queue.forEach(hit=>hit.penaltyOrder=order);const nextDefeat=()=>{const hit=queue.shift();if(!hit){if(!finishDefeatedActiveActivation(unit,card.name))finish();return;}resolvePendingUnitDamage(hit,nextDefeat);};nextDefeat();return;}
          if(r.zone!=="board"){nextDamage();return;}const targets=E.livingEnemies(state,r).filter(t=>E.distance(r,t)===1);if(!targets.length){nextDamage();return;}exChoose(unit.team,targets,card.name,t=>{entries.push({source:r,target:t});nextDamage();},null,t=>t.name,exEnemyScore);};
        const nextDrone=()=>{const r=drones.shift();if(!r){nextDamage();return;}exDroneResponse(unit,r,nextDrone);};nextDrone();};
      const next=()=>{const r=queue.shift();if(!r){resolve();return;}const cells=E.rwsDestinations(state,unit,r,true);if(!cells.length){next();return;}exSelectHex(unit,cells,`${card.name}: ${r.name} · ${teamName(r.team)}`,h=>{if(!committed){commit();committed=true;}if(E.placeRws(state,r,h.q,h.r))moved.push(r);renderAll();next();},committed?null:finish,h=>exPlacementScore(unit,r,h),r);};next();return;
    }
  }
  function exOfferChallenge(attacker,targets,done,weapon=null){
    const side=targets[0]?.team;if(!side||uniCombatBlocked(side)||E.responsesBlocked(attacker,targets,side)){done();return;}
    const native=E.challengePairs(state,targets,side,true);
    const usePair=(pair,next)=>{
      const a={q:pair.unit.q,r:pair.unit.r},b={q:pair.defender.q,r:pair.defender.r};E.swapChallenge(pair.unit,pair.defender);pair.unit.challengedThisAttack=true;E.syncObjective(state,pair.unit);E.syncObjective(state,pair.defender);pair.unit.lastMovePath=[a,b];pair.defender.lastMovePath=[b,a];targets[targets.indexOf(pair.defender)]=pair.unit;
      clearAdvanceUndo(pair.unit);clearAdvanceUndo(pair.defender);
      addLog(`Challenge: ${pair.unit.name} ป้องกันแทน ${pair.defender.name||"Garrison"}`);renderAll();
      // Swap is simultaneous; both units have ended movement, even though only one is the new defender.
      afterUnitMove(pair.unit,"swap",()=>{if(pair.defender.weapons)afterUnitMove(pair.defender,"swap",next,true);else next();},true);
    };
    const tactic=()=>{
      const pairs=E.challengePairs(state,targets,side).filter(p=>!p.unit.challenge);
      if(!pairs.length||!responseCardReady(side,"interception")){done();return;}
      const card=getTactic("interception",side);openResponse([card],()=>{closeModal();exChoose(side,pairs,"Interception",pair=>{useResponse(card);usePair(pair,done);},done,p=>`${p.unit.name} → ${p.defender.name||"Garrison"}`,p=>p.unit.hp-p.defender.hp);},done,{attacker,defenders:targets,inspectUnits:pairs.map(p=>p.unit),challengeGain:Math.max(...pairs.map(p=>p.unit.hp-p.defender.hp))});
    };
    // The AI decides its own Challenge (user 2026-12-19: "it decides life or death, a turning point"): every swap it may make,
    // with the odds on both units and where each one ends up. Interception swaps cost that card.
    if(claudeActive(side)){
      if(timedOut(side)){done();return;} // OPRG 6.9.7
      const card=responseCardReady(side,"interception")?getTactic("interception",side):null;
      const opts=[...native.map(p=>({p})),...(card?E.challengePairs(state,targets,side).filter(p=>!p.unit.challenge).map(p=>({p,card})):[])];
      if(!opts.length){done();return;}
      const odds=(t,w)=>{const st=w&&A.attackOutcomeStats?.(state,attacker,t,w,E);return st?`~${(+st.expectedTaken||0).toFixed(1)} dmg, kill ${Math.round((st.killChance||0)*100)}%`:"";};
      const nm=t=>t.weapons?`${t.name} (HP ${t.hp}/${t.maxHp}, VP ${t.vp})`:t.entityType==="rws"?`RWS ${t.name} (HP ${t.hp})`:`your Garrison (HP ${t.hp}, 2 VP to the enemy if destroyed)`;
      const options=opts.map(({p:{unit:c,defender:d},card:k},i)=>{
        const before=odds(d,weapon),from={q:c.q,r:c.r},to={q:d.q,r:d.r};let after="",stakes="";
        // The swap is also a free move (user 2026-12-19): high ground, cover from another enemy, closer to or adjacent to an enemy to
        // counter-attack next activation with no move. So each unit's new hex gets terrain, enemy distances, LoS and attacks from there.
        const spot=u=>{const foes=state.units.filter(e=>e.team!==u.team&&e.zone==="board"&&e.weapons);
          const near=foes.map(e=>`${e.name} ${E.distance(u,e)} hexes${E.distance(u,e)>1&&!E.hasLineOfSight(state,e,u)?" (no LoS)":""}`).join(", ");
          const hits=A.attacksFrom(state,u,D,E).filter(a=>a.target.weapons).sort((a,b)=>b.killChance-a.killChance||b.expectedDamage-a.expectedDamage).slice(0,2).map(a=>`${a.weapon.name} -> ${a.target.name} ~${(+a.expectedDamage||0).toFixed(1)} dmg, kill ${Math.round((a.killChance||0)*100)}%`);
          return `${u.name} ends at ${claudeHexNote(u.q,u.r)} (was ${u===c?`${from.q},${from.r}`:`${to.q},${to.r}`}) | enemies: ${near||"none"} | attacks from here with no move: ${hits.join(" / ")||"none"}${claudeHexStakes(u,u.q,u.r,claudeEnemyReach(u))}`;};
        try{E.swapChallenge(c,d);after=odds(c,weapon);stakes=`AFTER THE SWAP: ${spot(c)}${d.weapons?`; ${spot(d)}`:""}`;}finally{E.swapChallenge(c,d);}
        return `C${i}: ${k?`[plays your Interception card] `:""}${c.name} (HP ${c.hp}/${c.maxHp}, VP ${c.vp}, at ${from.q},${from.r}) swaps with ${nm(d)} at ${to.q},${to.r} and takes this attack instead. If you pass: ${d.weapons?d.name:"the target"} takes it, ${before}. If you swap: ${c.name} takes it, ${after}. ${stakes}`;
      });
      claudeAsk("challenge",{step:"challenge",attacker:`${attacker.name} (HP ${attacker.hp}, team ${attacker.team}, at ${attacker.q},${attacker.r})`,weapon:weapon?`${weapon.name} (TL${weapon.timeline}, Strength ${weapon.strength}${weapon.aoe?", AoE":""})${weapon.textEn?" - "+weapon.textEn:""}`:undefined,
        defenders:targets.map(nm),options},answer=>{
        const o=opts[+(/^C(\d+)$/i.exec(String(answer?.use||""))?.[1]??-1)];
        const seen=new Set(opts.map(x=>x.p.unit.id));
        seen.forEach(id=>claudeMeterFor(id).chalOffered++);
        if(o)claudeMeterFor(o.p.unit.id).chalTaken++;
        seen.forEach(id=>{if(!o||o.p.unit.id!==id)claudeMeterFor(id).chalPassed++;});
        if(!o){done();return;}
        if(o.card)showAiTacticCard(o.card,()=>{useResponse(o.card);usePair(o.p,done);});else usePair(o.p,done);
      });
      return;
    }
    if(!native.length){tactic();return;}
    if(isAiTeam(side)&&Math.max(...native.map(p=>p.unit.hp-p.defender.hp))<3){tactic();return;}
    exChoose(side,native,"Challenge",pair=>usePair(pair,done),tactic,p=>`${p.unit.name} → ${p.defender.name||"Garrison"}`,p=>p.unit.hp-p.defender.hp,"Skip Ability");
  }
  function exPermet(attacker,defender,weapon,result,done){
    if(!result||result.exPermetOffered||uniCombatBlocked(attacker.team)||E.responsesBlocked(attacker,result.sharedThreshold?(attacker.lastAoeTargets||[defender]):[defender],attacker.team)){done();return;}result.exPermetOffered=true;
    const aerial=state.units.find(u=>u.rwsType==="bit-stave"&&u.team===attacker.team&&u.zone==="board"&&u.energy>=1&&(u===attacker||(E.distance(u,attacker)<=3&&E.hasLineOfSight(state,u,attacker))));
    const allDice=(result.dice||[]).map((d,i)=>({d,i,result:result.results[i]}));
    const dice=allDice.filter(x=>x.result!=="critical");
    if(!aerial||!dice.length){done();return;}
    let resolved=false;
    const skip=()=>{if(resolved)return;resolved=true;done();};
    const apply=x=>{if(resolved)return;if(aerial.energy<1||!dice.includes(x)){skip();return;}resolved=true;E.setCriticalDie(state,attacker,defender,weapon,result,x.i);aerial.energy--;clearAdvanceUndo(aerial);if(result.sharedThreshold)result.aoeDisplay=sharedAoeDiceDisplay(attacker,weapon,result.dice,attacker.lastAoeTargets||[]);addLog(`Permet Burst: ${aerial.name} เปลี่ยนเต๋า ${x.d} เป็น Critical`);lastDice=result;renderAll();done();};
    if(isAiTeam(attacker.team)){const miss=dice.find(x=>x.result==="miss"),die=miss||dice[0];aiDecide(attacker.team,"Permet Burst",[{id:"use",name:`Energy 1: turn a ${die.result} into a Critical`}],miss||(!result.criticals&&weapon.critical)?undefined:null,x=>x?apply(die):skip(),{skip:true});return;}
    exConfirmPermet(aerial,dice,apply,skip,allDice);
  }
  function exConfirmPermet(aerial,dice,apply,skip,allDice=dice){
    const modal=ensureModal();modal.dataset.owner=aerial.team;let selected=null;let closed=false;
    modal.innerHTML=`<div class="modal-card newtype-modal permet-modal"><span class="eyebrow">RESPONSE · AFTER ATTACK ROLL</span><div class="permet-source"><img class="permet-source-icon" src="${aerial.icon||"assets/icons/icon-aerial.png"}" alt="Aerial"><div><h2>PERMET BURST</h2><p>⚡ ENERGY COST 1 · ${aerial.name}</p></div></div><div class="permet-energy"><span>Energy: <strong>${aerial.energy}</strong></span><span>After use: <strong>${aerial.energy-1}</strong></span></div><p data-permet-status aria-live="polite">Select a die to change to Critical.</p><div class="reroll-picker">${allDice.map(x=>`<button type="button" ${x.result==="critical"?'disabled title="Already Critical"':`data-permet-die="${x.i}"`} aria-pressed="false" aria-label="Die ${x.i+1}: ${x.d} (${x.result})"><span class="die ${x.result}">${x.d}</span><small>Die ${x.i+1} · ${x.result.toUpperCase()}</small></button>`).join("")}</div><div class="modal-actions"><button class="action-btn" data-permet-skip>Skip Ability</button><button class="primary-btn" data-permet-confirm disabled>Confirm</button></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal,"[data-permet-die]");
    const confirm=modal.querySelector("[data-permet-confirm]"),buttons=modal.querySelectorAll("[data-permet-die]"),status=modal.querySelector("[data-permet-status]");
    buttons.forEach(b=>b.addEventListener("click",()=>{if(closed)return;selected=dice.find(x=>x.i===Number(b.dataset.permetDie));buttons.forEach(other=>{const active=other===b;other.classList.toggle("selected",active);other.setAttribute("aria-pressed",String(active));});confirm.disabled=!selected;status.textContent=`Die ${selected.i+1}: ${selected.d} → Critical`; }));
    confirm.addEventListener("click",()=>{if(closed||!selected)return;closed=true;closeModal();apply(selected);});
    modal.querySelector("[data-permet-skip]").addEventListener("click",()=>{if(closed)return;closed=true;closeModal();skip();});
  }
  function exLockdown(attacker,defender,done){
    const r=E.ownRws(state,attacker);if(uniCombatBlocked(attacker.team)||E.responsesBlocked(attacker,[defender],attacker.team)||attacker.rwsType!=="corax"||attacker.zone!=="board"||attacker.energy<1||!defender?.weapons||defender.zone!=="board"||r?.zone!=="board"||E.distance(r,defender)!==1){done();return;}
    const apply=()=>{attacker.energy--;clearAdvanceUndo(attacker);applyDebuff(defender,"slow");addLog(`Lockdown: ${defender.name} ติด Slow`);renderAll();done();};
    if(isAiTeam(attacker.team)){if(defender.statuses.slow)done();else aiDecide(attacker.team,"Lockdown",[{id:"use",name:`Energy 1: Slow ${defender.name}`}],undefined,x=>x?apply():done(),{skip:true});return;}
    exChoose(attacker.team,[defender],"Lockdown · Energy 1",apply,done,t=>`${t.name} → Slow`,undefined,"Skip Ability");
  }
  // ---- PA01 (Promotional Pack 01) abilities and Tactics. Text quoted from the printed cards. ----
  function paIs(unit,id){return exUnitId(unit)===id;}
  // Toss Away: "[After Attack Roll] If this unit is attacking, it Pushes 2 the target." Cost [Energy 1].
  function paTossAway(attacker,defender,done){
    if(!paIs(attacker,"pa-gundam")||attacker.energy<1||attacker.zone!=="board"||!defender||E.responsesBlocked(attacker,[defender],attacker.team)){done();return;}
    const present=defender.entityType==="rws"||defender.weapons?defender.zone==="board":state.garrisons.some(g=>g.id===defender.id);
    if(!present||!E.pushDirectionOptions(state,attacker,defender).length){done();return;}
    exChoose(attacker.team,[defender],"Toss Away · Energy 1",target=>{attacker.energy--;clearAdvanceUndo(attacker);addLog("Toss Away: Push 2");beginPushDirection(attacker,target,2,()=>{renderAll();done();},"Toss Away");if(isAiTeam(attacker.team))scheduleAiResolveMode();},done,t=>`Push 2 · ${t.name||"Garrison"}`);
  }
  // Inspiring Presence: "[After Attack Roll] If an another allied unit within [Range 2] is attacking, reroll up to 3 misses."
  function paInspiringPresence(attacker,defender,weapon,result,done){
    if(!result||result.inspiringOffered){done();return;}result.inspiringOffered=true;
    const targets=result.sharedThreshold?(attacker.lastAoeTargets||[defender]):[defender];
    const source=state.units.find(u=>paIs(u,"pa-gundam")&&u!==attacker&&u.team===attacker.team&&u.zone==="board"&&uniInRange(u,attacker,2));
    if(!source||E.responsesBlocked(attacker,targets,attacker.team)){done();return;}
    const classifications=targets.map(t=>E.attackResultFromDice(state,attacker,t.weapons?t:{...t,upgrades:{shield:0,speed:0,strength:0},statuses:{}},weapon,result.dice).results);
    const misses=result.dice.map((d,i)=>i).filter(i=>classifications.every(r=>r[i]==="miss"));
    if(!misses.length){done();return;}
    const apply=indices=>{
      indices=indices.slice(0,3);if(!indices.length){done();return;}
      const dice=[...result.dice];indices.forEach(i=>dice[i]=Math.floor(RND()*10)+1);
      const fresh=E.attackResultFromDice(state,attacker,defender,weapon,dice,{criticalEffectsDisabled:result.criticalEffectsDisabled});
      Object.assign(result,{dice:fresh.dice,results:fresh.results,hits:fresh.hits,criticals:fresh.criticals,damage:fresh.damage,criticalBonusDamage:fresh.criticalBonusDamage});
      if(result.sharedThreshold)result.aoeDisplay=sharedAoeDiceDisplay(attacker,weapon,result.dice,targets);
      lastDice=result;addLog(`Inspiring Presence: ${source.name} ให้ทอยใหม่ ${indices.length} ลูก`);renderAll();
      showDiceRoll(result,"INSPIRING PRESENCE",done,{sharedThreshold:!!result.sharedThreshold,aoeDisplay:result.aoeDisplay,manualClose:!isAiTeam(attacker.team),aiRoll:isAiTeam(attacker.team)});
    };
    if(isAiTeam(attacker.team)){apply(misses);return;}
    const selected=new Set(misses.slice(0,3)),modal=ensureModal();modal.dataset.owner=attacker.team;
    const render=()=>{modal.innerHTML=`<div class="modal-card newtype-modal"><h2>Inspiring Presence</h2><p>เลือก Miss ที่ต้องการทอยใหม่ (สูงสุด 3 ลูก)</p><div class="reroll-picker">${misses.map(i=>`<button class="${selected.has(i)?"selected":""}" data-inspire="${i}"><span class="die miss">${result.dice[i]}</span><small>Die ${i+1}</small></button>`).join("")}</div><div class="modal-actions"><button class="primary-btn" data-inspire-confirm>Reroll ${selected.size}</button><button class="action-btn" data-inspire-skip>Skip</button></div></div>`;
      modal.classList.add("show");lockResolutionModal(modal);
      modal.querySelectorAll("[data-inspire]").forEach(b=>b.onclick=()=>{const i=Number(b.dataset.inspire);if(selected.has(i))selected.delete(i);else if(selected.size<3)selected.add(i);render();});
      modal.querySelector("[data-inspire-confirm]").onclick=()=>{closeModal();apply([...selected]);};
      modal.querySelector("[data-inspire-skip]").onclick=()=>{closeModal();done();};};
    render();
  }
  // Coordinated Payload: "[Before Attack Roll] If this unit is attacking, it gains [Strength +2] this attack for each other allied unit within [Range 3]." Cost [Energy 1].
  function paCoordinatedPayload(attacker,targets,weapon,done){
    if(!paIs(attacker,"pa-guntank")||attacker.energy<1||E.responsesBlocked(attacker,targets,attacker.team)){done();return;}
    const allies=state.units.filter(u=>u!==attacker&&u.team===attacker.team&&u.zone==="board"&&uniInRange(attacker,u,3)).length;
    if(!allies){done();return;}
    exChoose(attacker.team,[{name:`Strength +${allies*2}`}],"Coordinated Payload · Energy 1",()=>{attacker.energy--;clearAdvanceUndo(attacker);weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+allies*2;addLog(`Coordinated Payload: Strength +${allies*2}`);renderAll();done();},done);
  }
  function paFormativeReady(attacker){return state.units.some(u=>u!==attacker&&u.team===attacker.team&&u.zone==="board"&&uniInRange(attacker,u,3));}
  function paSystematicReady(attacker){return attacker.id===state.activeUnitId&&(state.destroyedGarrisons?.[attacker.team]||0)>=3;}
  // Interference (defender side): "[Before Attack Roll] The attacker gets [Accuracy -2] this attack."
  function paInterference(attacker,targets,weapon,done){
    const side=targets.find(t=>t?.team&&t.team!==attacker.team)?.team;
    if(!side||!responseCardReady(side,"interference")){done();return;}
    const card=getTactic("interference",side);
    openResponse([card],()=>{useResponse(card);closeModal();weapon.tacticAccuracyBonus=(weapon.tacticAccuracyBonus||0)-2;addLog(`Interference: ${attacker.name} Accuracy -2 ในการโจมตีนี้`);renderAll();done();},done,{attacker,defenders:targets,weapon,interferenceDice:Number(weapon.strength)||0});
  }
  // After Combat Damage effects of the attacker (240mm Critical, Stunning Shot, Crowd Control), then Sayla's Encouragement.
  function paAfterCombat(attacker,targets,weapon,result,damagedEnemies,done){
    const steps=[];
    if(result?.sharedThreshold&&weapon.critical==="fracture"&&weapon.criticalTiming==="afterCombatDamage"&&criticalEffectsActive(result))
      steps.push(next=>{targets.filter(t=>t.weapons&&t.zone==="board").forEach(t=>applyDebuff(t,"fracture"));addLog(`${weapon.name} Critical: Fracture เป้าหมาย`);next();});
    if(paIs(attacker,"pa-guncannon")&&attacker.zone==="board"&&attacker.energy>=1&&!E.responsesBlocked(attacker,targets,attacker.team)&&targets.some(t=>t.weapons))
      steps.push(next=>exChoose(attacker.team,[{name:"Each target +1 Timeline"}],"Stunning Shot · Energy 1",()=>{attacker.energy--;targets.filter(t=>t.weapons).forEach(t=>E.advanceUnitTimeline(state,t,1));addLog("Stunning Shot: เป้าหมายทุกตัว Timeline +1");renderAll();next();},next));
    if(paIs(attacker,"pa-guntank")&&damagedEnemies>=2&&!E.responsesBlocked(attacker,targets,attacker.team))
      steps.push(next=>{if(state.tacticDecks?.[attacker.team]?.length){state.hands[attacker.team].push(state.tacticDecks[attacker.team].shift());addLog("Crowd Control: จั่วการ์ด 1 ใบ");}renderAll();next();});
    steps.push(next=>dxAfterCombat(attacker,targets,weapon,result,next));
    steps.push(next=>paSayla(next));
    const run=()=>{const step=steps.shift();if(step)step(run);else done();};run();
  }
  // Sayla's Encouragement: "After an allied unit is dealt [Damage]: It gains [Energy 2]."
  function paSayla(done){
    const damaged=state.units.filter(u=>u.damagedFlag);damaged.forEach(u=>{u.damagedFlag=false;});
    if(!damaged.length||!Object.values(state.hands||{}).some(hand=>hand?.includes?.("saylas-encouragement"))){done();return;}
    const ready=["fed","zeon"].find(team=>responseCardReady(team,"saylas-encouragement")&&!uniCombatBlocked(team)&&damaged.some(u=>u.team===team&&u.zone==="board"));
    if(!ready){done();return;}
    const card=getTactic("saylas-encouragement",ready),eligible=damaged.filter(u=>u.team===ready&&u.zone==="board");
    openResponse([card],()=>{closeModal();exChoose(ready,eligible,card.name,u=>{useResponse(card);u.energy+=2;addLog(`Sayla’s Encouragement: ${u.name} ได้ Energy 2`);renderAll();done();},done,u=>`${u.name} +Energy 2`,u=>-u.energy);},done,{});
  }
  // Protective Shot: "After an enemy ends its movement within [Range 3] of this unit: Gundam immediately makes a Beam Rifle attack at [Timeline 1] against it."
  function paProtectiveShot(unit,done){
    if(pendingAttack||unit?.zone!=="board"||!unit.weapons){done();return;}
    const gundam=state.units.find(u=>paIs(u,"pa-gundam")&&u.team!==unit.team&&u.zone==="board"&&E.distance(u,unit)<=3);
    if(!gundam||uniCombatBlocked(gundam.team)||!responseCardReady(gundam.team,"protective-shot")){done();return;}
    const rifle=gundam.weapons.find(w=>w.id==="pa-gundam-beam-rifle");
    if(!rifle||!E.legalWeaponTargets(state,gundam,rifle).some(t=>t.id===unit.id)){done();return;}
    clearAdvanceUndo(unit);
    openResponse([getTactic("protective-shot",gundam.team)],card=>{
      useResponse(card);closeModal();E.advanceUnitTimeline(state,gundam,1);
      addLog(`Protective Shot: ${gundam.name} ยิง Beam Rifle ใส่ ${unit.name} (Timeline 1)`);
      resolveAttack(gundam,unit,{...rifle,timeline:1},{free:true,onComplete:()=>{if(unit.zone!=="board"&&finishDefeatedActiveActivation(unit,"Protective Shot"))return;done();}});
    },done,{});
  }
  function paCommandIssue(card,unit){
    if(card.id==="systematic-elimination")return "ใช้ตอน Before Attack Roll ของการโจมตี";
    if(card.id==="all-in"&&!unit.weapons.some(w=>w.id==="pa-240mm"))return "ใช้ได้เมื่อ Guncannon กำลังทำงาน";
    if(card.id==="bulwark-siege"&&!E.reachable(state,unit,2).size)return "ไม่มีช่องที่เคลื่อนที่ได้";
    if(card.id==="breaker-sweep"&&!E.livingEnemies(state,unit).some(t=>totalUpgrades(t)>0&&uniInRange(unit,t,2)))return "ไม่มี Unit ศัตรูที่มี Upgrade ภายใน Range 2";
    return "";
  }
  function paUseTactic(card,unit){
    const issue=paCommandIssue(card,unit);if(issue){showCard(card,issue);return;}
    if(card.id==="all-in"){
      markCommand(card);const cannon=unit.weapons.find(w=>w.id==="pa-240mm");
      addLog("All In: 240mm Low-Recoil Cannon · Timeline 0");
      const started=beginAttack(cannon,{free:true,required:true,attackAgainPrompt:true});
      if(!started){addLog("All In: ไม่มีเป้าหมายที่ถูกกติกา");mode=null;menuOpen=true;menuView="main";}
      else if(isAiTeam(unit.team))scheduleAiResolveMode();
      renderAll();return;
    }
    if(card.id==="bulwark-siege"){
      const started=startMove(2,0,card.name,moved=>{markCommand(card);afterUnitMove(unit,"tactic",()=>{
        if(unit.zone==="board")E.livingEnemies(state,unit).filter(t=>uniInRange(unit,t,2)).forEach(t=>applyDebuff(t,"fracture"));
        addLog("Bulwark Siege: Fracture Unit ศัตรูภายใน Range 2");renderAll();
      },moved);},{returnMenu:"main",allowStay:true});
      if(!started)addLog("Bulwark Siege: ไม่มีช่องที่เคลื่อนที่ได้");
      else if(isAiTeam(unit.team))scheduleAiResolveMode();
      renderAll();return;
    }
    if(card.id==="breaker-sweep"){
      const targets=E.livingEnemies(state,unit).filter(t=>totalUpgrades(t)>0&&uniInRange(unit,t,2));
      exChoose(unit.team,targets,card.name,t=>{markCommand(card);chooseUpgradeForTactic(unit.team,t,card.name,first=>{if(!first||!totalUpgrades(t)){renderAll();return;}chooseUpgradeForTactic(unit.team,t,card.name,()=>renderAll());});},()=>renderAll(),t=>`${t.name} · ${totalUpgrades(t)} Upgrades`,totalUpgrades);
    }
  }
  // ---- DX01 (Deluxe Set 01) abilities and Tactics. Text quoted from the printed cards. ----
  function dxIs(unit,id){return exUnitId(unit)===id;}
  function dxTraits(unit){return globalThis.GA_CUSTOM?.traits?.(exUnitId(unit))||[];}
  function dxEF(unit){return dxTraits(unit).includes("Earth Federation");}
  function dxZeon(unit){return dxTraits(unit).includes("Zeon");}
  function dxOnBoard(t){return !!t&&(t.weapons||t.entityType==="rws"?t.zone==="board":state.garrisons.includes(t));}
  function dxAllies(team,except=null){return state.units.filter(u=>u.team===team&&u.zone==="board"&&u!==except);}
  function dxOpponent(team){return team==="fed"?"zeon":"fed";}
  function dxBlocked(team,attacker=null,targets=[]){return uniCombatBlocked(team)||!!attacker&&E.responsesBlocked(attacker,targets,team);}
  function dxSurrogate(t){return t.weapons?t:{...t,upgrades:{shield:0,speed:0,strength:0},statuses:{slow:false,fracture:false,disarm:false}};}
  function dxRun(steps,done){const run=()=>{const step=steps.shift();if(step)step(run);else done();};run();}
  function dxBack(){mode=null;menuOpen=true;menuView="main";renderAll();}
  function dxDraw(team,label){if(state.tacticDecks?.[team]?.length){state.hands[team].push(state.tacticDecks[team].shift());addLog(`${label}: จั่วการ์ด 1 ใบ`);}}
  function dxPayTimeline(unit,amount){if(unit===activeUnit())payTimeline(unit,amount);else E.advanceUnitTimeline(state,unit,amount);}
  // Judgement of Zeon: "Increase the non-combat [Damage] dealt to enemies by this unit and other allied Zeon units within 4 hexes of it by 1."
  function dxJudgement(source,target,sourceType){
    if(sourceType==="attack"||!source?.team||!target?.team||source.team===target.team)return 0;
    const zeong=state.units.find(u=>dxIs(u,"dx-zeong")&&u.team===source.team&&u.zone==="board");
    return zeong&&(zeong===source||source.zone==="board"&&dxZeon(source)&&E.distance(zeong,source)<=4)?1:0;
  }
  // Veteran Swing: "Increase collision [Damage] dealt by it this activation by 1."
  function dxCollisionBonus(source,sourceType){return sourceType==="collision"&&source?.dxVeteranSerial&&source.dxVeteranSerial===state.activationSerial?1:0;}
  // Colony Suppression: "After an enemy unit is dealt non-combat [Damage]: [Fracture] and [Slow] it."
  function dxColonySuppression(pending,defeated,done){
    const target=pending?.target,owner=dxOpponent(target?.team);
    if(defeated||pending.sourceType==="attack"||!(pending.taken>0)||target.zone!=="board"||!target.weapons||uniCombatBlocked(owner)||!(inHand(owner,"colony-suppression")&&responseCardReady(owner,"colony-suppression"))){done();return;}
    openResponse([getTactic("colony-suppression",owner)],card=>{useResponse(card);closeModal();applyDebuff(target,"fracture");applyDebuff(target,"slow");addLog(`Colony Suppression: ${target.name} ติด Fracture และ Slow`);renderAll();done();},done,{inspectUnits:[target]});
  }

  // ---- Space Mines (FAQ Q.143): six in Zaku Minelayer's supply; not structures, block nothing. ----
  function dxMines(){return state.dxMines||(state.dxMines=[]);}
  function dxMineSupply(owner){if(!Number.isFinite(owner.mineSupply))owner.mineSupply=6;return owner.mineSupply;}
  function dxMineVictims(mine){return E.allEnemies(state,{team:mine.team}).filter(t=>E.distance(t,mine)<=1);}
  function dxMineCells(unit){
    return Object.values(state.board).filter(h=>E.distance(unit,h)<=3&&E.hasLineOfSight(state,unit,h)&&E.emptyHex(state,h.q,h.r)&&!dxMines().some(m=>m.q===h.q&&m.r===h.r));
  }
  function dxMineScore(team,h){const foes=E.livingEnemies(state,{team});return foes.length?-Math.min(...foes.map(t=>E.distance(t,h))):0;}
  // "Detonate that Space Mine—Zaku Minelayer deals [Damage 2] to each enemy on or adjacent to it and return it to its supply."
  function dxDetonate(mines,label,done){
    if(!mines.length){done();return;}
    const entries=[];
    for(const mine of mines){
      const index=dxMines().indexOf(mine);if(index<0)continue;dxMines().splice(index,1);
      const owner=state.units.find(u=>u.id===mine.ownerId);if(owner)owner.mineSupply=dxMineSupply(owner)+1;
      const source=owner||{team:mine.team,name:"Space Mine"};
      for(const target of dxMineVictims(mine)){
        if(target.weapons)entries.push({source,target,amount:2,label,sourceType:"ability"});
        else if(dxOnBoard(target)){const impact=damageGarrison(source,target,2,label);playDamageFeedback({to:{q:impact.q,r:impact.r},garrison:true,destroyed:impact.destroyed});}
      }
    }
    addLog(`${label}: Space Mine ระเบิด ${mines.length} ลูก`);renderAll();
    damageUnitsResolved(entries,()=>{renderAll();done();});
  }
  function dxMineMarkup(q,r,cx,cy){
    const here=(state.dxMines||[]).filter(m=>m.q===q&&m.r===r);if(!here.length)return "";
    return `<g class="dx-mine" aria-label="Space Mine"><title>Space Mine · ${teamName(here[0].team)}</title><circle cx="${cx+12}" cy="${cy-12}" r="7" style="fill:${sideColor(here[0].team)}"></circle><text x="${cx+12}" y="${cy-9}" text-anchor="middle">${here.length>1?here.length:"✹"}</text></g>`;
  }

  // ---- Operation Gravedigger: Interaction Points and Fusion Charges (DX01 scenario 04). ----
  // "When a unit ends its movement on an Interaction Point, remove it and collect two Fusion Charge tokens."
  function gdCharges(){return state.fusionCharges||(state.fusionCharges=[]);}
  function gdChargeCells(unit){return Object.values(state.board).filter(h=>E.distance(unit,h)<=3&&E.emptyHex(state,h.q,h.r)&&!gdCharges().some(c=>c.q===h.q&&c.r===h.r)&&!dxMines().some(m=>m.q===h.q&&m.r===h.r)&&!(state.interactionPoints||[]).some(p=>p.q===h.q&&p.r===h.r));}
  // COMMAND: "Place up to 2 Fusion Charges on empty hexes within [Range 3]."
  function gdPlaceCharges(unit){
    const back=message=>{if(message)addLog(`Fusion Charges: ${message}`);menuOpen=true;menuView="main";renderAll();};
    if(!(unit.fusionCharges>0))return back("ไม่มี Fusion Charge บนการ์ด");
    if(!gdChargeCells(unit).length)return back("ไม่มีช่องว่างภายใน Range 3");
    const place=count=>exSelectHex(unit,gdChargeCells(unit),`Fusion Charges: เลือกช่องวาง (${count}/2)`,h=>{
      if(count===1){clearAdvanceUndo(unit);state.activation.commandUsed.fusion=true;}
      gdCharges().push({id:`fusion-${unit.id}-${state.activationSerial}-${count}`,team:unit.team,ownerId:unit.id,q:h.q,r:h.r});unit.fusionCharges--;
      addLog(`Fusion Charges: ${unit.name} วาง Fusion Charge ที่ ${h.q},${h.r} (เหลือ ${unit.fusionCharges})`);renderAll();
      if(count<2&&unit.fusionCharges>0&&gdChargeCells(unit).length)exChoose(unit.team,[{name:"วางอีก 1 อัน"}],"Fusion Charges",()=>place(count+1),()=>back(),x=>x.name,()=>1,"พอแล้ว");else back();
    },count===1?()=>back():()=>back(),h=>dxMineScore(unit.team,h));
    place(1);
  }
  // "After an enemy unit ends a movement on or adjacent to an allied Fusion Charge: Detonate that Fusion Charge—the unit that
  // placed it deals [Damage 1] to each enemy on or adjacent to it and applies [Fracture] to those enemies. Then remove it from the game."
  function gdDetonateCharges(unit,done){
    const charges=gdCharges().filter(c=>c.team!==unit.team&&E.distance(c,unit)<=1);
    if(!charges.length){done();return;}
    clearAdvanceUndo(unit);
    const entries=[];
    for(const charge of charges){
      gdCharges().splice(gdCharges().indexOf(charge),1);
      const source=state.units.find(u=>u.id===charge.ownerId)||{team:charge.team,name:"Fusion Charge"};
      for(const target of E.livingEnemies(state,{team:charge.team}).filter(t=>E.distance(t,charge)<=1)){applyDebuff(target,"fracture");entries.push({source,target,amount:1,label:"Fusion Charge",sourceType:"ability"});}
    }
    addLog(`Fusion Charge ระเบิด ${charges.length} อัน: Damage 1 + Fracture`);renderAll();
    damageUnitsResolved(entries,()=>{renderAll();done();});
  }
  function gdMarkup(q,r,cx,cy){
    let out="";
    if((state.interactionPoints||[]).some(p=>p.q===q&&p.r===r))out+=`<g class="gd-interaction" aria-label="Interaction Point"><title>Interaction Point · จบการเคลื่อนที่ที่นี่เพื่อเก็บ Fusion Charge 2 อัน</title><circle cx="${cx}" cy="${cy}" r="11"></circle><text x="${cx}" y="${cy+4}" text-anchor="middle">⚡</text></g>`;
    const here=gdCharges().filter(c=>c.q===q&&c.r===r);
    if(here.length)out+=`<g class="dx-mine gd-charge" aria-label="Fusion Charge"><title>Fusion Charge · ${teamName(here[0].team)}</title><circle cx="${cx-12}" cy="${cy-12}" r="7" style="fill:${sideColor(here[0].team)}"></circle><text x="${cx-12}" y="${cy-9}" text-anchor="middle">⚡</text></g>`;
    return out;
  }

  // ---- Shattered Vortex (OP01 event scenario 01): Singularity pulses, Data Cores, Stabilization Node bonus. ----
  const VORTEX_PULSES={
    5:{n:1,name:"Spatial Disruption",options:[{id:"speed-up",name:"ทุก Unit Speed +1"},{id:"speed-down",name:"ทุก Unit Speed -1"}]},
    10:{n:2,name:"Perception Breakdown",options:[{id:"objective-damage",name:"จบ Activation บน/ติด Objective: Damage 2"},{id:"objective-disarm",name:"จบ Activation บน/ติด Objective: Disarm"}]},
    15:{n:3,name:"System Collapse",options:[{id:"destroy-upgrade",name:"ทำลาย Upgrade 1 ชิ้นของทุก Unit ศัตรู"},{id:"drain-energy",name:"ทุก Unit เสีย Energy 1"}]},
    20:{n:4,name:"Catastrophic Release",options:[{id:"blast-near",name:"Unit ภายใน Range 2 ของ Singularity รับ Damage 6"},{id:"blast-far",name:"Unit ที่ Range 3+ จาก Singularity รับ Damage 6"}]}
  };
  const VORTEX_CORE_VP=[0,0,3,6,10];
  function vortexScenario(){return state?.scenarioId==="shattered-vortex";}
  function vortex(){return state.vortex||(state.vortex={done:[],effect:null,affected:{fed:true,zeon:true},immune:{fed:false,zeon:false},nodeBonusUsed:{fed:false,zeon:false},cores:{fed:0,zeon:0}});}
  function vortexAffects(team){return vortex().affected[team]!==false;}
  function vortexSpeed(unit){const v=state.vortex;if(!vortexScenario()||!v||!vortexAffects(unit.team))return 0;return v.effect==="speed-up"?1:v.effect==="speed-down"?-1:0;}
  function vortexSingularity(){return state.objectives.find(o=>o.number===1);}
  // "The first time a player controls all four Stabilization Nodes simultaneously, they gain 8 VP immediately and may bypass the next pulse."
  function vortexCheckNodes(){
    if(!vortexScenario())return;
    for(const team of ["fed","zeon"]){
      const v=vortex();if(v.nodeBonusUsed[team])continue;
      if(state.objectives.filter(o=>o.number>1).every(o=>o.owner===team)){v.nodeBonusUsed[team]=true;v.immune[team]=true;state.vp[team]+=8;addLog(`Stabilization Nodes ครบ 4: ${teamMeta(team).short} +8 VP และไม่โดน Singularity Pulse ครั้งถัดไป`);}
    }
  }
  // "Perception Breakdown": checked at the end of each unit's activation.
  function vortexEndActivation(unit){
    const effect=state.vortex?.effect;
    if(!vortexScenario()||unit.zone!=="board"||!vortexAffects(unit.team)||!["objective-damage","objective-disarm"].includes(effect))return;
    if(!state.objectives.some(o=>E.distance(unit,o)<=1))return;
    if(effect==="objective-disarm"){applyDebuff(unit,"disarm");addLog(`Perception Breakdown: ${unit.name} ติด Disarm`);}
    else damageUnit(null,unit,2,"Perception Breakdown");
  }
  function vortexAiPick(team,pulse){
    const mine=state.units.filter(u=>u.team===team),theirs=state.units.filter(u=>u.team!==team);
    const board=list=>list.filter(u=>u.zone==="board"),sing=vortexSingularity();
    const sum=(list,f)=>list.reduce((a,u)=>a+f(u),0),ups=u=>Object.values(u.upgrades||{}).reduce((a,b)=>a+b,0);
    if(pulse.n===1)return "speed-up";
    if(pulse.n===2)return "objective-damage";
    if(pulse.n===3)return sum(theirs,ups)>=sum(theirs,u=>u.energy>0?1:0)-sum(mine,u=>u.energy>0?1:0)?"destroy-upgrade":"drain-energy";
    const hurt=(id,list)=>sum(board(list).filter(u=>id==="blast-near"?E.distance(u,sing)<=2:E.distance(u,sing)>=3),u=>u.hp<=6?u.vp+3:3);
    const net=id=>hurt(id,theirs)-hurt(id,mine);
    return net("blast-near")>=net("blast-far")?"blast-near":"blast-far";
  }
  function vortexNotice(title,text,done){
    if(isAiTeam("fed")&&isAiTeam("zeon")){done();return;}
    const modal=ensureModal();
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">SINGULARITY PULSE</span><h2>${title}</h2><p>${text}</p><div class="modal-actions"><button class="primary-btn" data-vortex-ok>CONTINUE</button></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelector("[data-vortex-ok]").onclick=()=>{closeModal();done();};
  }
  // "At the end of rounds 5 and 10 of each Phase, the Singularity emits an energy pulse." Returns false when no pulse is due.
  function vortexPulse(done){
    const tick=state.currentTick,pulse=VORTEX_PULSES[tick],v=vortex();
    if(!vortexScenario()||!pulse||v.done.includes(tick))return false;
    v.done.push(tick);
    v.effect=null; // "Each effect lasts until the next Singularity pulse and then ends."
    v.affected={fed:!v.immune.fed,zeon:!v.immune.zeon};v.immune={fed:false,zeon:false};
    const controller=vortexSingularity()?.owner||null;
    if(controller){
      const before=VORTEX_CORE_VP[Math.min(4,v.cores[controller])];v.cores[controller]++;
      const gain=VORTEX_CORE_VP[Math.min(4,v.cores[controller])]-before;state.vp[controller]+=gain;
      addLog(`Data Core: ${teamMeta(controller).short} เก็บได้ (${v.cores[controller]} อัน)${gain?` +${gain} VP`:""}`);
    }
    const apply=option=>{
      v.effect=option.id;
      const skipped=["fed","zeon"].filter(t=>!v.affected[t]).map(t=>teamMeta(t).short);
      addLog(`Singularity Pulse ${pulse.n} · ${pulse.name}: ${option.name}${skipped.length?` (ไม่โดน: ${skipped.join(", ")})`:""}`);
      const finish=()=>{renderAll();vortexNotice(`PULSE ${pulse.n} · ${pulse.name}`,`${controller?`${teamName(controller)} ควบคุม Singularity และเลือก`:"ไม่มีใครควบคุม Singularity: สุ่มได้"}: ${option.name}${skipped.length?`<br>ไม่โดนผล: ${skipped.join(", ")}`:""}`,done);};
      const targets=state.units.filter(u=>vortexAffects(u.team));
      if(option.id==="drain-energy"){targets.forEach(u=>{if(u.energy>0)u.energy--;});finish();return;}
      if(option.id==="blast-near"||option.id==="blast-far"){
        const sing=vortexSingularity();
        targets.filter(u=>u.zone==="board"&&(option.id==="blast-near"?E.distance(u,sing)<=2:E.distance(u,sing)>=3)).forEach(u=>damageUnit(null,u,6,pulse.name));
        finish();return;
      }
      if(option.id==="destroy-upgrade"){
        // "Each player chooses and destroys 1 Upgrade on each enemy unit."
        const queue=targets.filter(u=>Object.values(u.upgrades||{}).some(n=>n>0));
        const next=()=>{
          const unit=queue.shift();if(!unit){finish();return;}
          const chooser=unit.team==="fed"?"zeon":"fed",types=["strength","speed","shield"].filter(t=>(unit.upgrades[t]||0)>0).map(t=>({id:t,name:t.toUpperCase()}));
          exChoose(chooser,types,`SYSTEM COLLAPSE · ทำลาย Upgrade ของ ${unit.name}`,t=>{unit.upgrades[t.id]--;if(t.id==="shield"&&(unit.inactiveShields||0)>unit.upgrades.shield)unit.inactiveShields=unit.upgrades.shield;addLog(`System Collapse: ${unit.name} เสีย ${t.name} Upgrade 1`);next();},null,x=>x.name,x=>({strength:3,speed:2,shield:1})[x.id]);
        };next();return;
      }
      finish();
    };
    if(!controller){apply(pulse.options[Math.floor(RND()*2)]);return true;}
    exChoose(controller,pulse.options,`SINGULARITY PULSE ${pulse.n} · ${pulse.name} · ${teamName(controller)} เลือกผล`,apply,null,o=>o.name,o=>o.id===vortexAiPick(controller,pulse)?1:0);
    return true;
  }

  // ---- Movement Responses. Push and Pull also end a movement (FAQ Q.41). ----
  function dxMovementResponses(unit,done){
    if(!unit?.weapons||unit.entityType){done();return;}
    const guard=step=>next=>{if(unit.zone!=="board"){if(finishDefeatedActiveActivation(unit,"Response"))return;done();return;}step(next);};
    dxRun([gdDetonateCharges,dxDetonateMines,dxReactiveFire,dxCowardlyReflex,dxZakuAmbush].map(step=>guard(next=>step(unit,next))),()=>{if(unit.zone!=="board"&&finishDefeatedActiveActivation(unit,"Response"))return;done();});
  }
  function dxDetonateMines(unit,done){
    const mines=dxMines().filter(m=>m.team!==unit.team&&E.distance(m,unit)<=1);
    if(!mines.length){done();return;}
    clearAdvanceUndo(unit);dxDetonate(mines,"Space Mines",done);
  }
  // Reactive Fire: "After an enemy ends its movement adjacent to this unit: Deal [Damage 2] to that enemy."
  function dxReactiveFire(unit,done){
    const cannons=state.units.filter(u=>dxIs(u,"dx-guncannon")&&u.team!==unit.team&&u.zone==="board"&&E.distance(u,unit)===1&&!uniCombatBlocked(u.team));
    const next=()=>{
      const cannon=cannons.shift();if(!cannon||unit.zone!=="board"){done();return;}
      clearAdvanceUndo(unit);
      exChoose(cannon.team,[unit],`REACTIVE FIRE · ${cannon.name}`,target=>{addLog(`Reactive Fire: ${cannon.name} → ${target.name}`);damageUnitResolved(cannon,target,2,"Reactive Fire","ability",()=>{renderAll();next();});},next,t=>`${t.name} · Damage 2`,()=>1,"Skip Ability");
    };next();
  }
  // Cowardly Reflex: "After an enemy ends its movement within [Range 3] of Guncannon: Guncannon Moves 3."
  function dxCowardlyReflex(unit,done){
    const owner=dxOpponent(unit.team);
    const cannon=state.units.find(u=>dxIs(u,"dx-guncannon")&&u.team===owner&&u.zone==="board"&&uniInRange(u,unit,3));
    if(!cannon||uniCombatBlocked(owner)||!(inHand(owner,"cowardly-reflex")&&responseCardReady(owner,"cowardly-reflex"))||!E.reachable(state,cannon,3).size){done();return;}
    clearAdvanceUndo(unit);
    openResponse([getTactic("cowardly-reflex",owner)],card=>{
      useResponse(card);closeModal();
      const started=startMoveFor(cannon,3,0,card.name,moved=>afterUnitMove(cannon,"tactic",done,moved),{allowStay:true,onCancel:done});
      if(!started)done();else if(isAiTeam(owner))scheduleAiResolveMode();
    },done,{inspectUnits:[cannon,unit]});
  }
  // Zaku Ambush Tactics: "After an enemy ends its movement within [Range 3] of an allied Zeon unit: That allied unit makes an attack against that enemy."
  function dxZakuAmbush(unit,done){
    const owner=dxOpponent(unit.team);
    if(pendingAttack||uniCombatBlocked(owner)||!(inHand(owner,"zaku-ambush-tactics")&&responseCardReady(owner,"zaku-ambush-tactics"))){done();return;}
    const options=dxAllies(owner).filter(u=>dxZeon(u)&&uniInRange(u,unit,3)).flatMap(u=>u.weapons.filter(w=>!w.aoe&&E.legalWeaponTargets(state,u,w).some(t=>t.id===unit.id)).map(w=>({unit:u,weapon:w,name:`${u.name} · ${w.name}`})));
    if(!options.length){done();return;}
    clearAdvanceUndo(unit);
    openResponse([getTactic("zaku-ambush-tactics",owner)],card=>{
      closeModal();
      exChoose(owner,options,card.name,o=>{
        useResponse(card);
        // Assumption: the card names no Timeline cost, so the attack pays its weapon's printed cost.
        dxPayTimeline(o.unit,o.weapon.timeline);
        addLog(`Zaku Ambush Tactics: ${o.unit.name} โจมตี ${unit.name} (Timeline ${o.weapon.timeline})`);
        resolveAttack(o.unit,unit,{...o.weapon},{free:true,onComplete:()=>{if(unit.zone!=="board"&&finishDefeatedActiveActivation(unit,card.name))return;done();}});
      },done,o=>o.name,o=>o.weapon.strength);
    },done,{inspectUnits:[unit]});
  }

  // ---- Attack windows ----
  function dxResetChallenge(){state.units.forEach(u=>{u.challengeRange=0;u.challengedThisAttack=false;});}
  // Bold Stand: "[Before Attack Roll] GM may use Challenge on units within [Range 4] this attack. GM is dealt [Damage -2] this attack." FAQ Q.146: the -2 applies without Challenge.
  function dxBoldStand(attacker,targets,weapon,done){
    const side=targets.find(t=>t?.team&&t.team!==attacker.team)?.team;
    const gm=side&&state.units.find(u=>dxIs(u,"dx-gm")&&u.team===side&&u.zone==="board"&&(targets.includes(u)||targets.some(t=>E.distance(u,t)<=4)));
    if(!gm||dxBlocked(side,attacker,targets)||!(inHand(side,"bold-stand")&&responseCardReady(side,"bold-stand"))){done();return;}
    openResponse([getTactic("bold-stand",side)],card=>{
      useResponse(card);closeModal();gm.challengeRange=4;
      weapon.neutralizeReductionByTarget=weapon.neutralizeReductionByTarget||{};
      weapon.neutralizeReductionByTarget[gm.id]=(weapon.neutralizeReductionByTarget[gm.id]||0)+2;
      addLog(`Bold Stand: ${gm.name} Challenge ได้ใน Range 4 และรับ Damage -2 ในการโจมตีนี้`);renderAll();done();
    },done,{attacker,defenders:targets,inspectUnits:[gm]});
  }
  // Before Attack Roll, attacking side: Arm Mega Particle Cannon's Energy option, Federation Fire, Underdog Strike.
  function dxBeforeRoll(attacker,targets,weapon,done){
    const steps=[];
    if(weapon.effect==="energyStrength2"&&!weapon.dxEnergySpent&&attacker.energy>=(isAiTeam(attacker.team)?2:1))
      steps.push(next=>exChoose(attacker.team,[{name:"Spend Energy 1 · Strength +2"}],weapon.name,()=>{weapon.dxEnergySpent=true;attacker.energy--;clearAdvanceUndo(attacker);weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+2;addLog(`${weapon.name}: ใช้ Energy 1 · Strength +2`);renderAll();next();},next,x=>x.name,()=>1,"Skip"));
    if(!dxBlocked(attacker.team,attacker,targets)){
      const ids=[];
      if(dxEF(attacker)&&(inHand(attacker.team,"federation-fire")&&responseCardReady(attacker.team,"federation-fire")))ids.push("federation-fire");
      if(targets.some(t=>dxOnBoard(t)&&(attacker.vp||0)<(t.vp??D.rules.garrison?.defeatVp??2))&&(inHand(attacker.team,"underdog-strike")&&responseCardReady(attacker.team,"underdog-strike")))ids.push("underdog-strike");
      if(ids.length)steps.push(next=>openResponse(ids.map(id=>getTactic(id,attacker.team)),card=>{useResponse(card);closeModal();weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+4;addLog(`${card.name}: ${attacker.name} Strength +4`);renderAll();next();},next,{attacker,defenders:targets,attackBoostValue:isAiTeam(attacker.team)&&Number.isFinite(weapon.strength)&&A.attackBoostValue?A.attackBoostValue(state,attacker,targets,weapon,E,4):undefined}));
    }
    dxRun(steps,done);
  }
  // After Attack Roll: Newtype Reflexes, Veteran Swing, Beam Rifle Push 2, Giant Bazooka, then the defender's Guard.
  function dxAfterRoll(attacker,targets,weapon,result,done){
    if(!result||result.dxAfterRollDone){done();return;}result.dxAfterRollDone=true;
    const first=targets.find(dxOnBoard)||targets[0];
    const nonCrit=()=>result.results.some(r=>r!=="critical");
    const setCrits=(count,label)=>{
      const picks=result.results.map((r,i)=>i).filter(i=>result.results[i]!=="critical").sort((a,b)=>(result.results[a]==="miss"?0:1)-(result.results[b]==="miss"?0:1)).slice(0,count);
      picks.forEach(i=>E.setCriticalDie(state,attacker,dxSurrogate(first),weapon,result,i));
      if(result.sharedThreshold)result.aoeDisplay=sharedAoeDiceDisplay(attacker,weapon,result.dice,attacker.lastAoeTargets||targets);
      lastDice=result;addLog(`${label}: เปลี่ยนเต๋า ${picks.length} ลูกเป็น Critical`);renderAll();
    };
    const steps=[];
    // Newtype Reflexes: "[After Attack Roll] If this unit is attacking, it sets 2 of those dice to [Crit]." Cost [Energy 1].
    if(dxIs(attacker,"dx-gundam")&&!dxBlocked(attacker.team,attacker,targets))
      steps.push(next=>{if(attacker.energy<1||!nonCrit()){next();return;}exChoose(attacker.team,[{name:"Set 2 dice to Critical"}],"Newtype Reflexes · Energy 1",()=>{attacker.energy--;clearAdvanceUndo(attacker);setCrits(2,"Newtype Reflexes");next();},next,x=>x.name,()=>1,"Skip Ability");});
    if(dxIs(attacker,"dx-zaku-i")&&!dxBlocked(attacker.team,attacker,targets))
      steps.push(next=>{if(!(inHand(attacker.team,"veteran-swing")&&responseCardReady(attacker.team,"veteran-swing"))){next();return;}openResponse([getTactic("veteran-swing",attacker.team)],card=>{useResponse(card);closeModal();attacker.dxVeteranSerial=state.activationSerial;if(nonCrit())setCrits(1,card.name);next();},next,{attacker,defenders:targets});});
    if(weapon.effect==="afterRollPush2"&&!result.sharedThreshold)
      steps.push(next=>{if(!dxOnBoard(first)||!E.pushDirectionOptions(state,attacker,first).length){next();return;}addLog(`${weapon.name}: Push 2 เป้าหมาย`);beginPushDirection(attacker,first,2,()=>{renderAll();next();},weapon.name);if(isAiTeam(attacker.team))scheduleAiResolveMode();});
    if(weapon.effect==="destroyUpgrade")
      steps.push(next=>{const target=targets.find(t=>t.weapons&&t.zone==="board"&&totalUpgrades(t)>0);if(!target){next();return;}chooseUpgradeForTactic(attacker.team,target,weapon.name,()=>next());});
    // Guard: "[After Attack Roll] If this unit used Challenge this attack, it gains 1 [Shield] Upgrade." Cost [Energy 1].
    state.units.filter(u=>dxIs(u,"dx-gm")&&u.challengedThisAttack&&u.team!==attacker.team).forEach(gm=>steps.push(next=>{
      if(gm.zone!=="board"||gm.energy<1||dxBlocked(gm.team,attacker,targets)){next();return;}
      exChoose(gm.team,[{name:"Gain 1 Shield Upgrade"}],`Guard · ${gm.name} · Energy 1`,()=>{gm.energy--;grantUpgrade(gm,"shield",1);addLog(`Guard: ${gm.name} ได้ Shield Upgrade 1`);renderAll();next();},next,x=>x.name,()=>1,"Skip Ability");
    }));
    dxRun(steps,done);
  }
  // After Combat Damage: Cowardly Shot, Artillery Support, Three-Pronged Assault, Tri-Star Assault, Zeon Fortification.
  function dxAfterCombat(attacker,targets,weapon,result,done){
    const steps=[],live=()=>targets.filter(dxOnBoard);
    // Cowardly Shot: "[After Combat Damage] If this unit attacked, [Slow] the target." Cost [Energy 1].
    if(dxIs(attacker,"dx-guncannon")&&!dxBlocked(attacker.team,attacker,targets))
      steps.push(next=>{const options=live().filter(t=>t.weapons&&t.team!==attacker.team&&!t.statuses.slow);if(attacker.zone!=="board"||attacker.energy<1||!options.length){next();return;}exChoose(attacker.team,options,"Cowardly Shot · Energy 1",t=>{attacker.energy--;applyDebuff(t,"slow");addLog(`Cowardly Shot: ${t.name} ติด Slow`);renderAll();next();},next,t=>`${t.name} → Slow`,t=>t.vp||0,"Skip Ability");});
    // Artillery Support: "[After Combat Damage] Deal [Damage 1] to each enemy within [Range 3] that was attacked by another ally." One trigger per attack (Core Rulebook p31).
    state.units.filter(u=>dxIs(u,"dx-oggo")&&u.team===attacker.team&&u!==attacker).forEach(oggo=>steps.push(next=>{
      const options=live().filter(t=>t.team!==oggo.team&&uniInRange(oggo,t,3));
      if(oggo.zone!=="board"||!options.length||dxBlocked(oggo.team,attacker,targets)){next();return;}
      exChoose(oggo.team,options,`ARTILLERY SUPPORT · ${oggo.name}`,t=>exDeal(oggo,t,1,"Artillery Support",()=>{renderAll();next();}),next,t=>`${t.name||"Garrison"} · Damage 1`,exEnemyScore,"Skip Ability");
    }));
    // Three-Pronged Assault: "[After Combat Damage] Each other allied unit within [Range 3] of this unit Moves 2 towards the target, then may make an attack against the target."
    if(weapon.effect==="threePronged")steps.push(next=>dxThreePronged(attacker,targets[0],next));
    // Tri-Star Assault: "[After Combat Damage] If an enemy within [Range 4] attacked another ally, deal [Damage 3] to that enemy." Cost [Energy 1].
    state.units.filter(u=>dxIs(u,"dx-rick-dom")&&u.team!==attacker.team&&targets.some(t=>t!==u&&t.team===u.team)).forEach(dom=>steps.push(next=>{
      if(dom.zone!=="board"||dom.energy<1||attacker.zone!=="board"||!uniInRange(dom,attacker,4)||dxBlocked(dom.team,attacker,targets)){next();return;}
      exChoose(dom.team,[attacker],`TRI-STAR ASSAULT · ${dom.name} · Energy 1`,t=>{dom.energy--;damageUnitResolved(dom,t,3,"Tri-Star Assault","ability",()=>{renderAll();next();});},next,t=>`${t.name} · Damage 3`,()=>1,"Skip Ability");
    }));
    // Zeon Fortification: "...Then, if it survives this attack, it deals [Damage 2] to the attacker."
    steps.push(next=>{const f=state.dxFortification;if(!f||f.attacker!==attacker){next();return;}state.dxFortification=null;if(!dxOnBoard(f.target)||attacker.zone!=="board"){next();return;}addLog(`Zeon Fortification: ${f.target.name||"Garrison"} ทำ Damage 2 ใส่ ${attacker.name}`);damageUnitResolved(f.target,attacker,2,"Zeon Fortification","tactic",()=>{renderAll();next();});});
    dxRun(steps,done);
  }
  function dxThreePronged(attacker,target,done){
    if(!dxOnBoard(target)||attacker.zone!=="board"){done();return;}
    const queue=dxAllies(attacker.team,attacker).filter(u=>uniInRange(attacker,u,3));
    const next=()=>{
      const ally=queue.shift();if(!ally){done();return;}
      if(ally.zone!=="board"||!dxOnBoard(target)){next();return;}
      const attack=()=>{
        if(ally.zone!=="board"||!dxOnBoard(target)){next();return;}
        const weapons=ally.weapons.filter(w=>!w.aoe&&E.legalWeaponTargets(state,ally,w).some(t=>t.id===target.id));
        exChoose(ally.team,weapons.map(w=>({w,name:`${ally.name} · ${w.name}`})),"Three-Pronged Assault",o=>{
          // Assumption: the card names no Timeline cost, so the attack pays its weapon's printed cost.
          dxPayTimeline(ally,o.w.timeline);
          const resolve=target.weapons?resolveAttack:resolveGarrisonAttack;
          resolve(ally,target,{...o.w},{free:true,onComplete:next});
        },next,o=>o.name,o=>o.w.strength,"Skip Attack");
      };
      const started=startMoveFor(ally,2,0,"Three-Pronged Assault",moved=>afterUnitMove(ally,"tactic",attack,moved),{allowStay:true,onCancel:attack,destinationFilter:h=>E.distance(h,target)<E.distance(ally,target)});
      if(!started)attack();else if(isAiTeam(ally.team))scheduleAiResolveMode();
    };next();
  }

  // ---- Defeat Responses ----
  function dxDefeatResponse(unit,byTeam,onComplete,attackSource,penaltyOrder){
    const defeat=()=>{const defeated=E.defeatUnit(state,unit,byTeam,penaltyOrder);renderAll();onComplete(defeated);};
    // Emergency Escape: "When this unit would be defeated: Remove all [Damage] from it and it Transforms into Zeong Head instead." (FAQ Q.42) Cost [Energy 1].
    if(dxIs(unit,"dx-zeong")&&!unit.zeongHead&&unit.energy>=1&&!dxBlocked(unit.team,attackSource,[unit])){
      exChoose(unit.team,[{name:"Transform into Zeong Head"}],"Emergency Escape · Energy 1",()=>{
        unit.energy--;E.transformZeongHead(unit);addLog("Emergency Escape: Zeong ลบ Damage ทั้งหมดแล้ว Transform เป็น Zeong Head (ไม่ถูกทำลาย)");queueUnitStateFx(unit,"upgrade","ZEONG HEAD");renderAll();onComplete(false);
      },defeat,x=>x.name,()=>1,"Skip Ability");
      return true;
    }
    // Last Shooting: "When Gundam would be defeated by an attacker, before returning it to your Reserve, make this attack." Not on collision damage; any legal target (FAQ Q.145).
    if(dxIs(unit,"dx-gundam")&&attackSource?.weapons&&attackSource.team!==unit.team&&!dxBlocked(unit.team,attackSource,[unit])&&(inHand(unit.team,"last-shooting")&&responseCardReady(unit.team,"last-shooting"))){
      const rifle={id:"last-shooting-rifle",name:"Last Shooting · Beam Rifle",timeline:0,range:4,strength:5,critical:"damage5"};
      if(!E.legalWeaponTargets(state,unit,rifle).length)return false;
      openResponse([getTactic("last-shooting",unit.team)],card=>{
        useResponse(card);closeModal();addLog("Last Shooting: Gundam ยิง Beam Rifle ก่อนกลับ Reserve");
        const started=beginAttackFor(unit,rifle,{free:true,required:true,onComplete:defeat});
        if(!started)defeat();else if(isAiTeam(unit.team))scheduleAiResolveMode();
      },defeat,{attacker:attackSource,defenders:[unit],hp:0});
      return true;
    }
    return false;
  }
  // Attitude Control Vernier: "After this unit Rescues a Garrison: Move 2."
  function dxVernier(unit,done){
    if(!dxIs(unit,"dx-ball")||unit.zone!=="board"||uniCombatBlocked(unit.team)){done();return;}
    const started=startMoveFor(unit,2,0,"Attitude Control Vernier",moved=>afterUnitMove(unit,"ability",done,moved),{allowStay:true,onCancel:done,returnMenu:"main"});
    if(!started)done();else if(isAiTeam(unit.team))scheduleAiResolveMode();
  }
  function dxConsumeNextAttack(attacker,weapon){
    const next=attacker?.dxNextAttack;if(!next)return weapon;attacker.dxNextAttack=null;
    if(next.strength)addLog(`${attacker.name}: Strength +${next.strength} ในการโจมตีนี้`);
    return {...weapon,tacticStrengthBonus:(weapon.tacticStrengthBonus||0)+(next.strength||0),ignoreLos:weapon.ignoreLos||!!next.ignoreLos};
  }
  function dxClearActivation(unit){
    unit.dxNextAttack=null;
    (unit.weapons||[]).forEach(w=>{if(w.dxBase){w.range=w.dxBase.range;w.ignoreLos=w.dxBase.ignoreLos;delete w.dxBase;}});
  }

  // ---- Unit Command abilities ----
  function dxCommand(id){return ["federation-icon","long-range-assault","emergency-repairs","push-through","mine-cluster","mine-pack-thrusters"].includes(id);}
  function dxUseCommand(unit,ability,spend){
    const back=message=>{if(message)addLog(`${ability.name}: ${message}`);menuOpen=true;menuView="main";renderAll();};
    const ai=isAiTeam(unit.team);
    if(ability.id==="federation-icon"){
      // "Another allied Earth Federation unit within 4 hexes Moves 2."
      const allies=dxAllies(unit.team,unit).filter(u=>dxEF(u)&&E.distance(unit,u)<=4&&E.reachable(state,u,2).size);
      if(!allies.length)return back("ไม่มียูนิต Earth Federation ฝ่ายเราภายใน 4 ช่องที่เคลื่อนที่ได้");
      exChoose(unit.team,allies,ability.name,ally=>{
        const started=startMoveFor(ally,2,0,ability.name,moved=>{spend();afterUnitMove(ally,"ability",()=>back(),moved);},{returnMenu:"main"});
        if(started&&ai)scheduleAiResolveMode();
      },()=>back(),u=>`${u.name} · Move 2`,u=>u.vp||0);
      return;
    }
    if(ability.id==="long-range-assault"){
      // "Low-Recoil Cannons gains [Range +3] and ignores Line of Sight this activation."
      const cannon=unit.weapons.find(w=>w.id==="dx-120mm");if(!cannon)return back("");
      spend();if(!cannon.dxBase){cannon.dxBase={range:cannon.range,ignoreLos:!!cannon.ignoreLos};cannon.range+=3;cannon.ignoreLos=true;}
      return back("120mm Low-Recoil Cannons ได้ Range +3 และไม่ต้องใช้ Line of Sight ใน Activation นี้");
    }
    if(ability.id==="emergency-repairs"){
      // "Another allied unit within [Range 3] Repairs [Damage 1] for each Garrison you've Rescued."
      const amount=state.rescuedGarrisons?.[unit.team]||0;
      const allies=dxAllies(unit.team,unit).filter(u=>uniInRange(unit,u,3)&&u.hp<u.maxHp);
      if(!amount)return back("ฝ่ายเรายังไม่ได้ Rescue Garrison");
      if(!allies.length)return back("ไม่มีพันธมิตรที่มี Damage ภายใน Range 3");
      exChoose(unit.team,allies,ability.name,ally=>{spend();const before=ally.hp;ally.hp=Math.min(ally.maxHp,ally.hp+amount);addLog(`Emergency Repairs: ${ally.name} Repair ${ally.hp-before}`);back();},()=>back(),u=>`${u.name} · Repair ${Math.min(amount,u.maxHp-u.hp)}`,u=>u.maxHp-u.hp);
      return;
    }
    if(ability.id==="push-through"){
      // "Move 1. Push 2 an adjacent enemy unit."
      const push=()=>{
        const targets=E.livingEnemies(state,unit).filter(t=>E.distance(unit,t)===1&&E.pushDirectionOptions(state,unit,t).length);
        if(unit.zone!=="board"||!targets.length)return back("ไม่มี Unit ศัตรูที่ติดกันให้ Push");
        exChoose(unit.team,targets,ability.name,t=>{beginPushDirection(unit,t,2,()=>back(),ability.name);if(ai)scheduleAiResolveMode();},()=>back(),t=>`Push 2 · ${t.name}`,t=>t.vp||0,"Skip Push");
      };
      const started=startMoveFor(unit,1,0,ability.name,moved=>{spend();afterUnitMove(unit,"ability",push,moved);},{returnMenu:"main"});
      if(!started){spend();push();}else if(ai)scheduleAiResolveMode();
      return;
    }
    if(ability.id==="mine-cluster"){
      // "Deploy up to 2 Space Mines on empty hexes within [Range 3]." Separate hexes (FAQ Q.143).
      if(dxMineSupply(unit)<1)return back("ไม่มี Space Mine ใน supply");
      if(!dxMineCells(unit).length)return back("ไม่มีช่องว่างภายใน Range 3");
      const place=count=>exSelectHex(unit,dxMineCells(unit),`${ability.name}: เลือกช่องวาง Space Mine (${count}/2)`,h=>{
        if(count===1)spend();
        dxMines().push({id:`mine-${unit.id}-${state.activationSerial}-${count}-${dxMines().length}`,team:unit.team,ownerId:unit.id,q:h.q,r:h.r});unit.mineSupply--;
        addLog(`Mine Cluster: วาง Space Mine ที่ ${h.q},${h.r} (เหลือใน supply ${unit.mineSupply})`);renderAll();
        if(count<2&&unit.mineSupply>0&&dxMineCells(unit).length)place(count+1);else back();
      },()=>back(),h=>dxMineScore(unit.team,h));
      place(1);return;
    }
    if(ability.id==="mine-pack-thrusters"){
      // "Move 1 towards or away from an allied Space Mine within [Range 3]. Add any number of allied Space Mines this unit is on or adjacent to to its supply."
      const near=dxMines().filter(m=>m.team===unit.team&&uniInRange(unit,m,3));
      const pickup=()=>{
        const adjacent=dxMines().filter(m=>m.team===unit.team&&unit.zone==="board"&&E.distance(unit,m)<=1);
        if(!adjacent.length)return back();
        exChoose(unit.team,[{name:`เก็บ Space Mine ${adjacent.length} อันกลับ supply`}],ability.name,()=>{adjacent.forEach(m=>dxMines().splice(dxMines().indexOf(m),1));unit.mineSupply=dxMineSupply(unit)+adjacent.length;addLog(`Mine Pack Thrusters: เก็บ Space Mine ${adjacent.length} อัน`);back();},()=>back(),x=>x.name,()=>1,"Skip");
      };
      if(!near.length)return back("ไม่มี Space Mine ฝ่ายเราภายใน Range 3");
      const started=startMoveFor(unit,1,0,ability.name,moved=>{spend();afterUnitMove(unit,"ability",pickup,moved);},{returnMenu:"main",allowStay:true,destinationFilter:h=>near.some(m=>E.distance(h,m)!==E.distance(unit,m))});
      if(!started){spend();pickup();}else if(ai)scheduleAiResolveMode();
    }
  }

  // ---- Tactics ----
  function dxMovableGarrisonCells(g){return [...E.reachable(state,{q:g.q,r:g.r,team:g.team},2).keys()].map(k=>{const [q,r]=E.fromKey(k);return {q,r};}).filter(h=>E.emptyHex(state,h.q,h.r));}
  function dxMoveGarrison(unit,card,score,onMoved){
    const garrisons=state.garrisons.filter(g=>g.team===unit.team&&dxMovableGarrisonCells(g).length);
    exChoose(unit.team,garrisons,`${card.name}: เลือก Garrison`,g=>exSelectHex(unit,dxMovableGarrisonCells(g),`${card.name}: Garrison Move 2`,h=>{
      markCommand(card);g.q=h.q;g.r=h.r;addLog(`${card.name}: Garrison เคลื่อนที่ไป ${h.q},${h.r}`);renderAll();onMoved(g);
    },dxBack,h=>score(g,h)),dxBack,g=>`Garrison ${g.q},${g.r}`,g=>Math.max(...dxMovableGarrisonCells(g).map(h=>score(g,h))));
  }
  // Contest one Objective with the core contest rule (p48).
  function dxContest(unit,objective,label){
    const nearby=state.units.filter(u=>u.zone==="board"&&E.distance(u,objective)<=1);
    const friendly=nearby.filter(u=>u.team===unit.team).length,enemy=nearby.length-friendly;
    if(friendly<=enemy){addLog(`${label}: Contest ไม่สำเร็จ (${friendly} ต่อ ${enemy})`);return;}
    if(objective.owner&&objective.owner!==unit.team){objective.owner=null;addLog(`${label}: Neutralize Objective`);return;}
    if(objective.owner===unit.team){addLog(`${label}: Objective ยังเป็นของฝ่ายเรา`);return;}
    captureObjective(unit,objective,label);
  }
  function dxAddReinforcement(unit,card){
    const base=D.units.find(u=>u.id===exUnitId(unit)),extra=D.reinforcements?.[base?.id];if(!base||!extra)return;
    state.dxReinforcements=(state.dxReinforcements||0)+1;
    const copy=JSON.parse(JSON.stringify(base));
    state.units.push({...copy,card:extra.card,name:`${base.name} (Reinforcement)`,hp:extra.hp,maxHp:extra.hp,reinforcement:true,originalTeam:base.team,team:unit.team,id:`${base.id}-${unit.team}-r${state.dxReinforcements}`,originalId:base.id,
      zone:"reserve",q:null,r:null,energy:0,upgrades:{shield:0,speed:0,strength:0},inactiveShields:0,statuses:{slow:false,fracture:false,disarm:false},
      nextAt:state.currentTick+1,timelineSeq:++state.timelineSeqCounter,tempStrength:0,tempAccuracy:0,movementBonus:0,critFloorOverride:null,heroBeamSaberBonus:0,progressiveRepeatUsed:false,destroyUpgradeAfterAttack:false,berserkActive:false,hackingPending:0,critBoost:false,nextAttackDiscount:0,lastShotBonus:false,nextAttackCriticalOverdrive:false,rescuedGarrisons:0,hasDeployed:false});
    addLog(`${card.name}: เพิ่ม ${base.name} Reinforcement เข้า Reserve · Timeline ท้ายรอบถัดไป`);
  }
  function dxThreeMan(unit){return ["RX-78-2","RX-77-2","RX-75"].includes(unit?.model);}
  function dxCommandIssue(card,unit){
    const enemiesIn=range=>E.livingEnemies(state,unit).filter(t=>uniInRange(unit,t,range));
    if(card.id==="through-the-debris"&&!dxZeon(unit))return "ต้องเป็นยูนิต Zeon ที่กำลังทำงาน";
    if(card.id==="pin-down"&&!enemiesIn(2).length)return "ไม่มี Unit ศัตรูภายใน Range 2";
    if(card.id==="clean-shot"&&!enemiesIn(3).length)return "ไม่มี Unit ศัตรูภายใน Range 3";
    if(["white-base-support","guerrilla-tactics"].includes(card.id)&&!state.garrisons.some(g=>g.team===unit.team&&dxMovableGarrisonCells(g).length))return "ไม่มี Garrison ฝ่ายเราที่เคลื่อนที่ได้";
    if(card.id==="minefield-cascade"&&!dxMines().some(m=>m.team===unit.team))return "ไม่มี Space Mine ฝ่ายเราบนสนาม";
    if(card.id==="contest-ground"&&(E.supplyScenario(state)||!state.objectives.some(o=>Number.isFinite(o.q)&&!o.carrierId&&E.distance(unit,o)<=1)))return "ไม่มี Objective ที่ contest ได้บนช่องเดียวกันหรือติดกัน";
    if(card.id==="dx-shoulder-bash"&&!E.allEnemies(state,unit).some(t=>E.distance(unit,t)===1&&E.pushDirectionOptions(state,unit,t).length))return "ไม่มีศัตรูที่ติดกันให้ Push";
    if(card.id==="zeonic-devotion"&&!dxAllies(unit.team).some(u=>dxZeon(u)&&E.allEnemies(state,u).some(t=>uniInRange(u,t,2))))return "ไม่มียูนิต Zeon ที่มีศัตรูภายใน Range 2";
    if(card.id==="three-man-team"&&!dxAllies(unit.team).some(u=>dxThreeMan(u)&&u.weapons.some(w=>w.timeline===2)))return "ไม่มี RX-78-2 / RX-77-2 / RX-75 ฝ่ายเราบนสนาม";
    if(card.id==="patch-system"&&unit.hp>=unit.maxHp&&!Object.values(unit.statuses||{}).some(Boolean))return "ไม่มี Damage หรือ status ให้ล้าง";
    return "";
  }
  function dxUseTactic(card,unit){
    const issue=dxCommandIssue(card,unit);if(issue){showCard(card,issue);return;}
    const owner=unit.team,ai=isAiTeam(owner);
    if(card.id==="focus"){markCommand(card);unit.energy+=1;addLog(`Focus: ${unit.name} ได้ Energy 1`);return dxBack();}
    if(card.id==="patch-system"){markCommand(card);const before=unit.hp;unit.hp=Math.min(unit.maxHp,unit.hp+2);unit.statuses={slow:false,fracture:false,disarm:false};addLog(`Patch System: ${unit.name} Repair ${unit.hp-before} และล้าง status`);return dxBack();}
    if(card.id==="through-the-debris"){markCommand(card);unit.dxNextAttack={strength:(unit.dxNextAttack?.strength||0)+2,ignoreLos:true};addLog(`Through the Debris: การโจมตีครั้งถัดไปของ ${unit.name} Strength +2 และไม่ต้องใช้ Line of Sight`);return dxBack();}
    if(card.id==="ball-reinforcements"||card.id==="oggo-reinforcements"){markCommand(card);dxAddReinforcement(unit,card);return dxBack();}
    if(card.id==="pin-down"){
      // "Your active unit applies [Slow] to an enemy unit within [Range 2]. Then, your active unit and each other allied unit within [Range 2] of that unit gains [Energy 1]."
      // Assumption pending the user's ruling: "that unit" is the Slowed enemy.
      const targets=E.livingEnemies(state,unit).filter(t=>uniInRange(unit,t,2));
      exChoose(owner,targets,card.name,t=>{markCommand(card);applyDebuff(t,"slow");const gain=[unit,...dxAllies(owner,unit).filter(a=>uniInRange(t,a,2))];gain.forEach(a=>a.energy+=1);addLog(`Pin Down: ${t.name} ติด Slow · ${gain.map(a=>a.name).join(", ")} ได้ Energy 1`);dxBack();},dxBack,t=>`${t.name} → Slow`,t=>t.vp||0);
      return;
    }
    if(card.id==="clean-shot"){
      const targets=E.livingEnemies(state,unit).filter(t=>uniInRange(unit,t,3));
      exChoose(owner,targets,card.name,t=>{markCommand(card);damageUnitResolved(unit,t,1,card.name,"tactic",({defeated})=>{if(defeated)dxDraw(owner,card.name);dxBack();});},dxBack,t=>`${t.name} · Damage 1`,t=>(t.hp<=1+dxJudgement(unit,t,"tactic")?100:0)+(t.vp||0));
      return;
    }
    if(card.id==="dx-shoulder-bash"){
      const targets=E.allEnemies(state,unit).filter(t=>E.distance(unit,t)===1&&E.pushDirectionOptions(state,unit,t).length);
      exChoose(owner,targets,card.name,t=>{markCommand(card);beginPushDirection(unit,t,2,dxBack,card.name);if(ai)scheduleAiResolveMode();},dxBack,t=>`Push 2 · ${t.name||"Garrison"}`,t=>t.vp||0);
      return;
    }
    if(card.id==="dominion-of-zeong"){
      markCommand(card);const targets=E.allEnemies(state,unit).filter(t=>uniInRange(unit,t,3));
      targets.filter(t=>!t.weapons).forEach(t=>damageGarrison(unit,t,1,card.name));
      damageUnitsResolved(targets.filter(t=>t.weapons).map(t=>({source:unit,target:t,amount:1,label:card.name,sourceType:"tactic"})),dxBack);
      return;
    }
    if(card.id==="zeonic-devotion"){
      markCommand(card);const picks=[],queue=dxAllies(owner).filter(u=>dxZeon(u));
      const apply=()=>{picks.filter(p=>!p.target.weapons).forEach(p=>{if(dxOnBoard(p.target))damageGarrison(p.source,p.target,1,card.name);});damageUnitsResolved(picks.filter(p=>p.target.weapons).map(p=>({...p,amount:1,label:card.name,sourceType:"tactic"})),dxBack);};
      const next=()=>{const u=queue.shift();if(!u){apply();return;}const targets=E.allEnemies(state,u).filter(t=>uniInRange(u,t,2));if(!targets.length){next();return;}exChoose(owner,targets,`${card.name} · ${u.name}`,t=>{picks.push({source:u,target:t});next();},next,t=>`${t.name||"Garrison"} · Damage 1`,exEnemyScore,"Skip");};
      next();return;
    }
    if(card.id==="contest-ground"){selectObjective(unit,card.name,o=>{markCommand(card);dxContest(unit,o,card.name);dxBack();},dxBack);return;}
    if(card.id==="dig-in"){
      // "Guntank captures an Objective it is on or adjacent to. Then, it makes an additional Quadruple Bop Missile attack at [Timeline 1]."
      markCommand(card);const bop=unit.weapons.find(w=>w.id==="dx-bop-missile");
      const attack=()=>{if(!bop||unit.zone!=="board")return dxBack();const started=beginAttack({...bop},{free:true,required:true,onDeclare:()=>payTimeline(unit,1)});if(!started){addLog("Dig In: ไม่มีเป้าหมาย Quadruple Bop Missile");dxBack();}else if(ai)scheduleAiResolveMode();};
      selectObjective(unit,card.name,o=>{captureObjective(unit,o,card.name);attack();},attack,true);return;
    }
    if(card.id==="federation-advance"){
      // "Each allied Earth Federation unit Moves 1, ignoring Engagement and terrain penalties. Your active unit's next attack this activation gains [Strength +2]."
      markCommand(card);unit.dxNextAttack={strength:(unit.dxNextAttack?.strength||0)+2,ignoreLos:!!unit.dxNextAttack?.ignoreLos};
      const queue=dxAllies(owner).filter(dxEF);
      const next=()=>{const ally=queue.shift();if(!ally)return dxBack();if(ally.zone!=="board"){next();return;}
        const started=startMoveFor(ally,1,0,card.name,moved=>afterUnitMove(ally,"tactic",next,moved),{allowStay:true,onCancel:next,returnMenu:"main",ignoreEngagement:true,ignoreElevation:true,ignoreWater:true});
        if(!started)next();else if(ai)scheduleAiResolveMode();};
      next();return;
    }
    if(card.id==="three-man-team"){
      // "Your allied (RX-78-2) Gundam, (RX-77-2) Guncannon, and (RX-75) Guntank may each make an additional [Timeline 2] attack at [Timeline 1]."
      markCommand(card);const queue=dxAllies(owner).filter(u=>dxThreeMan(u));
      const next=()=>{const u=queue.shift();if(!u)return dxBack();if(u.zone!=="board"){next();return;}
        const weapons=u.weapons.filter(w=>w.timeline===2&&(w.aoe||E.legalWeaponTargets(state,u,w).length));
        exChoose(owner,weapons.map(w=>({w,name:`${u.name} · ${w.name} (Timeline 1)`})),card.name,o=>{const started=beginAttackFor(u,{...o.w},{free:true,onDeclare:()=>dxPayTimeline(u,1),onComplete:next});if(!started)next();else if(ai)scheduleAiResolveMode();},next,o=>o.name,o=>o.w.strength,"Skip");};
      next();return;
    }
    if(card.id==="white-base-support"){
      // Bandai web wording (user ruling 2026-12-14): "An allied Garrison Moves 2. Then, if it is adjacent to an allied unit, that unit Rescues it. If you've Rescued 3 or more Garrisons, draw 1 card."
      const finish=()=>{if((state.rescuedGarrisons?.[owner]||0)>=3)dxDraw(owner,card.name);dxBack();};
      dxMoveGarrison(unit,card,(g,h)=>dxAllies(owner).some(u=>E.distance(u,h)===1)?50:0,g=>{
        const rescuers=dxAllies(owner).filter(u=>E.distance(u,g)===1);
        exChoose(owner,rescuers,`${card.name}: ยูนิตที่ Rescue`,u=>rescueGarrison(u,1,false,null,finish,{only:g}),finish,u=>`${u.name} Rescue`,u=>dxIs(u,"dx-ball")?1:0);
      });
      return;
    }
    if(card.id==="guerrilla-tactics"){
      // "An allied Garrison Moves 2. Then, it deals [Damage 2] to an adjacent enemy."
      dxMoveGarrison(unit,card,(g,h)=>E.allEnemies(state,{team:owner}).filter(t=>E.distance(t,h)===1).length*30,g=>{
        const targets=E.allEnemies(state,{team:owner}).filter(t=>E.distance(t,g)===1);
        exChoose(owner,targets,card.name,t=>exDeal(g,t,2,card.name,dxBack),dxBack,t=>`${t.name||"Garrison"} · Damage 2`,exEnemyScore);
      });
      return;
    }
    if(card.id==="minefield-cascade"){
      // "Up to two allied Space Mines Move 1 ignoring terrain penalties. Then, Detonate any number of allied Space Mines." Two mines may share a hex (FAQ Q.143).
      markCommand(card);const mine=()=>dxMines().filter(m=>m.team===owner);let moved=0;const chosen=new Set();
      const detonate=()=>{
        if(ai){dxDetonate(mine().filter(m=>dxMineVictims(m).length),card.name,dxBack);return;}
        const options=[...mine().filter(m=>!chosen.has(m)).map(m=>({m,name:`Mine ${m.q},${m.r} · ศัตรู ${dxMineVictims(m).length}`})),...(chosen.size?[{go:true,name:`ระเบิด ${chosen.size} ลูก`}]:[])];
        exChoose(owner,options,`${card.name}: เลือก Space Mine ที่จะระเบิด`,o=>{if(o.go){dxDetonate([...chosen],card.name,dxBack);return;}chosen.add(o.m);detonate();},dxBack,o=>o.name,()=>0,"จบ (ไม่ระเบิด)");
      };
      const move=()=>{
        if(moved>=2){detonate();return;}
        const cellsFor=m=>E.neighbors(m.q,m.r).map(([q,r])=>({q,r})).filter(h=>!E.livingEnemies(state,{team:owner}).some(t=>t.q===h.q&&t.r===h.r)&&!state.garrisons.some(g=>g.team!==owner&&g.q===h.q&&g.r===h.r));
        exChoose(owner,mine().map(m=>({m,name:`Mine ${m.q},${m.r}`})),`${card.name}: Space Mine Move 1 (${moved+1}/2)`,o=>exSelectHex(unit,cellsFor(o.m),`${card.name}: เลือกช่องปลายทางของ Space Mine`,h=>{o.m.q=h.q;o.m.r=h.r;moved++;renderAll();move();},detonate,h=>dxMineScore(owner,h)),detonate,o=>o.name,o=>dxMineScore(owner,o.m),"ข้ามไปขั้นระเบิด");
      };
      move();return;
    }
  }
  function showRwsCard(rws){
    const modal=ensureModal();modal.innerHTML=`<div class="modal-card unit-card-modal"><button class="modal-close" aria-label="ปิด">×</button><img class="modal-card-image unit-sheet" src="${globalThis.GA_I18N?.cardPath(rws.card)||rws.card}" alt="${rws.name}"><div class="unit-card-summary"><span class="eyebrow">REMOTE WEAPON SYSTEM · HP 1 · VP 2</span><h2>${rws.name}</h2><p>${globalThis.GA_I18N?.language === "en" ? (rws.textEn || rws.text) : rws.text}${englishCardText(rws)}</p><p>RWS Return: กลับ Supply เมื่อ RWS หรือ Unit เจ้าของถูกทำลาย<small class="card-translation" lang="en">Return this RWS to its owner's supply when this RWS or its owner is defeated.</small></p></div></div>`;modal.classList.add("show");lockResolutionModal(modal,".modal-close");modal.querySelector(".modal-close").addEventListener("click",closeModal);
  }

  function chooseUpgradeForTactic(ownerTeam,target,label,onComplete=()=>{}) {
    const choices=["shield","speed","strength"].filter(type=>(target?.upgrades?.[type]||0)>0);
    if(!choices.length){onComplete(null);return false;}
    const apply=type=>{
      if(type)destroyUpgradeToken(target,type,label);
      closeModal();renderAll();onComplete(type||null);
    };
    if(isAiTeam(ownerTeam)){
      aiUpgradeChoice(ownerTeam,label,target,choices,apply);return true;
    }
    const modal=ensureModal();modal.dataset.owner=ownerTeam;
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">${label.toUpperCase()} // DESTROY UPGRADE</span><h2>เลือก Upgrade ที่จะทำลาย</h2><p>${target.name} — ฝ่ายที่ใช้การ์ดเป็นผู้เลือก Upgrade 1 ใบ</p><div class="modal-actions">${choices.map(type=>`<button class="primary-btn" data-tactic-upgrade="${type}">${type.toUpperCase()} · ${target.upgrades[type]}</button>`).join("")}</div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelectorAll("[data-tactic-upgrade]").forEach(button=>button.addEventListener("click",()=>apply(button.dataset.tacticUpgrade)));
    return true;
  }

  function destroyBreakingBlowUpgrades(ownerTeam,targets,onComplete=()=>{}) {
    const queue=targets.filter(target=>target?.weapons&&target.zone==="board");
    const next=()=>{
      const target=queue.shift();
      if(!target){onComplete();return;}
      if(!["shield","speed","strength"].some(type=>(target.upgrades?.[type]||0)>0)){next();return;}
      chooseUpgradeForTactic(ownerTeam,target,"Breaking Blow",next);
    };
    next();
  }

  function offerBeforeAttackRollTactics(attacker,targets,weapon,onComplete=()=>{}) {
    offerBeforeAttackRollTacticsCore(attacker,targets,weapon,onComplete);
  }
  function offerBeforeAttackRollTacticsCore(attacker,targets,weapon,onComplete=()=>{}) {
    if(AIX)AIX.windows=true; // from here on, optional cards and abilities are "+name" extras of the command
    dxResetChallenge();
    const finishWindow=()=>{
      // A movement Response during Challenge can destroy the replacement defender.
      for(let i=targets.length-1;i>=0;i--)if(targets[i]?.weapons&&targets[i].zone!=="board")targets.splice(i,1);
      onComplete(attacker.zone==="board"&&targets.length>0);
    };
    const defendingWindow=next=>{if(E.responsesBlocked(attacker,targets,targets[0]?.team)){next();return;}dxBoldStand(attacker,targets,weapon,()=>exOfferChallenge(attacker,targets,()=>{
      if(attacker.zone!=="board"){onComplete(false);return;}
      const defenders=targets.filter(target=>target?.weapons&&target.zone==="board");
      const defendingTeam=defenders[0]?.team;
      if(defendingTeam&&responseCardReady(defendingTeam,"interference")){paInterference(attacker,targets,weapon,next);return;}
      if(!defendingTeam||!responseCardReady(defendingTeam,"neutralize")){next();return;}
      const card=getTactic("neutralize",defendingTeam);
      openResponse([card],played=>{
        const resolveWith=defender=>{
          useResponse(played);closeModal();
          weapon.neutralizeReductionByTarget=weapon.neutralizeReductionByTarget||{};
          weapon.neutralizeReductionByTarget[defender.id]=(weapon.neutralizeReductionByTarget[defender.id]||0)+2;
          addLog(`Neutralize: ${defender.name} ได้ Damage -2 จากการโจมตีครั้งนี้ และทำลาย Upgrade 1 ใบบน ${attacker.name}`);
          const finish=()=>{renderAll();next();};
          if(attacker.zone!=="board"){finish();return;}
          chooseUpgradeForTactic(defendingTeam,attacker,"Neutralize",finish);
        };
        if(defenders.length===1||isAiTeam(defendingTeam)){
          const defender=isAiTeam(defendingTeam)?defenders.slice().sort((a,b)=>b.hp-a.hp)[0]:defenders[0];
          resolveWith(defender);return;
        }
        closeModal();
        const modal=ensureModal();modal.dataset.owner=defendingTeam;
        modal.innerHTML=`<div class="modal-card"><span class="eyebrow">NEUTRALIZE // DEFENDER</span><h2>เลือก Unit ฝ่ายป้องกัน</h2><p>Unit ที่เลือกจะได้รับ Damage -2 จากการโจมตีครั้งนี้ และทำลาย Upgrade 1 ใบบนผู้โจมตี</p><div class="modal-actions">${defenders.map(unit=>`<button class="primary-btn" data-neutralize-defender="${unit.id}">${unit.name}</button>`).join("")}</div></div>`;
        modal.classList.add("show");lockResolutionModal(modal);
        modal.querySelectorAll("[data-neutralize-defender]").forEach(button=>button.addEventListener("click",()=>{
          const defender=defenders.find(unit=>unit.id===button.dataset.neutralizeDefender);closeModal();resolveWith(defender);
        }));
      },next,{attacker,defenders,attackerHp:attacker.hp,attackerVp:attacker.vp||0,attackerUpgrades:totalUpgrades(attacker),neutralizeValue:isAiTeam(defendingTeam)&&Number.isFinite(weapon.strength)&&A.attackBoostValue?Math.max(...defenders.map(t=>A.attackBoostValue(state,attacker,[t],weapon,E,0,true)))+totalUpgrades(attacker)*18:undefined});
    },weapon));};
    const attackingWindow=afterAttacker=>{
    if(attacker.zone!=="board"){onComplete(false);return;}
    if(!targets.some(t=>!t.weapons||t.zone==="board")){finishWindow();return;}
    if(E.responsesBlocked(attacker,targets,attacker.team)){afterAttacker();return;}
    const afterSynchrony=()=>{
    const attackerCards=["breaking-blow","limiter-release","linked-strike","formative-strength","systematic-elimination"]
      .filter(id=>responseCardReady(attacker.team,id)&&(id!=="formative-strength"||paFormativeReady(attacker))&&(id!=="systematic-elimination"||paSystematicReady(attacker))).map(id=>getTactic(id,attacker.team));
    if(!attackerCards.length){afterAttacker();return;}
    openResponse(attackerCards,card=>{
      useResponse(card);closeModal();
      if(card.id==="linked-strike"){
        const nearby=E.deployedRws(state,attacker.team).filter(r=>targets.some(t=>E.distance(r,t)===1)).length;
        weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+3+nearby;
        addLog(`Linked Strike: Strength +${3+nearby}`);renderAll();afterAttacker();return;
      }
      if(card.id==="formative-strength"){
        weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+2;weapon.tacticAccuracyBonus=(weapon.tacticAccuracyBonus||0)+2;
        addLog(`Formative Strength: ${attacker.name} ได้ Accuracy +2 และ Strength +2`);renderAll();afterAttacker();return;
      }
      if(card.id==="systematic-elimination"){
        weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+4;
        addLog(`Systematic Elimination: ${attacker.name} ได้ Strength +4`);renderAll();afterAttacker();return;
      }
      if(card.id==="limiter-release"){
        weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+3;
        addLog(`Limiter Release: ${attacker.name} ได้ Strength +3 สำหรับการโจมตีครั้งนี้`);renderAll();afterAttacker();return;
      }
      weapon.tacticStrengthBonus=(weapon.tacticStrengthBonus||0)+2;
      addLog(`Breaking Blow: ${attacker.name} ได้ Strength +2 และทำลาย Upgrade 1 ชิ้นของ Target Unit แต่ละตัว`);
      renderAll();destroyBreakingBlowUpgrades(attacker.team,targets,afterAttacker);
    },afterAttacker,{attacker,defenders:targets,targets:targets.length,targetUpgrades:targets.filter(t=>t?.weapons&&t.zone==="board").reduce((sum,t)=>sum+totalUpgrades(t),0),attackBoostValue:isAiTeam(attacker.team)&&Number.isFinite(weapon.strength)&&A.attackBoostValue?A.attackBoostValue(state,attacker,targets,weapon,E,3):undefined,breakingBlowValue:isAiTeam(attacker.team)&&Number.isFinite(weapon.strength)&&A.attackBoostValue?A.attackBoostValue(state,attacker,targets,weapon,E,2):undefined});
    };
    const afterPayload=()=>{if(state.factions?.[attacker.team]==="unicorn"||state.factions?.[attacker.team]?.startsWith("custom-"))uniOfferSynchrony(attacker,targets,weapon,afterSynchrony);else afterSynchrony();};
    paCoordinatedPayload(attacker,targets,weapon,()=>dxBeforeRoll(attacker,targets,weapon,afterPayload));
    };
    // The activating side has priority, even for a Return Fire attack by the other side.
    const activeTeam=activeUnit()?.team||attacker.team;
    if(activeTeam!==attacker.team)defendingWindow(()=>attackingWindow(finishWindow));
    else attackingWindow(()=>defendingWindow(finishWindow));
  }

  function offerStrikethrough(attacker,targets,weapon,result,onComplete=()=>{}) {
    if(E.responsesBlocked(attacker,targets,attacker.team)||!responseCardReady(attacker.team,"strikethrough")){onComplete();return;}
    const card=getTactic("strikethrough",attacker.team);
    openResponse([card],()=>{
      useResponse(card);closeModal();
      weapon.flatDamageBonus=(weapon.flatDamageBonus||0)+1;
      if(result)result.damage=Math.max(0,(result.damage||0)+1);
      addLog(`Strikethrough: การโจมตีครั้งนี้ Damage +1${targets.length>1?` ต่อ Target ทั้ง ${targets.length} ตัว`:""}`);
      renderAll();onComplete();
    },onComplete,{attacker,defenders:targets,damage:result?.damage||0,targets:targets.length,strikethroughValue:isAiTeam(attacker.team)&&A.damageCardValue?targets.reduce((sum,t)=>sum+A.damageCardValue(t,result?.damage||0,1,E,state),0):undefined});
  }

  function offerClaimingVengeanceObjective(attacker,target,weapon,onComplete=()=>{}) {
    if(weapon?.effect!=="claimObjectiveAfterRoll"||!target){onComplete();return;}
    const objectives=E.objectiveCandidates(state,attacker,target);
    if(!objectives.length){addLog("Claiming Vengeance: ไม่มี Objective ที่ Target ยืนอยู่หรือติดกัน");onComplete();return;}
    const capture=objective=>{
      const previous=objective.owner;
      if(!E.captureObjective(state,attacker,objective)){closeModal();onComplete();return;}
      addLog(`Claiming Vengeance: ${teamName(attacker.team)} ยึด Objective ${objective.id}${previous&&previous!==attacker.team?" จากฝ่ายตรงข้าม":""} ทันที`);
      closeModal();renderAll();onComplete();
    };
    if(isAiTeam(attacker.team)){
      const choice=objectives.slice().sort((a,b)=>((b.owner&&b.owner!==attacker.team)?2:b.owner?0:1)*E.objectiveVp(b)-((a.owner&&a.owner!==attacker.team)?2:a.owner?0:1)*E.objectiveVp(a))[0];
      aiDecide(attacker.team,"Claiming Vengeance",objectives,choice,capture);return;
    }
    if(objectives.length===1){capture(objectives[0]);return;}
    const modal=ensureModal();modal.dataset.owner=attacker.team;
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">CLAIMING VENGEANCE // AFTER ATTACK ROLL</span><h2>เลือก Objective 1 จุด</h2><p>Objective ที่ Target ยืนอยู่หรือติดกันจะกลายเป็นของฝ่ายคุณทันที โดยไม่ต้อง Neutralize ก่อน</p><div class="modal-actions">${objectives.map(objective=>`<button class="primary-btn" data-claim-objective="${objective.id}">${objective.id} · ${objective.owner?teamMeta(objective.owner).short:"NEUTRAL"}</button>`).join("")}</div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelectorAll("[data-claim-objective]").forEach(button=>button.addEventListener("click",()=>capture(objectives.find(objective=>objective.id===button.dataset.claimObjective))));
  }

  function offerQuickBlock(attacker,entries,reductions,onComplete=()=>{},weapon=pendingAttack?.weapon) {
    const damaged=entries.filter(e=>e.target&&(e.result?.damage||0)>0);
    const defendingTeam=damaged[0]?.target?.team;
    if(!defendingTeam||E.responsesBlocked(attacker,entries.map(e=>e.target),defendingTeam)){onComplete();return;}
    const options=new Map();
    for(const id of ["quick-block","bit-shield","grunts-guard","federation-shield","dx-federation-shield","formation-defense","defensive-matrix","zeon-fortification"]){
      if(!responseCardReady(defendingTeam,id))continue;
      if(id==="defensive-matrix"&&!(Number(weapon?.timeline)<=3))continue;
      const anyDefender=["formation-defense","defensive-matrix","zeon-fortification"].includes(id);
      const candidates=damaged.filter(e=>e.target.team===defendingTeam&&(anyDefender||(id==="grunts-guard"?E.gruntEligible(attacker,e.target):e.target.weapons&&e.target.zone==="board"&&(id!=="dx-federation-shield"||dxEF(e.target)))));
      if(candidates.length)options.set(id,candidates);
    }
    if(!options.size){onComplete();return;}
    const reductionFor=(id,entry)=>({"dx-federation-shield":2,"zeon-fortification":2,"formation-defense":3,"defensive-matrix":4})[id]??(id==="grunts-guard"?4:id==="federation-shield"?2:3+(id==="bit-shield"?E.deployedRws(state,defendingTeam).filter(r=>E.distance(r,entry.target)<=2&&E.hasLineOfSight(state,entry.target,r)).length:0));
    const benefit=(id,entry)=>{
      const damage=Math.max(0,entry.result.damage-(reductions[entry.target.id]||0));
      return A.damageCardValue?A.damageCardValue(entry.target,damage,-reductionFor(id,entry),E,state):Math.min(damage,reductionFor(id,entry));
    };
    const cards=[...options.keys()].map(id=>getTactic(id,defendingTeam));
    const responseContexts=Object.fromEntries(cards.map(card=>{
      const candidates=options.get(card.id),best=candidates.slice().sort((a,b)=>benefit(card.id,b)-benefit(card.id,a))[0];
      const damage=Math.max(0,best.result.damage-(reductions[best.target.id]||0));
      const activeShields=Math.max(0,(best.target.upgrades?.shield||0)-(best.target.inactiveShields||0));
      return [card.id,{damage,hp:best.target.hp,activeShields,effectiveDamage:Math.max(0,damage-activeShields),blockValue:A.damageCardValue?benefit(card.id,best):undefined,responsePriority:benefit(card.id,best)}];
    }));
    openResponse(cards,card=>{
      const candidates=options.get(card.id);
      const apply=entry=>{
        useResponse(card);closeModal();const reduction=reductionFor(card.id,entry);
        // Formation Defense and Defensive Matrix reduce the damage to every defender.
        for(const each of ["formation-defense","defensive-matrix"].includes(card.id)?candidates:[entry]){
          reductions[each.target.id]=(reductions[each.target.id]||0)+reduction;
          addLog(`${card.name}: ${each.target.name||"Garrison"} ได้ Damage -${reduction} จากการโจมตีครั้งนี้`);
        }
        if(card.id==="dx-federation-shield")grantUpgrade(entry.target,"shield",1);
        if(card.id==="zeon-fortification")state.dxFortification={target:entry.target,attacker};
        renderAll();onComplete();
      };
      if(candidates.length===1||isAiTeam(defendingTeam)||["formation-defense","defensive-matrix"].includes(card.id)){
        apply(isAiTeam(defendingTeam)?candidates.slice().sort((a,b)=>benefit(card.id,b)-benefit(card.id,a))[0]:candidates[0]);return;
      }
      closeModal();const modal=ensureModal();modal.dataset.owner=defendingTeam;
      modal.innerHTML=`<div class="modal-card"><span class="eyebrow">${(card.name||card.id).toUpperCase()} // AFTER ATTACK ROLL</span><h2>เลือก Defender ที่จะป้องกัน</h2><p>${card.name} ลด Damage ให้ Defender เพียง 1 ตัวในการโจมตีครั้งนี้</p><div class="modal-actions">${candidates.map(entry=>`<button class="primary-btn" data-quick-block="${entry.target.id}">${entry.target.name||"Garrison"} · Damage ${entry.result.damage} · -${reductionFor(card.id,entry)}</button>`).join("")}</div></div>`;
      modal.classList.add("show");lockResolutionModal(modal);
      modal.querySelectorAll("[data-quick-block]").forEach(button=>button.addEventListener("click",()=>apply(candidates.find(entry=>entry.target.id===button.dataset.quickBlock))));
    },onComplete,{attacker,defenders:damaged.map(e=>e.target),...responseContexts[cards[0].id],responseContexts});
  }

  function offerAfterAttackRollTactics(attacker,target,weapon,result,reductions,onComplete=()=>{}) {
    offerStrikethrough(attacker,[target],weapon,result,()=>offerClaimingVengeanceObjective(attacker,target,weapon,()=>offerQuickBlock(attacker,[{target,result}],reductions,onComplete)));
  }


  function resolveUnitDefeatWithTactics(unit,byTeam,onComplete=()=>{},attackSource=null,penaltyOrder=null) {
    if(!unit||unit.hp>0){onComplete(false);return false;}
    if(unit.zone==="board"&&dxDefeatResponse(unit,byTeam,onComplete,attackSource,penaltyOrder))return true;
    const canTenacity=!uniCombatBlocked(unit.team)&&!E.responsesBlocked(attackSource,[unit],unit.team)&&(unit?.originalId||unit?.id)==="barbatos-lupus-rex"&&unit.zone==="board"&&responseCardReady(unit.team,"iron-blooded-tenacity");
    if(!canTenacity){
      const defeated=E.defeatUnit(state,unit,byTeam,penaltyOrder);
      onComplete(defeated);return defeated;
    }
    const card=getTactic("iron-blooded-tenacity",unit.team);
    const completeDefeat=()=>{
      const defeated=E.defeatUnit(state,unit,byTeam,penaltyOrder);
      renderAll();onComplete(defeated);
    };
    openResponse([card],()=>{
      useResponse(card);closeModal();
      unit.hp=1;
      addLog(`Iron-Blooded Tenacity: ${unit.name} ตั้ง HP เป็น 1 แทนการถูกทำลาย`);
      renderAll();
      const attackAfterMove=()=>{
        if(unit.zone!=="board"){onComplete(false);return;}
        const rex=unit.weapons.find(weapon=>weapon.id==="rex-claws");
        if(!rex){addLog("Iron-Blooded Tenacity: ไม่พบ Rex Claws");renderAll();onComplete(false);return;}
        const started=beginAttackFor(unit,rex,{free:true,required:true,attackAgainPrompt:true,onComplete:()=>onComplete(false)});
        if(!started){addLog("Iron-Blooded Tenacity: ไม่มีเป้าหมาย Rex Claws ที่ถูกกติกา — จบเอฟเฟกต์");renderAll();onComplete(false);return;}
        if(isAiTeam(unit.team))scheduleAiResolveMode();
      };
      const started=startMoveFor(unit,2,0,"Iron-Blooded Tenacity",moved=>afterUnitMove(unit,"tactic",attackAfterMove,moved),{allowStay:true,returnMenu:"main",onCancel:attackAfterMove});
      if(!started)attackAfterMove();
      else if(isAiTeam(unit.team))scheduleAiResolveMode();
    },completeDefeat,{attacker:attackSource,defenders:[unit],hp:0,attackerAlive:true});
    return true;
  }
  function assetPath(path) { return window.GA_ASSETS?.[path] || path; }
  function isAiTeam(team) { return matchMode === "ai" && team === aiTeam; }
  function isAiTurn() { return !!state?.activeUnitId && isAiTeam(activeUnit()?.team); }
  function modeUnit() { return mode?.unitId ? state?.units?.find(unit=>unit.id===mode.unitId) : activeUnit(); }
  function weaponRange(weapon) { return Number.isFinite(weapon?.range)?weapon.range:weapon?.aoe?3:0; }
  function dashBonus(unit) { return Math.max(0, Number(unit?.dashBonus)||(["chars-zaku","red-comet-zaku"].includes((unit?.originalId||unit?.id))?1:0)); }
  function usesSpecialAoeLine(weapon){return !!weapon?.aoe;}
  function inspectionWeaponsFor(unit){
    const tacticWeapons=(state?.hands?.[unit?.team]||[]).map(id=>getTactic(id,unit.team)).filter(card=>card?.timing==="ATTACK"&&(!card.unitOnly||card.unitOnly===(unit.originalId||unit.id))).map(card=>card.weapon);
    return [...(unit?.weapons||[]),...tacticWeapons];
  }
  function visualRandom() {
    if(globalThis.crypto?.getRandomValues){const value=new Uint32Array(1);globalThis.crypto.getRandomValues(value);return value[0]/4294967296;}
    visualRandom.seed=(Math.imul(1664525,visualRandom.seed||0x51f15e5d)+1013904223)>>>0;
    return visualRandom.seed/4294967296;
  }


  const SFX = (() => {
    let ctx = null;
    let master = null;

    function ensure() {
      if (ctx) return ctx;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = soundMuted ? 0 : 0.28 * volume.sfx;
      master.connect(ctx.destination);
      return ctx;
    }

    function unlock() {
      const audio = ensure();
      if (audio?.state === "suspended") audio.resume().catch(()=>{});
      return audio;
    }

    function tone({type="sine",from=440,to=220,duration=.12,gain=.12,delay=0}) {
      const audio=unlock(); if(!audio||!master)return;
      const start=audio.currentTime+delay;
      const osc=audio.createOscillator();
      const amp=audio.createGain();
      osc.type=type;
      osc.frequency.setValueAtTime(Math.max(20,from),start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20,to),start+duration);
      amp.gain.setValueAtTime(.0001,start);
      amp.gain.exponentialRampToValueAtTime(Math.max(.0002,gain),start+.008);
      amp.gain.exponentialRampToValueAtTime(.0001,start+duration);
      osc.connect(amp);amp.connect(master);
      osc.start(start);osc.stop(start+duration+.02);
    }

    function noise({duration=.14,gain=.12,cutoff=1400,delay=0}) {
      const audio=unlock(); if(!audio||!master)return;
      const sampleRate=audio.sampleRate;
      const buffer=audio.createBuffer(1,Math.max(1,Math.floor(sampleRate*duration)),sampleRate);
      const data=buffer.getChannelData(0);
      for(let i=0;i<data.length;i++) data[i]=(visualRandom()*2-1)*(1-i/data.length);
      const source=audio.createBufferSource();source.buffer=buffer;
      const filter=audio.createBiquadFilter();filter.type="lowpass";filter.frequency.value=cutoff;
      const amp=audio.createGain();const start=audio.currentTime+delay;
      amp.gain.setValueAtTime(gain,start);amp.gain.exponentialRampToValueAtTime(.0001,start+duration);
      source.connect(filter);filter.connect(amp);amp.connect(master);
      source.start(start);source.stop(start+duration+.02);
    }

    function shot() {
      tone({type:"sawtooth",from:920,to:170,duration:.11,gain:.075});
      noise({duration:.07,gain:.045,cutoff:3200});
    }
    function hit() {
      noise({duration:.12,gain:.14,cutoff:1100});
      tone({type:"triangle",from:150,to:68,duration:.13,gain:.10});
    }
    function explosion() {
      noise({duration:.52,gain:.24,cutoff:760});
      noise({duration:.22,gain:.12,cutoff:2200,delay:.025});
      tone({type:"sine",from:105,to:35,duration:.48,gain:.18});
    }
    function capture() {
      tone({type:"sine",from:330,to:660,duration:.18,gain:.09});
      tone({type:"sine",from:440,to:880,duration:.22,gain:.08,delay:.11});
      tone({type:"triangle",from:660,to:990,duration:.28,gain:.065,delay:.22});
      noise({duration:.18,gain:.025,cutoff:4200,delay:.08});
    }
    function upgrade() {
      tone({type:"triangle",from:420,to:700,duration:.12,gain:.075});
      tone({type:"sine",from:620,to:980,duration:.16,gain:.07,delay:.09});
      tone({type:"sine",from:880,to:1320,duration:.18,gain:.05,delay:.17});
    }
    function debuff() {
      tone({type:"sawtooth",from:360,to:120,duration:.2,gain:.07});
      tone({type:"square",from:190,to:72,duration:.18,gain:.035,delay:.05});
      noise({duration:.16,gain:.045,cutoff:900,delay:.02});
    }
    function dash() {
      // Short thruster burst: airy ignition + rising engine whine.
      noise({duration:.22,gain:.095,cutoff:2400});
      tone({type:"sawtooth",from:95,to:310,duration:.2,gain:.06});
      tone({type:"triangle",from:210,to:520,duration:.14,gain:.035,delay:.055});
    }
    function objectiveScore() {
      tone({type:"sine",from:520,to:780,duration:.16,gain:.075});
      tone({type:"triangle",from:780,to:1040,duration:.2,gain:.06,delay:.10});
      noise({duration:.10,gain:.018,cutoff:3600,delay:.03});
    }
    function phaseShift() {
      tone({type:"triangle",from:220,to:440,duration:.22,gain:.055});
      tone({type:"sine",from:440,to:880,duration:.32,gain:.06,delay:.14});
    }
    function menuConfirm() {
      tone({type:"square",from:520,to:760,duration:.075,gain:.045});
      tone({type:"triangle",from:760,to:1120,duration:.11,gain:.05,delay:.055});
    }
    function menuDenied() {
      tone({type:"square",from:220,to:150,duration:.09,gain:.035});
      tone({type:"square",from:170,to:120,duration:.11,gain:.028,delay:.07});
    }
    function setMuted(muted) {
      soundMuted=!!muted;
      applyVolume();
    }
    function applyVolume() { if(master)master.gain.value=soundMuted?0:0.28*volume.sfx; }
    return { unlock, setMuted, applyVolume, shot, hit, explosion, capture, upgrade, debuff, dash, objectiveScore, phaseShift, menuConfirm, menuDenied };
  })();

  const BGM = (() => {
    const sources = {
      song1: "assets/audio/battle-bgm.mp3",
      song2: "assets/audio/title-bgm.mp3",
      getter: "assets/audio/getter-robo-bgm.mp3?v=beta15-0-rc-en",
      beyond: "assets/audio/beyond-the-time-bgm.mp3?v=beta15-0-rc-en",
      secret: "assets/audio/secret-mazinger-z-bgm.mp3"
    };
    const tracks = new Map();
    let selection = "song1";

    function ensure(key=selection) {
      if (!sources[key]) return null;
      if (tracks.has(key)) return tracks.get(key);
      const audio = new Audio(sources[key]);
      audio.loop = true;
      audio.preload = "auto";
      audio.volume = 0.05 * volume.music;
      musicTracks.add(audio);
      audio.muted = soundMuted;
      audio.setAttribute("playsinline", "");
      tracks.set(key,audio);
      return audio;
    }
    function pauseOthers(except=null) {
      tracks.forEach((track,key)=>{
        if(key===except)return;
        track.pause();
      });
    }
    function start() {
      if(selection==="off" || soundMuted || !focused())return;
      const track=ensure(selection);
      if(!track)return;
      pauseOthers(selection);
      const promise=track.play();
      if(promise?.catch)promise.catch(()=>{});
    }
    function stop() {
      tracks.forEach(track=>{
        track.pause();
        track.currentTime=0;
      });
    }
    function select(next) {
      selection=sources[next]?next:"off";
      pauseOthers(selection);
      if(selection==="off")return;
      const track=ensure(selection);
      if(track)track.muted=soundMuted;
      start();
    }
    function setMuted(muted) {
      tracks.forEach(track=>{track.muted=!!muted;});
      if(!muted)start();
    }
    function getSelection(){ return selection; }
    const choose = next => { if(sources[next]&&next!=="off")selection=next; }; // restore a saved song without playing it
    const applyVolume = () => tracks.forEach(track => { track.volume = 0.05 * volume.music; });
    return { start, stop, select, setMuted, getSelection, applyVolume, choose };
  })();

  const TitleBGM = (() => {
    let audio = null;
    function ensure() {
      if (audio) return audio;
      audio = new Audio("assets/audio/title-bgm.mp3");
      audio.loop = true;
      audio.preload = "auto";
      audio.volume = 0.12 * volume.music;
      musicTracks.add(audio);
      audio.muted = soundMuted;
      audio.setAttribute("playsinline", "");
      return audio;
    }
    function start() {
      const track=ensure();
      if(!track.paused||!focused())return;
      const promise=track.play();
      if(promise?.catch)promise.catch(()=>{});
    }
    function stop() {
      if(!audio)return;
      audio.pause();
      audio.currentTime=0;
    }
    function setMuted(muted) { ensure().muted=!!muted; }
    const applyVolume = () => { if (audio) audio.volume = 0.12 * volume.music; };
    return { start, stop, setMuted, applyVolume };
  })();

  function buildTitleStars() {
    const field=$("#title-stars");
    if(!field||field.childElementCount)return;
    const stars=[
      [8,7,.9,.1],[20,13,.65,.7],[34,5,.75,1.2],[52,11,1,.3],[71,7,.7,1.6],[88,14,.85,.9],
      [13,23,.7,1.4],[29,26,.95,.2],[61,22,.7,1.1],[82,27,1,.5],[94,34,.65,1.8],
      [7,41,.75,.9],[21,48,1,.15],[76,44,.8,1.35],[91,52,.7,.45],
      [12,58,.7,1.7],[86,61,.95,.25],[6,73,.75,.6],[18,80,.9,1.25],[78,77,.7,.1],[94,84,.85,1.5]
    ];
    stars.forEach(([x,y,scale,delay],index)=>{
      const star=document.createElement("i");
      star.className=`title-star ${index%5===0?"cross":""}`;
      star.style.setProperty("--x",`${x}%`);
      star.style.setProperty("--y",`${y}%`);
      star.style.setProperty("--scale",scale);
      star.style.setProperty("--delay",`${delay}s`);
      field.appendChild(star);
    });
  }

  let leaveTitle=start=>start();  // initTitle replaces it with the title screen's exit animation
  function initTitle() {
    const screen=$("#title-screen");
    if(!screen){resetGame();return;}
    buildTitleStars();
    const notice=$("#title-notice");
    const one=$("#title-one-player");
    const two=$("#title-two-player");
    const download=$("#title-download-assets");
    download?.addEventListener("click",()=>window.GACardDownload.download(download,notice));
    const factionSelect=$("#faction-select");
    const scenarioSelect=$("#scenario-select");
    const scenarioButtons=[...document.querySelectorAll("[data-scenario]")];
    const gameShell=$(".game-shell");
    const clearNotice=()=>{notice?.classList.remove("show","warning");};
    const resumeTitleMusic=()=>{
      if(screen.classList.contains("show")&&!screen.classList.contains("leaving"))TitleBGM.start();
    };
    document.addEventListener("pointerdown",resumeTitleMusic,true);
    document.addEventListener("keydown",resumeTitleMusic,true);
    TitleBGM.start();
    let selectingMode=null;
    let firstFaction=null;
    let pendingFactions=null;
    let selectedAiMode="normal";
    const selectTitle=$("#faction-select-title");
    const selectDescription=$("#faction-select-description");
    const selectEyebrow=$("#faction-select-eyebrow");
    const factionButtons=[...factionSelect.querySelectorAll("[data-faction]")];
    const secretToggle=$("#secret-team-toggle");
    const secretDrawer=$("#secret-team-drawer");
    const secretButtons=[...factionSelect.querySelectorAll("#secret-team-drawer [data-faction]")];
    const aiModeSelect=$("#ai-mode-select");
    const aiModeButtons=[...factionSelect.querySelectorAll("[data-ai-mode]")];
    const setAiMode=value=>{
      selectedAiMode=value==="hard"?"hard":"normal";
      aiModeButtons.forEach(button=>{const selected=button.dataset.aiMode===selectedAiMode;button.classList.toggle("selected",selected);button.setAttribute("aria-pressed",selected?"true":"false");});
    };
    aiModeButtons.forEach(button=>button.addEventListener("click",()=>{SFX.menuConfirm();setAiMode(button.dataset.aiMode);}));
    const setSecretRevealed=(revealed,{focus=false}={})=>{
      factionSelect.classList.toggle("secret-revealed",revealed);
      secretToggle?.setAttribute("aria-expanded",revealed?"true":"false");
      secretToggle?.setAttribute("aria-label",revealed?"ซ่อน Secret / GQX":"เปิด Secret / GQX");
      if(secretToggle)secretToggle.textContent=revealed?"‹":"›";
      secretDrawer?.setAttribute("aria-hidden",revealed?"false":"true");
      secretButtons.forEach(button=>button.tabIndex=revealed?0:-1);
      if(focus&&revealed)secretButtons.find(button=>!button.disabled)?.focus();
    };
    secretToggle?.addEventListener("click",()=>{
      SFX.menuConfirm();
      const revealed=!factionSelect.classList.contains("secret-revealed");
      setSecretRevealed(revealed,{focus:revealed});
    });
    const showFactionStep=(nextMode,step=1)=>{
      selectingMode=nextMode;
      setSecretRevealed(false);
      factionSelect.classList.toggle("opponent-step",step===2);
      const showAiMode=nextMode==="ai"&&step===2;
      if(aiModeSelect)aiModeSelect.hidden=!showAiMode;
      factionButtons.forEach(button=>{button.disabled=step===2&&button.dataset.faction===firstFaction&&!["witch","unicorn","pa01"].includes(firstFaction);});
      selectEyebrow.textContent=nextMode==="ai"?(step===1?"1 PLAYER // YOUR TEAM":"1 PLAYER // AI OPPONENT"):(step===1?"2 PLAYER // PLAYER 1":"2 PLAYER // PLAYER 2");
      selectTitle.textContent=step===1?"เลือกทีมของคุณ":nextMode==="ai"?"เลือกทีมคู่ต่อสู้":"ผู้เล่น 2 เลือกทีม";
      selectDescription.textContent=nextMode==="ai"&&step===2?"AI จะใช้ทีมที่คุณเลือกและเล่นตามข้อมูลที่เปิดเผยเท่านั้น":nextMode==="ai"?"จากนั้นคุณจะเลือกทีมที่ต้องการต่อสู้ด้วย":"ผู้เล่นแต่ละฝ่ายเลือกทีม (EX-01 และ EX-02 สามารถ Mirror Match ได้)";
      factionSelect.classList.add("show");
      factionSelect.setAttribute("aria-hidden","false");
      window.GA_CUSTOM_UI?.refresh({lockedSlot:step===2?firstFaction:null});
      factionButtons.find(button=>!button.disabled)?.focus();
    };
    const showScenarioStep=(nextMode,factions)=>{
      selectingMode=nextMode;
      pendingFactions={...factions};
      factionSelect?.classList.remove("show","opponent-step","secret-revealed");
      factionSelect?.setAttribute("aria-hidden","true");
      scenarioSelect?.classList.add("show");
      scenarioSelect?.setAttribute("aria-hidden","false");
      scenarioButtons[0]?.focus();
    };
    const launch=(nextMode,factions)=>{
      if(screen.classList.contains("leaving"))return;
      matchMode=nextMode;
      matchAiMode=nextMode==="ai"?selectedAiMode:"normal";
      matchFactions={...factions};
      humanTeam=nextMode==="ai"?"fed":null;
      aiTeam=nextMode==="ai"?"zeon":null;
      leaveTitle(()=>{resetGame();if(nextMode==="ai")gameShell?.focus();});
    };
    // Online: the room fixes factions, scenario and dice; restore = {body,rng} rejoins from the host's last snapshot.
    Object.assign(globalThis.GA_ONLINE_GAME||={},{start({seat,seed,startedAt,factions,scenario,restore}){
      if(!document.body.classList.contains("title-active"))return;
      online={seat,rng:seed>>>0,startedAt};matchMode="hotseat";matchAiMode="normal";humanTeam=null;aiTeam=null;matchFactions={...factions};
      claudeMatch=false;ccClock=false;ccEnforce=false;trainingNext=false;
      selectedScenarioId=D.maps?.[scenario]?scenario:"sleeping-leviathan";D.map=D.maps?.[selectedScenarioId]||D.map;
      factionSelect?.classList.remove("show");scenarioSelect?.classList.remove("show");
      if(restore){online.rng=restore.rng;restoreGame(restore.body,{fromTitle:true});}
      else leaveTitle(resetGame);
    }});
    // Also used by CONTINUE (a saved game), which sets the match itself.
    leaveTitle=start=>{
      if(screen.classList.contains("leaving"))return;
      factionSelect?.classList.remove("show","opponent-step","secret-revealed");
      factionSelect?.setAttribute("aria-hidden","true");
      one.inert=false;if(download)download.inert=false;
      two.inert=false;
      document.removeEventListener("pointerdown",resumeTitleMusic,true);
      document.removeEventListener("keydown",resumeTitleMusic,true);
      TitleBGM.stop();
      SFX.unlock();
      SFX.menuConfirm();
      // Secret Team receives its dedicated theme only once when the match launches.
      // After this point the player's manual music/off choice is never overridden.
      if(Object.values(matchFactions).includes("secret"))BGM.select("secret");
      else BGM.start();
      screen.classList.add("leaving");
      document.body.classList.remove("title-active");
      setTimeout(()=>{
        screen.classList.remove("show","leaving");
        gameShell?.removeAttribute("inert");
        gameShell?.setAttribute("aria-hidden","false");
        start();
      },460);
    };
    one?.addEventListener("click",()=>{
      SFX.unlock();
      SFX.menuConfirm();
      clearNotice();
      one.inert=true;if(download)download.inert=true;
      two.inert=true;
      firstFaction=null;
      setAiMode("normal");
      showFactionStep("ai",1);
    });
    const chooseFaction=faction=>{
      SFX.menuConfirm();
      if(!firstFaction){firstFaction=faction;showFactionStep(selectingMode,2);return;}
      showScenarioStep(selectingMode,{fed:firstFaction,zeon:faction});
    };
    factionButtons.forEach(button=>button.addEventListener("click",()=>chooseFaction(button.dataset.faction)));
    Object.assign(globalThis.GA_BRIDGE||{},{chooseFaction,firstFaction:()=>firstFaction});
    window.GA_CUSTOM_UI?.init(chooseFaction);
    scenarioButtons.forEach(button=>button.addEventListener("click",()=>{
      if(!pendingFactions)return;
      SFX.menuConfirm();
      selectedScenarioId=D.maps?.[button.dataset.scenario]?button.dataset.scenario:"sleeping-leviathan";
      D.map=D.maps?.[selectedScenarioId]||D.map;
      scenarioSelect?.classList.remove("show");
      scenarioSelect?.setAttribute("aria-hidden","true");
      launch(selectingMode,pendingFactions);
    }));
    $("#scenario-select-back")?.addEventListener("click",()=>{
      SFX.menuConfirm();
      scenarioSelect?.classList.remove("show");
      scenarioSelect?.setAttribute("aria-hidden","true");
      pendingFactions=null;
      // VS AI: step 2 is the AI's own pick, which would just bring this screen back (loop): go to the player's team.
      if(claudeMatch){firstFaction=null;showFactionStep(selectingMode,1);}else showFactionStep(selectingMode,2);
    });
    $("#faction-select-back")?.addEventListener("click",()=>{
      SFX.menuConfirm();
      if(firstFaction){firstFaction=null;showFactionStep(selectingMode,1);return;}
      factionSelect?.classList.remove("show","opponent-step","secret-revealed");factionSelect?.setAttribute("aria-hidden","true");one.inert=false;if(download)download.inert=false;two.inert=false;one?.focus();
    });
    two?.addEventListener("click",()=>{
      SFX.unlock();SFX.menuConfirm();clearNotice();one.inert=true;if(download)download.inert=true;two.inert=true;firstFaction=null;showFactionStep("hotseat",1);
    });
  }

  function boardPoint(q,r) {
    const size=27,x0=72,y0=32,dx=size*1.5,dy=Math.sqrt(3)*size;
    return {x:x0+q*dx,y:y0+(r+(q&1)*.5)*dy};
  }

  function clearAttackTargetingFx({complete=false}={}) {
    if(targetingFxTimer){clearTimeout(targetingFxTimer);targetingFxTimer=null;}
    if(targetingFxFailsafeTimer){clearTimeout(targetingFxFailsafeTimer);targetingFxFailsafeTimer=null;}
    if(targetingFxFrame){cancelAnimationFrame(targetingFxFrame);targetingFxFrame=null;}
    targetingFxGroup?.remove();targetingFxGroup=null;
    const callback=complete?targetingFxCompletion:null;
    targetingFxCompletion=null;attackTargetingBusy=false;aiEffectPending=false;
    if(callback)callback();
  }

  function playAttackTargetingFx({from,to,team="fed",garrison=false,onComplete=()=>{}}) {
    const svg=$("#board");
    if(!svg||from?.q==null||to?.q==null){onComplete();return;}
    clearAttackTargetingFx();
    const a=boardPoint(from.q,from.r),b=boardPoint(to.q,to.r);
    const ns="http://www.w3.org/2000/svg";
    const group=document.createElementNS(ns,"g");
    group.classList.add("attack-targeting-fx");
    group.classList.add(team==="zeon"?"team-zeon":"team-fed");
    if(garrison)group.classList.add("garrison-target");
    group.innerHTML=`<line class="targeting-guide" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"></line><g class="targeting-reticle" transform="translate(${a.x} ${a.y})"><circle class="targeting-ring outer" r="19"></circle><circle class="targeting-ring inner" r="9"></circle><path class="targeting-cross" d="M-25 0H-12 M12 0H25 M0-25V-12 M0 12V25"></path><path class="targeting-corners" d="M-20-12V-20H-12 M12-20H20V-12 M20 12V20H12 M-12 20H-20V12"></path></g><g class="target-lock-mark" transform="translate(${b.x} ${b.y})"><circle r="22"></circle><path d="M-28 0H-18 M18 0H28 M0-28V-18 M0 18V28"></path></g>`;
    const reduced=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const travelTime=reduced?70:470;
    const lockTime=reduced?70:190;
    const epoch=gameEpoch;
    attackTargetingBusy=true;
    if(isAiTurn())aiEffectPending=true;
    menuOpen=false;menuView="main";renderAll();
    svg.appendChild(group);targetingFxGroup=group;targetingFxCompletion=()=>{if(epoch===gameEpoch)onComplete();};
    const reticle=group.querySelector(".targeting-reticle");
    const lock=group.querySelector(".target-lock-mark");
    const started=performance.now();
    const ease=t=>1-Math.pow(1-t,3);
    const step=now=>{
      if(epoch!==gameEpoch){clearAttackTargetingFx();return;}
      const t=Math.min(1,(now-started)/travelTime);
      const e=ease(t);
      const x=a.x+(b.x-a.x)*e,y=a.y+(b.y-a.y)*e;
      reticle.setAttribute("transform",`translate(${x} ${y})`);
      if(t<1){targetingFxFrame=requestAnimationFrame(step);return;}
      targetingFxFrame=null;reticle.classList.add("locked");lock.classList.add("show");
      targetingFxTimer=setTimeout(()=>clearAttackTargetingFx({complete:true}),lockTime);
    };
    // requestAnimationFrame may stop entirely in a background tab. This wall-clock
    // fallback resolves the visual step independently, and the AI watchdog can also
    // cancel the same state safely if browser timer throttling delays this callback.
    targetingFxFailsafeTimer=setTimeout(()=>clearAttackTargetingFx({complete:true}),travelTime+lockTime+900);
    targetingFxFrame=requestAnimationFrame(step);
  }

  function spawnShotFx(from,to) {
    const svg=$("#board"); if(!svg||from?.q==null||to?.q==null)return;
    const a=boardPoint(from.q,from.r),b=boardPoint(to.q,to.r);
    const ns="http://www.w3.org/2000/svg";
    const group=document.createElementNS(ns,"g");group.classList.add("combat-shot-fx");
    group.innerHTML=`<line class="combat-shot-glow" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"></line><line class="combat-shot-line" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"></line>`;
    svg.appendChild(group);setTimeout(()=>group.remove(),420);
  }

  function spawnImpactFx(q,r,destroyed=false,garrison=false) {
    const svg=$("#board"); if(!svg||q==null||r==null)return;
    const {x,y}=boardPoint(q,r);const ns="http://www.w3.org/2000/svg";
    const group=document.createElementNS(ns,"g");
    group.setAttribute("transform",`translate(${x} ${y})`);
    group.classList.add(destroyed?"combat-explosion-fx":"combat-impact-fx");
    if(garrison)group.classList.add("garrison-fx");
    if(destroyed){
      const explosionSrc=assetPath("assets/fx/explosion.gif");
      const spriteSize=garrison?124:96;
      const spriteOffset=-spriteSize/2;
      group.innerHTML=`<circle class="explosion-backflash" r="12"></circle><image class="explosion-sprite" href="${explosionSrc}" x="${spriteOffset}" y="${spriteOffset}" width="${spriteSize}" height="${spriteSize}" preserveAspectRatio="xMidYMid meet"></image><circle class="explosion-shockwave" r="18"></circle><g class="explosion-embers">${Array.from({length:12},(_,i)=>`<line transform="rotate(${i*30})" x1="0" y1="-18" x2="0" y2="-${30+(i%3)*6}"></line>`).join("")}</g>`;
    }else{
      group.innerHTML=`<circle class="impact-flash" r="8"></circle><circle class="impact-ring" r="9"></circle><path class="impact-spark" d="M-17 0 H17 M0 -17 V17 M-12 -12 L12 12 M12 -12 L-12 12"></path>`;
    }
    svg.appendChild(group);setTimeout(()=>group.remove(),destroyed?900:440);
  }

  function shakeDamageTarget({targetUnitId,q,r,garrison=false}) {
    const node=targetUnitId
      ? document.querySelector(`.unit-node[data-unit-id="${targetUnitId}"]`)
      : garrison?document.querySelector(`.hex[data-q="${q}"][data-r="${r}"] .feature-token.garrison`):null;
    if(!node)return;
    node.classList.remove("combat-hit");
    void node.getBoundingClientRect?.();
    node.classList.add("combat-hit");
    setTimeout(()=>node.classList.remove("combat-hit"),420);
  }

  function playDamageFeedback({to,targetUnitId=null,garrison=false,destroyed=false},epoch=gameEpoch) {
    if(!to||to.q==null)return;
    requestAnimationFrame(()=>{
      if(epoch!==gameEpoch)return;
      spawnImpactFx(to.q,to.r,destroyed,garrison);
      if(destroyed)SFX.explosion();
      else { shakeDamageTarget({targetUnitId,q:to.q,r:to.r,garrison});SFX.hit(); }
    });
  }

  function playCombatFeedback({from,to,targetUnitId=null,garrison=false,destroyed=false}) {
    if(!to||to.q==null)return;
    const epoch=gameEpoch;
    requestAnimationFrame(()=>{
      if(epoch!==gameEpoch)return;
      spawnShotFx(from,to);SFX.shot();
      setTimeout(()=>{if(epoch===gameEpoch)playDamageFeedback({to,targetUnitId,garrison,destroyed},epoch);},115);
    });
  }

  function spawnBazookaBonusFx(q,r,index,total) {
    const svg=$("#board"); if(!svg||q==null||r==null)return;
    const {x,y}=boardPoint(q,r);const ns="http://www.w3.org/2000/svg";
    const group=document.createElementNS(ns,"g");
    group.setAttribute("transform",`translate(${x} ${y})`);
    group.classList.add("bazooka-bonus-fx");
    group.innerHTML=`<circle class="bazooka-bonus-flash" r="10"></circle><circle class="bazooka-bonus-ring" r="12"></circle><g class="bazooka-bonus-popup"><rect x="-38" y="-55" width="76" height="20" rx="5"></rect><text x="0" y="-41">+1 DAMAGE</text><text class="bazooka-bonus-count" x="0" y="-65">BONUS ${index}/${total}</text></g>`;
    svg.appendChild(group);
    setTimeout(()=>group.remove(),650);
  }

  function playBazookaCriticalVolley({from,to,targetUnitId=null,garrison=false,destroyed=false,count=0}) {
    const bonus=Math.max(0,Number(count)||0);
    if(!bonus){playCombatFeedback({from,to,targetUnitId,garrison,destroyed});return;}
    const epoch=gameEpoch;
    // Let the normal attack land first, then visibly fire one extra shell per rescued Garrison.
    playCombatFeedback({from,to,targetUnitId,garrison,destroyed:false});
    const step=310;
    for(let i=0;i<bonus;i++){
      setTimeout(()=>{
        if(epoch!==gameEpoch)return;
        spawnShotFx(from,to);SFX.shot();
        setTimeout(()=>{
          if(epoch!==gameEpoch)return;
          spawnImpactFx(to.q,to.r,false,garrison);
          spawnBazookaBonusFx(to.q,to.r,i+1,bonus);
          SFX.hit();
        },105);
      },step*(i+1));
    }
    if(destroyed){
      setTimeout(()=>{
        if(epoch!==gameEpoch)return;
        spawnImpactFx(to.q,to.r,true,garrison);SFX.explosion();
      },step*(bonus+1)+80);
    }
  }

  function playResolvedAttackFeedback({attacker,weapon,result,from,to,targetUnitId=null,garrison=false,destroyed=false}) {
    const bonus=weapon?.critical==="rescuedGarrisonDamage"&&result?.criticals>0?Math.max(0,Number(result.criticalBonusDamage)||0):0;
    if(bonus>0){
      addLog(`Bazooka Critical: Rescue ไว้ ${bonus} Garrison — Bonus Damage +${bonus}`);
      playBazookaCriticalVolley({from,to,targetUnitId,garrison,destroyed,count:bonus});
    }else{
      playCombatFeedback({from,to,targetUnitId,garrison,destroyed});
    }
  }

  function escapeFxText(text) {
    return String(text ?? "").replace(/[&<>"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[ch]));
  }

  function spawnUnitStateFx(unit,kind,label) {
    const svg=$("#board");
    if(!svg||!unit||unit.q==null||unit.r==null)return;
    const {x,y}=boardPoint(unit.q,unit.r);
    const ns="http://www.w3.org/2000/svg";
    const group=document.createElementNS(ns,"g");
    group.setAttribute("transform",`translate(${x} ${y})`);
    group.classList.add("unit-state-fx",kind);
    group.innerHTML=`<circle class="state-fx-aura" r="20"></circle><circle class="state-fx-ring" r="24"></circle><path class="state-fx-rays" d="M0-30V-42 M0 30V42 M-30 0H-42 M30 0H42 M-22-22L-31-31 M22-22L31-31 M-22 22L-31 31 M22 22L31 31"></path><g class="state-fx-popup"><rect x="-39" y="-58" width="78" height="20" rx="5"></rect><text x="0" y="-44">${escapeFxText(label)}</text></g>`;
    svg.appendChild(group);
    if(kind==="upgrade")SFX.upgrade();else SFX.debuff();
    setTimeout(()=>group.remove(),1050);
  }

  function queueUnitStateFx(unit,kind,label,delay=35) {
    const unitId=unit?.id;
    const epoch=gameEpoch;
    setTimeout(()=>{
      if(epoch!==gameEpoch)return;
      const latest=unitId?state?.units?.find(candidate=>candidate.id===unitId):unit;
      spawnUnitStateFx(latest||unit,kind,label);
    },delay);
  }

  function spawnObjectiveCaptureFx(objective,team) {
    const svg=$("#board");
    if(!svg||!objective||objective.q==null||objective.r==null)return;
    const {x,y}=boardPoint(objective.q,objective.r);
    const ns="http://www.w3.org/2000/svg";
    const group=document.createElementNS(ns,"g");
    group.setAttribute("transform",`translate(${x} ${y})`);
    group.classList.add("objective-capture-fx",team);
    group.innerHTML=`<circle class="capture-flash" r="13"></circle><circle class="capture-ring ring-a" r="20"></circle><circle class="capture-ring ring-b" r="29"></circle><path class="capture-beam" d="M0 42V-62"></path><g class="capture-popup"><rect x="-58" y="-72" width="116" height="22" rx="5"></rect><text x="0" y="-57">OBJECTIVE CAPTURED</text></g>`;
    svg.appendChild(group);
    const flag=document.querySelector(`.hex[data-q="${objective.q}"][data-r="${objective.r}"] .objective-flag`);
    if(flag){flag.classList.add("capture-pulse");setTimeout(()=>flag.classList.remove("capture-pulse"),900);}
    SFX.capture();
    setTimeout(()=>group.remove(),1250);
  }

  function queueObjectiveCaptureFx(objective,team,delay=40) {
    const epoch=gameEpoch;
    setTimeout(()=>{if(epoch===gameEpoch)spawnObjectiveCaptureFx(objective,team);},delay);
  }

  function spawnObjectiveScoreFx(objective,team) {
    const svg=$("#board");
    if(!svg||!objective||objective.q==null||objective.r==null)return;
    const {x,y}=boardPoint(objective.q,objective.r);
    const ns="http://www.w3.org/2000/svg";
    const group=document.createElementNS(ns,"g");
    group.setAttribute("transform",`translate(${x} ${y})`);
    group.classList.add("objective-score-fx",team);
    const points=E.objectiveVp(objective);
    group.innerHTML=`<circle class="score-flash" r="13"></circle><circle class="score-ring ring-a" r="20"></circle><circle class="score-ring ring-b" r="30"></circle><path class="score-beam" d="M0 46V-68"></path><g class="score-popup"><rect x="-32" y="-74" width="64" height="23" rx="6"></rect><text x="0" y="-58">+${points} VP</text></g>`;
    svg.appendChild(group);
    const flag=document.querySelector(`.hex[data-q="${objective.q}"][data-r="${objective.r}"] .objective-flag`);
    if(flag){flag.classList.add("score-pulse");setTimeout(()=>flag.classList.remove("score-pulse"),900);}
    SFX.objectiveScore();
    setTimeout(()=>group.remove(),1200);
  }

  function wait(ms) { return new Promise(resolve=>setTimeout(resolve,ms)); }

  function scheduleStartActivation(delay=0) {
    if(activationResumeTimer)clearTimeout(activationResumeTimer);
    const epoch=gameEpoch;
    activationResumeTimer=setTimeout(()=>{
      activationResumeTimer=null;
      if(epoch!==gameEpoch||state?.status!=="playing"||state.activeUnitId)return;
      startActivation();
    },Math.max(0,delay));
  }

  function clearActivationTemporaryEffects(unit) {
    if(!unit)return;
    unit.tempStrength=0;
    unit.tempDamage=0;
    unit.tempAccuracy=0;
    unit.movementBonus=vortexSpeed(unit);unit.temporaryHover=false;unit.lastMovePath=null; // Spatial Disruption ±1 Speed lasts until the next pulse
    unit.critFloorOverride=null;
    unit.heroBeamSaberBonus=0;
    unit.destroyUpgradeAfterAttack=false;
    unit.critBoost=false;
    unit.nextAttackDiscount=0;
    unit.lastShotBonus=false;
    unit.nextAttackCriticalOverdrive=false;
    dxClearActivation(unit);
  }

  function finishDefeatedActiveActivation(unit,source="Response") {
    if(!unit||unit.id!==state.activeUnitId||unit.zone!=="reserve")return false;
    state.resolvedThisTick.add(unit.id);
    state.lastActivatedTeam=unit.team;
    state.activeUnitId=null;
    state.uniCombatScopes=[];
    clearActivationTemporaryEffects(unit);
    mode=null;
    movementDraft=null;
    menuOpen=false;
    menuView="main";
    pendingAttack=null;
    aiBusy=false;
    aiPreferredTargetKey=null;
    aiResponsePending=false;
    aiEffectPending=false;aiAttackResolving=false;
    state.justDeployedUnitId=null;
    closeModal();
    addLog(`${unit.name} ถูกทำลายระหว่าง Activation (${source}) — ยุติ Activation ทันที`);
    renderAll();
    scheduleStartActivation(360);
    return true;
  }

  function ensurePhaseTransitionOverlay() {
    let overlay=$("#phase-transition-overlay");
    if(!overlay){
      overlay=document.createElement("div");
      overlay.id="phase-transition-overlay";
      overlay.className="phase-transition-overlay";
      document.body.appendChild(overlay);
    }
    return overlay;
  }

  function showPhaseTransition({eyebrow,title,subtitle="",winner=null}) {
    const overlay=ensurePhaseTransitionOverlay();
    overlay.innerHTML=`<div class="phase-transition-card ${winner?`winner ${winner}`:""}"><span class="phase-transition-eyebrow">${escapeFxText(eyebrow)}</span><h2>${escapeFxText(title)}</h2>${subtitle?`<p>${escapeFxText(subtitle)}</p>`:""}</div>`;
    overlay.classList.add("show");
    SFX.phaseShift();
    return overlay;
  }

  function updatePhaseTransition({eyebrow,title,subtitle="",winner=null}) {
    const overlay=ensurePhaseTransitionOverlay();
    overlay.innerHTML=`<div class="phase-transition-card winner-reveal ${winner||""}"><span class="phase-transition-eyebrow">${escapeFxText(eyebrow)}</span><h2>${escapeFxText(title)}</h2>${subtitle?`<p>${escapeFxText(subtitle)}</p>`:""}</div>`;
    overlay.classList.add("show");
  }

  function hidePhaseTransition() {
    const overlay=$("#phase-transition-overlay");
    if(overlay)overlay.classList.remove("show");
  }

  async function scoreClaimedObjectives(claimed,epoch=gameEpoch) {
    if(!claimed.length){
      await wait(720);
      return epoch===gameEpoch;
    }
    await wait(420);
    if(epoch!==gameEpoch)return false;
    for(const entry of claimed){
      if(epoch!==gameEpoch)return false;
      const objective=state.objectives.find(item=>item.id===entry.id);
      if(!objective)continue;
      const points=E.objectiveVp(objective);
      state.vp[entry.team]+=points;
      renderHeader();
      addLog(`${teamName(entry.team)} ควบคุม Objective — +${points} VP`);
      spawnObjectiveScoreFx(objective,entry.team);
      await wait(680);
    }
    await wait(360);
    return epoch===gameEpoch;
  }

  async function runPhaseTransition(finalPhase=false) {
    if(transitionBusy)return;
    const epoch=gameEpoch;
    transitionBusy=true;
    state.activeUnitId=null;
    mode=null;
    movementDraft=null;
    menuOpen=false;
    menuView="main";
    const scoredPhase=state.phase;
    const claimed=state.objectives.filter(objective=>objective.owner&&(!E.supplyScenario(state)||objective.carrierId)).map(objective=>({id:objective.id,team:objective.owner}));
    (state.phaseHands||={})[scoredPhase]={fed:[...(state.hands?.fed||[])],zeon:[...(state.hands?.zeon||[])]};  // remaining hands at each Phase end, for the battle report (user 2026-12-20)
    renderAll();

    if(finalPhase){
      showPhaseTransition({eyebrow:"FINAL OBJECTIVE SCORE",title:"GAME END",subtitle:"กำลังรวมคะแนน Objective จาก Phase 2"});
      if(!await scoreClaimedObjectives(claimed,epoch))return;
      state.winner=E.winnerByVp(state);
      replayBuf.push({n:(state.history||[]).length,body:packGame(),final:true});
      state.status="finished";
      try{localStorage.removeItem(SAVE_KEY);localStorage.removeItem(TRAIN_KEY);localStorage.removeItem(REPLAY_KEY);}catch(_){/* private mode */}
      // Fire the post-game review before the result modal can be dismissed (the old 2 s poll
      // raced with returnToTitle clearing claudeMatch and silently skipped games).
      try{document.dispatchEvent(new CustomEvent("ga-game-finished",{detail:{state}}));}catch(_){/* old browser */}
      addLog(`จบ Phase ${scoredPhase}: คิดคะแนน Objective ครบแล้ว`);
      const winnerTitle=`${teamName(state.winner)} WINS`;
      updatePhaseTransition({eyebrow:"MISSION COMPLETE",title:winnerTitle,subtitle:`${teamMeta("fed").short} ${state.vp.fed} VP  •  ${teamMeta("zeon").short} ${state.vp.zeon} VP`,winner:state.winner});
      renderHeader();
      await wait(1500);
      if(epoch!==gameEpoch)return;
      hidePhaseTransition();
      transitionBusy=false;
      renderAll();
      showResult();
      return;
    }

    showPhaseTransition({eyebrow:"PHASE 1 COMPLETE",title:"PHASE 2",subtitle:"กำลังรวมคะแนน Objective ก่อน Phase 2"});
    if(!await scoreClaimedObjectives(claimed,epoch))return;
    addLog(`จบ Phase ${scoredPhase}: คิดคะแนน Objective ครบแล้ว`);
    state.phase=2;
    state.currentTick=11;
    state.round=1;
    replayPush(packGame());  // the scored Phase-1 end state, for the replay
    const phaseTwoDraw=dealPendingPhaseTwoTactics();
    updatePhaseTransition({
      eyebrow:"PHASE 2 READY",
      title:"PHASE 2",
      subtitle:`Objective control retained • เติม Tactic ที่ยังไม่ได้จั่ว +${phaseTwoDraw.fed} / +${phaseTwoDraw.zeon}`
    });
    addLog("เข้าสู่ Phase 2 — คงสถานะ Objective เดิม");
    renderAll();
    await wait(820);
    if(epoch!==gameEpoch)return;
    hidePhaseTransition();
    transitionBusy=false;
    scheduleStartActivation();
  }

  function grantUpgrade(unit,type,amount=1) {
    if(!unit?.upgrades||!type||amount<=0)return;
    unit.upgrades[type]=(unit.upgrades[type]||0)+amount;
    queueUnitStateFx(unit,"upgrade",`+${type.toUpperCase()}`);
  }

  function applyDebuff(unit,type) {
    if(!unit?.statuses||!type||unit.entityType==="rws")return;
    unit.statuses[type]=true;
    queueUnitStateFx(unit,"debuff",type.toUpperCase());
  }

  function playPickupFeedback(unit,pickups=[]) {
    pickups.filter(event=>event.type==="upgrade").forEach((event,index)=>queueUnitStateFx(unit,"upgrade",`+${event.upgrade.toUpperCase()}`,45+index*140));
  }

  function returnToTitle() {
    gameEpoch+=1;
    if(online){online=null;globalThis.GA_ONLINE?.left();}
    trainingNext=false;undoStack=[];pins=[];replayBuf.length=0;replayMode=false;
    CMD.on=true;CMD.replay=false;CMD.log=[];CMD.tape=[];CMD.ti=0; // every real game records its commands and dice (re-run support)
    claudeMatch=false;ccClock=false;ccEnforce=false;claudePlan=null;claudeForecast=null;claudeForecastStreak=0;claudeWaiting=false;document.body.classList.remove("claude-thinking");
    claudeMeter.clear();claudeLedger=[];claudePlanAudit=[];claudePlanByUnit=new Map();
    if(aiThinkingTimer){clearTimeout(aiThinkingTimer);aiThinkingTimer=null;}
    aiBusy=false;
    aiPerforming=false;
    aiPreferredTargetKey=null;
    aiResponsePending=false;
    aiEffectPending=false;aiAttackResolving=false;
    if(activationResumeTimer){clearTimeout(activationResumeTimer);activationResumeTimer=null;}
    if(diceAnimationTimer){clearTimeout(diceAnimationTimer);diceAnimationTimer=null;}
    if(diceRollInterval){clearInterval(diceRollInterval);diceRollInterval=null;}
    clearAttackTargetingFx();
    document.querySelectorAll(".attack-targeting-fx,.combat-shot-fx,.combat-impact-fx,.combat-explosion-fx,.bazooka-bonus-fx,.unit-state-fx").forEach(node=>node.remove());
    {const diceOverlay=$("#dice-roll-overlay");if(diceOverlay){releaseResolutionModalLock(diceOverlay);diceOverlay.classList.remove("show");}}
    $("#pass-overlay")?.classList.remove("show");
    closeModal();
    hidePhaseTransition();
    state=null;
    lastDice=null;
    mode=null;
    pendingAttack=null;
    movementDraft=null;
    losInspection={ enabled:false };
    menuOpen=false;
    menuView="main";
    transitionBusy=false;
    matchMode="hotseat";
    matchAiMode="normal";
    humanTeam=null;
    aiTeam=null;
    matchFactions={ fed:"fed", zeon:"zeon" };
    BGM.stop();
    const screen=$("#title-screen");
    const factionSelect=$("#faction-select");
    const scenarioSelect=$("#scenario-select");
    const gameShell=$(".game-shell");
    factionSelect?.classList.remove("show","opponent-step","secret-revealed");
    factionSelect?.setAttribute("aria-hidden","true");
    if($("#ai-mode-select"))$("#ai-mode-select").hidden=true;
    scenarioSelect?.classList.remove("show");
    scenarioSelect?.setAttribute("aria-hidden","true");
    $("#secret-team-toggle")?.setAttribute("aria-expanded","false");
    $("#secret-team-drawer")?.setAttribute("aria-hidden","true");
    document.querySelectorAll("#secret-team-drawer [data-faction]").forEach(button=>button.tabIndex=-1);
    $("#title-one-player")?.removeAttribute("inert");
    $("#title-two-player")?.removeAttribute("inert");
    $("#title-download-assets")?.removeAttribute("inert");
    if(gameShell){gameShell.inert=true;gameShell.setAttribute("aria-hidden","true");}
    document.body.classList.add("title-active");
    screen?.classList.remove("leaving");
    screen?.classList.add("show");
    TitleBGM.start();
    $("#title-one-player")?.focus();
  }

  // --- the re-run driver: start a fresh game from a finished record and feed it the recorded
  // commands and dice (user 2026-12-20). It stops and hands control back the moment the
  // recorded stream no longer matches what the engine asks for. Deterministic for bot/hotseat
  // records; claude/cc games re-ask the remote AI, so those replay by snapshots instead.
  let cmdReplayTimer=null;
  function cmdReplayRun(record){
    if(!record||!Array.isArray(record.commands)||!Array.isArray(record.rand))return {ok:false,why:"the record has no command stream"};
    if(record.mode==="claude"||record.mode==="cc")return {ok:false,why:"claude games replay by snapshots — the remote AI would answer differently"};
    matchMode=record.mode==="hotseat"?"hotseat":"ai";
    matchFactions={fed:record.sides?.fed?.faction||"fed",zeon:record.sides?.zeon?.faction||"zeon"};
    matchAiMode=record.aiMode==="hard"?"hard":"normal";
    if(D.maps?.[record.scenarioId])D.map=D.maps[record.scenarioId];
    CMD.on=true;CMD.replay=true;CMD.stopped=null;
    CMD.log=[];CMD.tape=record.rand.slice();CMD.ti=0;
    CMD.cmds=record.commands.slice();CMD.ci=0;
    trainingNext=!!record.training;
    resetGame();
    if(cmdReplayTimer)clearInterval(cmdReplayTimer);
    cmdReplayTimer=setInterval(()=>{
      if(!CMD.replay){clearInterval(cmdReplayTimer);cmdReplayTimer=null;return;}
      const pass=$("#pass-overlay");
      if(pass&&!pass.hidden){[...pass.querySelectorAll("button")].find(b=>b.offsetParent)?.click();return;}
      const modal=[...document.querySelectorAll(".modal-card")].find(m=>m.offsetParent&&m.querySelector("button"));
      if(modal){[...modal.querySelectorAll(".primary-btn,button")].find(b=>b.offsetParent)?.click();return;}
      if(mode?.type==="move"){
        const cmd=CMD.cmds[CMD.ci];
        if(cmd&&cmd.t==="move"&&cmd.label===mode.label){CMD.ci++;handleHexClick(cmd.to[0],cmd.to[1]);return;}
        CMD.replay=false;CMD.stopped="movement mismatch at "+mode.label;clearInterval(cmdReplayTimer);cmdReplayTimer=null;
      }
    },250);
    return {ok:true};
  }

  function resetGame() {
    gameEpoch+=1;
    if(aiThinkingTimer){clearTimeout(aiThinkingTimer);aiThinkingTimer=null;}
    aiBusy=false;
    aiPerforming=false;
    aiPreferredTargetKey=null;
    aiResponsePending=false;
    aiEffectPending=false;aiAttackResolving=false;
    if(activationResumeTimer){clearTimeout(activationResumeTimer);activationResumeTimer=null;}
    if(diceAnimationTimer){clearTimeout(diceAnimationTimer);diceAnimationTimer=null;}
    if(diceRollInterval){clearInterval(diceRollInterval);diceRollInterval=null;}
    clearAttackTargetingFx();
    document.querySelectorAll(".attack-targeting-fx,.combat-shot-fx,.combat-impact-fx,.combat-explosion-fx,.bazooka-bonus-fx,.unit-state-fx").forEach(node=>node.remove());
    {const diceOverlay=$("#dice-roll-overlay");if(diceOverlay){releaseResolutionModalLock(diceOverlay);diceOverlay.classList.remove("show");}}
    closeModal();
    contextAnchor=null;
    state = E.setupGame(RND,matchFactions);
    state.aiMode = matchMode==="ai"?matchAiMode:"normal";
    state.training=trainingNext;state.startedAt=Date.now();
    if(!CMD.replay){ replayBuf=[]; CMD.on=true; CMD.replay=false; CMD.log=[]; CMD.tape=[]; CMD.ti=0; }
    if(online){CMD.on=false;state.startedAt=online.startedAt;}
    undoStack=[];pins=[];
    lastDice = null;
    mode = null;
    pendingAttack = null;
    movementDraft = null;
    advanceUndo = null;
    losInspection = { enabled:false };
    menuOpen = false;
    menuView = "main";
    transitionBusy = false;
    hidePhaseTransition();
    const boardEl=$("#board");
    boardEl?.setAttribute("aria-label",`กระดาน Hex ${D.map.name}`);
    addLog(`เริ่มภารกิจ ${D.map.name} — Mystery Upgrade ถูกสุ่ม 9 จาก 15 ชิ้นแล้ว`);
    if(matchMode==="ai")addLog(`MODE · ${matchAiMode.toUpperCase()}`);
    renderAll();
    chooseInitialStackOrder(()=>startActivation(true));
  }

  function chooseInitialStackOrder(done) {
    const groups=[];
    for(const team of ["fed","zeon"]){
      const ticks=[...new Set(state.units.filter(u=>u.team===team).map(u=>u.nextAt))];
      for(const tick of ticks){const units=state.units.filter(u=>u.team===team&&u.nextAt===tick);if(units.length>1)groups.push({team,tick,units});}
    }
    const nextGroup=()=>{
      const group=groups.shift();if(!group){done();return;}
      const seqs=group.units.map(u=>u.timelineSeq).sort((a,b)=>a-b);
      const remaining=group.units.slice();let index=0;
      const chooseNext=()=>{
        const select=unit=>{unit.timelineSeq=seqs[index++];remaining.splice(remaining.indexOf(unit),1);if(remaining.length)chooseNext();else nextGroup();};
        if(remaining.length===1){select(remaining[0]);return;}
        exChoose(group.team,remaining,`${group.team==="fed"?"PLAYER 1":"PLAYER 2"} · ${teamName(group.team)} · TL ${group.tick} · SELECT STACK ORDER`,select,null,u=>u.name,u=>(u.weapons||[]).reduce((best,w)=>Math.max(best,(Number(w.range)||1)+(w.strength||0)),0)+(u.hp||0)*.1);
      };chooseNext();
    };nextGroup();
  }

  function startActivation(first = false) {
    state.uniCombatScopes=[];
    if (state.status !== "playing") return;
    checkpoint();  // nothing in flight here: the game save (CONTINUE on any device) is taken at every activation start
    dealPendingPhaseTwoTactics();  // guarantee: no activation in a new Phase starts before that Phase's draw
    const unit = E.chooseNextUnit(state);
    if (!unit) return advanceTimeline();
    // Challenger Cup with time-out enforced: a player at 0:00 starts no new activation (OPRG 6.9).
    if(ccEnforce&&state.clockOut?.[unit.team]){state.resolvedThisTick.add(unit.id);return startActivation(first);}
    if(!state.deckListsShown&&!state.lastActivatedTeam&&state.phase===1){state.deckListsShown=true;showDeckLists(()=>startActivation(first));return;}
    if(state.initialInitiative&&!state.initialInitiativeShown&&!state.lastActivatedTeam){
      state.initialInitiativeShown=true;
      const result=state.initialInitiative,roll=result.rolls.at(-1);
      const text=result.rolls.map(r=>`${r.fed} vs ${r.zeon}`).join(" → ");
      addLog(`INITIATIVE ROLL: ${text} · ${teamName(result.winner)} starts`);renderAll();
      const modal=ensureModal();modal.dataset.owner="fed";modal.innerHTML=`<div class="modal-card"><span class="eyebrow">INITIATIVE ROLL · D10</span><h2>${result.winner==="fed"?"PLAYER 1":"PLAYER 2"} STARTS</h2><p>PLAYER 1 (${teamName("fed")}) ${roll.fed} · PLAYER 2 (${teamName("zeon")}) ${roll.zeon}</p><p>${result.rolls.length>1?`Tie rolls: ${text}`:""}</p><div class="modal-actions"><button class="primary-btn" id="initiative-continue">CONTINUE</button></div></div>`;modal.classList.add("show");lockResolutionModal(modal);modal.querySelector("#initiative-continue").onclick=()=>{closeModal();startActivation(true);};return;
    }
    let deployed = false;
    // Shattered Vortex: two Bases per side; the player picks which one this unit deploys from.
    const bases=E.teamBases(unit.team);
    if(unit.zone==="reserve"&&bases.length>1&&state.deployBase?.unitId!==unit.id){
      const foes=state.units.filter(u=>u.zone==="board"&&u.team!==unit.team),aims=[...foes,...state.objectives.filter(o=>o.owner!==unit.team)];
      exChoose(unit.team,bases,`DEPLOY · ${unit.name} · เลือก Base`,base=>{state.deployBase={unitId:unit.id,base};startActivation(first);},null,b=>`Base ${b.q<D.map.cols/2?"ซ้าย":"ขวา"} (${b.q},${b.r})`,b=>aims.length?-Math.min(...aims.map(t=>E.distance(b,t))):RND());
      return;
    }
    if (unit.zone === "reserve") {
      const shieldsBefore=unit.upgrades?.shield||0;
      E.beginDeploy(state, unit, state.deployBase?.unitId===unit.id?state.deployBase.base:undefined);
      state.deployBase=null;
      deployed = true;
      if((unit?.originalId||unit?.id)==="mazinger-z"&&(unit.upgrades?.shield||0)>shieldsBefore){
        addLog("Super Alloy Z: Mazinger Z ได้รับ Shield Upgrade 1 จากการ Deploy");
        queueUnitStateFx(unit,"upgrade","+SHIELD");
      }
      if(exUnitId(unit)==="dx-guntank")addLog("Fueled: Guntank ได้ Energy 1 หลัง Deploy");
    }
    state.activeUnitId = unit.id;
    contextAnchor=null;
    state.activation = { advanced: false, actionUsed: false, commandUsed: {}, tacticUsed: { fed: false, zeon: false }, timelineSpent: 0 };
    state.activationSerial=(state.activationSerial||0)+1;
    const reactivatedShields = E.reactivateShields(unit);
    if (reactivatedShields > 0) addLog(`${unit.name}: Shield Upgrade ${reactivatedShields} ชิ้นกลับมา Active`);
    clearActivationTemporaryEffects(unit);
    unit.progressiveRepeatUsed = false;
    unit.attackedWithTailBlade = false;
    unit.handgunRepeatUsed = false;
    mode = null;
    movementDraft = null;
    advanceUndo = null;
    menuOpen = false;
    menuView = "main";
    state.justDeployedUnitId = deployed ? unit.id : null;
    addLog(`${teamName(unit.team)} — ${unit.name} ${deployed ? "Deploy บน Base" : "เริ่ม Activation"}`);
    renderAll();
    if(isAiTeam(unit.team)) {
      $("#pass-overlay")?.classList.remove("show");setPassControlLock(false);
      addLog(`AI ${teamMeta(unit.team).short} กำลังประเมินสนามรบ`);
      renderAll();
      focusCameraOnUnit(unit);
      scheduleAiTurn(unit,first?AI_PACE.firstTurn:AI_PACE.turnStart);
    } else if(matchMode==="hotseat") showPassOverlay(unit, first);
    else {
      $("#pass-overlay")?.classList.remove("show");setPassControlLock(false);
      focusCameraOnUnit(unit);
    }
  }

  function setPassControlLock(locked) {
    const shell=$(".game-shell");
    if(shell)shell.inert=!!locked;
  }

  function showPassOverlay(unit, first) {
    if(online){$("#pass-overlay").classList.remove("show");setPassControlLock(false);focusCameraOnUnit(unit);return;}
    const overlay = $("#pass-overlay");
    overlay.innerHTML = `<div class="pass-card" style="--team:${sideColor(unit.team)}">
      <span class="eyebrow">${first ? "MISSION START" : "HOT-SEAT // PASS CONTROL"}</span>
      <h2 id="pass-team-title">${teamMeta(unit.team).icon?`<img class="custom-score-icon" src="${teamMeta(unit.team).icon}" alt="" onerror="this.onerror=null;this.src='assets/icons/custom-team.svg'">`:""}${teamName(unit.team)}</h2>
      <p>ส่งเครื่องให้ผู้เล่นฝั่งนี้ แล้วกดพร้อมเมื่อผู้เล่นอีกฝ่ายมองไม่เห็นมือการ์ด</p>
      <button class="primary-btn" id="ready-btn">พร้อม — ใช้งาน ${unit.name}</button>
    </div>`;
    overlay.setAttribute("aria-labelledby","pass-team-title");
    overlay.classList.add("show");
    setPassControlLock(true);
    const ready=$("#ready-btn");
    ready.addEventListener("click", () => {
      overlay.classList.remove("show");
      setPassControlLock(false);
      $(".game-shell")?.focus();
      focusCameraOnUnit(unit);
    });
    ready.focus();
  }

  function advanceTimeline() {
    if(transitionBusy)return;
    if(vortexPulse(()=>advanceTimeline()))return;
    state.resolvedThisTick.clear();
    if(state.currentTick===10){
      runPhaseTransition(false);
      return;
    }
    if(state.currentTick===20){
      runPhaseTransition(true);
      return;
    }
    state.currentTick += 1;
    state.round = ((state.currentTick - 1) % 10) + 1;
    addLog(`Timeline ไปช่อง ${state.round}`);
    startActivation();
  }

  // p12: a deployed unit starts on its Base and may act normally, but must move off it before ending its activation.
  function onBase(unit){return unit?.zone==="board"&&!!E.baseAt(unit.q,unit.r);}

  function endActivation() {
    if (!state.activeUnitId || state.status !== "playing") return;
    if(movementDraft){commitMovementDraft(()=>endActivation());return;}
    const unit = activeUnit();
    if (onBase(unit)) { addLog("ต้องเคลื่อนที่ออกจาก Base ก่อนจบ Activation"); renderAll(); return; }
    if (!state.activation.actionUsed) { addLog("ต้องเลือก Primary Action ก่อนจบ Activation"); renderAll(); return; }
    clearAdvanceUndo(unit);
    const objectiveResults=E.contestObjectives(state,unit);
    const capturedObjectives=[];
    if(E.supplyScenario(state)&&!state.activation.droppedObjective){const picked=E.pickupObjective(state,unit);if(picked)capturedObjectives.push(picked);}
    objectiveResults.forEach(result=>{
      if(result.action==="captured"){
        addLog(`${unit.name} ชนะ Contest ${result.friendly}-${result.enemy}: ยึด Objective ให้ ${teamMeta(unit.team).short}`);
        capturedObjectives.push(result.objective);
      }
      else if(result.action==="neutralized")addLog(`${unit.name} ชนะ Contest ${result.friendly}-${result.enemy}: ล้าง Objective ของศัตรูให้เป็นกลาง`);
      else if(result.action==="blocked")addLog(`${unit.name} Contest Objective ไม่สำเร็จ (${result.friendly}-${result.enemy})`);
    });
    vortexCheckNodes();
    vortexEndActivation(unit);
    clearActivationTemporaryEffects(unit);
    state.resolvedThisTick.add(unit.id);
    state.lastActivatedTeam=unit.team;
    state.activeUnitId = null;
    mode = null;
    movementDraft = null;
    menuOpen = false;
    if(capturedObjectives.length){
      renderAll();
      capturedObjectives.forEach((objective,index)=>queueObjectiveCaptureFx(objective,unit.team,40+index*180));
      scheduleStartActivation(880);
    }else scheduleStartActivation();
  }

  function dealPendingPhaseTwoTactics() {
    const teams=["fed","zeon"];
    const before={fed:state.hands.fed.length,zeon:state.hands.zeon.length};
    for(const team of teams){
      // tacticCycles = the last Phase this side drew for; idempotent, so every activation start can re-check it.
      if((state.tacticCycles[team]||1)>=state.phase) continue;
      E.dealTacticHand(state,team);
      state.tacticCycles[team]=state.phase;
    }
    const fedDrawn=state.hands.fed.length-before.fed;
    const zeonDrawn=state.hands.zeon.length-before.zeon;
    if(fedDrawn||zeonDrawn)addLog(`เข้าสู่ Phase 2 — เติม Tactic ที่ยังไม่ได้จั่ว: ${teamMeta("fed").short} +${fedDrawn}, ${teamMeta("zeon").short} +${zeonDrawn}`);
    return {fed:fedDrawn,zeon:zeonDrawn};
  }

  function payTimeline(unit, amount) {
    const cost=Math.max(0,amount);
    E.advanceUnitTimeline(state,unit,cost);
    state.activation.timelineSpent += cost;
  }

  function renderAll() {
    renderHeader();
    renderLosButton();
    renderTimeline();
    renderBoard();
    renderUnitCard();
    renderActions();
    renderHand();
    renderLog();
    renderTraining();
  }

  function renderHeader() {
    $("#fed-vp").textContent = state.vp.fed;
    $("#zeon-vp").textContent = state.vp.zeon;
    $("#phase-label").textContent = `PHASE ${state.phase}`;
    $("#round-label").textContent = `ROUND ${state.round} / 10`;
    $("#timeline-phase").textContent = `PHASE ${state.phase}`;
    const fedMeta=teamMeta("fed"),zeonMeta=teamMeta("zeon");
    $("#fed-team-name").textContent=fedMeta.short;
    $("#zeon-team-name").textContent=zeonMeta.short;
    $("#fed-team-name").title=fedMeta.name;
    $("#zeon-team-name").title=zeonMeta.name;
    for(const [side,meta] of [["fed",fedMeta],["zeon",zeonMeta]]){const icon=$("#"+side+"-custom-icon");if(icon){icon.hidden=!meta.icon;if(meta.icon&&icon.getAttribute("src")!==meta.icon)icon.src=meta.icon;else if(!meta.icon)icon.removeAttribute("src");}}
    const fedColor=sideColor("fed"),zeonColor=sideColor("zeon");
    $("#fed-team-name").style.color=fedColor;
    $("#zeon-team-name").style.color=zeonColor;
    document.documentElement.style.setProperty("--fed",fedColor);
    document.documentElement.style.setProperty("--zeon",zeonColor);
    $("#fed-score").style.borderColor=fedColor;
    $("#zeon-score").style.borderColor=zeonColor;
    const fedController=$("#fed-controller"),zeonController=$("#zeon-controller");
    if(fedController)fedController.textContent=matchMode==="ai"?(humanTeam==="fed"?"YOU":"AI"):"";
    if(zeonController)zeonController.textContent=matchMode==="ai"?(humanTeam==="zeon"?"YOU":"AI"):"";
  }

  function renderTimeline() {
    const timelineIcon = unit => `<button type="button" class="timeline-icon ${unit.id===state.activeUnitId?"active":""} ${state.resolvedThisTick.has(unit.id)?"acted":""} ${unit.zone==="reserve"?"reserve":""}" style="--team:${sideColor(unit.team)}" data-timeline-unit-id="${unit.id}" title="ดูการ์ดและสถานะ · ${unit.name}${unit.copyNumber?` #${unit.copyNumber}`:""}${unit.weaponBadge?` ${unit.weaponBadge}`:""}" aria-label="ดูการ์ดและสถานะ ${unit.name}${unit.copyNumber?` #${unit.copyNumber}`:""}${unit.weaponBadge?` ${unit.weaponBadge}`:""}"><img src="${unit.icon}" alt="">${unit.copyNumber?`<span class="custom-copy-number">${unit.copyNumber}</span>`:""}</button>`;
    const timeline=$("#timeline");
    morph(timeline, Array.from({length:10},(_,index)=>{
      const slot=index+1;
      const units=state.units.filter(unit=>E.timelineSlot(unit.nextAt)===slot);
      const stackOrder=(a,b)=>(a.timelineSeq??0)-(b.timelineSeq??0);
      const fedUnits=units.filter(unit=>unit.team==="fed").sort(stackOrder);
      const zeonUnits=units.filter(unit=>unit.team==="zeon").sort(stackOrder);
      return `<div class="timeline-slot ${slot===state.round?"current":""}"><div class="slot-number">${slot}</div><div class="timeline-stack"><div class="timeline-team-row fed">${fedUnits.map(timelineIcon).join("")}</div><div class="timeline-team-row zeon">${zeonUnits.map(timelineIcon).join("")}</div></div></div>`;
    }).join(""));
    if(!timeline._gaClick){timeline._gaClick=true;timeline.addEventListener("click",event=>{
      const button=event.target.closest("[data-timeline-unit-id]");if(!button)return;
      if($("#game-modal")?.classList.contains("show"))return;
      const unit=state.units.find(candidate=>candidate.id===button.dataset.timelineUnitId);
      if(unit)showUnitCard(unit,{inspection:true});
    });}
  }

  function hexPoints(cx, cy, size) {
    return Array.from({length:6}, (_,i) => {
      const angle = Math.PI / 180 * (60*i);
      return `${(cx + size*Math.cos(angle)).toFixed(1)},${(cy + size*Math.sin(angle)).toFixed(1)}`;
    }).join(" ");
  }

  function featureAt(q, r) {
    const base = D.map.featureCoordinates.bases.find(x => x.q===q && x.r===r);
    if (base) {
      const faction=factionForSide(base.team);
      const palette=sidePalette(base.team);
      return { type:"base", team:base.team, faction, icon:assetPath(`assets/tokens/base-${palette}.png`) };
    }
    const garrison = state.garrisons.find(x => x.q===q && x.r===r);
    if (garrison) {
      const faction=factionForSide(garrison.team);
      const palette=sidePalette(garrison.team);
      return { type:"garrison", id:garrison.id, team:garrison.team, faction, q:garrison.q, r:garrison.r, hp:garrison.hp, icon:assetPath(`assets/tokens/garrison-${palette}.png`) };
    }
    const objective = state.objectives.find(x => !x.carrierId&&x.q===q && x.r===r);
    if (objective&&!E.supplyScenario(state)) return { type:"objective", team:objective.owner || "neutral", objective };
    if (state.energy.some(x => x.q===q && x.r===r)) return { type:"energy", team:"neutral", icon:assetPath("assets/tokens/energy.png") };
    if (state.upgrades.some(x => x.q===q && x.r===r)) return { type:"upgrade", team:"neutral", icon:assetPath("assets/tokens/mystery.png") };
    if(objective)return {type:"objective",team:objective.owner||"neutral",objective};
    return null;
  }

  function isTargetable(q, r) {
    return mode && mode.targets && mode.targets.has(E.key(q,r));
  }

  function unitMapEffects(unit) {
    const effects = [];
    const upgradeLabels = { shield:"Shield", speed:"Speed", strength:"Strength" };
    const statusLabels = { fracture:"Fracture", slow:"Slow", disarm:"Disarm" };
    for (const type of ["shield","speed","strength"]) {
      const count = unit.upgrades?.[type] || 0;
      if (!count) continue;
      if (type === "shield") {
        const inactive=Math.min(count,unit.inactiveShields||0);
        const active=count-inactive;
        if(active) effects.push({ type, kind:"buff", icon:assetPath(`assets/tokens/${type}.png`), count:active, title:`Shield Upgrade Active ×${active}` });
        if(inactive) effects.push({ type:"shield-inactive", kind:"temporary", icon:assetPath(`assets/tokens/${type}.png`), count:inactive, title:`Shield Upgrade Face Down ×${inactive} — กลับมา Active ต้น Activation ถัดไป` });
      } else effects.push({ type, kind:"buff", icon:assetPath(`assets/tokens/${type}.png`), count, title:`${upgradeLabels[type]} Upgrade ×${count}` });
    }
    for (const type of ["fracture","slow","disarm"]) {
      if (unit.statuses?.[type]) effects.push({ type, kind:"status", icon:assetPath(`assets/tokens/${type}.png`), title:statusLabels[type] });
    }
    if (unit.tempStrength > 0) effects.push({ type:"temp-strength", kind:"temporary", icon:assetPath("assets/tokens/strength.png"), count:`+${unit.tempStrength}`, title:`Strength ชั่วคราว +${unit.tempStrength}` });
    if (unit.tempAccuracy > 0) effects.push({ type:"temp-accuracy", kind:"temporary", text:`ACC+${unit.tempAccuracy}`, title:`Accuracy ชั่วคราว +${unit.tempAccuracy}` });
    if (unit.destroyUpgradeAfterAttack) effects.push({ type:"checkmate", kind:"temporary", text:"UPG−1", title:"Checkmate — After Attack Roll ทำลาย Upgrade 1 ชิ้นบนเป้าหมาย" });
    if (Number.isFinite(unit.critFloorOverride)) {
      const critFloorSource=(unit?.originalId||unit?.id)==="gfred"?"Nyaan Focus":(unit?.originalId||unit?.id)==="mazinger-z"?"Mazin Power":"Critical Threshold";
      effects.push({ type:"crit-floor", kind:"temporary", text:`C${unit.critFloorOverride}+`, title:`${critFloorSource} — ผลทอย ${unit.critFloorOverride} ขึ้นไปเป็น Critical ใน Activation นี้` });
    }
    if (unit.heroBeamSaberBonus > 0) effects.push({ type:"hero-saber", kind:"temporary", text:`SAB+${unit.heroBeamSaberBonus}`, title:`Frenzied Charge — Beam Saber Strength +${unit.heroBeamSaberBonus} ใน Activation นี้` });
    if (unit.critBoost) effects.push({ type:"critical", kind:"temporary", text:"C7", title:"ผลทอย 7–8 เป็น Critical" });
    if (unit.nextAttackDiscount > 0) effects.push({ type:"timeline", kind:"temporary", text:"TL−1", title:"การโจมตีครั้งถัดไปใช้ Timeline ลดลง 1" });
    return effects;
  }

  function renderUnitEffectBadges(unit, cx, cy) {
    const effects = unitMapEffects(unit);
    if (!effects.length) return "";
    const badgeSize = 16, gap = 2, perRow = 4;
    const topEdge = cy - 47 - (Math.ceil(effects.length/perRow)-1)*(badgeSize+gap);
    const placeRight = topEdge < 3;
    return `<g class="map-effect-strip">${effects.map((effect,index)=>{
      const row=Math.floor(index/perRow), col=index%perRow;
      const rowCount=Math.min(perRow,effects.length-row*perRow);
      const x=placeRight ? cx+23+col*(badgeSize+gap) : cx-(rowCount*badgeSize+(rowCount-1)*gap)/2+col*(badgeSize+gap);
      const y=placeRight ? cy-18+row*(badgeSize+gap) : cy-47-row*(badgeSize+gap);
      const content=effect.icon
        ? `<image class="effect-icon" href="${effect.icon}" x="${x+1}" y="${y+1}" width="14" height="14" preserveAspectRatio="xMidYMid meet"></image>`
        : `<text class="effect-text" x="${x+badgeSize/2}" y="${y+badgeSize/2}">${effect.text}</text>`;
      const counter=effect.count!==undefined
        ? `<circle class="effect-count-bg" cx="${x+badgeSize-1}" cy="${y+badgeSize-1}" r="5"></circle><text class="effect-count" x="${x+badgeSize-1}" y="${y+badgeSize-1}">${effect.count}</text>`
        : "";
      return `<g class="map-effect-badge ${effect.kind} ${effect.type}" aria-label="${effect.title}"><title>${effect.title}</title><rect class="effect-back" x="${x}" y="${y}" width="${badgeSize}" height="${badgeSize}" rx="3"></rect>${content}${counter}</g>`;
    }).join("")}</g>`;
  }

  function engagedMarker(cx,cy,text,kind) {
    const width=text==="ENGAGED"?82:64;
    const height=22;
    const y=Math.max(4,Math.min(624,cy-67));
    return `<g class="engaged-marker ${kind}" transform="translate(${cx-width/2} ${y})" aria-label="${text}"><rect width="${width}" height="${height}" rx="5"></rect><text x="${width/2}" y="${height/2}" dominant-baseline="central" text-anchor="middle">${text}</text></g>`;
  }

  function sameInspectionTarget(a,b) {
    if(!a||!b)return false;
    if(a===b)return true;
    if(a.id&&b.id)return a.id===b.id;
    return a.q===b.q&&a.r===b.r&&a.team===b.team;
  }

  function specialAoeCanAffectInspectionTarget(source,target,weapon,{ignoreEngagement=false}={}) {
    const engaged=ignoreEngagement?[]:E.engagedTargets(state,source);
    const engagedIds=new Set(engaged.map(item=>item.id));
    for(let rotation=0;rotation<6;rotation+=1){
      const targets=twinBusterTargets(source,rotation,weapon);
      if(!targets.some(candidate=>sameInspectionTarget(candidate,target)))continue;
      if(!engaged.length||targets.some(candidate=>engagedIds.has(candidate.id)))return true;
    }
    return false;
  }

  function inspectionWeaponGeometryAllowsTarget(source,target,weapon) {
    if(E.distance(source,target)>weaponRange(weapon))return false;
    if(usesSpecialAoeLine(weapon))return specialAoeCanAffectInspectionTarget(source,target,weapon,{ignoreEngagement:true});
    return weapon.ignoreLos||E.hasLineOfSight(state,source,target);
  }

  function inspectionWeaponCanAttackTarget(source,target,weapon) {
    if(E.distance(source,target)>weaponRange(weapon))return false;
    if(usesSpecialAoeLine(weapon))return specialAoeCanAffectInspectionTarget(source,target,weapon);
    return E.legalWeaponTargets(state,source,weapon).some(candidate=>sameInspectionTarget(candidate,target));
  }

  function losInspectionAssessment(source,target) {
    const distance=E.distance(source,target);
    const inRangeWeapons=inspectionWeaponsFor(source).filter(weapon=>distance<=weaponRange(weapon));
    const canAttack=inRangeWeapons.some(weapon=>inspectionWeaponCanAttackTarget(source,target,weapon));
    const geometricClear=inRangeWeapons.some(weapon=>inspectionWeaponGeometryAllowsTarget(source,target,weapon));
    const engagementBlocked=!canAttack&&geometricClear&&E.engagedTargets(state,source).length>0;
    return {distance,inRangeWeapons,canAttack,geometricClear,engagementBlocked,status:canAttack?"clear":engagementBlocked?"engaged":"blocked"};
  }

  function renderLosInspection(source,x0,y0,dx,dy) {
    if(!losInspection.enabled||!source||source.zone==="reserve")return "";
    const inspectionWeapons=inspectionWeaponsFor(source);
    const maximumRange=Math.max(0,...inspectionWeapons.map(weaponRange));
    const point=hex=>`${x0+hex.q*dx},${y0+(hex.r+(hex.q&1)*.5)*dy}`;
    const targets=[
      ...E.livingEnemies(state,source),
      ...state.garrisons.filter(garrison=>garrison.team!==source.team),
      ...E.deployedRws(state).filter(r=>r.team!==source.team)
    ];
    return targets
      .filter(target=>E.distance(source,target)<=maximumRange)
      .map(target=>{
        const assessment=losInspectionAssessment(source,target);
        const {distance,inRangeWeapons,canAttack,engagementBlocked,status}=assessment;
        const details=E.lineOfSightDetails(state,source,target);
        const specialAoeClear=inRangeWeapons.some(weapon=>usesSpecialAoeLine(weapon)&&specialAoeCanAffectInspectionTarget(source,target,weapon,{ignoreEngagement:true}));
        const ignoresLos=!details.clear&&inRangeWeapons.some(weapon=>weapon.ignoreLos);
        // Green now means the target is actually legal under both LOS and Engagement.
        // Orange means geometry/LOS is clear but Engagement forces the attack elsewhere.
        // Display the actual straight center-to-center ray, not a bent path through hex centers.
        const targetX=x0+target.q*dx,targetY=y0+(target.r+(target.q&1)*.5)*dy;
        const aria=engagementBlocked?"Clear LOS. Cannot target while Engaged.":canAttack?"Legal attack target":"Line of Sight blocked";
        const title=engagementBlocked?"CLEAR LOS · Cannot target — ENGAGED":specialAoeClear&&!details.clear?"AoE ignores intervening Units and Garrisons":ignoresLos?"Legal target with an Ignore Line of Sight weapon":canAttack?"Legal target with at least one weapon":"No in-range weapon can legally target this enemy";
        return `<g aria-label="${aria}"><title>${title}</title><polyline class="los-path ${status}" points="${[source,target].map(point).join(" ")}"></polyline><circle class="los-endpoint ${status}" cx="${targetX}" cy="${targetY}" r="25"></circle><g class="los-range-badge ${status}" transform="translate(${targetX+20} ${targetY-21})"><circle r="8"></circle><text y=".5">${distance}</text></g></g>`;
      }).join("");
  }

  function blockedForEveryInRangeWeapon(source,target) {
    return losInspectionAssessment(source,target).status==="blocked";
  }

  function engagementBlockedForLosInspection(source,target) {
    return losInspectionAssessment(source,target).status==="engaged";
  }

  function focusCameraOnUnit(unit) {
    if(!unit)return;
    requestAnimationFrame(()=>{
      const node=document.querySelector(`.unit-node[data-unit-id="${unit.id}"]`);
      const wrap=$("#board-wrap");
      if(!node||!wrap)return;
      const nodeBox=node.getBoundingClientRect();
      const wrapBox=wrap.getBoundingClientRect();
      wrap.scrollTo({
        left:Math.max(0,wrap.scrollLeft+nodeBox.left+nodeBox.width/2-wrapBox.left-wrapBox.width/2),
        top:Math.max(0,wrap.scrollTop+nodeBox.top+nodeBox.height/2-wrapBox.top-wrapBox.height/2),
        behavior:"smooth"
      });
      node.scrollIntoView?.({behavior:"smooth",block:"center",inline:"center"});
      node.classList.add("turn-camera-focus");
      setTimeout(()=>node.classList.remove("turn-camera-focus"),1500);
    });
  }

  function renderAttackAgainPrompt(cx,cy) {
    const width=104,height=34;
    const x=Math.max(4,Math.min(780-width-4,cx-width/2));
    const y=Math.max(4,cy-84);
    const anchorX=Math.max(x+16,Math.min(x+width-16,cx));
    return `<g class="attack-again-prompt" aria-label="Attack again. Select a target.">
      <path class="attack-again-pointer" d="M ${anchorX-6} ${y+height-1} L ${cx} ${Math.max(y+height+5,cy-25)} L ${anchorX+6} ${y+height-1} Z"></path>
      <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="7"></rect>
      <text class="attack-again-title" x="${x+width/2}" y="${y+13}">Attack again</text>
      <text class="attack-again-subtitle" x="${x+width/2}" y="${y+26}">Select a target</text>
    </g>`;
  }

  function rwsTargetStatus(target){
    if(!target||!target.team||target.q==null||target.r==null)return {bit:0,corax:0};
    return {bit:E.adjacentRws(state,target.team,target,"bit-stave").length,corax:E.adjacentRws(state,target.team==="fed"?"zeon":"fed",target,"corax").length};
  }
  function rwsStatusBadge(target,cx,cy,radius=20){
    const {bit,corax}=rwsTargetStatus(target);
    if(!bit&&!corax)return "";
    const label=bit&&corax?"BIT · CORAX":bit?"BIT PROTECTED":"CORAX LOCK";
    const tip=[bit?`Blocking BIT · Damage -${bit} from enemy attacks`:"",corax?`Hold In Position · Enemy Accuracy +${corax} against this target`:""].filter(Boolean).join(" / ");
    const width=bit&&corax?48:bit?58:47;
    return `<g class="rws-status-marker ${bit?"bit-protected":""} ${corax?"corax-locked":""}" aria-label="${tip}"><title>${tip}</title>${bit?`<circle class="rws-bit-outline" cx="${cx}" cy="${cy}" r="${radius+1.3}"/>`:""}${corax?`<circle class="rws-corax-outline" cx="${cx}" cy="${cy}" r="${radius+3.1}"/>`:""}<rect x="${cx-width/2}" y="${cy+radius-11}" width="${width}" height="10" rx="3"/><text x="${cx}" y="${cy+radius-6}">${label}</text></g>`;
  }
  function renderBoard() {
    const size = 27, x0 = 72, y0 = 32, dx = size*1.5, dy = Math.sqrt(3)*size;
    $("#board")?.setAttribute("viewBox",`0 0 780 ${D.map.rows>13?680:650}`);
    const active = activeUnit();
    const losMaximumRange=active?Math.max(0,...inspectionWeaponsFor(active).map(weaponRange)):0;
    const engagedTargets=active?E.engagedTargets(state,active):[];
    const hasEngagement=engagedTargets.length>0;
    let defs = "";
    let cells = "";
    const remoteFields=E.deployedRws(state);
    const attackSource=mode?.type==="attack"?modeUnit():null;
    const humanAttack=attackSource&&!isAiTeam(attackSource.team);
    for (let q=0;q<D.map.cols;q++) for (let r=0;r<D.map.rows;r++) {
      if(!E.inBounds(q,r))continue;
      const cx=x0+q*dx, cy=y0+(r+(q&1)*.5)*dy;
      const hex=state.board[E.key(q,r)];
      const cls=["hex",`elevation-${hex.elevation}`,`map-${D.map.id}`];
      if(hex.terrain==="water")cls.push("terrain-water");
      if(hex.terrain==="impassable")cls.push("terrain-impassable");
      if(hex.terrain==="minovsky")cls.push("terrain-minovsky");
      if ((mode?.type === "move" || mode?.type === "ex-hex"||mode?.type==="uni-path") && mode.targets.has(E.key(q,r))) cls.push("reachable");
      if(mode?.type==="uni-path"&&mode.path.some(h=>h.q===q&&h.r===r))cls.push("uni-path-trail");
      if(mode?.type==="uni-path"&&mode.affected?.some(h=>h.q===q&&h.r===r))cls.push("uni-path-affected");
      if (mode?.type === "aoe-confirm" && mode.blockedTargets?.has(E.key(q,r))) cls.push("aoe-blocked");
      if (mode?.type === "aoe-confirm" && mode.previewTargets?.has(E.key(q,r))) cls.push("aoe-visible");
      if(humanAttack&&E.distance(attackSource,{q,r})>0&&E.distance(attackSource,{q,r})<=mode.weapon.range)cls.push("attack-range-preview");
      if(humanAttack&&mode.losBlockedTargets?.has(E.key(q,r)))cls.push("attack-los-blocked");
      if (isTargetable(q,r)) cls.push("targetable");
      if (mode?.type === "char-kick" && isTargetable(q,r)) cls.push("char-kick-target");
      if (active?.q===q && active?.r===r) cls.push("selected");
      const f=featureAt(q,r);
      const groundObjectives=state.objectives.filter(o=>!o.carrierId&&o.q===q&&o.r===r);
      const remoteOverlay=!!E.rwsAt(state,q,r)||(mode?.previewRws&&mode?.previewHex?.q===q&&mode?.previewHex?.r===r);
      const featureTransform=remoteOverlay&&["objective","energy","upgrade"].includes(f?.type)?`translate(${cx-13} ${cy+13}) scale(.62) translate(${-cx} ${-cy})`:"";
      const losGarrison=losInspection.enabled&&active&&f?.type==="garrison"&&f.team!==active.team&&E.distance(active,{q,r})<=losMaximumRange;
      const losGarrisonBlocked=losGarrison&&blockedForEveryInRangeWeapon(active,f);
      const losGarrisonEngaged=losGarrison&&engagementBlockedForLosInspection(active,f);
      cells += `<g class="${cls.join(" ")}" data-q="${q}" data-r="${r}">
        <polygon points="${hexPoints(cx,cy,size-1)}"></polygon>
        ${remoteFields.filter(remote=>E.distance(remote,{q,r})===1).map(remote=>`<polygon class="rws-field rws-field-${remote.rwsType}" points="${hexPoints(cx,cy,size-5)}"/>`).join("")}
        <text class="elevation-label" x="${cx-18}" y="${cy-14}">L${hex.elevation}</text>
        ${hex.terrain==="water"?`<text class="water-mark" x="${cx}" y="${cy+4}" text-anchor="middle">≈</text>`:""}
        ${hex.terrain==="impassable"?`<text class="impassable-mark" x="${cx}" y="${cy+7}" text-anchor="middle"><title>Impassable Terrain · ผ่านได้เฉพาะ Hover และห้ามจบการเคลื่อนที่</title>✕</text>`:""}${hex.terrain==="minovsky"?`<text class="minovsky-mark" x="${cx+14}" y="${cy-14}" text-anchor="middle"><title>Minovsky Particles · โจมตีที่ไม่ติดกัน Accuracy -2</title>M</text>`:""}
        ${f ? `<g transform="${featureTransform}">${f.icon
          ? `<image class="feature-token ${f.type} ${mode?.type === "char-kick" && isTargetable(q,r) ? "char-kick-victim" : ""} ${losGarrison?"los-inspectable":""} ${losGarrisonBlocked?"los-blocked-target":""} ${losGarrisonEngaged?"los-engagement-target":""}" href="${f.icon}" x="${cx-14}" y="${cy-14}" width="28" height="28" preserveAspectRatio="xMidYMid meet"></image>${f.hp!==undefined?`<circle class="token-counter-bg ${f.team}" cx="${cx+11}" cy="${cy+10}" r="7"></circle><text class="token-counter" x="${cx+11}" y="${cy+10}">${f.hp}</text>`:""}`
          : `<g class="objective-flag ${f.team}" aria-label="Objective ${f.team === "neutral" ? "ยังไม่มีผู้ครอบครอง" : `ครอบครองโดย ${teamName(f.team)}`}"><title>Objective · ${E.objectiveVp(f.objective)} VP เมื่อจบ Phase</title><path class="objective-pole" d="M ${cx-7} ${cy+13} V ${cy-12}"></path><path class="objective-cloth" d="M ${cx-6} ${cy-11} L ${cx+11} ${cy-6} L ${cx-6} ${cy+1} Z"></path><path class="objective-base" d="M ${cx-13} ${cy+13} H ${cx-1}"></path><text class="obj-number" x="${cx+1}" y="${cy-5}">${f.objective.number??""}</text><g class="obj-vp"><rect x="${cx-18}" y="${cy+14}" width="36" height="12" rx="3"/><text x="${cx}" y="${cy+23}">${E.objectiveVp(f.objective)} VP</text></g></g>`}</g>` : ""}
        ${f?.type==="garrison"?rwsStatusBadge(f,cx,cy,14):""}
        ${E.supplyScenario(state)&&groundObjectives.length&&(f?.type!=="objective"||groundObjectives.length>1)?`<g class="ground-objective-tag"><rect x="${cx-24}" y="${cy+10}" width="${Math.max(23,groundObjectives.length*11+12)}" height="12" rx="3"/><text x="${cx-19}" y="${cy+19}">⚑ ${groundObjectives.map(o=>o.number).join("/")}</text></g>`:""}
        ${dxMineMarkup(q,r,cx,cy)}${gdMarkup(q,r,cx,cy)}
      </g>`;
    }
    let units = "";
    for (const unit of state.units.filter(u=>u.zone==="board")) {
      const cx=x0+unit.q*dx, cy=y0+(unit.r+(unit.q&1)*.5)*dy;
      const clip=`clip-${unit.id}`;
      defs += `<clipPath id="${clip}"><circle cx="${cx}" cy="${cy-2}" r="17"></circle></clipPath>`;
      const teamClass=unit.team;
      const engagedTargets=E.engagedTargets(state,unit);
      const isEngaged=engagedTargets.length>0;
      const losInspectable=losInspection.enabled&&active&&unit.team!==active.team&&E.distance(active,unit)<=losMaximumRange;
      const losBlocked=losInspectable&&blockedForEveryInRangeWeapon(active,unit);
      const losEngagementBlocked=losInspectable&&engagementBlockedForLosInspection(active,unit);
      units += `<g class="unit-node ${unit.id===state.activeUnitId?"active":""} ${unit.id===state.justDeployedUnitId?"deploying":""} ${isEngaged?"engaged":""} ${mode?.type === "char-kick" && isTargetable(unit.q,unit.r) ? "char-kick-victim" : ""} ${losInspectable?"los-inspectable":""} ${losBlocked?"los-blocked-target":""} ${losEngagementBlocked?"los-engagement-target":""}" data-unit-id="${unit.id}" data-q="${unit.q}" data-r="${unit.r}">
        <circle class="unit-base ${teamClass}" cx="${cx}" cy="${cy}" r="20"></circle>
        ${isEngaged?`<circle class="engaged-outline" cx="${cx}" cy="${cy}" r="22.25"></circle>`:""}
        <image class="unit-portrait" href="${unit.icon}" x="${cx-18}" y="${cy-20}" width="36" height="36" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clip})"></image>
        ${unit.id===state.activeUnitId ? `<g class="active-turn-marker" aria-hidden="true">
          <path class="active-turn-triangle" d="M ${cx-7} ${cy-(isEngaged?41:31)} L ${cx+7} ${cy-(isEngaged?41:31)} L ${cx} ${cy-(isEngaged?32:22)} Z"></path>
        </g>` : ""}
        ${mode?.type==="attack"&&mode.attackAgainPrompt&&mode.unitId===unit.id&&!isAiTeam(unit.team) ? renderAttackAgainPrompt(cx,cy) : ""}
        ${unit.weaponBadge ? `<rect class="weapon-badge" x="${cx+8}" y="${cy-21}" width="23" height="11" rx="2"></rect><text class="weapon-badge-text" x="${cx+19.5}" y="${cy-15.5}">${unit.weaponBadge}</text>` : ""}
        ${E.carriedObjective(state,unit)?`<g class="carried-flag ${unit.team}" aria-label="Carrying Objective ${E.carriedObjective(state,unit).number}"><title>Carrying Objective ${E.carriedObjective(state,unit).number} · 5 VP</title><path d="M ${cx+13} ${cy-8} V ${cy-32}" stroke="white" stroke-width="2.5"/><path class="objective-cloth" d="M ${cx+14} ${cy-32} l18 6 -18 9 Z"/><text x="${cx+21}" y="${cy-23}">${E.carriedObjective(state,unit).number}</text></g>`:""}
        ${E.supplyScenario(state)&&state.objectives.some(o=>!o.carrierId&&o.q===unit.q&&o.r===unit.r)?`<g class="ground-objective-tag"><rect x="${cx-25}" y="${cy+7}" width="${Math.max(23,state.objectives.filter(o=>!o.carrierId&&o.q===unit.q&&o.r===unit.r).length*11+12)}" height="12" rx="3"/><text x="${cx-20}" y="${cy+16}">⚑ ${state.objectives.filter(o=>!o.carrierId&&o.q===unit.q&&o.r===unit.r).map(o=>o.number).join("/")}</text></g>`:""}
        ${renderUnitEffectBadges(unit,cx,cy)}
        ${rwsStatusBadge(unit,cx,cy)}
        <g class="unit-hp-readout" pointer-events="none"><title>HP ${unit.hp}/${unit.maxHp}</title>
          <rect class="unit-hp-bg" x="${cx-23}" y="${cy+20}" width="23" height="5" rx="2"></rect>
          <rect class="unit-hp" x="${cx-22}" y="${cy+21}" width="${21*Math.max(0,Math.min(1,unit.hp/unit.maxHp))}" height="3" rx="1"></rect>
          <text class="unit-hp-value" x="${cx+3}" y="${cy+24.5}">${unit.hp}/${unit.maxHp}</text>
        </g>
        <g class="unit-energy-readout" pointer-events="none"><title>Energy ${unit.energy}</title><rect class="unit-energy-bg" x="${cx-23}" y="${cy+5}" width="${unit.energy>=10?26:21}" height="13" rx="3"/><image href="${assetPath('assets/tokens/energy.png')}" x="${cx-22}" y="${cy+6}" width="11" height="11"/><text class="unit-energy-value" x="${cx-10}" y="${cy+14.5}">${unit.energy}</text></g>
        <text class="unit-name" x="${cx}" y="${cy+34}">${unit.name === "Zaku II" ? unit.role : unit.name}${unit.copyNumber?` #${unit.copyNumber}`:""}</text>
      </g>`;
    }
    for(const remote of E.deployedRws(state)){
      const cx=x0+remote.q*dx,cy=y0+(remote.r+(remote.q&1)*.5)*dy,clip=`clip-${remote.id}`;
      defs+=`<clipPath id="${clip}"><circle cx="${cx}" cy="${cy}" r="10.6"></circle></clipPath>`;
      units+=`<g class="unit-node rws-node ${mode?.type==="char-kick"&&remote.team!==active?.team&&isTargetable(remote.q,remote.r)?"char-kick-victim":""}" data-q="${remote.q}" data-r="${remote.r}" data-rws-id="${remote.id}"><title>${remote.name} · HP 1 · VP 2</title><circle cx="${cx}" cy="${cy}" r="12" fill="#29323c" stroke="${sideColor(remote.team)}" stroke-width="2.5"/><image href="${remote.icon}" x="${cx-12}" y="${cy-12}" width="24" height="24" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clip})"/><text class="rws-name" x="${cx}" y="${cy+19}" text-anchor="middle">${remote.name}</text>${rwsStatusBadge(remote,cx,cy,12)}</g>`;
    }
    if(mode?.type==="ex-hex"&&mode.previewRws&&mode.previewHex){
      const remote=mode.previewRws,{q,r}=mode.previewHex,cx=x0+q*dx,cy=y0+(r+(q&1)*.5)*dy;
      const clip="rws-preview-clip";
      defs+=`<clipPath id="${clip}"><circle cx="${cx}" cy="${cy}" r="10.6"/></clipPath>`;
      units+=`<g pointer-events="none" opacity="0.85" aria-label="RWS movement preview"><circle cx="${cx}" cy="${cy}" r="18" fill="#152c35" stroke="#ffe08a" stroke-width="2" stroke-dasharray="4 3"/><circle cx="${cx}" cy="${cy}" r="12" fill="#29323c" stroke="${sideColor(remote.team)}" stroke-width="2.5"/><image href="${remote.icon}" x="${cx-12}" y="${cy-12}" width="24" height="24" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clip})"/><text x="${cx}" y="${cy+25}" text-anchor="middle" font-size="9" fill="#ffe08a">PREVIEW</text></g>`;
    }
    let engagedLayer=state.units.filter(unit=>unit.zone==="board"&&E.engagedTargets(state,unit).length).map(unit=>{
      const cx=x0+unit.q*dx,cy=y0+(unit.r+(unit.q&1)*.5)*dy;
      const y=Math.max(2,cy-29);
      return `<g class="engaged-persistent-badge" data-engaged-unit="${unit.id}" aria-label="ENGAGED · Move -1"><rect x="${cx-23}" y="${y}" width="46" height="12" rx="4"></rect><text x="${cx}" y="${y+6}">ENGAGED</text></g>`;
    }).join("");
    if(active&&hasEngagement){
      const activeCx=x0+active.q*dx,activeCy=y0+(active.r+(active.q&1)*.5)*dy;
      engagedLayer+=engagedMarker(activeCx,activeCy,"MOVE -1","penalty");
      engagedTargets.filter(target=>!target.weapons).forEach(target=>{
        const targetCx=x0+target.q*dx,targetCy=y0+(target.r+(target.q&1)*.5)*dy;
        engagedLayer+=engagedMarker(targetCx,targetCy,"ENGAGED","target");
      });
    }
    const losLayer=renderLosInspection(active,x0,y0,dx,dy);
    let attackWarningLayer="";
    if(humanAttack&&mode.losWarningKey&&mode.losBlockedTargets?.has(mode.losWarningKey)){
      const [q,r]=E.fromKey(mode.losWarningKey);
      attackWarningLayer=attackLosWarningMarker(x0+q*dx,y0+(r+(q&1)*.5)*dy);
    }
    const board=$("#board");
    morph(board,`<defs>${defs}</defs>${cells}${units}<g class="los-overlay-layer">${losLayer}</g><g class="engaged-overlay-layer">${engagedLayer}</g>${attackWarningLayer}`);
    if(!board._gaClick){board._gaClick=true;board.addEventListener("click",event=>{const node=event.target.closest("[data-q]");if(node&&board.contains(node))handleHexClick(Number(node.dataset.q),Number(node.dataset.r),event);});}
  }

  function unitHudHtml(unit,{showAi=false}={}) {
    const effects=[...unitMapEffects(unit)];
    if(unit.zone==="board"){
      const {bit,corax}=rwsTargetStatus(unit);
      if(bit)effects.push({type:"bit-protected",kind:"buff",text:"BIT",title:`BIT PROTECTED · Blocking BIT · Damage -${bit}`});
      if(corax)effects.push({type:"corax-locked",kind:"status",text:"LOCK",title:`CORAX LOCK · Enemy Accuracy +${corax}`});
    }
    if(unit.zone!=="reserve"&&E.engagedTargets(state,unit).length)effects.push({type:"engaged",kind:"status",text:"E",title:"Engagement — Move -1 และการโจมตีต้องมีเป้าหมายที่กำลัง Engage อย่างน้อย 1 ตัว"});
    if(unit.zone!=="reserve"&&E.terrainAt(state,unit.q,unit.r)==="water")effects.push({type:"water",kind:"status",text:"≈",title:"Water — เริ่มการเคลื่อนที่ Move -1 · Accuracy -1 ต่อฝ่ายที่อยู่ในน้ำ (สะสมได้)"});
    if(unit.berserkActive)effects.push({type:"berserk",kind:"temporary",text:"BZK",title:"Berserk Active"});
    if(unit.movementBonus>0)effects.push({type:"move-bonus",kind:"temporary",text:`M+${unit.movementBonus}`,title:`Move Bonus +${unit.movementBonus} ใน Activation นี้`});
    const effectHtml=effects.map(effect=>{
      const count=effect.count!==undefined&&effect.count!==null?`<b>${effect.count}</b>`:"";
      const content=effect.icon?`<img src="${effect.icon}" alt="">${count}`:`<strong>${effect.text||"•"}</strong>${count}`;
      return `<span class="hud-effect ${effect.kind||""} effect-${effect.type}" title="${effect.title||effect.type}" aria-label="${effect.title||effect.type}">${content}</span>`;
    }).join("");
    const destroyed=state.destroyedGarrisons?.[unit.team]||0;
    const rescued=state.rescuedGarrisons?.[unit.team]||0;
    const enemyTeam=unit.team==="fed"?"zeon":"fed";
    const destroyedIcon=assetPath(`assets/tokens/garrison-${sidePalette(enemyTeam)}.png`);
    const rescuedIcon=assetPath(`assets/tokens/garrison-${sidePalette(unit.team)}.png`);
    return `<div class="active-hud-inner" style="--team:${sideColor(unit.team)}">
      <div class="active-unit-pane">
        <div class="active-unit-main">
          <div class="active-hud-portrait"><img src="${unit.icon}" alt=""></div>
          <div class="active-unit-copy"><span class="eyebrow">${unit.model}</span><h2>${unit.name}</h2><p>${unit.zone==="reserve"?"RESERVE":unit.role}</p><div class="hp-line"><span>HP</span><div class="bar"><i style="width:${unit.hp/unit.maxHp*100}%"></i></div><b>${unit.hp}/${unit.maxHp}</b></div></div>
        </div>
        <div class="active-hud-stats">${showAi&&isAiTeam(unit.team)?`<span class="hud-effect ai-thinking-chip" title="AI THINKING"><strong>AI</strong></span>`:""}<span class="hud-effect energy-effect" title="Energy ${unit.energy}" aria-label="Energy ${unit.energy}"><img src="${assetPath('assets/tokens/energy.png')}" alt=""><b>${unit.energy}</b></span>${effectHtml||'<span class="hud-effect empty-effect" title="No status"><strong>—</strong></span>'}</div>
      </div>
      <aside class="garrison-hud-pane" aria-label="Garrison record">
        <span class="garrison-hud-title">GARRISON DATA</span>
        <div class="garrison-record-grid">
          <div class="garrison-record destroyed" title="Enemy Garrisons destroyed by this side"><img src="${destroyedIcon}" alt=""><span><small>DESTROYED</small><b>${destroyed}</b></span></div>
          <div class="garrison-record rescued" title="Friendly Garrisons rescued by this side"><img src="${rescuedIcon}" alt=""><span><small>RESCUED</small><b>${rescued}</b></span></div>
        </div>
      </aside>
    </div>`;
  }

  function renderUnitCard() {
    const unit=activeUnit();
    if (!unit) { morph($("#active-hud"),""); return; }
    morph($("#active-hud"),unitHudHtml(unit,{showAi:true}));
  }

  function hasOwnGarrisonInRange(unit, range=1, requireLos=false) { return state.garrisons.some(g=>g.team===unit.team && E.distance(unit,g)<=range && (!requireLos||E.hasLineOfSight(state,unit,g))); }
  function adjacentObjectives(unit) { return E.objectiveCandidates(state,unit); }

  function captureObjective(unit,objective,label) {
    if(!unit||!objective)return false;
    if(!E.captureObjective(state,unit,objective))return false;
    addLog(`${label}: ${teamMeta(unit.team).short} ยึด Objective`);
    queueObjectiveCaptureFx(objective,unit.team);
    renderAll();return true;
  }

  function selectObjective(unit,label,onChoose,onCancel=()=>{},required=false) {
    const targets=adjacentObjectives(unit);
    if(!targets.length){onCancel();return false;}
    if(targets.length===1){onChoose(targets[0]);return true;}
    mode={type:"select-objective",unitId:unit.id,targets:new Set(targets.map(target=>E.key(target.q,target.r))),returnMenu:"main",required,hint:`${label}: เลือก Objective ที่อยู่บนช่องเดียวกันหรือช่องติดกัน`,callback:onChoose,onCancel};
    menuOpen=true;renderAll();return true;
  }

  // Presentation only: the action menu uses the existing mode/activation state.
  function renderCommandStatus(unit, visible) {
    const panel=$("#unit-status");
    panel.hidden=!visible;
    if(!visible){panel.innerHTML="";return;}
    const en=globalThis.GA_I18N?.language==="en";
    const label=(th,english)=>en?english:th;
    const effects=unitMapEffects(unit);
    const upgrades=effects.filter(e=>["shield","shield-inactive","speed","strength"].includes(e.type));
    const debuffs=effects.filter(e=>e.kind==="status");
    const temporary=effects.filter(e=>!upgrades.includes(e)&&!debuffs.includes(e));
    const names={shield:"Shield","shield-inactive":label("Shield (คว่ำ)","Shield (face down)"),speed:"Speed",strength:"Strength",fracture:"Fracture",slow:"Slow",disarm:"Disarm"};
    const effectList=items=>items.length?items.map(e=>`<span class="status-effect ${e.kind}" title="${e.title}">${e.icon?`<img src="${e.icon}" alt="">`:""}<span>${names[e.type]||e.text||e.type}${e.count!==undefined?` ×${e.count}`:""}</span></span>`).join(""):`<span class="status-empty">${label("ไม่มี","None")}</span>`;
    panel.innerHTML=`<div class="command-caption"><span>${label("สถานะยูนิต","UNIT STATUS")}</span><button type="button" class="status-close" aria-label="${label("ปิดเมนู","Close menu")}">×</button></div>
      <div class="status-unit" style="--team:${sideColor(unit.team)}"><img src="${unit.icon}" alt=""><strong>${unit.name}</strong></div>
      <div class="hp-line status-hp"><span>HP</span><div class="bar"><i style="width:${Math.max(0,Math.min(100,unit.hp/unit.maxHp*100))}%"></i></div><b>${unit.hp}/${unit.maxHp}</b></div>
      <div class="status-energy"><img src="${assetPath('assets/tokens/energy.png')}" alt=""><span>${label("พลังงาน","ENERGY")}</span><b>${unit.energy}</b></div>
      <div class="status-group"><small>${label("อัปเกรด","UPGRADES")}</small><div>${effectList(upgrades)}</div></div>
      <div class="status-group"><small>${label("ดีบัฟ","DEBUFFS")}</small><div>${effectList(debuffs)}</div></div>
      ${temporary.length?`<div class="status-group"><small>${label("ผลชั่วคราว","TEMPORARY EFFECTS")}</small><div>${effectList(temporary)}</div></div>`:""}`;
    panel.querySelector(".status-close").onclick=()=>{menuOpen=false;menuView="main";renderActions();};
  }

  function renderActions() {
    const unit=modeUnit(); const menu=$("#command-menu");
    $("#command-dock")?.scrollTo?.(0,0);
    renderCommandStatus(unit,!!(unit&&menuOpen&&!mode&&!isAiTeam(unit.team)&&!(movementDraft?.movementType==="dash"&&movementDraft.placed)));
    menu.classList.toggle("char-kick-menu",mode?.type==="char-kick");
    if(unit&&isAiTeam(unit.team)){menu.innerHTML="";$(".battlefield-body").style.minHeight="";return;}
    if (!unit||!menuOpen) { menu.innerHTML="";$(".battlefield-body").style.minHeight=""; return; }
    if (mode) {
      if(mode.type==="uni-path"){
        const affected=mode.affected||[],budget=E.movementBudget(state,unit,mode.original.allowance,mode.original.reachOptions||{});
        menu.innerHTML=`<div class="command-caption"><span>${mode.original.label}</span><span>PATH</span></div><div class="command-list"><button class="command-item command-nav danger" id="uni-cancel"><span>Cancel Move</span></button><div class="dash-preview-note"><strong>${mode.pathCost} / ${budget} MOVE</strong><small>${affected.length} ${mode.original.label==="Critical Rescue"?"GARRISON":"ENEMY"} · ${mode.canEnd?"READY":"SELECT HEX"}</small></div>${mode.canEnd?`<button class="command-item confirm-move" id="uni-confirm"><span>${mode.original.label==="Critical Rescue"?"Confirm Move":"Confirm Route"}</span><small>${mode.original.adjustableMovement?"SELECT DESTINATION":"RESOLVE"}</small></button>`:""}<button class="command-item" id="uni-back" ${mode.path.length<=1?"disabled":""}><span>‹ Back</span><small>PREVIOUS HEX</small></button>${mode.original.label!=="Critical Rescue"?'<button class="command-item" id="uni-normal"><span>Choose Destination</span><small>NORMAL MOVE</small></button>':""}</div>`;
        menu.querySelector("#uni-confirm")?.addEventListener("click",uniPathConfirm);menu.querySelector("#uni-back").addEventListener("click",uniPathBack);menu.querySelector("#uni-cancel").addEventListener("click",uniPathCancel);menu.querySelector("#uni-normal")?.addEventListener("click",uniPathNormal);positionCommandMenu(unit);return;
      }
      if(mode.type==="ex-hex"&&mode.previewRws){
        const picked=!!mode.previewHex;
        menu.innerHTML=`<div class="command-caption"><span>RWS MOVE</span><span>${picked?"PREVIEW":"SELECTING"}</span></div><div class="command-list">${mode.required?"":'<button class="command-item command-nav danger" id="cancel-rws-move"><span>Cancel Move</span><small>RETURN WITHOUT USING</small></button>'}<div class="dash-preview-note"><strong>${mode.hint}</strong><small>${picked?"ยืนยันตำแหน่ง หรือเลือกช่องใหม่ · RWS ยังไม่ย้ายจริง":"เลือกช่องว่างเพื่อดูตำแหน่งก่อนยืนยัน"}</small></div>${picked?'<button class="command-item confirm-move" id="confirm-rws-move"><span>Confirm Move</span><small>ยืนยันตำแหน่ง RWS</small></button><button class="command-item" id="adjust-rws-move"><span>‹ Back</span><small>SELECT HEX AGAIN</small></button>':""}</div>`;
        menu.querySelector("#confirm-rws-move")?.addEventListener("click",exConfirmRwsMove);
        menu.querySelector("#adjust-rws-move")?.addEventListener("click",exAdjustRwsMove);
        menu.querySelector("#cancel-rws-move")?.addEventListener("click",exCancelRwsMove);
        positionCommandMenu(unit);return;
      }
      const draftKick=mode.type==="char-kick"&&mode.fromDashDraft;
      const kickUnitTargets=mode.type==="char-kick"?[...state.units].filter(target=>target.zone==="board"&&target.team!==unit.team&&mode.targets?.has(E.key(target.q,target.r))):[];
      const kickGarrisonTargets=mode.type==="char-kick"?[...state.garrisons,...E.deployedRws(state)].filter(target=>target.team!==unit.team&&mode.targets?.has(E.key(target.q,target.r))):[];
      const dropWarning=mode.type==="move"&&/dash/i.test(mode.label||"")&&E.carriedObjective(state,unit)?'<div class="attack-range-note"><strong>WARNING · DROP OBJECTIVE</strong><small>Dash leaves the carried flag on the starting hex.</small></div>':"";
      const charKickAlert=mode.type==="char-kick"?`<div class="char-kick-alert"><strong>CHAR KICK</strong><span>DAMAGE 1</span><small>${draftKick?`Dash TL${movementDraft?.cost??0} · SELECT TARGET`:"เลือก UNIT, GARRISON หรือ RWS ศัตรูที่ติดกัน"}</small></div>`:"";
      const kickButtons=mode.type==="char-kick"?[
        ...kickUnitTargets.map(target=>`<button class="command-item char-kick-damage" data-char-kick-unit="${target.id}"><span>ทำ Damage 1</span><small>${target.name}</small></button>`),
        ...kickGarrisonTargets.map(target=>`<button class="command-item char-kick-damage" data-char-kick-garrison="${target.id}"><span>ทำ Damage 1</span><small>${target.entityType==="rws"?target.name:`${teamMeta(target.team).short} Garrison`}</small></button>`)
      ].join(""):"";
      const skipKickButton=mode.type==="char-kick"?`<button type="button" class="command-item command-nav" id="skip-char-kick"><span>ไม่ใช้ Char Kick</span><small>${draftKick?`CONFIRM DASH · TL${movementDraft?.cost??0}`:"CONTINUE WITHOUT DAMAGE"}</small></button>`:"";
      const pushAlert=mode.type==="push-direction"?`<div class="char-kick-alert push-direction-alert"><strong>PUSH</strong><span>UP TO ${mode.remaining} HEX</span><small>เลือก Hex สีแดงที่ไกลจากต้นทางขึ้นทีละช่อง · หรือหยุดได้ทันที</small></div>`:"";
      const pullAlert=mode.type==="pull-target"?`<div class="char-kick-alert push-direction-alert"><strong>PULL</strong><span>UP TO 1 HEX</span><small>เลือก Hex สีแดงที่ใกล้ผู้ดึงขึ้น · หรือเลือก Pull 0 เพื่อไม่เคลื่อนที่</small></div>`:"";
      const attackAlert=mode.type==="attack"?`<div class="attack-range-note"><strong>RANGE ${mode.weapon.range} · ${mode.targets.size} VALID TARGET${mode.targets.size===1?"":"S"}</strong><small>Dark red: attack range · Bright red: valid target${mode.losBlockedTargets?.size?" · Dashed: LOS blocked":""}</small>${mode.losWarningKey?'<span class="attack-los-note" role="status">⚠ LOS BLOCKED — Cannot attack this target.</span>':""}</div>`:"";
      const aoeConfirm=mode.type==="aoe-confirm";
      const backText=draftKick?"‹ Back · เปลี่ยนจุด Dash":mode.adjustableMovement&&movementDraft?.charDash?"Cancel Dash":aoeConfirm?"‹ Back · เปลี่ยนทิศ":"‹ Back";
      const backSub=draftKick?"SELECT DASH HEX AGAIN":mode.adjustableMovement&&movementDraft?.charDash?"RETURN TO START":aoeConfirm?"SELECT DIRECTION AGAIN":"CANCEL";
      const cancelButton=mode.required||(mode.type==="char-kick"&&!draftKick)?"":`<button class="command-item command-nav" id="cancel-mode"><span>${backText}</span><small>${backSub}</small></button>`;
      const stopPushButton=mode.type==="push-direction"&&mode.canStop?`<button class="command-item" id="stop-push"><span>หยุด Push</span><small>ยืนยันระยะปัจจุบัน</small></button>`:"";
      const stopPullButton=mode.type==="pull-target"&&mode.canStop?`<button class="command-item" id="stop-pull"><span>Pull 0</span><small>ไม่เคลื่อนที่ · การโจมตียังดำเนินต่อ</small></button>`:"";
      const twinDirectionButtons=mode.type==="aoe-direction"?(mode.directionChoices||[]).map(choice=>`<button class="command-item" data-aoe-rotation="${choice.rotation}"><span>แนวยิง ${choice.rotation+1}</span><small>${choice.legal?`${choice.targets.length} TARGET${choice.targets.length===1?"":"S"}`:"PREVIEW"}</small></button>`).join(""):"";
      menu.innerHTML=`<div class="command-caption"><span>${mode.type==="ex-hex"?mode.hint:mode.type.toUpperCase()}</span><span>${draftKick?"DASH DECISION":"SELECTING"}</span></div><div class="command-list">${cancelButton}${dropWarning}${charKickAlert}${pushAlert}${pullAlert}${attackAlert}${kickButtons}${skipKickButton}${twinDirectionButtons}${uniCanPlanBlitz(unit,mode)?'<button class="command-item" id="uni-plan-route"><span>Choose Route</span><small>OPTIONAL · BLITZING SLASH</small></button>':""}${mode.type==="move"&&mode.allowStay?`<button class="command-item" id="stay-in-place"><span>อยู่ช่องเดิม</span><small>0 HEX</small></button>`:""}${stopPushButton}${stopPullButton}</div>`;
      menu.querySelector("#skip-char-kick")?.addEventListener("click",()=>skipCharKick(unit));
      menu.querySelectorAll("[data-char-kick-unit]").forEach(button=>button.addEventListener("click",()=>{
        const target=state.units.find(candidate=>candidate.id===button.dataset.charKickUnit);
        const continuation=mode?.callback||null;
        if(target)resolveCharKickTarget(unit,target,continuation);
      }));
      menu.querySelectorAll("[data-char-kick-garrison]").forEach(button=>button.addEventListener("click",()=>{
        const target=[...state.garrisons,...E.deployedRws(state)].find(candidate=>candidate.id===button.dataset.charKickGarrison);
        const continuation=mode?.callback||null;
        if(target)resolveCharKickGarrisonTarget(unit,target,continuation);
      }));
      menu.querySelectorAll("[data-aoe-rotation]").forEach(button=>button.addEventListener("click",()=>previewTwinBusterDirection(Number(button.dataset.aoeRotation))));
      menu.querySelector("#uni-plan-route")?.addEventListener("click",()=>uniRouteMode(unit,mode));
      menu.querySelector("#stay-in-place")?.addEventListener("click",()=>completeMove(unit.q,unit.r));
      menu.querySelector("#stop-push")?.addEventListener("click",()=>mode?.stopCallback?.());
      menu.querySelector("#stop-pull")?.addEventListener("click",()=>mode?.stopCallback?.());
      menu.querySelector("#cancel-mode")?.addEventListener("click",()=>{if(!mode||mode.required)return;if(mode.type==="char-kick"&&mode.fromDashDraft){backCharKickDraft(unit);return;}const back=mode.returnMenu||"main";const onCancel=mode.onCancel;mode=null;menuOpen=true;menuView=back;if(onCancel)onCancel();renderAll();});
      positionCommandMenu(unit);
      return;
    }
    const a=state.activation;
    const deploying=onBase(unit);
    const annihilateUnavailable=(unit?.originalId||unit?.id)==="barbatos-lupus-rex"&&unit.command?.id==="annihilate"&&(!unit.attackedWithTailBlade||!unit.weapons?.some(weapon=>weapon.id==="rex-claws"&&E.legalWeaponTargets(state,unit,weapon).length));
    const moveDistance=D.rules.advance.distance+unit.upgrades.speed+(unit.movementBonus||0);
    const dashDistance=D.rules.dash.distance+dashBonus(unit);
    const item=(label,sub,action,disabled=false,cls="")=>`<button class="command-item ${cls}" data-menu-action="${action}" ${disabled?"disabled":""}><span>${label}</span><small>${sub}</small></button>`;
    const adjustingMove=movementDraft?.unitId===unit.id&&movementDraft.movementType==="advance";
    const adjustingDash=movementDraft?.unitId===unit.id&&movementDraft.movementType==="dash";
    if(adjustingDash&&movementDraft?.placed){
      const freeNote=movementDraft.cost===0?" · FREE TL0":"";
      const dashFollowUp=(unit?.originalId||unit?.id)==="red-gundam"?"หลังยืนยันจะตรวจ Shuji Kick":(["chars-zaku","red-comet-zaku"].includes((unit?.originalId||unit?.id))?"หลังยืนยันจะตรวจ Char Kick":"ความสามารถหลัง Dash จะ Resolve ตามปกติ");
      menu.innerHTML=`<div class="command-caption"><span>DASH PREVIEW</span><span>${unit.weaponBadge||unit.model}</span></div><div class="command-list">${item("ยกเลิก Dash","RETURN TO START","cancel-dash",false,"danger command-nav")}<div class="dash-preview-note"><strong>พร้อมยืนยันตำแหน่ง Dash</strong><small>ยืนยันเพื่อจบ Dash${freeNote} หรือเปลี่ยนตำแหน่งเพื่อหาเป้าหมายใหม่ · ${E.carriedObjective(state,unit)?"WARNING: DROP OBJECTIVE AT START · ":""}${dashFollowUp}</small></div>${item("ยืนยัน Dash",`TL${movementDraft.cost}${freeNote}`,"confirm-dash",false,"confirm-move")} ${item("เปลี่ยนตำแหน่ง","SELECT HEX AGAIN","adjust-dash")}</div>`;
      menu.querySelectorAll("[data-menu-action]").forEach(btn=>btn.addEventListener("click",()=>{
        const action=btn.dataset.menuAction;
        if(action==="confirm-dash"){
          if(movementDraft?.charDash&&offerCharKickDraft(unit)){renderAll();return;}
          const afterEffects=movementDraft?.afterEffects;
          menuOpen=false;commitMovementDraft(()=>{if(afterEffects)afterEffects();else menuOpen=true;renderAll();});return;
        }
        if(action==="adjust-dash"){openMovementDraft(unit);return;}
        if(action==="cancel-dash"){cancelMovementDraft();return;}
      }));
      positionCommandMenu(unit);
      return;
    }
    const moveAvailable=adjustingMove||unit.statuses.slow||E.reachable(state,unit,moveDistance).size>0;
    const dashAvailable=adjustingDash||E.reachable(state,unit,["chars-zaku","red-comet-zaku"].includes((unit?.originalId||unit?.id))?D.rules.dash.distance+1:dashDistance).size>0;
    const undoItem=adjustingMove&&movementDraft.placed?item("↶ Undo Move","RETURN TO START","cancel-advance",false,"undo-move command-nav"):canUndoAdvance(unit)?item("↶ Undo Move","ADVANCE ONLY · RETURN TO START","undo-move",false,"undo-move command-nav"):"";
    const confirmAdvance=movementDraft?.placed&&movementDraft.movementType==="advance"?item("ยืนยันการเคลื่อนที่",`CONFIRM MOVE · TL${movementDraft.cost}`,"confirm-advance",false,"confirm-move"):"";
    const main=([
      undoItem,
      confirmAdvance,
      item(adjustingMove?"ปรับตำแหน่งเดิน":"Move",adjustingMove?"เลือกใหม่ในพื้นที่เดิม":unit.statuses.slow?"CLEAR SLOW":!moveAvailable?"NO LEGAL HEX":`${moveDistance} HEX`,"advance",(a.advanced&&!adjustingMove)||!moveAvailable),
      item("Attack","WEAPON","attack-menu",a.actionUsed),
      item(adjustingDash?"ปรับตำแหน่ง Dash":"Dash",adjustingDash?"เลือกใหม่ในพื้นที่เดิม":!dashAvailable?"NO LEGAL HEX":`${dashDistance} HEX · TL${D.rules.dash.timeline}${E.carriedObjective(state,unit)?" · DROPS OBJ":""}`,"dash",(a.actionUsed&&!adjustingDash)||!dashAvailable),
      E.carriedObjective(state,unit)?item("Drop Objective","FREE · DROP HERE","drop-objective"):E.supplyScenario(state)&&state.objectives.some(o=>!o.carrierId&&o.q===unit.q&&o.r===unit.r)?item("Pick Up Objective","FREE · COLLECT HERE","pickup-objective"):"",
      item("Energize","+1 ENERGY · TL2","energize",a.actionUsed),
      item("Rescue","GARRISON · TL2","rescue",a.actionUsed||!hasOwnGarrisonInRange(unit)),
      unit.command?item(unit.command.name,attackPrepCommandExpired(unit,unit.command)?"NO ATTACK LEFT":commandEnergyLabel(unit,unit.command),"ability",!canUseCommandAbilityFromMenu(unit,unit.command)||annihilateUnavailable):"",
      unit.command2?item(unit.command2.name,attackPrepCommandExpired(unit,unit.command2)?"NO ATTACK LEFT":commandEnergyLabel(unit,unit.command2),"ability2",!canUseCommandAbilityFromMenu(unit,unit.command2)):"",
      unit.fusionCharges>0?item("Fusion Charges",`COMMAND · ${unit.fusionCharges} LEFT`,"fusion-charges",!!a.commandUsed?.fusion||!gdChargeCells(unit).length):"",
      item("Tactic",`${state.hands[unit.team].filter(id=>!isUsed(id,unit.team)).length} CARDS`,"tactics"),
      item("Unit Card","INFO","info"),
      item("Wait",deploying?"LEAVE BASE FIRST":a.actionUsed?"END":"PRIMARY ACTION REQUIRED","end",deploying||!a.actionUsed,"danger")
    ]).join("");
    const weapons=item("‹ Back","COMMAND","back",false,"command-nav")+unit.weapons.map((weapon,index)=>item(weapon.name,`R${weapon.range}${weapon.ignoreLos?" · IGNORE LOS":""} · S${weapon.strength} · TL${weapon.timeline}`,`weapon-${index}`,a.actionUsed)).join("");
    const energizeMenu=item("‹ Back","COMMAND","back",false,"command-nav")+item("Confirm Energize","+1 ENERGY · TL2","confirm-energize");
    const menuLabel=menuView==="weapons"?"WEAPON":menuView==="energize"?"ENERGIZE":"COMMAND";
    const menuItems=menuView==="weapons"?weapons:menuView==="energize"?energizeMenu:main;
    menu.innerHTML=`<div class="command-caption"><span>${menuLabel}</span><span>${unit.weaponBadge||unit.model}</span></div><div class="command-list">${menuItems}</div>`;
    menu.querySelectorAll("[data-menu-action]").forEach(btn=>btn.addEventListener("click",()=>{
      if(isAiTeam(unit.team))return;
      const action=btn.dataset.menuAction;
      if(action==="undo-move"){undoAdvanceMove();return;}
      if(action==="confirm-advance"){if(movementDraft)commitMovementDraft(()=>{menuOpen=true;menuView="main";renderActions();});return;}
      if(action==="cancel-advance"){if(movementDraft?.movementType==="advance")cancelMovementDraft();return;}
      if(action==="attack-menu"){menuView="weapons";renderActions();return;}
      if(action==="energize"){menuView="energize";renderActions();return;}
      if(action==="confirm-energize"){menuOpen=false;menuView="main";handleAction("energize");return;}
      if(action==="back"){menuView="main";renderActions();return;}
      if(action.startsWith("weapon-")){
        const weapon=unit.weapons[Number(action.split("-")[1])];
        menuOpen=false;
        const selectWeapon=()=>{if(unit.zone!=="board"||state.activeUnitId!==unit.id)return;if(!beginAttack(weapon)){menuOpen=true;menuView="weapons";renderAll();}};
        if(movementDraft)commitMovementDraft(selectWeapon);else selectWeapon();
        return;
      }
      if(action==="info"){showUnitCard(unit);return;}
      if(action==="tactics"){menuOpen=false;renderActions();$("#tactics-panel")?.scrollIntoView({behavior:"smooth",block:"nearest"});return;}
      if(action==="end"){endActivation();return;}
      menuOpen=false;menuView="main";handleAction(action);
    }));
    positionCommandMenu(unit);
  }

  // Viewport-relative context menu. Its layout never changes board geometry.
  function contextMenuPosition(view, anchor, size, selecting=false) {
    const margin=8,gap=10;
    const left=view.left+margin, top=view.top+margin;
    const right=view.left+view.width-margin, bottom=view.top+view.height-margin;
    const clamp=(n,min,max)=>Math.max(min,Math.min(n,Math.max(min,max)));
    const x=clamp(anchor.x,left,right), y=clamp(anchor.y,top,bottom);
    if(selecting){
      // Targeting controls stay at the opposite vertical edge of the original tap.
      return {x:clamp(x-size.width/2,left,right-size.width),y:y>view.top+view.height/2?top:Math.max(top,bottom-size.height)};
    }
    const below=y+gap, above=y-gap-size.height;
    const nextY=below+size.height<=bottom?below:above>=top?above:clamp(below,top,bottom-size.height);
    const nextX=x+gap+size.width<=right?x+gap:x-gap-size.width>=left?x-gap-size.width:clamp(x-size.width/2,left,right-size.width);
    return {x:nextX,y:nextY};
  }

  // Keep the menu inside the battlefield, not over the Tactic hand. When only
  // a sliver of the board is visible, let the menu scroll away with the board.
  function contextBoardView(view, board, size) {
    const left=Math.max(view.left,board.left),right=Math.min(view.left+view.width,board.left+board.width);
    const top=Math.max(view.top,board.top),bottom=Math.min(view.top+view.height,board.top+board.height);
    const fitsX=right-left>=size.width+16, fitsY=bottom-top>=size.height+16;
    return {left:fitsX?left:board.left,top:fitsY?top:board.top,width:fitsX?right-left:board.width,height:fitsY?bottom-top:board.height};
  }

  function positionCommandMenu(unit=modeUnit()) {
    const dock=$("#command-dock"), menu=$("#command-menu");
    if(!dock||!menu||!unit||!menuOpen||!menu.innerHTML)return;
    const vv=window.visualViewport;
    const view={left:vv?.offsetLeft||0,top:vv?.offsetTop||0,width:vv?.width||document.documentElement.clientWidth,height:(vv?.height||document.documentElement.clientHeight)-(document.querySelector(".remote-seat-usage:not([hidden])")?.offsetHeight||0)};
    const body=dock.parentElement;
    if(!body)return;
    let board=body.getBoundingClientRect();
    if(board.width<=0||board.height<=0)return;
    const selecting=!!mode||(movementDraft?.movementType==="dash"&&movementDraft.placed);
    // Reuse the original tap when a submenu or confirmation is rendered. Never
    // move the popup to an off-screen unit or a previous activation's anchor.
    if(!contextAnchor||contextAnchor.owner!==state.activeUnitId){
      const rect=document.querySelector(`.unit-node[data-unit-id="${unit.id}"]`)?.getBoundingClientRect();
      const center=rect?{x:rect.left+rect.width/2,y:rect.top+rect.height/2}:null;
      contextAnchor={owner:state.activeUnitId,x:center&&center.x>=view.left&&center.x<=view.left+view.width?center.x:view.left+view.width/2,y:center&&center.y>=view.top&&center.y<=view.top+view.height?center.y:view.top+view.height/2};
    }
    // Anchor in battlefield coordinates so scrolling never detaches the menu
    // from the board, even when a targeting operation is still pending.
    if(!Number.isFinite(contextAnchor.boardX)||!Number.isFinite(contextAnchor.boardY)){
      contextAnchor.boardX=contextAnchor.x-board.left;
      contextAnchor.boardY=contextAnchor.y-board.top;
    }
    const anchor={x:board.left+contextAnchor.boardX,y:board.top+contextAnchor.boardY};
    dock.classList.toggle("context-selecting",!!selecting);
    dock.classList.toggle("context-narrow",!selecting&&view.width<360);
    dock.classList.toggle("context-has-nav",!!menu.querySelector(".command-nav"));
    // Restore the original menu width and natural height. Never hide commands
    // in an inner scrollbar; a short viewport can scroll with the battlefield.
    const width=Math.max(1,Math.min(selecting?260:430,view.width-16,board.width-16));
    dock.style.width=`${width}px`;
    dock.style.maxHeight="none";
    const box=dock.getBoundingClientRect();
    // On very narrow screens the stacked status and command panels can be
    // taller than the board. Reserve space only if needed, not over Tactics.
    const boardHeight=body.querySelector("#board-wrap")?.getBoundingClientRect().height||board.height;
    const reservedHeight=Math.ceil(box.height+16);
    const minHeight=reservedHeight>boardHeight?`${reservedHeight}px`:"";
    if(body.style.minHeight!==minHeight)body.style.minHeight=minHeight;
    board=body.getBoundingClientRect();
    const size={width:box.width,height:box.height};
    const area=contextBoardView(view,board,size);
    const pos=contextMenuPosition(area,anchor,size,!!selecting);
    dock.style.left=`${pos.x-board.left}px`;
    dock.style.top=`${pos.y-board.top}px`;
  }

  function contextMenuTap(event) {
    if(!canOpenActiveMenu())return;
    if(menuOpen){
      // A pending Dash confirmation must never be dismissed by an outside tap.
      if(movementDraft?.movementType==="dash"&&movementDraft.placed)return;
      menuOpen=false;menuView="main";renderActions();return;
    }
    openActiveMenu(event);
  }

  function canOpenActiveMenu() {
    const unit=state?.status==="playing"?activeUnit():null;
    return !!(unit&&!isAiTeam(unit.team)&&!mode&&!transitionBusy&&!attackResolutionBusy()&&!aiBusy&&!$(".game-shell")?.inert&&!$("#game-modal.show")&&!$("#pass-overlay.show")&&!document.body.classList.contains("title-active"));
  }
  function openActiveMenu(event=null) {
    if(!canOpenActiveMenu())return;
    if(!menuOpen){
      if(event&&Number.isFinite(event.clientX)&&Number.isFinite(event.clientY)&&event.detail!==0){
        contextAnchor={owner:state.activeUnitId,x:event.clientX,y:event.clientY};
      }else contextAnchor=null;
      menuOpen=true;menuView="main";renderActions();
    }
  }

  function attackResolutionBusy() {
    return !!(attackTargetingBusy || pendingAttack || diceAnimationTimer || diceRollInterval || $("#dice-roll-overlay")?.classList.contains("show"));
  }

  function renderHand() {
    const unit=activeUnit(); if (!unit) return;
    const handTeam=online?online.seat:matchMode==="ai"?humanTeam:unit.team;
    if(!handTeam)return;
    const deckSize=E.tacticDeckSize(factionForSide(handTeam));
    $("#hand-title").textContent=`${teamName(handTeam)} · ${matchMode==="ai"?"YOUR ":""}HAND ${state.hands[handTeam].length} / ${deckSize}`;
    const hand=state.hands[handTeam].map(id=>getTactic(id,handTeam));
    const handHtml=hand.map(card=>{
      const used=isUsed(card.id,handTeam);
      const humanCommandTurn=unit.team===handTeam&&!isAiTeam(unit.team);
      const legal=!used && humanCommandTurn && !tacticPlayIssue(card,unit,handTeam);
      const stateLabel=used?"USED · VIEW":legal?"VIEW · CONFIRM":card.timing==="RESPONSE"?"VIEW · RESPONSE":"VIEW · UNAVAILABLE";
      return `<button class="tactic-card ${used?"used":legal?"legal":""}" data-card="${card.id}" aria-label="${card.name}"><img src="${globalThis.GA_I18N?.cardPath(card.card)||card.card}" alt="การ์ดจริง ${card.name}"><span class="card-state">${stateLabel}</span></button>`;
    }).join("");
    morph($("#tactic-hand"),handHtml);
    const handEl=$("#tactic-hand");
    // Self-heal: if the patched hand ever differs from state, rebuild it from scratch.
    if(handEl.querySelectorAll&&[...handEl.querySelectorAll(".tactic-card")].map(b=>b.dataset.card).join()!==hand.map(c=>c.id).join()){handEl.innerHTML=handHtml;handEl._gaNodes=new Set(handEl.childNodes);}
    if(!handEl._gaClick&&handEl.addEventListener){handEl._gaClick=true;handEl.addEventListener("click",event=>{const card=event.target.closest("[data-card]");if(card)handleTactic(card.dataset.card);});}
  }

  function renderLog() {
    const log=$("#battle-log");
    log.replaceChildren(...state.log.map(item=>{const li=document.createElement("li");li.textContent=String(item);return li;}));
    $("#dice-tray").innerHTML=lastDice?lastDice.dice.map((die,i)=>{
      const sharedClass=lastDice.aoeDisplay?.dice?.[i]?.visualClass||(lastDice.results?.[i]==="critical"?"critical":"");
      const outcomeClass=lastDice.sharedThreshold?sharedClass:lastDice.results[i];
      return `<span class="die ${outcomeClass||""}">${die}</span>`;
    }).join("")+(lastDice.sharedThreshold?(lastDice.aoeDisplay?.targets||[]).filter(t=>t.coraxAccuracy).map(t=>`<span class="chip rws-corax-dice">${escapeFxText(t.name)} · CORAX +${t.coraxAccuracy} ACC</span>`).join(""):lastDice.coraxAccuracy?`<span class="chip rws-corax-dice">Hold In Position · Accuracy +${lastDice.coraxAccuracy}</span>`:""):"<span class=\"chip\">ยังไม่มี Attack Roll</span>";
  }

  function sharedAoeDiceDisplay(attacker,weapon,dice,targets) {
    const entries=(targets||[]).filter(Boolean).map((target,index)=>{
      const surrogate=target.weapons?target:{...target,upgrades:{shield:0,speed:0,strength:0},statuses:{slow:false,fracture:false,disarm:false}};
      const result=E.attackResultFromDice(state,attacker,surrogate,weapon,dice,{criticalEffectsDisabled:false});
      return {index:index+1,target,result,name:target.name||`Garrison ${index+1}`};
    });
    const diceMeta=dice.map((die,dieIndex)=>{
      const groups={critical:[],hit:[],miss:[]};
      entries.forEach(entry=>groups[entry.result.results[dieIndex]]?.push(entry.index));
      const parts=[];
      if(groups.critical.length)parts.push(`CRIT ${groups.critical.join(",")}`);
      if(groups.hit.length)parts.push(`HIT ${groups.hit.join(",")}`);
      if(groups.miss.length)parts.push(`MISS ${groups.miss.join(",")}`);
      const visualClass=groups.critical.length?"critical":groups.hit.length&&groups.miss.length?"split":groups.hit.length?"hit":"miss";
      return {die,visualClass,label:parts.join(" · ")||"—",groups};
    });
    return {targets:entries.map(entry=>({index:entry.index,name:entry.name,hits:entry.result.hits,criticals:entry.result.criticals,coraxAccuracy:entry.result.coraxAccuracy||0})),dice:diceMeta};
  }

  function diceTargetLegendHtml(display) {
    if(!display?.targets?.length)return "";
    return `<div class="dice-target-legend" aria-label="AoE target numbers">${display.targets.map(target=>`<span><b>${target.index}</b>${escapeFxText(target.name)}${target.coraxAccuracy?` <small class="rws-corax-dice">CORAX +${target.coraxAccuracy} ACC</small>`:""}</span>`).join("")}</div>`;
  }

  function diceItemHtml(die,index) {
    return `<div class="dice-result-item" data-dice-item="${index}"><div class="rolling-d10" data-index="${index}" data-final="${die}"><span class="dice-face">?</span></div><small class="dice-outcome">ROLL</small></div>`;
  }

  function revealDiceNode(node,result,index,sharedThreshold,display) {
    const item=node.closest(".dice-result-item");
    const outcome=item?.querySelector(".dice-outcome");
    node.querySelector(".dice-face").textContent=String(result.dice[index]);
    const meta=display?.dice?.[index];
    if(sharedThreshold&&meta){
      node.classList.add("revealed",meta.visualClass);
      item?.classList.add(meta.visualClass);
      if(outcome)outcome.textContent=meta.label;
      node.setAttribute("aria-label",`Die ${index+1}: ${result.dice[index]} — ${meta.label}`);
      return;
    }
    const classification=result.results[index];
    node.classList.add("revealed",classification);
    item?.classList.add(classification);
    if(outcome)outcome.textContent=classification==="critical"?"CRIT":classification.toUpperCase();
    node.setAttribute("aria-label",`Die ${index+1}: ${result.dice[index]} ${classification}`);
  }

  function showDiceRoll(result, label, onComplete=()=>{}, options={}) {
    const sharedThreshold=!!(options.sharedThreshold||result?.sharedThreshold);
    const display=options.aoeDisplay||result?.aoeDisplay||null;
    const manualClose=!!options.manualClose;
    let overlay=$("#dice-roll-overlay");
    if(!overlay){
      overlay=document.createElement("div");
      overlay.id="dice-roll-overlay";
      overlay.className="dice-roll-overlay";
      overlay.setAttribute("role","dialog");
      overlay.setAttribute("aria-modal","true");
      overlay.setAttribute("aria-label","Attack dice results");
      document.body.appendChild(overlay);
    }
    if(diceAnimationTimer)clearTimeout(diceAnimationTimer);
    if(diceRollInterval)clearInterval(diceRollInterval);
    const dice=result.dice.map((die,index)=>diceItemHtml(die,index)).join("");
    overlay.innerHTML=`<div class="dice-roll-card"><button type="button" class="dice-roll-close" aria-label="Close dice results" title="Close" disabled>×</button><span class="eyebrow">D10 // ${escapeFxText(label)}</span><h2 class="dice-roll-title">ROLLING…</h2><div class="animated-dice-grid">${dice}</div>${diceTargetLegendHtml(display)}${!sharedThreshold&&result.coraxAccuracy?`<div class="rws-dice-note">Hold In Position · Accuracy +${result.coraxAccuracy} (Corax)</div>`:""}<div class="dice-roll-summary" aria-live="polite">ROLLING</div><div class="dice-roll-actions"><button type="button" class="primary-btn dice-roll-ok" ${manualClose?"":"hidden"} disabled>OK</button></div></div>`;
    overlay.classList.add("show");
    overlay.tabIndex=-1;
    lockResolutionModal(overlay,".dice-roll-close:not(:disabled),.dice-roll-ok:not(:disabled)");
    overlay.focus({preventScroll:true});
    const nodes=[...overlay.querySelectorAll(".rolling-d10")];
    const closeButton=overlay.querySelector(".dice-roll-close");
    const okButton=overlay.querySelector(".dice-roll-ok");
    const reduced=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const rollTime=reduced?80:850;
    const holdTime=(reduced?220:700)+(options.aiRoll?1000:0);
    const epoch=gameEpoch;
    let completed=false;
    const finish=()=>{
      if(completed)return;
      completed=true;
      if(diceAnimationTimer){clearTimeout(diceAnimationTimer);diceAnimationTimer=null;}
      if(diceRollInterval){clearInterval(diceRollInterval);diceRollInterval=null;}
      releaseResolutionModalLock(overlay);
      overlay.classList.remove("show");
      onComplete();
    };
    closeButton?.addEventListener("click",finish);
    okButton?.addEventListener("click",finish);
    diceRollInterval=setInterval(()=>nodes.forEach(node=>{node.querySelector(".dice-face").textContent=String(Math.floor(visualRandom()*10)+1);}),reduced?80:65);
    diceAnimationTimer=setTimeout(()=>{
      if(epoch!==gameEpoch){if(diceRollInterval)clearInterval(diceRollInterval);diceRollInterval=null;return;}
      clearInterval(diceRollInterval);
      diceRollInterval=null;
      nodes.forEach((node,index)=>revealDiceNode(node,result,index,sharedThreshold,display));
      closeButton.disabled=false;
      if(manualClose&&okButton){okButton.hidden=false;okButton.disabled=false;}
      overlay.querySelector(".dice-roll-title").textContent=sharedThreshold?"SHARED ATTACK ROLL":result.criticals?"CRITICAL!":"ATTACK ROLL";
      overlay.querySelector(".dice-roll-summary").textContent=sharedThreshold?`${result.criticals} CRITICAL · RESULTS BY TARGET`:`${result.hits} HIT · ${result.criticals} CRITICAL`;
      if(manualClose&&!options.keepOpen){
        diceAnimationTimer=null;
        (okButton||closeButton).focus({preventScroll:true});
        return;
      }
      diceAnimationTimer=setTimeout(()=>{
        if(epoch!==gameEpoch||completed)return;
        completed=true;
        if(!options.keepOpen){releaseResolutionModalLock(overlay);overlay.classList.remove("show");}
        diceAnimationTimer=null;
        onComplete();
      },holdTime);
    },rollTime);
  }

  function appendDiceRoll(result,startIndex,label,onComplete=()=>{},options={}) {
    const overlay=$("#dice-roll-overlay");
    const grid=overlay?.querySelector(".animated-dice-grid");
    const existing=grid?[...grid.querySelectorAll(".rolling-d10")]:[];
    if(!overlay?.classList.contains("show")||!grid||existing.length!==startIndex){
      showDiceRoll(result,label,onComplete,{manualClose:!!options.manualClose,aiRoll:!!options.aiRoll});
      return;
    }
    if(diceAnimationTimer)clearTimeout(diceAnimationTimer);
    if(diceRollInterval)clearInterval(diceRollInterval);
    const extra=result.dice.slice(startIndex);
    if(!extra.length){releaseResolutionModalLock(overlay);overlay.classList.remove("show");onComplete();return;}
    extra.forEach((die,offset)=>{
      const index=startIndex+offset;
      grid.insertAdjacentHTML("beforeend",diceItemHtml(die,index));
    });
    const newNodes=[...grid.querySelectorAll(".rolling-d10")].slice(startIndex);
    const priorResults=result.results.slice(0,startIndex);
    const priorHits=priorResults.filter(outcome=>outcome==="hit").length;
    const priorCriticals=priorResults.filter(outcome=>outcome==="critical").length;
    overlay.querySelector(".eyebrow").textContent=`D10 // ${label}`;
    overlay.querySelector(".dice-roll-title").textContent=`CRITICAL · +${extra.length} DICE`;
    overlay.querySelector(".dice-roll-summary").textContent=`${priorHits} HIT · ${priorCriticals} CRITICAL · +${extra.length} DICE`;
    const oldClose=overlay.querySelector(".dice-roll-close");
    const oldOk=overlay.querySelector(".dice-roll-ok");
    if(oldClose)oldClose.disabled=true;
    if(oldOk){oldOk.disabled=true;if(options.manualClose)oldOk.hidden=false;}
    const reduced=window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const rollTime=reduced?80:850;
    const holdTime=(reduced?220:700)+(options.aiRoll?1000:0);
    const epoch=gameEpoch;
    let completed=false;
    const finish=()=>{
      if(completed)return;
      completed=true;
      if(diceAnimationTimer){clearTimeout(diceAnimationTimer);diceAnimationTimer=null;}
      if(diceRollInterval){clearInterval(diceRollInterval);diceRollInterval=null;}
      releaseResolutionModalLock(overlay);
      overlay.classList.remove("show");
      onComplete();
    };
    const replacement=oldClose?.cloneNode(true);
    if(oldClose&&replacement){oldClose.replaceWith(replacement);replacement.addEventListener("click",finish);}
    const okReplacement=oldOk?.cloneNode(true);
    if(oldOk&&okReplacement){oldOk.replaceWith(okReplacement);okReplacement.addEventListener("click",finish);}
    diceRollInterval=setInterval(()=>newNodes.forEach(node=>{node.querySelector(".dice-face").textContent=String(Math.floor(visualRandom()*10)+1);}),reduced?80:65);
    diceAnimationTimer=setTimeout(()=>{
      if(epoch!==gameEpoch){if(diceRollInterval)clearInterval(diceRollInterval);diceRollInterval=null;return;}
      clearInterval(diceRollInterval);
      diceRollInterval=null;
      newNodes.forEach(node=>{const index=Number(node.dataset.index);revealDiceNode(node,result,index,false,null);});
      const closeButton=overlay.querySelector(".dice-roll-close");
      const okButton=overlay.querySelector(".dice-roll-ok");
      if(closeButton)closeButton.disabled=false;
      if(options.manualClose&&okButton){okButton.hidden=false;okButton.disabled=false;}
      overlay.querySelector(".dice-roll-title").textContent=result.criticals?"CRITICAL! · EXTRA DICE":"ATTACK ROLL · EXTRA DICE";
      overlay.querySelector(".dice-roll-summary").textContent=`${result.hits} HIT · ${result.criticals} CRITICAL`;
      if(options.manualClose){
        diceAnimationTimer=null;
        (okButton||closeButton)?.focus({preventScroll:true});
        return;
      }
      diceAnimationTimer=setTimeout(()=>{
        if(epoch!==gameEpoch||completed)return;
        completed=true;releaseResolutionModalLock(overlay);overlay.classList.remove("show");diceAnimationTimer=null;onComplete();
      },holdTime);
    },rollTime);
  }

  function keepVulcanDiceOpen(weapon,result){
    return weapon?.id==="hero-vulcan"&&weapon.critical==="extraDice2"&&!result?.disarmedPending&&criticalEffectsActive(result)&&!result.extraDiceResolved;
  }

  function showAttackDiceRoll(result,weapon,label,onComplete=()=>{},attacker=null){
    const keepOpen=keepVulcanDiceOpen(weapon,result);
    const ownerTeam=attacker?.team||result?.displayOwnerTeam||activeUnit()?.team||null;
    showDiceRoll(result,label,onComplete,{keepOpen,manualClose:!!ownerTeam&&!isAiTeam(ownerTeam)&&!keepOpen,aiRoll:!!ownerTeam&&isAiTeam(ownerTeam)});
  }

  function offerAnotherTimeline(attacker,defender,weapon,result,onComplete=()=>{}) {
    const owner=attacker?.team;
    if(!owner||E.responsesBlocked(attacker,[defender],owner)||!factionHasTactic(owner,"another-timeline")||!inHand(owner,"another-timeline")||isUsed("another-timeline",owner)||state.activation.tacticUsed[owner]){onComplete();return;}
    const card=getTactic("another-timeline",owner);
    const reroll=()=>{
      useResponse(card);closeModal();
      const fresh=E.rerollAttackPool(state,attacker,defender,weapon,result,RND);
      Object.keys(result).forEach(key=>delete result[key]);
      Object.assign(result,fresh);
      lastDice=result;
      if(pendingAttack)pendingAttack.result=result;
      addLog(`Another Timeline: ${attacker.name} ทอย Attack Dice ใหม่ทั้งชุดและใช้ผลใหม่`);
      renderAll();showAttackDiceRoll(result,weapon,"ANOTHER TIMELINE",onComplete,attacker);
    };
    openResponse([card],()=>reroll(),onComplete,{attacker,defenders:[defender],attackRollDamage:result.damage,criticals:result.criticals,hits:result.hits,diceCount:result.dice.length});
  }

  function offerNewtypeReroll(attacker, defender, weapon, result, onComplete) {
    const choices=result.rerollEligible ? result.results.map((outcome,index)=>outcome==="miss"?index:-1).filter(index=>index>=0) : [];
    if(!choices.length){onComplete();return;}
    if(isAiTeam(attacker.team)){
      const index=choices.sort((a,b)=>result.dice[a]-result.dice[b])[0];
      const previous=result.dice[index];
      E.rerollAttackDie(state,attacker,defender,weapon,result,index,RND);
      const rerollView={dice:[result.dice[index]],results:[result.results[index]],hits:result.results[index]==="hit"?1:0,criticals:result.results[index]==="critical"?1:0};
      lastDice=result;addLog(`AI · Newtype Instincts: ทอยลูกที่ ${index+1} ใหม่ ${previous} → ${result.dice[index]}`);renderAll();
      showDiceRoll(rerollView,"NEWTYPE INSTINCTS",onComplete,{manualClose:!isAiTeam(attacker.team),aiRoll:isAiTeam(attacker.team)});
      return;
    }
    const modal=ensureModal();modal.dataset.owner=attacker.team;
    modal.innerHTML=`<div class="modal-card newtype-modal"><span class="eyebrow">ONGOING // AFTER ATTACK ROLL</span><h2>Newtype Instincts</h2><p>เลือกทอยใหม่ได้ 1 ลูกเฉพาะลูกที่พลาด (Miss) หรือเก็บผลเดิมไว้</p><div class="reroll-picker">${choices.map(index=>`<button data-reroll-index="${index}" aria-label="ทอยลูกที่ ${index+1} ผล ${result.dice[index]} ใหม่"><span class="die ${result.results[index]}">${result.dice[index]}</span><small>ลูกที่ ${index+1} · REROLL</small></button>`).join("")}</div><div class="modal-actions"><button class="action-btn" id="skip-newtype">ไม่ทอยใหม่ <span>KEEP ROLL</span></button></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelectorAll("[data-reroll-index]").forEach(button=>button.addEventListener("click",()=>{
      const index=Number(button.dataset.rerollIndex);const previous=result.dice[index];
      E.rerollAttackDie(state,attacker,defender,weapon,result,index,RND);
      const rerollView={dice:[result.dice[index]],results:[result.results[index]],hits:result.results[index]==="hit"?1:0,criticals:result.results[index]==="critical"?1:0};
      lastDice=result;addLog(`Newtype Instincts: Gundam ทอยลูกที่ ${index+1} ใหม่ ${previous} → ${result.dice[index]}`);closeModal();renderAll();
      showDiceRoll(rerollView,"NEWTYPE INSTINCTS",onComplete,{manualClose:!isAiTeam(attacker.team),aiRoll:isAiTeam(attacker.team)});
    }));
    modal.querySelector("#skip-newtype").addEventListener("click",()=>{result.rerollEligible=false;closeModal();onComplete();});
  }

  function resolveDisarmReroll(attacker,defender,weapon,result,onComplete=()=>{}) {
    if(!result?.disarmedPending){onComplete();return;}
    const before=result.dice.slice();
    const sharedTargets=result.sharedThreshold?(attacker.lastAoeTargets||[]):[];
    if(sharedTargets.length)E.resolveSharedDisarmAttack(state,attacker,sharedTargets,weapon,result,RND);
    else E.resolveDisarmAttack(state,attacker,defender,weapon,result,RND);
    if(sharedTargets.length)result.aoeDisplay=sharedAoeDiceDisplay(attacker,weapon,result.dice,sharedTargets);
    lastDice=result;
    const changes=(result.disarmRerolled||[]).map(index=>`${before[index]}→${result.dice[index]}`);
    addLog(`${attacker.name}: Disarm ${changes.length?`ทอย Hit ใหม่ ${changes.join(", ")}`:"ไม่มีผล Hit ให้ทอยใหม่"} และปิด Critical Effect ของการโจมตีนี้`);
    renderAll();
    if(changes.length)showDiceRoll(result,"DISARM",onComplete,{sharedThreshold:!!result.sharedThreshold,aoeDisplay:result.aoeDisplay,manualClose:!isAiTeam(attacker.team),aiRoll:isAiTeam(attacker.team)});
    else onComplete();
  }

  function handleAction(action) {
    if(attackTargetingBusy)return;
    const unit=activeUnit(); if (!unit || mode) return;
    if(movementDraft){
      if(action===movementDraft.movementType){openMovementDraft(unit);return;}
      commitMovementDraft(()=>handleAction(action));return;
    }
    if(action==="fusion-charges"){gdPlaceCharges(unit);return;}
    if(action==="drop-objective"){clearAdvanceUndo(unit);if(E.dropObjective(state,unit))state.activation.droppedObjective=true;menuOpen=true;renderAll();return;}
    if(action==="pickup-objective"){clearAdvanceUndo(unit);E.pickupObjective(state,unit);menuOpen=true;renderAll();return;}
    if (action==="advance") {
      if (unit.statuses.slow) {
        unit.statuses.slow=false; state.activation.advanced=true; payTimeline(unit,D.rules.advance.timeline);
        addLog(`${unit.name} ใช้ Advance เพื่อลบ Slow และไม่เคลื่อนที่ (TL 0)`); renderAll(); return;
      }
      if(!isAiTeam(unit.team)){beginAdjustableAdvance(unit);return;}
      startMove(D.rules.advance.distance+unit.upgrades.speed+(unit.movementBonus||0),D.rules.advance.timeline,"Advance",moved=>afterUnitMove(unit,"advance",null,moved));
    } else if (action==="dash") {
      if(!isAiTeam(unit.team)){
        if(["chars-zaku","red-comet-zaku"].includes((unit?.originalId||unit?.id)))beginAdjustableCharDash(unit,D.rules.dash.timeline,"Dash",null,{primaryAction:true});
        else beginAdjustableDash(unit);
        return;
      }
      startMove(D.rules.dash.distance+dashBonus(unit),D.rules.dash.timeline,"Dash",moved=>afterUnitMove(unit,"dash",null,moved),{primaryAction:true});
    } else if (action==="energize") {
      clearAdvanceUndo(unit);
      state.activation.actionUsed=true; payTimeline(unit,2); unit.energy+=1;
      addLog(`${unit.name} Energize: Energy +1`); renderAll();
    } else if (action==="rescue") rescueGarrison(unit,1,true);
    else if (action==="ability") useUnitAbility(unit,1);
    else if (action==="ability2") useUnitAbility(unit,2);
  }

  function startMove(allowance, cost, label, afterMove, options={}) {
    const unit=activeUnit();
    return startMoveFor(unit,allowance,cost,label,afterMove,options);
  }

  function beginAdjustableAdvance(unit) {
    const allowance=D.rules.advance.distance+(unit.upgrades.speed||0)+(unit.movementBonus||0);
    return beginAdjustableMovement(unit,allowance,D.rules.advance.timeline,"Advance","advance",false);
  }

  function beginAdjustableDash(unit) {
    const allowance=D.rules.dash.distance+dashBonus(unit);
    return beginAdjustableMovement(unit,allowance,D.rules.dash.timeline,"Dash","dash",true);
  }

  function beginAdjustableCharDash(unit,cost,label,onComplete=null,options={}) {
    return beginAdjustableMovement(unit,D.rules.dash.distance+1,cost,label,"dash",!!options.primaryAction,{charDash:true,afterEffects:onComplete,onCommit:options.onCommit||null,onCancel:options.onCancel||onComplete||null});
  }

  function resolveBlockedDeployment(unit) {
    if(!unit||!onBase(unit))return false;
    unit.zone="reserve";unit.q=null;unit.r=null;
    unit.energy+=1;
    payTimeline(unit,2);
    state.resolvedThisTick.add(unit.id);
    state.lastActivatedTeam=unit.team;
    state.activeUnitId=null;
    state.justDeployedUnitId=null;
    mode=null;movementDraft=null;menuOpen=false;menuView="main";
    aiBusy=false;
    addLog(`${unit.name} ไม่มีช่อง Deploy ที่ถูกกติกา: Energize +1, Timeline +2 และกลับ Reserve`);
    renderAll();scheduleStartActivation();
    return true;
  }

  function beginAdjustableMovement(unit,allowance,cost,label,movementType,primaryAction,draftOptions={}) {
    if(!unit||unit.zone==="reserve")return false;
    if(movementDraft?.unitId===unit.id&&movementDraft.movementType===movementType)return openMovementDraft(unit);
    const engaged=E.engagedTargets(state,unit);
    const hasHover=E.hasHover(unit);
    const waterPenalty=!hasHover&&E.terrainAt(state,unit.q,unit.r)==="water"?1:0;
    const reachable=E.reachable(state,unit,allowance);
    const wasDeploying=onBase(unit);
    if(!reachable.size){
      if(wasDeploying){resolveBlockedDeployment(unit);return false;}
      menuOpen=true;menuView="main";
      addLog(`${label}: ไม่มีช่องปลายทางที่ถูกกติกา`);renderAll();return false;
    }
    movementDraft={
      unitId:unit.id,
      origin:{q:unit.q,r:unit.r,zone:unit.zone},
      targets:new Set(reachable.keys()),
      allowance,
      effectiveAllowance:Math.max(0,allowance-(engaged.length?1:0)-waterPenalty),
      engaged:engaged.length>0, waterPenalty:waterPenalty>0,
      placed:false,
      activationBefore:{advanced:!!state.activation.advanced,actionUsed:!!state.activation.actionUsed,timelineSpent:state.activation.timelineSpent||0},
      cost,label,movementType,primaryAction,...draftOptions
    };
    return openMovementDraft(unit);
  }

  function openMovementDraft(unit) {
    const draft=movementDraft;
    if(!draft||draft.unitId!==unit?.id)return false;
    // Adjustable movement targets are always calculated from the original hex.
    // If the unit was already previewed elsewhere, restore it to the origin while
    // selecting again so the highlighted range cannot look like extra movement.
    if(draft.placed){
      unit.q=draft.origin.q; unit.r=draft.origin.r; unit.zone=draft.origin.zone;
      draft.placed=false;draft.path=null;unit.lastMovePath=null;
      if(draft.primaryAction)state.activation.actionUsed=!!draft.activationBefore?.actionUsed;
      if(draft.movementType==="advance")state.activation.advanced=!!draft.activationBefore?.advanced;
    }
    // Rebuild the legal area from the saved origin every time the preview is reopened.
    // This prevents a previewed position from ever becoming a new movement origin
    // (most noticeable on Barbatos when several movement-capable actions are available).
    const refreshedTargets=E.reachable(state,unit,draft.allowance);
    if(!refreshedTargets.size){cancelMovementDraft();return false;}
    draft.targets=new Set(refreshedTargets.keys());
    mode={
      type:"move",unitId:unit.id,targets:new Set(draft.targets),cost:0,label:draft.label,afterMove:null,
      primaryAction:draft.primaryAction,allowStay:false,adjustableMovement:true,returnMenu:"main",
      origin:{q:draft.origin.q,r:draft.origin.r},allowance:draft.allowance,reachOptions:{},onCancel:()=>cancelMovementDraft(),
      hint:`${draft.label}: เลือกตำแหน่งใหม่ภายในพื้นที่เดิม (งบ ${draft.effectiveAllowance}${draft.engaged||draft.waterPenalty?` จาก ${draft.allowance}${draft.engaged?" · ENGAGED -1":""}${draft.waterPenalty?" · WATER -1":""}`:""}) — ยืนยันเมื่อเลือก Action อื่น`
    };
    menuOpen=true;renderAll();return true;
  }

  function cancelMovementDraft() {
    const draft=movementDraft;
    if(!draft)return false;
    const unit=state.units.find(candidate=>candidate.id===draft.unitId);
    movementDraft=null;
    if(unit)unit.lastMovePath=null;
    if(!unit){if(draft.onCancel)draft.onCancel();return false;}
    unit.q=draft.origin.q;unit.r=draft.origin.r;unit.zone=draft.origin.zone;
    if(draft.movementType==="dash"&&draft.primaryAction)state.activation.actionUsed=!!draft.activationBefore?.actionUsed;
    if(draft.movementType==="advance")state.activation.advanced=!!draft.activationBefore?.advanced;
    mode=null;menuOpen=true;menuView="main";
    addLog(`${unit.name} ยกเลิก ${draft.label} และกลับตำแหน่งเดิม`);
    renderAll();
    if(draft.onCancel)draft.onCancel();
    return true;
  }

  function commitMovementDraft(onComplete=()=>{},options={}) {
    const draft=movementDraft;
    if(!draft){onComplete();return;}
    const unit=state.units.find(candidate=>candidate.id===draft.unitId);
    movementDraft=null;
    if(!unit){onComplete();return;}
    const moved=unit.q!==draft.origin.q||unit.r!==draft.origin.r;
    unit.lastMovePath=draft.path||null;
    const undoCandidate=moved?captureAdvanceUndo(unit,draft):null;
    if(!moved){
      unit.q=draft.origin.q;unit.r=draft.origin.r;unit.zone=draft.origin.zone;
      if(draft.primaryAction)state.activation.actionUsed=false;
      if(draft.movementType==="advance")state.activation.advanced=false;
      addLog(`${unit.name}: ${draft.label} ต้องจบต่างจากช่องเริ่มต้น`);renderAll();onComplete();return;
    }
    if(draft.movementType!=="advance")clearAdvanceUndo(unit);
    if(moved&&draft.movementType==="dash")E.dropObjective(state,unit,draft.origin);
    E.syncObjective(state,unit);
    if(moved)E.pickupObjective(state,unit);
    payTimeline(unit,draft.cost);
    const pickups=E.pickupAt(state,unit);
    playPickupFeedback(unit,pickups);
    // Standard Advance may be undone until the player commits another effect.
    // A Mystery Upgrade reveals hidden information, so that pickup intentionally
    // closes the undo window; known Energy pickups are safely rolled back.
    if(undoCandidate&&!pickups.some(event=>event.type==="upgrade"))advanceUndo=undoCandidate;
    else if(undoCandidate)clearAdvanceUndo(unit);
    if(draft.movementType==="dash")SFX.dash();
    if(draft.primaryAction)state.activation.actionUsed=true;
    if(draft.movementType==="advance")state.activation.advanced=true;
    state.justDeployedUnitId=null;
    if(draft.onCommit)draft.onCommit();
    addLog(`${unit.name} ยืนยัน ${draft.label} ที่ Hex ${unit.q},${unit.r}`);
    const finish=()=>{renderAll();onComplete();};
    const resolveResponses=()=>afterUnitMove(unit,draft.movementType,finish,moved,{skipCharKick:!!options.skipCharKick});
    // The active player's committed Char Kick resolves before the opponent's
    // movement Responses, but all costs and pickups must already be committed.
    if(options.beforeMovementResponses)options.beforeMovementResponses(resolveResponses);
    else resolveResponses();
    renderAll();
  }

  function startMoveFor(unit,allowance,cost,label,afterMove,options={}) {
    if(!unit||unit.zone==="reserve")return false;
    const engaged=options.ignoreEngagement?[]:E.engagedTargets(state,unit);
    const hasHover=E.hasHover(unit);
    const waterPenalty=!options.ignoreWater&&!hasHover&&E.terrainAt(state,unit.q,unit.r)==="water"?1:0;
    const effectiveAllowance=Math.max(0,allowance-(engaged.length?1:0)-waterPenalty);
    const reachable=E.reachable(state,unit,allowance,{ignoreElevation:!!options.ignoreElevation||(unit?.originalId||unit?.id)==="wing-zero-ew"||(unit?.originalId||unit?.id)==="gundam-epyon",ignoreEngagement:!!options.ignoreEngagement,ignoreWater:!!options.ignoreWater});
    if(options.destinationFilter){for(const target of [...reachable.keys()]){const [q,r]=E.fromKey(target);if(!options.destinationFilter({q,r}))reachable.delete(target);}}
    if(!reachable.size&&onBase(unit)){
      resolveBlockedDeployment(unit);return false;
    }
    // Once a Move/Dash is chosen it must end in another hex (p.14). Optional
    // Critical follow-ups opt into staying explicitly so declining them remains legal.
    const allowStay=options.allowStay??false;
    if(!reachable.size&&!allowStay){addLog(`${label}: ไม่มีช่องปลายทางที่ถูกกติกา`);renderAll();return false;}
    mode={type:"move",unitId:unit.id,targets:new Set(reachable.keys()),cost,label,afterMove,primaryAction:!!options.primaryAction,allowStay,returnMenu:options.returnMenu||"main",onCancel:options.onCancel,origin:{q:unit.q,r:unit.r},allowance,reachOptions:{ignoreElevation:!!options.ignoreElevation||(unit?.originalId||unit?.id)==="wing-zero-ew"||(unit?.originalId||unit?.id)==="gundam-epyon",ignoreEngagement:!!options.ignoreEngagement,ignoreWater:!!options.ignoreWater},hint:`${label}: เลือกช่องสีฟ้า (งบการเคลื่อนที่ ${effectiveAllowance}${engaged.length||waterPenalty?` จาก ${allowance}${engaged.length?" · ENGAGED -1":""}${waterPenalty?" · WATER -1":""}`:""}${hasHover?"; HOVER: ไม่สนผลภูมิประเทศระหว่างเคลื่อนที่":"; การขึ้นที่สูงใช้เพิ่ม 1 ต่อระดับ"})`};
    if(options.pathTracking&&!isAiTeam(unit.team)&&reachable.size)return uniRouteMode(unit,mode);
    menuOpen=true;
    renderAll();
    return true;
  }

  function previewTwinBusterDirection(rotation) {
    const unit=modeUnit();
    if(!unit||mode?.type!=="aoe-direction")return false;
    const choice=mode.directionChoices?.find(entry=>entry.rotation===rotation);
    const callback=mode.callback;
    if(!choice||!callback)return false;
    const directionMode=mode;
    const preview=twinBusterPreview(unit,choice.rotation,mode.weapon);
    const weaponName=mode.weapon?.name||"AoE Attack";
    const canFire=!!choice.legal;
    mode={
      type:"aoe-confirm",unitId:unit.id,
      previewTargets:new Set(preview.visible.map(hex=>E.key(hex.q,hex.r))),
      targets:canFire?new Set(preview.visible.map(hex=>E.key(hex.q,hex.r))):new Set(),
      blockedTargets:new Set(preview.blocked.map(hex=>E.key(hex.q,hex.r))),
      hint:canFire
        ?`${weaponName}: แดง = ยิงถึง · เทา = ติด Line of Sight · เป้าหมาย ${choice.targets.length} จุด — คลิกช่องสีแดงเพื่อยืนยัน`
        :`${weaponName}: แดง = แนวยิง · เทา = ติด Line of Sight · ทิศนี้ไม่มีเป้าหมายที่ยิงได้ — Back เพื่อเปลี่ยนทิศ`,
      callback:canFire?()=>callback(choice.rotation):null,required:false,returnMenu:directionMode.returnMenu||"weapons",
      onCancel:()=>{mode=directionMode;menuOpen=true;}
    };
    menuOpen=true;renderAll();return true;
  }

  function handleHexClick(q,r,event=null) {
    if(event?.currentTarget?.classList?.contains("unit-node"))event.stopPropagation();
    if(attackTargetingBusy)return;
    const controllingUnit=modeUnit();
    if(controllingUnit&&isAiTeam(controllingUnit.team)&&!aiPerforming)return;
    if (!mode) {
      const clicked=state.units.find(x=>x.zone!=="reserve"&&x.q===q&&x.r===r);
      if(clicked?.id===state.activeUnitId){
        contextMenuTap(event);
      }
      else if(clicked){
        menuOpen=false;
        menuView="main";
        renderActions();
        showUnitCard(clicked);
      }
      else if(E.rwsAt(state,q,r)){menuOpen=false;renderActions();showRwsCard(E.rwsAt(state,q,r));}
      else contextMenuTap(event);
      return;
    }
    const k=E.key(q,r);
    if(mode.type==="attack"&&!mode.targets?.has(k)&&mode.losBlockedTargets?.has(k)){
      mode.losWarningKey=k;
      renderBoard();renderActions();
      return;
    }
    if (!mode.targets?.has(k)) return;
    const unit=modeUnit();
    if(mode.type==="uni-path"){uniPathClick(q,r);}
    else if (mode.type==="ex-hex") {exPickHex(q,r);
    } else if (mode.type==="move") {
      completeMove(q,r);
    } else if (mode.type==="attack") {
      SFX.unlock();
      const target=E.unitAt(state,q,r);
      const garrison=state.garrisons.find(g=>g.q===q&&g.r===r&&g.team!==unit.team)||E.rwsAt(state,q,r);
      const weapon=mode.weapon; const free=mode.free; const onDeclare=mode.onDeclare; const onComplete=mode.onComplete; mode=null;
      if (target) {if(onDeclare)onDeclare();resolveAttack(unit,target,weapon,{free,onComplete});}
      else if (garrison) {if(onDeclare)onDeclare();resolveGarrisonAttack(unit,garrison,weapon,{free,onComplete});}
    } else if (mode.type==="select-unit") {
      const target=mode.includeNonUnits?E.allEnemies(state,unit).find(t=>t.q===q&&t.r===r):E.unitAt(state,q,r); const callback=mode.callback; mode=null;
      if (target) callback(target);
      renderAll();
    } else if (mode.type==="select-garrison") {
      const target=state.garrisons.find(g=>g.q===q&&g.r===r);const callback=mode.callback;mode=null;
      if(target)callback(target);
      renderAll();
    } else if (mode.type==="select-objective") {
      const target=adjacentObjectives(unit).find(objective=>objective.q===q&&objective.r===r);const callback=mode.callback;mode=null;
      if(target)callback(target);
      renderAll();
    } else if (mode.type==="char-kick") {
      const target=E.unitAt(state,q,r);
      const garrison=[...state.garrisons,...E.deployedRws(state)].find(item=>item.q===q&&item.r===r&&item.team!==unit.team);
      const callback=mode.callback;
      if(target&&target.team!==unit.team){
        if(resolveCharKickTarget(unit,target,callback))return;
      }
      if(garrison){
        if(resolveCharKickGarrisonTarget(unit,garrison,callback))return;
      }
      mode=null;if(callback)callback();renderAll();
    } else if (mode.type==="push-direction") {
      const option=mode.pushOptions?.find(candidate=>candidate.q===q&&candidate.r===r);
      const callback=mode.callback;
      if(!option||!callback)return;
      callback(option);
    } else if(mode.type==="pull-target"){
      const callback=mode.callback;mode=null;
      callback({q,r});
    } else if(mode.type==="aoe-direction"){
      const matching=mode.directionChoices?.filter(entry=>entry.q===q&&entry.r===r)||[];
      // Ambiguous map anchors are intentionally not clickable. At map edges two
      // rotations can project onto the same in-bounds Hex; the direction buttons in
      // the command panel remain the canonical six-way selector.
      if(matching.length===1)previewTwinBusterDirection(matching[0].rotation);
    } else if(mode.type==="aoe-confirm"){
      const callback=mode.callback;mode=null;if(callback)callback();
    }
  }

  function completeMove(q,r) {
    const unit=state.units.find(candidate=>candidate.id===mode?.unitId);if(!unit||mode?.type!=="move")return;
    const adjustableMovement=!!mode.adjustableMovement;const primaryAction=mode.primaryAction;const wasDeploying=onBase(unit);const callback=mode.afterMove;const label=mode.label;const cost=mode.cost;
    const moved=unit.q!==q||unit.r!==r;
    const staying=!moved;
    // Never trust a stale highlighted target: validate the destination again against
    // the movement budget immediately before committing the move. This hard guard
    // keeps every individual Barbatos Move/Exertion (and every other unit move)
    // inside its own printed allowance even after preview/reselection UI changes.
    if(!staying&&Number.isFinite(mode.allowance)){
      const legalNow=E.reachable(state,unit,mode.allowance,mode.reachOptions||{});
      if(!legalNow.has(E.key(q,r))){
        addLog(`${unit.name}: ตำแหน่ง ${label} เกินงบการเคลื่อนที่ — กรุณาเลือกใหม่`);
        if(adjustableMovement&&movementDraft){openMovementDraft(unit);}else renderAll();
        return;
      }
    }
    if(staying&&!mode.allowStay)return;
    const trackPath=(unit.originalId||unit.id)==="delta-plus"||label==="Critical Rescue";
    const chosenPath=trackPath&&moved?(mode.selectedPath||uniChooseRoute(unit,mode,q,r)):null;
    if(trackPath&&moved&&!chosenPath){addLog("No legal path");renderAll();return;}
    unit.lastMovePath=chosenPath;
    if(adjustableMovement){
      if(movementDraft)movementDraft.path=chosenPath;
      unit.q=q;unit.r=r;unit.zone="board";
      if(movementDraft?.movementType==="advance")state.activation.advanced=true;
      if(movementDraft?.primaryAction)state.activation.actionUsed=true;
      if(movementDraft)movementDraft.placed=true;
      mode=null;menuOpen=true;menuView="main";
      addLog(`${unit.name} วางตำแหน่ง ${label} ที่ Hex ${q},${r} — ยังไม่คิด Timeline จนกว่าจะยืนยัน`);
      if(movementDraft?.charDash&&offerCharKickDraft(unit)){renderAll();return;}
      renderAll();return;
    }
    if(label!=="Advance")clearAdvanceUndo(unit);
    if(moved&&/dash/i.test(label))E.dropObjective(state,unit);
    payTimeline(unit,cost);unit.q=q;unit.r=r;unit.zone="board";E.syncObjective(state,unit);if(moved)E.pickupObjective(state,unit);const pickups=moved?E.pickupAt(state,unit):[];playPickupFeedback(unit,pickups);
    if(/dash/i.test(label)) SFX.dash();
    if(primaryAction)state.activation.actionUsed=true;
    if(label==="Advance")state.activation.advanced=true;
    if(wasDeploying)state.justDeployedUnitId=null;
    mode=null;cmdRecord({t:"move",unit:unit.id,to:[q,r],label});addLog(`${unit.name} ใช้ ${label} ที่ Hex ${q},${r}`);if(callback)callback(moved);renderAll();
    // Keep the camera attached to the active AI after every committed movement.
    // The turn-start focus alone is not enough for long Advance/Dash/Command moves,
    // because the unit can otherwise leave the current board viewport.
    if(isAiTeam(unit.team)&&unit.zone==="board")focusCameraOnUnit(unit);
  }

  function adjacentCharKickTargets(unit) {
    const units=E.livingEnemies(state,unit).filter(target=>E.distance(unit,target)===1);
    const garrisons=state.garrisons.filter(target=>target.team!==unit.team&&E.distance(unit,target)===1);
    const rws=E.deployedRws(state).filter(target=>target.team!==unit.team&&E.distance(unit,target)===1);
    return {units,garrisons,rws,all:[...units,...garrisons,...rws]};
  }

  function offerCharKickDraft(unit) {
    const draft=movementDraft;
    if(!draft?.charDash||draft.unitId!==unit.id||uniCombatBlocked(unit.team))return false;
    const targets=adjacentCharKickTargets(unit);
    if(!targets.all.length)return false;
    addLog(`Char Kick: เลือกศัตรูที่ติดกัน ทำ Damage 1 หรือข้าม Char Kick / Back เพื่อเปลี่ยนจุด Dash`);
    mode={
      type:"char-kick",unitId:unit.id,targets:new Set(targets.all.map(target=>E.key(target.q,target.r))),
      returnMenu:"main",fromDashDraft:true,
      hint:`Char Kick: เลือกทำ Damage 1 หรือไม่ใช้ Char Kick เพื่อยืนยัน ${draft.label} (TL${draft.cost})`,
      onCancel:()=>backCharKickDraft(unit)
    };
    menuOpen=true;menuView="main";
    return true;
  }

  // Back rewinds only the uncommitted destination, not the Dash or its trigger.
  function backCharKickDraft(unit){
    if(!unit||!movementDraft?.charDash||movementDraft.unitId!==unit.id)return false;
    return openMovementDraft(unit);
  }

  // Response is optional. Confirm the chosen Dash without damage, then resolve
  // opponent movement Responses and the original paid/free Dash continuation.
  function skipCharKick(unit) {
    if(!unit||mode?.type!=="char-kick"||mode.unitId!==unit.id)return false;
    const current=mode;
    const draft=current.fromDashDraft&&movementDraft?.charDash&&movementDraft.unitId===unit.id?movementDraft:null;
    if(current.fromDashDraft&&!draft)return false;
    mode=null;
    addLog(`Char Kick: ${unit.name} ไม่ใช้ Char Kick`);
    if(draft){
      menuOpen=false;
      commitMovementDraft(()=>{
        if(draft.afterEffects)draft.afterEffects();
        else {menuOpen=true;menuView="main";}
        renderAll();
      },{skipCharKick:true});
    }else {
      menuOpen=true;menuView="main";
      current.callback?.();
      renderAll();
    }
    return true;
  }

  function resolveCharKickTarget(unit,target,continuation=null) {
    if(!unit||!target||target.team===unit.team||target.zone!=="board"||E.distance(unit,target)!==1)return false;
    const draft=movementDraft?.charDash&&movementDraft.unitId===unit.id?movementDraft:null;
    const dealKick=done=>{
      if(target.zone!=="board"){done();return;}
      damageUnitResolved(unit,target,1,"Char Kick","direct",()=>done());
    };
    const finishKick=()=>{
      const afterEffects=draft?.afterEffects||continuation;
      if(afterEffects)afterEffects();
      else {menuOpen=true;menuView="main";}
      renderAll();
    };
    mode=null;
    if(draft){
      addLog(`${unit.name} ยืนยัน ${draft.label}${draft.cost===0?" ฟรี":""} ด้วย Char Kick — Timeline +${draft.cost}`);
      commitMovementDraft(finishKick,{skipCharKick:true,beforeMovementResponses:next=>dealKick(next)});
    }else dealKick(finishKick);
    return true;
  }

  function resolveCharKickGarrisonTarget(unit,garrison,continuation=null) {
    if(!unit||!garrison||garrison.team===unit.team||E.distance(unit,garrison)!==1)return false;
    const isRws=garrison.entityType==="rws";
    if(isRws?!E.deployedRws(state).includes(garrison):!state.garrisons.includes(garrison))return false;
    const draft=movementDraft?.charDash&&movementDraft.unitId===unit.id?movementDraft:null;
    const dealKick=()=>{
      if(isRws?!E.deployedRws(state).includes(garrison):!state.garrisons.includes(garrison))return;
      const info=damageGarrison(unit,garrison,1,"Char Kick");
      playDamageFeedback({to:{q:info.q,r:info.r},garrison:true,destroyed:info.destroyed});
    };
    const finishKick=()=>{
      const afterEffects=draft?.afterEffects||continuation;
      if(afterEffects)afterEffects();
      else {menuOpen=true;menuView="main";}
      renderAll();
    };
    mode=null;
    if(draft){
      addLog(`${unit.name} ยืนยัน ${draft.label}${draft.cost===0?" ฟรี":""} ด้วย Char Kick — Timeline +${draft.cost}`);
      commitMovementDraft(finishKick,{skipCharKick:true,beforeMovementResponses:next=>{dealKick();next();}});
    }else {dealKick();finishKick();}
    return true;
  }

  function adjacentShujiKickTargets(unit) {
    return E.livingEnemies(state,unit).filter(target=>E.distance(unit,target)===1);
  }

  function offerShujiKick(unit,afterEffects=null,movementOccurred=true) {
    const continueDash=()=>resolveMovementResponses(unit,"dash",afterEffects,movementOccurred);
    if(!unit||(unit?.originalId||unit?.id)!=="red-gundam"||!movementOccurred){continueDash();return false;}
    const targets=adjacentShujiKickTargets(unit);
    if(!targets.length){continueDash();return false;}
    const resolveTarget=target=>{
      addLog(`Shuji Kick: ${target.name} ถูก Push up to 1`);
      beginPushDirection(unit,target,1,continueDash,"Shuji Kick");
    };
    if(isAiTeam(unit.team)){
      const target=targets.slice().sort((a,b)=>(b.vp||0)-(a.vp||0)||(a.hp||0)-(b.hp||0))[0];
      aiDecide(unit.team,"Shuji Kick",targets,target,t=>t?resolveTarget(t):continueDash(),{skip:true});
      return true;
    }
    mode={
      type:"select-unit",unitId:unit.id,targets:new Set(targets.map(target=>E.key(target.q,target.r))),
      hint:"Shuji Kick: เลือก Unit ศัตรูที่อยู่ติดกันเพื่อ Push up to 1 หรือยกเลิก Response",
      callback:resolveTarget,onCancel:continueDash,returnMenu:"main"
    };
    menuOpen=true;menuView="main";renderAll();return true;
  }

  function resolveMovementResponses(unit, movementType, afterEffects=null, movementOccurred=true) {
    const continueMovement=()=>{if(afterEffects)afterEffects();};
    if(!unit||!movementOccurred||unit.zone!=="board"){continueMovement();return;}
    const enforcer=state.units.find(x=>(x.originalId||x.id)==="zaku-enforcer"&&x.team!==unit.team&&x.zone==="board");
    if (enforcer&&!uniCombatBlocked(enforcer.team)&&unit.team!==enforcer.team&&E.distance(unit,enforcer)===1&&inHand(enforcer.team,"iron-grip")&&!isUsed("iron-grip",enforcer.team)&&!state.activation.tacticUsed[enforcer.team]) {
      // A Response window reveals new tactical information; do not allow rewinding
      // the triggering Advance after that information has been exposed.
      clearAdvanceUndo(unit);
      openResponse([getTactic("iron-grip",enforcer.team)], card=>{
        useResponse(card);closeModal();
        damageUnitResolved(enforcer,unit,3,"Iron Grip","direct",({defeated})=>{
          renderAll();
          if(defeated&&finishDefeatedActiveActivation(unit,"Iron Grip"))return;
          continueMovement();
        });
      },continueMovement,{inspectUnits:[enforcer,unit],movementType});
      return;
    }
    dxMovementResponses(unit,()=>paProtectiveShot(unit,continueMovement));
  }

  function afterUnitMove(unit, movementType, afterEffects=null, movementOccurred=true, options={}) {
    if(movementOccurred&&unit.weapons)unit.movedSerial=state.activationSerial;
    if(movementOccurred&&unit.zone==="board"&&!unit.entityType){E.syncObjective(state,unit);if(["reposition","swap"].includes(movementType)){E.pickupObjective(state,unit);playPickupFeedback(unit,E.pickupAt(state,unit));}}
    // p38: Upgrades and Energy are collected only at the end of a movement action; Push/Pull are not actions.
    if((unit?.originalId||unit?.id)==="red-gundam"&&movementType==="dash"&&!options.skipShujiKick&&!uniCombatBlocked(unit.team)){
      if(offerShujiKick(unit,afterEffects,movementOccurred))return;
      return;
    }
    if (movementOccurred && !options.skipCharKick && ["chars-zaku","red-comet-zaku"].includes((unit?.originalId||unit?.id)) && movementType==="dash"&&!uniCombatBlocked(unit.team)) {
      const targets=adjacentCharKickTargets(unit);
      if (targets.all.length) {
        addLog(`Char Kick พร้อมใช้งานหลัง Dash — เลือก Unit, Garrison หรือ RWS ศัตรูที่ติดกันเพื่อสร้าง Damage 1`);
        mode={type:"char-kick",unitId:unit.id,targets:new Set(targets.all.map(target=>E.key(target.q,target.r))),returnMenu:"main",hint:"Char Kick: เลือก Unit, Garrison หรือ RWS ศัตรูที่ติดกันเพื่อสร้าง Damage 1",callback:()=>resolveMovementResponses(unit,movementType,afterEffects,movementOccurred),onCancel:()=>resolveMovementResponses(unit,movementType,afterEffects,movementOccurred)};
        menuOpen=true;
        return;
      }
    }
    if((unit.originalId||unit.id)==="delta-plus"&&movementOccurred&&unit.zone==="board"){
      const path=unit.lastMovePath||[{q:unit.q,r:unit.r},{q:unit.q,r:unit.r}];unit.lastMovePath=null;
      const slash=next=>uniBlitz(unit,path,next);
      if(activeUnit()?.team===unit.team){slash(()=>resolveMovementResponses(unit,movementType,afterEffects,movementOccurred));}
      else resolveMovementResponses(unit,movementType,()=>slash(()=>afterEffects?.()),movementOccurred);
      return;
    }
    resolveMovementResponses(unit,movementType,afterEffects,movementOccurred);
  }

  function consumeCriticalOverdrive(unit,weapon) {
    if(!unit?.nextAttackCriticalOverdrive)return weapon;
    unit.nextAttackCriticalOverdrive=false;
    addLog(`KIRA KIRA!: ${unit.name} ได้ Damage +1 ต่อ Critical ทุกลูกในการโจมตีนี้`);
    return {...weapon,criticalOverdrivePerCrit:1};
  }

  // Preview only: keep illegal LOS targets separate from the engine's legal target set.
  function attackLosBlockedTargets(unit,weapon,legalTargets) {
    const blocked=new Map();
    if(weapon.ignoreLos)return blocked;
    const legal=new Set(legalTargets.map(t=>E.key(t.q,t.r)));
    const enemies=[...E.livingEnemies(state,unit),...state.garrisons.filter(t=>t.team!==unit.team),...E.deployedRws(state).filter(t=>t.team!==unit.team)];
    for(const target of enemies){
      const key=E.key(target.q,target.r);
      if(legal.has(key)||E.distance(unit,target)>weapon.range)continue;
      const details=E.lineOfSightDetails(state,unit,target);
      if(!details.clear)blocked.set(key,details);
    }
    return blocked;
  }

  function attackLosWarningMarker(cx,cy) {
    return `<g class="attack-los-warning-marker" transform="translate(${cx} ${Math.max(12,cy-30)})" role="img" aria-label="LOS BLOCKED"><title>Line of Sight blocked — cannot attack</title><rect x="-43" y="-11" width="86" height="21" rx="5"/><path d="M-36 0 Q-30 -7 -24 0 Q-30 7 -36 0 M-36 -7 L-24 7"/><text x="5" y="0">LOS BLOCKED</text></g>`;
  }

  function beginAttackFor(unit,weapon,options={}) {
    if(!unit||unit.zone!=="board")return false;
    if(unit.dxNextAttack?.ignoreLos&&!weapon.ignoreLos)weapon={...weapon,ignoreLos:true};
    if(usesSpecialAoeLine(weapon))return beginTwinBusterAttack(unit,weapon,options);
    const engaged=E.engagedTargets(state,unit);
    const targets=E.legalWeaponTargets(state,unit,weapon);
    const human=!isAiTeam(unit.team);
    const losBlockedTargets=human?attackLosBlockedTargets(unit,weapon,targets):new Map();
    // Optional human attacks may inspect LOS even if all targets are blocked.
    // Required follow-up attacks and AI retain the existing no-target exit.
    if (!targets.length && !(human&&!options.required&&losBlockedTargets.size)) {
      addLog(weapon.ignoreLos
        ?`${weapon.name}: ไม่มีเป้าหมายศัตรูภายใน Range ${weapon.range} — อาวุธนี้ไม่ตรวจ Line of Sight`
        :`${weapon.name}: ไม่มีเป้าหมายที่อยู่ใน Range และ Line of Sight`);
      renderAll();return false;
    }
    const normalHint=weapon.ignoreLos
      ?`${weapon.name}: IGNORE LINE OF SIGHT — เลือก Unit หรือ Garrison ศัตรูภายใน Range ${weapon.range}`
      :weapon.effect==="splash"
      ? `${weapon.name}: เลือกเป้าหมายหลัก — หลัง Combat Damage ศัตรูทุกตัวที่ติดกับเป้าหมายจะรับ Damage 0 (Critical = 1)`
      : `${weapon.name}: เลือกยูนิตหรือ Garrison สีแดง`;
    mode={type:"attack",unitId:unit.id,weapon,free:!!options.free,onDeclare:options.onDeclare,onComplete:options.onComplete,required:!!options.required,attackAgainPrompt:!!options.attackAgainPrompt,targets:new Set(targets.map(t=>E.key(t.q,t.r))),losBlockedTargets,losWarningKey:null,returnMenu:"weapons",hint:engaged.length?`${weapon.name}: ENGAGED — ต้องเลือก Unit หรือ Garrison ที่กำลัง Engage ยูนิตนี้เป็นเป้าหมาย`:normalHint};
    menuOpen=true;
    renderAll();
    return true;
  }

  function beginAttack(weapon, options={}) {
    return beginAttackFor(activeUnit(),weapon,options);
  }

  function twinBusterRawPattern(unit,rotation=0,weapon=null) {
    return E.aoeRawPattern(unit,rotation,weapon);
  }
  function twinBusterPattern(unit,rotation=0,weapon=null) {
    return twinBusterRawPattern(unit,rotation,weapon).filter(hex=>E.inBounds(hex.q,hex.r));
  }

  function twinBusterDirectionAnchor(unit,rotation,weapon=null) {
    const raw=twinBusterRawPattern(unit,rotation,weapon);
    // Keep the six rotations stable even at the edge of the map.  Using E.neighbors()
    // here used to delete out-of-bounds directions first, shifting the remaining
    // rotation indexes and making the visible AoE disagree with the chosen direction.
    const adjacent=raw[0];
    if(adjacent&&E.inBounds(adjacent.q,adjacent.r))return adjacent;
    return raw.find(hex=>E.inBounds(hex.q,hex.r))||null;
  }

  function twinBusterPreview(attacker,rotation,weapon=null) {
    const visible=[],blocked=[];
    twinBusterPattern(attacker,rotation,weapon).forEach(hex=>{
      (E.hasTwinBusterLine(state,attacker,hex,weapon)?visible:blocked).push(hex);
    });
    return {visible,blocked};
  }

  function twinBusterTargets(attacker,rotation,weapon=null) {
    const visibleCells=new Set(twinBusterPreview(attacker,rotation,weapon).visible.map(hex=>E.key(hex.q,hex.r)));
    return [
      ...state.units.filter(target=>target.zone==="board"&&target.team!==attacker.team&&visibleCells.has(E.key(target.q,target.r))),
      ...state.garrisons.filter(target=>target.team!==attacker.team&&visibleCells.has(E.key(target.q,target.r))),
      ...E.deployedRws(state).filter(target=>target.team!==attacker.team&&visibleCells.has(E.key(target.q,target.r)))
    ];
  }

  function beginTwinBusterAttack(attacker,weapon,options={}) {
    const engaged=E.engagedTargets(state,attacker);
    const engagedIds=new Set(engaged.map(target=>target.id));
    const choices=Array.from({length:6},(_,rotation)=>{
      const anchor=twinBusterDirectionAnchor(attacker,rotation,weapon);
      if(!anchor)return null;
      const targets=twinBusterTargets(attacker,rotation,weapon);
      const legal=!!targets.length&&(!engaged.length||targets.some(target=>engagedIds.has(target.id)));
      return {q:anchor.q,r:anchor.r,rotation,targets,legal};
    }).filter(Boolean);
    const legalChoices=choices.filter(choice=>choice.legal);
    const fire=rotation=>resolveTwinBusterAttack(attacker,weapon,rotation,options);
    if(isAiTeam(attacker.team)){
      if(!legalChoices.length)return false;
      const preferred=legalChoices.find(choice=>choice.rotation===options.rotation);
      const best=preferred||legalChoices.slice().sort((a,b)=>b.targets.reduce((sum,target)=>sum+(target.vp||D.rules.garrison?.defeatVp||2),0)-a.targets.reduce((sum,target)=>sum+(target.vp||D.rules.garrison?.defeatVp||2),0))[0];
      aiDecide(attacker.team,`${weapon.name} direction`,legalChoices.map(choice=>({...choice,id:`r${choice.rotation}`})),{id:`r${best.rotation}`},choice=>fire(choice.rotation));return true;
    }
    // Human players can inspect all six fixed directions even when every current
    // target is blocked. This makes the red/gray Twin Buster footprint an aiming
    // aid instead of hiding the weapon entirely when LOS is unavailable.
    if(!choices.length){renderAll();return false;}
    const hint=legalChoices.length
      ?`${weapon.name}: เลือกทิศทางจาก Hex สีแดงรอบยูนิต`
      :engaged.length
        ?`${weapon.name}: ยังไม่มีแนวที่โจมตีเป้าหมาย Engaged ได้ — เลือกทิศเพื่อดูแนวยิง/สิ่งกีดขวาง`
        :`${weapon.name}: ยังไม่มีเป้าหมายที่ยิงถึง — เลือกทิศเพื่อดูแนวยิงและสิ่งกีดขวาง LOS`;
    const anchorCounts=choices.reduce((counts,choice)=>{const key=E.key(choice.q,choice.r);counts.set(key,(counts.get(key)||0)+1);return counts;},new Map());
    const uniqueAnchors=choices.filter(choice=>anchorCounts.get(E.key(choice.q,choice.r))===1);
    mode={type:"aoe-direction",unitId:attacker.id,weapon,required:!!options.required,returnMenu:"weapons",directionChoices:choices,targets:new Set(uniqueAnchors.map(choice=>E.key(choice.q,choice.r))),hint:`${hint} · หรือเลือกแนวยิง 1–6 จากเมนู`,callback:fire};
    menuOpen=true;renderAll();return true;
  }

  function resolveTwinBusterAttack(attacker,weapon,rotation,options={}) {
    weapon={...weapon};
    const targets=options.fixedTargets?options.fixedTargets.slice():twinBusterTargets(attacker,rotation,weapon);
    if(!targets.length){addLog(`${weapon.name}: ทิศทางนี้ไม่มีเป้าหมายที่โจมตีได้`);beginTwinBusterAttack(attacker,weapon,options);return;}
    weapon=dxConsumeNextAttack(attacker,consumeCriticalOverdrive(attacker,weapon));
    weapon.aoeTargets=targets;
    options=uniScopedOptions(attacker,targets,options);
    clearAdvanceUndo(attacker);
    if(options.onDeclare)options.onDeclare();
    if(!options.free){state.activation.actionUsed=true;payTimeline(attacker,Math.max(0,weapon.timeline-attacker.nextAttackDiscount));}
    attacker.nextAttackDiscount=0;
    let first=targets[0];
    let surrogate=first.weapons?first:{...first,upgrades:{shield:0,speed:0,strength:0},statuses:{slow:false,fracture:false,disarm:false}};
    offerBeforeAttackRollTactics(attacker,targets,weapon,canContinue=>{
      if(!canContinue||attacker.zone!=="board"){
        addLog(`${weapon.name}: การโจมตีพื้นที่จบก่อน Attack Roll`);renderAll();
        if(options.onComplete)options.onComplete();
        return;
      }
      first=targets[0];surrogate=first.weapons?first:{...first,upgrades:{shield:0,speed:0,strength:0},statuses:{slow:false,fracture:false,disarm:false}};
      const priorAoeExploit=attacker.aoeExploitWeakness;
      attacker.aoeExploitWeakness=(attacker?.originalId||attacker?.id)==="gundam-epyon"&&weapon.aoe==="warEdge"&&targets.some(target=>target.weapons&&Object.values(target.statuses||{}).some(Boolean));
      const master=E.rollAttack(state,attacker,surrogate,weapon,RND);
      master.sharedThreshold=true;
      attacker.aoeExploitWeakness=priorAoeExploit;
      attacker.lastAoeTargets=targets;
      master.aoeDisplay=sharedAoeDiceDisplay(attacker,weapon,master.dice,targets);
      lastDice=master;
      addLog(`${attacker.name} ใช้ ${weapon.name} ใส่เป้าหมาย ${targets.length} จุดด้วย Attack Roll ชุดเดียว`);
      renderAll();
      showDiceRoll(master,weapon.name.toUpperCase(),()=>exPermet(attacker,surrogate,weapon,master,()=>uniReacquisition(attacker,surrogate,weapon,master,()=>resolveDisarmReroll(attacker,surrogate,weapon,master,()=>paInspiringPresence(attacker,surrogate,weapon,master,()=>dxAfterRoll(attacker,targets,weapon,master,()=>{
        offerStrikethrough(attacker,targets,weapon,master,()=>{
          const results=targets.map(target=>{
            const targetSurrogate=target.weapons?target:{...target,upgrades:{shield:0,speed:0,strength:0},statuses:{slow:false,fracture:false,disarm:false}};
            const result=E.attackResultFromDice(state,attacker,targetSurrogate,weapon,master.dice,{criticalEffectsDisabled:!!master.criticalEffectsDisabled});
            return {target,result,reduction:0};
          });
          const tacticReductions={...(weapon.neutralizeReductionByTarget||{})};
          offerQuickBlock(attacker,results,tacticReductions,()=>{
            results.forEach(entry=>{entry.reduction=tacticReductions[entry.target.id]||0;});
            const applyAll=()=>{
              const survivingDefenders=[];let damagedEnemies=0;
              const queue=[...results];
              // Snapshot Blocking BIT for the entire shared attack. Resolve destroyed RWS
              // before owners return their RWS to supply, so simultaneous kills score both.
              queue.forEach(entry=>{entry.bitReduction=E.blockingBitReduction(state,attacker,entry.target);});
              const penaltyOrder=E.reserveDefeatOrder(state,queue.map(entry=>entry.target));
              queue.sort((a,b)=>Number(b.target.entityType==="rws")-Number(a.target.entityType==="rws"));
              const finishAll=()=>paAfterCombat(attacker,targets,weapon,master,damagedEnemies,()=>{
                renderAll();
                const attackerResponses=availablePostCombat(attacker,"attacker");
                const defenderResponses=survivingDefenders.length?availablePostCombat(survivingDefenders[0],"defender"):[];
                openPostCombatResponses([
                  {cards:attackerResponses,role:"attacker",responders:[attacker]},
                  {cards:defenderResponses,role:"defender",responders:survivingDefenders}
                ],attacker,survivingDefenders[0]||surrogate,0,()=>{
                  attacker.lastAoeTargets=null;
                  renderAll();
                  offerOmegaPsycommuMove(attacker,master,()=>offerHackingSystem(attacker,()=>{finishDefeatedActiveActivation(attacker,"Sacrificial Overload");options.onComplete?.();}));
                });
              });
              const applyNext=()=>{
                const entry=queue.shift();
                if(!entry){finishAll();return;}
                const {target,result,reduction}=entry;
                if(!target.weapons){
                  const impact=damageGarrison(attacker,target,reducedAttackDamage(attacker,target,Math.max(0,result.damage-(reduction||0)),entry.bitReduction||0),weapon.name);
                  if(impact.damage>0)damagedEnemies++;
                  if(result.damage>0)playDamageFeedback({to:{q:impact.q,r:impact.r},garrison:true,destroyed:impact.destroyed});
                  applyNext();return;
                }
                if(criticalEffectsActive(result)&&weapon.critical==="fracture"&&weapon.criticalTiming!=="afterCombatDamage")applyDebuff(target,"fracture");
                if(criticalEffectsActive(result)&&weapon.critical==="disarm")applyDebuff(target,"disarm");
                const amount=reducedAttackDamage(attacker,target,Math.max(0,result.damage-(reduction||0)),entry.bitReduction||0);
                const impact={q:target.q,r:target.r};
                const applied=E.applyDamage(target,amount,{sourceType:"attack"});
                if(applied.blocked)addLog(`Shield ป้องกัน Damage ${applied.blocked} (${target.name})`);
                if(applied.taken>0)damagedEnemies++;
                addLog(`${weapon.name}: ${target.name} รับ Damage ${applied.taken}${applied.fractured?" (Fracture +3)":""}`);
                resolveUnitDefeatWithTactics(target,attacker.team,defeated=>{
                  if(!defeated&&target.zone==="board")survivingDefenders.push(target);
                  if(result.damage>0)playDamageFeedback({to:impact,targetUnitId:target.id,destroyed:defeated});
                  applyNext();
                },attacker,penaltyOrder);
              };
              applyNext();
            };
            applyAll();
          },weapon);
        });
      }))))),{sharedThreshold:true,aoeDisplay:master.aoeDisplay,manualClose:!isAiTeam(attacker.team),aiRoll:isAiTeam(attacker.team)});
    });
  }

  function resolveGarrisonAttack(attacker,garrison,weapon,options={}) {
    if(weapon.effect==="alsoAdjacentEnemies"&&!options.attackCommitted&&!options.fixedTargets)return resolveAttack(attacker,garrison,weapon,options);
    options=uniScopedOptions(attacker,[garrison],options);
    // Garrison attacks use the same Before/After Attack Roll Tactic windows as Unit attacks.
    if(!options.attackCommitted)weapon={...weapon};
    if(!options.attackCommitted)weapon=dxConsumeNextAttack(attacker,consumeCriticalOverdrive(attacker,weapon));
    const committedOptions=options.attackCommitted?options:{...options,attackCommitted:true};
    if(!options.attackCommitted){
      clearAdvanceUndo(attacker);
      if(!options.free){state.activation.actionUsed=true;payTimeline(attacker,Math.max(0,weapon.timeline-attacker.nextAttackDiscount));}
      attacker.nextAttackDiscount=0;attacker.lastShotBonus=false;
      if(weapon.id==="tail-blade")attacker.attackedWithTailBlade=true;
    }
    const garrisonPresent=()=>garrison.entityType==="rws"?garrison.zone==="board":state.garrisons.some(item=>item.id===garrison.id);
    if(weapon.preAttack==="pull1"&&!committedOptions.pullResolved){
      return beginPullToward(attacker,garrison,()=>resolveGarrisonAttack(attacker,garrison,weapon,{...committedOptions,pullResolved:true}),weapon.name);
    }
    if(state?.status!=="playing"||attacker.zone!=="board"||!garrisonPresent()){
      if(committedOptions.onComplete)committedOptions.onComplete();
      return false;
    }
    const from={q:attacker.q,r:attacker.r};
    const to={q:garrison.q,r:garrison.r};
    playAttackTargetingFx({from,to,team:attacker.team,garrison:true,onComplete:()=>{
      if(state?.status!=="playing"||attacker.zone!=="board"||!garrisonPresent()){
        if(committedOptions.onComplete)committedOptions.onComplete();
        return;
      }
      const declaredDefenders=[garrison];
      offerBeforeAttackRollTactics(attacker,declaredDefenders,weapon,canContinue=>{
        const replacement=declaredDefenders[0];
        if(canContinue&&replacement?.weapons&&replacement!==garrison){
          resolveAttack(attacker,replacement,weapon,{...committedOptions,beforeRollResolved:true,pullResolved:true});return;
        }
        if(!canContinue||attacker.zone!=="board"||!garrisonPresent()){
          addLog(`${weapon.name}: การโจมตี Garrison จบก่อน Attack Roll`);renderAll();
          if(committedOptions.onComplete)committedOptions.onComplete();
          return;
        }
        const surrogate={...garrison,upgrades:{shield:0,speed:0,strength:0},statuses:{slow:false,fracture:false,disarm:false}};
        const result=E.rollAttack(state,attacker,surrogate,weapon,RND);
        lastDice=result;
        renderAll();
        showAttackDiceRoll(result,weapon,weapon.name,()=>{
          offerAnotherTimeline(attacker,surrogate,weapon,result,()=>{
            offerNewtypeReroll(attacker,surrogate,weapon,result,()=>{
              offerWeaponAfterRollEffect(attacker,surrogate,weapon,()=>{
                resolveDisarmReroll(attacker,surrogate,weapon,result,()=>dxAfterRoll(attacker,[garrison],weapon,result,()=>{
                  const reductions={};
                  offerAfterAttackRollTactics(attacker,garrison,weapon,result,reductions,()=>{
                    const dealDamageAndFinish=()=>{
                      if(!garrisonPresent()){
                        renderAll();
                        resolveAfterCombatCritical(attacker,garrison,weapon,result,()=>offerOmegaPsycommuMove(attacker,result,()=>offerHackingSystem(attacker,()=>{if(committedOptions.onComplete)committedOptions.onComplete();})));
                        return;
                      }
                      const splashPlan=weapon.effect==="splash"?planSplashDamage(attacker,garrison,weapon,result,reductions):null;
                      const impact=damageGarrison(attacker,garrison,reducedAttackDamage(attacker,garrison,Math.max(0,result.damage-(reductions[garrison.id]||0))),`${attacker.name} ใช้ ${weapon.name}`);
                      resolveSplashDamage(attacker,garrison,weapon,result,reductions,()=>{
                        renderAll();
                        if(result.damage>0)playResolvedAttackFeedback({attacker,weapon,result,from,to:{q:impact.q,r:impact.r},garrison:true,destroyed:impact.destroyed});
                        resolveAfterCombatCritical(attacker,garrison,weapon,result,()=>{
                          const attackerResponses=availablePostCombat(attacker,"attacker");
                          openPostCombatResponses([
                            {cards:attackerResponses,role:"attacker",responders:[attacker]}
                          ],attacker,garrison,0,()=>offerOmegaPsycommuMove(attacker,result,()=>offerHackingSystem(attacker,()=>{finishDefeatedActiveActivation(attacker,"Sacrificial Overload");if(committedOptions.onComplete)committedOptions.onComplete();})));
                        });
                      },splashPlan);
                    };
                    if(criticalEffectsActive(result)&&weapon.criticalTiming!=="afterCombatDamage")applyCritical(attacker,garrison,weapon,result,dealDamageAndFinish);
                    else dealDamageAndFinish();
                  });
                }));
              });
            });
          });
        });
      });
    }});
    return true;
  }

  function damageGarrison(source,garrison,amount,label) {
    const q=garrison.q,r=garrison.r;
    if(garrison.entityType==="rws"){
      if(garrison.zone!=="board")return {damage:0,destroyed:false,q,r};
      const damage=Math.max(0,amount);garrison.hp=Math.max(0,garrison.hp-damage);
      const destroyed=E.defeatRws(state,garrison);addLog(`${label}: ${garrison.name} รับ Damage ${damage}${destroyed?" · RWS Return (+2 VP)":""}`);return {damage,destroyed,q,r};
    }
    const damage=Math.max(0,amount);
    garrison.hp=Math.max(0,garrison.hp-damage);
    addLog(`${label}: ${garrison.team===source.team?"Garrison ฝ่ายเดียวกัน":"Garrison ศัตรู"} รับ Damage ${damage}`);
    const destroyed=garrison.hp===0;
    if(destroyed){
      const vp=D.rules.garrison?.defeatVp ?? D.rules.rescue.vp;
      state.garrisons=state.garrisons.filter(g=>g.id!==garrison.id);
      // A defeated Garrison always awards its VP to the opposing player, including
      // collision damage caused during the owner's own Push.
      const scoringTeam=garrison.team==="fed"?"zeon":"fed";
      state.vp[scoringTeam]+=vp;
      if(!state.destroyedGarrisons)state.destroyedGarrisons={fed:0,zeon:0};
      state.destroyedGarrisons[scoringTeam]=(state.destroyedGarrisons[scoringTeam]||0)+1;
      addLog(`Garrison ถูกทำลาย — ${teamMeta(scoringTeam).short} +${vp} VP`);
      if((source?.originalId||source?.id)==="mechazawa"&&garrison.team!==source.team)queueHackingSystem(source.team);
    }
    return {damage,destroyed,q,r};
  }

  function damageUnit(source,target,amount,label,sourceType="direct") {
    const to={q:target.q,r:target.r};
    const applied=E.applyDamage(target,amount,{sourceType});
    if(applied.blocked)addLog(`${label}: Shield ของ ${target.name} ป้องกัน Damage ${applied.blocked}`);
    addLog(`${label}: ${target.name} รับ Damage ${applied.taken}${applied.fractured?" (Fracture +3)":""}`);
    const scoringTeam=source?.team&&source.team!==target.team?source.team:(target.team==="fed"?"zeon":"fed");
    const defeated=E.defeatUnit(state,target,scoringTeam);
    if(applied.taken>0)playDamageFeedback({to,targetUnitId:target.id,destroyed:defeated});
    return {...applied,defeated,to};
  }


  function applyUnitDamagePending(source,target,amount,label,sourceType="direct") {
    const to={q:target.q,r:target.r};
    const dxBonus=dxJudgement(source,target,sourceType)+dxCollisionBonus(source,sourceType);
    if(dxBonus){amount+=dxBonus;addLog(`${label}: Damage +${dxBonus} (${dxCollisionBonus(source,sourceType)?"Veteran Swing":"Judgement of Zeon"})`);}
    const applied=E.applyDamage(target,amount,{sourceType});
    if(applied.blocked)addLog(`${label}: Shield ของ ${target.name} ป้องกัน Damage ${applied.blocked}`);
    addLog(`${label}: ${target.name} รับ Damage ${applied.taken}${applied.fractured?" (Fracture +3)":""}`);
    const scoringTeam=source?.team&&source.team!==target.team?source.team:(target.team==="fed"?"zeon":"fed");
    return {source,target,label,sourceType,to,scoringTeam,...applied};
  }

  function resolvePendingUnitDamage(pending,onComplete=()=>{}) {
    if(!pending?.target){onComplete({...pending,defeated:false});return;}
    const {target,to,scoringTeam}=pending;
    resolveUnitDefeatWithTactics(target,scoringTeam,defeated=>{
      if(pending.taken>0)playDamageFeedback({to,targetUnitId:target.id,destroyed:defeated});
      renderAll();paSayla(()=>dxColonySuppression(pending,defeated,()=>onComplete({...pending,defeated,to})));
    },null,pending.penaltyOrder);
  }

  function damageUnitResolved(source,target,amount,label,sourceType="direct",onComplete=()=>{},penaltyOrder=null) {
    const pending=applyUnitDamagePending(source,target,amount,label,sourceType);pending.penaltyOrder=penaltyOrder;
    resolvePendingUnitDamage(pending,onComplete);
    return {...pending,pendingDefeat:target.hp<=0};
  }

  function damageUnitsResolved(entries,onComplete=()=>{}) {
    const pending=new Map();
    for(const {source,target,amount,label,sourceType="direct"} of entries||[]){
      if(!target||target.zone!=="board")continue;
      const hit=applyUnitDamagePending(source,target,amount,label,sourceType),prev=pending.get(target.id);
      if(prev){prev.taken+=hit.taken;prev.blocked+=hit.blocked;}else pending.set(target.id,hit);
    }
    const queue=[...pending.values()],order=E.reserveDefeatOrder(state,queue.filter(hit=>hit.target.hp<=0).map(hit=>hit.target));
    queue.forEach(hit=>hit.penaltyOrder=order);
    const next=()=>{const hit=queue.shift();if(!hit){onComplete();return;}resolvePendingUnitDamage(hit,next);};next();
  }

  function reducedAttackDamage(attacker,defender,amount,bitReduction=E.blockingBitReduction(state,attacker,defender)){
    const prevented=Math.min(Math.max(0,amount),bitReduction);
    if(prevented>0)addLog(`Blocking BIT · ${defender.name||"Garrison"}: Damage -${prevented}`);
    return Math.max(0,amount-prevented);
  }

  function destroyUpgradeToken(target,type,label) {
    if(!type||!target?.upgrades||target.upgrades[type]<=0)return false;
    target.upgrades[type]-=1;
    if(type==="shield")target.inactiveShields=Math.min(target.inactiveShields||0,target.upgrades.shield);
    addLog(`${label}: ${target.name} สูญเสีย ${type.toUpperCase()} Upgrade 1`);
    return true;
  }

  function offerWeaponAfterRollEffect(attacker,defender,weapon,onComplete=()=>{}) {
    exPermet(attacker,defender,weapon,lastDice,()=>{uniReacquisition(attacker,defender,weapon,lastDice,()=>offerWeaponAfterRollEffectCore(attacker,defender,weapon,onComplete));});
  }
  function offerWeaponAfterRollEffectCore(attacker,defender,weapon,onComplete=()=>{}) {
    if(weapon.effect==="disableAllShields"&&attacker.rwsType==="corax"){
      if(defender.upgrades?.shield>0){defender.inactiveShields=defender.upgrades.shield;addLog(`${weapon.name}: Deactivate all Shield Upgrades`);renderAll();}onComplete();return;
    }
    if(weapon.effect==="moveToward1"){
      const started=startMoveFor(attacker,1,0,"Shackle Claw",moved=>afterUnitMove(attacker,"weapon",onComplete,moved),{ignoreElevation:true,ignoreWater:true,allowStay:true,destinationFilter:h=>E.distance(h,defender)<E.distance(attacker,defender)});
      if(!started)onComplete();else {mode.required=true;renderAll();if(isAiTeam(attacker.team))scheduleAiResolveMode();}return;
    }
    if(weapon.critical==="extraDice2"&&!lastDice?.disarmedPending&&criticalEffectsActive(lastDice)&&!lastDice.extraDiceResolved){
      const previousDiceCount=lastDice.dice.length;
      lastDice.extraDiceResolved=true;
      E.addAttackDice(state,attacker,defender,weapon,lastDice,2,RND);
      addLog(`${weapon.name} Critical: ทอยลูกเต๋าเพิ่ม 2 ลูก`);
      renderAll();appendDiceRoll(lastDice,previousDiceCount,`${weapon.name.toUpperCase()} · EXTRA DICE`,onComplete,{manualClose:!isAiTeam(attacker.team),aiRoll:isAiTeam(attacker.team)});return;
    }
    if(weapon.effect==="shieldBreak"){
      if(defender.upgrades?.shield>0)destroyUpgradeToken(defender,"shield",weapon.name);
      onComplete();return;
    }
    if(weapon.effect!=="destroyUpgrade"){onComplete();return;}
    const choices=["shield","speed","strength"].filter(type=>defender.upgrades?.[type]>0);
    if(!choices.length){addLog(`${weapon.name}: เป้าหมายไม่มี Upgrade Token ให้ทำลาย`);onComplete();return;}
    if(choices.length===1){destroyUpgradeToken(defender,choices[0],weapon.name);renderAll();onComplete();return;}
    if(isAiTeam(attacker.team)){
      aiUpgradeChoice(attacker.team,weapon.name,defender,choices,type=>{destroyUpgradeToken(defender,type,weapon.name);renderAll();onComplete();});return;
    }
    const modal=ensureModal();modal.dataset.owner=attacker.team;
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">${weapon.name.toUpperCase()} // AFTER ATTACK ROLL</span><h2>เลือก Upgrade Token ที่จะทำลาย</h2><p>${defender.name} มี Upgrade หลายชนิด — Heat Hawk ทำลายได้ 1 ชิ้น</p><div class="modal-actions">${choices.map(type=>`<button class="primary-btn" data-weapon-upgrade="${type}">${type.toUpperCase()} · ${defender.upgrades[type]}</button>`).join("")}</div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelectorAll("[data-weapon-upgrade]").forEach(button=>button.addEventListener("click",()=>{
      destroyUpgradeToken(defender,button.dataset.weaponUpgrade,weapon.name);closeModal();renderAll();onComplete();
    }));
  }

  function beginPullToward(attacker,defender,onComplete=()=>{},label="Tail Blade") {
    const isGarrison=()=>state.garrisons.some(garrison=>garrison.id===defender.id);
    const isUnit=()=>defender.zone==="board";
    const targetPresent=()=>isUnit()||isGarrison();
    const targetName=()=>defender.name||`${teamMeta(defender.team).short} Garrison`;
    const options=E.pullDirectionOptions(state,attacker,defender);
    const finish=()=>{mode=null;menuOpen=false;renderAll();onComplete();};
    if(!options.length){addLog(`${label}: ไม่มี Hex ที่ใกล้ผู้ดึงขึ้น — Pull 0 และโจมตีต่อ`);finish();return true;}
    const collide=step=>{
      const targetPos={q:defender.q,r:defender.r};
      const movingWasGarrison=isGarrison();
      if(isUnit()&&E.dropObjective(state,defender)&&state.activeUnitId===defender.id)state.activation.droppedObjective=true;
      const movingName=targetName();
      const pulledPending=movingWasGarrison
        ? null
        : applyUnitDamagePending(attacker,defender,2,"Pull Collision","collision");
      const pulledGarrison=movingWasGarrison
        ? {garrison:true,...damageGarrison(attacker,defender,2,"Pull Collision")}
        : null;
      const collidedPending=step.unit
        ? applyUnitDamagePending(attacker,step.unit,2,"Pull Collision","collision")
        : null;
      const collidedGarrison=step.garrison
        ? damageGarrison(attacker,step.garrison,2,"Pull Collision")
        : null;
      const finishCollision=()=>{
        const pulledAmount=pulledPending?.taken??pulledGarrison?.damage??0;
        if(step.unit){
          addLog(`${label}: ${movingName} ชน ${step.unit.name} — ${movingName} รับ Damage ${pulledAmount}, ${step.unit.name} รับ Damage ${collidedPending?.taken??0}`);
        }else if(step.garrison){
          addLog(`${label}: ${movingName} ชน Garrison — ${movingName} รับ Damage ${pulledAmount}, Garrison รับ Damage ${collidedGarrison?.damage??0}`);
          if(collidedGarrison)playDamageFeedback({to:{q:collidedGarrison.q,r:collidedGarrison.r},garrison:true,destroyed:collidedGarrison.destroyed});
        }else if(step.base){
          addLog(`${label}: ${movingName} ชน Base ฝ่าย ${teamMeta(step.base.team).short} — รับ Damage ${pulledAmount}`);
        }else{
          addLog(`${label}: ${movingName} ชนพื้นที่สูง — รับ Damage ${pulledAmount}`);
        }
        if(movingWasGarrison)playDamageFeedback({to:targetPos,garrison:true,destroyed:!state.garrisons.some(garrison=>garrison.id===defender.id)});
        finish();
      };
      const penaltyOrder=E.reserveDefeatOrder(state,[pulledPending,collidedPending].filter(hit=>hit?.target.hp<=0).map(hit=>hit.target));
      if(pulledPending)pulledPending.penaltyOrder=penaltyOrder;if(collidedPending)collidedPending.penaltyOrder=penaltyOrder;
      const resolveCollided=()=>{
        if(collidedPending)resolvePendingUnitDamage(collidedPending,finishCollision);
        else finishCollision();
      };
      if(pulledPending)resolvePendingUnitDamage(pulledPending,resolveCollided);
      else resolveCollided();
    };
    const choose=hex=>{
      const option=options.find(candidate=>candidate.q===hex.q&&candidate.r===hex.r);
      if(!option){finish();return;}
      const step=E.forcedPushStep(state,defender,option.direction);
      if(step.type==="collision"){collide(step);return;}
      // Board edge and other blocked steps simply stop forced movement with no Damage.
      if(step.type!=="move"){finish();return;}
      if(isUnit()&&E.dropObjective(state,defender)&&state.activeUnitId===defender.id)state.activation.droppedObjective=true;
      defender.lastMovePath=[{q:defender.q,r:defender.r},{q:step.q,r:step.r}];defender.q=step.q;defender.r=step.r;
      addLog(`${label}: ดึง ${targetName()} เข้ามา 1 ช่อง`);
      mode=null;menuOpen=false;renderAll();
      if(isUnit()&&defender.entityType!=="rws")afterUnitMove(defender,"pull",onComplete,true);else onComplete();
    };
    if(isAiTeam(attacker.team)){
      const choice=A.choosePullDirection?.(state,attacker,defender,options,E)||null,stop={id:"0",name:"Pull 0"};
      aiDecide(attacker.team,`${label} pull`,[...options.map(o=>({...o,id:E.key(o.q,o.r)})),stop],!choice||choice.score<=0?stop:{id:E.key(choice.q,choice.r)},o=>{
        if(o===stop){addLog(`AI · ${attacker.name} เลือก Pull 0`);finish();}else choose(o);
      });return true;
    }
    mode={type:"pull-target",unitId:attacker.id,targets:new Set(options.map(hex=>E.key(hex.q,hex.r))),hint:`${label}: เลือก Hex ที่ใกล้ผู้ดึงขึ้น 1 ช่อง หรือ Pull 0 · Collision เกิดเฉพาะพื้นที่สูง/Unit/Garrison/Base`,callback:choose,required:true,canStop:true,stopCallback:()=>{addLog(`${label}: เลือก Pull 0 — เป้าหมายไม่เคลื่อนที่`);finish();}};
    menuOpen=true;renderAll();return true;
  }

  function resolveAttack(attacker,defender,weapon,options={}) {
    // PA01 Guncannon Beam Rifle: "This attack also targets each enemy adjacent to the target." One shared roll (p26-27).
    if(weapon.effect==="alsoAdjacentEnemies"&&!options.attackCommitted){
      const extra=E.allEnemies(state,attacker).filter(enemy=>enemy!==defender&&E.distance(enemy,defender)===1);
      return resolveTwinBusterAttack(attacker,weapon,0,{...options,fixedTargets:[defender,...extra]});
    }
    options=uniScopedOptions(attacker,[defender],options);
    // Clone the printed weapon for this declared attack so temporary Tactic modifiers
    // never leak into later attacks from the Unit card.
    if(!options.attackCommitted)weapon={...weapon};
    if(!options.attackCommitted)weapon=dxConsumeNextAttack(attacker,consumeCriticalOverdrive(attacker,weapon));
    const committedOptions=options.attackCommitted?options:{...options,attackCommitted:true};
    if(!options.attackCommitted){
      clearAdvanceUndo(attacker);
      if(!options.free){
        state.activation.actionUsed=true;
        payTimeline(attacker,Math.max(0,weapon.timeline-attacker.nextAttackDiscount));
      }
      attacker.nextAttackDiscount=0;
      if(weapon.id==="tail-blade")attacker.attackedWithTailBlade=true;
    }
    if(weapon.preAttack==="pull1"&&!committedOptions.pullResolved){
      return beginPullToward(attacker,defender,()=>resolveAttack(attacker,defender,weapon,{...committedOptions,pullResolved:true}),weapon.name);
    }
    if(state?.status!=="playing"||attacker.zone!=="board"||defender.zone!=="board"){
      if(attacker.zone==="reserve"&&finishDefeatedActiveActivation(attacker,`${weapon.name} Pull Collision`))return false;
      if(committedOptions.onComplete)committedOptions.onComplete();
      return false;
    }
    const from={q:attacker.q,r:attacker.r};
    const to={q:defender.q,r:defender.r};
    playAttackTargetingFx({from,to,team:attacker.team,onComplete:()=>{
      if(state?.status!=="playing"||attacker.zone!=="board"||defender.zone!=="board"){
        if(committedOptions.onComplete)committedOptions.onComplete();
        return;
      }
      const declaredDefenders=[defender];
      const beforeRoll=callback=>committedOptions.beforeRollResolved?callback(true):offerBeforeAttackRollTactics(attacker,declaredDefenders,weapon,callback);
      beforeRoll(canContinue=>{
        defender=declaredDefenders[0];
        if(!canContinue||state?.status!=="playing"||attacker.zone!=="board"||defender.zone!=="board"){
          addLog(`${weapon.name}: การโจมตีจบก่อน Attack Roll`);renderAll();
          if(committedOptions.onComplete)committedOptions.onComplete();
          return;
        }
        const result=E.rollAttack(state,attacker,defender,weapon,RND);
        lastDice=result;
        pendingAttack={attacker,defender,weapon,result,reductions:{...(weapon.neutralizeReductionByTarget||{})},continuation:options.onComplete||null};
        addLog(`${attacker.name} ใช้ ${weapon.name}: ${result.hits} Hit · ${result.criticals} Critical`);
        renderAll();
        showAttackDiceRoll(result,weapon,weapon.name,()=>offerAnotherTimeline(attacker,defender,weapon,result,()=>offerNewtypeReroll(attacker,defender,weapon,result,()=>offerWeaponAfterRollEffect(attacker,defender,weapon,()=>resolveDisarmReroll(attacker,defender,weapon,result,()=>offerCheckmateUpgrade(attacker,defender,()=>paTossAway(attacker,defender,()=>paInspiringPresence(attacker,defender,weapon,result,()=>{
          dxAfterRoll(attacker,[defender],weapon,result,()=>offerAfterAttackRollTactics(attacker,defender,weapon,result,pendingAttack.reductions,finishAttack));
        }))))))));
      });
    }});
  }

  function offerCheckmateUpgrade(attacker,defender,onComplete=()=>{}) {
    if(!attacker?.destroyUpgradeAfterAttack||defender?.zone!=="board"){onComplete();return;}
    const choices=["shield","speed","strength"].filter(type=>defender.upgrades?.[type]>0);
    if(!choices.length){addLog("Checkmate: เป้าหมายไม่มี Upgrade ให้ทำลาย");onComplete();return;}
    const apply=type=>{destroyUpgradeToken(defender,type,"Checkmate");closeModal();renderAll();onComplete();};
    if(choices.length===1){apply(choices[0]);return;}
    if(isAiTeam(attacker.team)){
      aiUpgradeChoice(attacker.team,"Checkmate",defender,choices,apply);return;
    }
    const modal=ensureModal();modal.dataset.owner=attacker.team;
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">CHECKMATE // AFTER ATTACK ROLL</span><h2>เลือก Upgrade ที่จะทำลาย</h2><p>${defender.name} — Checkmate ทำลาย Upgrade 1 ชิ้นบนเป้าหมาย</p><div class="modal-actions">${choices.map(type=>`<button class="primary-btn" data-checkmate-upgrade="${type}">${type.toUpperCase()} · ${defender.upgrades[type]}</button>`).join("")}</div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelectorAll("[data-checkmate-upgrade]").forEach(button=>button.addEventListener("click",()=>apply(button.dataset.checkmateUpgrade)));
  }

  function finishAttack() {
    closeModal();
    if (!pendingAttack) return;
    const {attacker,defender,weapon,result,reductions={},continuation=null}=pendingAttack;
    const from={q:attacker.q,r:attacker.r};
    const to={q:defender.q,r:defender.r};
    const dealDamageAndFinish=()=>{
      let applied={incoming:0,blocked:0,taken:0,fractured:false};
      const splashPlan=defender.zone==="board"&&weapon.effect==="splash"?planSplashDamage(attacker,defender,weapon,result,reductions):null;
      const afterSplash=()=>{
        if(defender.zone==="board"&&weapon.effect==="disableAllShields"&&attacker.rwsType!=="corax"&&defender.upgrades.shield>0){
          defender.inactiveShields=defender.upgrades.shield;
          addLog(`${weapon.name}: Shield Upgrade ทั้งหมดของ ${defender.name} ถูกปิดใช้งาน`);
        }
        pendingAttack=null;
        resolveUnitDefeatWithTactics(defender,attacker.team,defeated=>{
          if (attacker.lastShotBonus) {
            if (defeated) {
              grantUpgrade(attacker,"strength",1);
              addLog(`Last Shot Counts: ${attacker.name} รับ Strength Upgrade เพิ่มอีก 1`);
            }
            attacker.lastShotBonus=false;
          }
          const continueAfterCheckmate=()=>{
            renderAll();
            if(result.damage>0)playResolvedAttackFeedback({attacker,weapon,result,from,to,targetUnitId:defender.id,destroyed:defeated});
            resolveAfterCombatCritical(attacker,defender,weapon,result,()=>{
              const defenderResponders=defeated?[]:[defender].filter(unit=>unit.zone==="board");
              const defenderResponses=defenderResponders.length?availablePostCombat(defenderResponders[0],"defender"):[];
              const attackerResponses=availablePostCombat(attacker,"attacker");
              openPostCombatResponses([
                {cards:attackerResponses,role:"attacker",responders:[attacker]},
                {cards:defenderResponses,role:"defender",responders:defenderResponders}
              ],attacker,defender,0,()=>{
                offerOmegaPsycommuMove(attacker,result,()=>offerHackingSystem(attacker,()=>{
                  finishDefeatedActiveActivation(attacker,"Combat Response");
                  if(continuation)continuation();
                }));
              });
            });
          };
          continueAfterCheckmate();
        },attacker,splashPlan?.penaltyOrder);
      };
      if(defender.zone==="board"){
        const damage=Math.max(0,result.damage-(reductions[defender.id]||0));
        applied=E.applyDamage(defender,reducedAttackDamage(attacker,defender,damage),{sourceType:"attack"});
        if (applied.blocked) addLog(`Shield ป้องกัน Damage ${applied.blocked}`);
        addLog(`${defender.name} รับ Damage ${applied.taken}${applied.fractured?" (Fracture +3)":""}`);
        resolveSplashDamage(attacker,defender,weapon,result,reductions,afterSplash,splashPlan);
      } else afterSplash();
    };
    if (criticalEffectsActive(result) && weapon.criticalTiming!=="afterCombatDamage") applyCritical(attacker,defender,weapon,result,dealDamageAndFinish);
    else dealDamageAndFinish();
  }

  function criticalEffectsActive(result) {
    return !!result && result.criticals>0 && !result.criticalEffectsDisabled;
  }

  function offerOmegaPsycommuMove(attacker,result,onComplete=()=>{}) {
    const allowance=Math.max(0,Number(attacker?.omegaPsycommuMove)||0);
    // Omega Psycommu Active keys off the presence of a Critical result, not the
    // weapon's Critical Hit Effect. A Disarmed attack can therefore still trigger it.
    if(!allowance||attacker?.zone!=="board"||!(result?.criticals>0)){onComplete();return false;}
    addLog(`Omega Psycommu Active: ${attacker.name} สามารถ Move up to ${allowance}`);
    const started=startMoveFor(attacker,allowance,0,"Omega Psycommu Active",moved=>afterUnitMove(attacker,"omega-psycommu",onComplete,moved),{allowStay:true,returnMenu:"main",onCancel:onComplete});
    if(!started){onComplete();return false;}
    if(isAiTeam(attacker.team))scheduleAiResolveMode();
    return true;
  }

  function resolveAfterCombatCritical(attacker,defender,weapon,result,onComplete=()=>{}) {
    exLockdown(attacker,defender,()=>resolveAfterCombatCriticalCore(attacker,defender,weapon,result,()=>paAfterCombat(attacker,[defender],weapon,result,0,onComplete)));
  }
  function resolveAfterCombatCriticalCore(attacker,defender,weapon,result,onComplete=()=>{}) {
    // Zaku Bazooka Effect (not a Critical): "[After Combat Damage] Make an additional Dash at [Timeline 0]."
    if(weapon.effect==="dashTimeline0"&&result&&!result.effectDashDone&&attacker.zone==="board"){
      result.effectDashDone=true;
      offerCharFreeDash(attacker,weapon.name,()=>resolveAfterCombatCriticalCore(attacker,defender,weapon,result,onComplete));return;
    }
    if(criticalEffectsActive(result)&&weapon.critical==="aerialRepeat"&&attacker.zone==="board"){
      const repeat={...attacker.weapons.find(w=>w.id===weapon.id),critical:null,criticalTiming:null,timeline:0};
      const started=beginAttackFor(attacker,repeat,{free:true,required:true,attackAgainPrompt:true,onComplete});
      if(!started)onComplete();else if(isAiTeam(attacker.team))scheduleAiResolveMode();return;
    }
    if(!criticalEffectsActive(result)||weapon.criticalTiming!=="afterCombatDamage"){onComplete();return;}
    if(weapon.critical==="gainStrength"){applyAttackerCritical(attacker,weapon,result);onComplete();return;}
    if(weapon.critical==="fracture"){
      if(defender?.zone==="board")applyDebuff(defender,"fracture");
      onComplete();return;
    }
    if(weapon.critical==="dashTimeline0"||weapon.critical==="dashRescueTimeline0"){
      offerWeaponCriticalFollowUp(attacker,weapon,result,onComplete);return;
    }
    if(weapon.critical==="move2IgnoreEngagement"){
      addLog(`${weapon.name} Critical: เคลื่อนที่ได้ 2 ช่องโดยไม่สนใจ Engagement`);
      const started=startMoveFor(attacker,2,0,`${weapon.name} Critical Move`,moved=>afterUnitMove(attacker,"critical",onComplete,moved),{allowStay:true,ignoreEngagement:true,onCancel:onComplete});
      if(started&&isAiTeam(attacker.team))scheduleAiResolveMode();
      if(!started)onComplete();
      return;
    }
    if(weapon.critical==="repeatAtTimeline0"&&!attacker.handgunRepeatUsed){
      attacker.handgunRepeatUsed=true;
      addLog("Handguns Critical: โจมตีด้วย Handguns เพิ่มอีก 1 ครั้งที่ Timeline 0");
      const started=beginAttack(attacker.weapons.find(w=>w.id===weapon.id)||weapon,{free:true,required:true,attackAgainPrompt:true,onComplete}); // new attack (p26 step 9): no carried "this attack" bonuses
      if(!started)onComplete();
      else if(isAiTeam(attacker.team))scheduleAiResolveMode();
      return;
    }
    if(weapon.critical==="fractureRepeatTimeline0"){
      // Every Progressive Knife Critical applies Fracture. Only the first Critical in
      // this Activation grants the free repeat, preventing an infinite repeat chain.
      if(defender?.zone==="board")applyDebuff(defender,"fracture");
      if(!attacker.progressiveRepeatUsed){
        attacker.progressiveRepeatUsed=true;
        addLog("Progressive Knife Critical: เป้าหมายติด Fracture และโจมตีเพิ่มอีก 1 ครั้งที่ Timeline 0");
        const started=beginAttack(attacker.weapons.find(w=>w.id===weapon.id)||weapon,{free:true,required:true,attackAgainPrompt:true,onComplete}); // new attack (p26 step 9): no carried "this attack" bonuses
        if(!started)onComplete();else if(isAiTeam(attacker.team))scheduleAiResolveMode();
        return;
      }
      addLog("Progressive Knife Critical: เป้าหมายติด Fracture (การโจมตีซ้ำไม่สร้างการโจมตีครั้งที่ 3)");
      onComplete();return;
    }
    onComplete();
  }

  function applyCritical(attacker,defender,weapon,result,onComplete=()=>{}) {
    if(!criticalEffectsActive(result)){onComplete();return;}
    if(weapon.critical==="isvaraDamage2"){
      const remote=E.ownRws(state,attacker);if(remote?.zone!=="board"){onComplete();return;}
      const queue=E.allEnemies(state,remote).filter(t=>E.distance(remote,t)===1).sort((a,b)=>Number(b.entityType==="rws")-Number(a.entityType==="rws"));
      const next=()=>{const t=queue.shift();if(!t){onComplete();return;}exDeal(attacker,t,2,"Beam Saber Critical",next);};next();return;
    }
    if(weapon.critical==="gainSpeed"){grantUpgrade(attacker,"speed",1);addLog("Beam Rifle Critical: Speed Upgrade +1");}
    for(const status of ["slow","fracture","disarm"])if(weapon.critical===status&&defender?.statuses){applyDebuff(defender,status);addLog(`${weapon.name} Critical: ${defender.name} ติด ${status[0].toUpperCase()+status.slice(1)}`);}
    if (weapon.critical==="push2") { beginPushDirection(attacker,defender,2,onComplete,"Shoulder Bash Critical"); return; }
    if (weapon.critical==="push1Slow") { applyDebuff(defender,"slow");beginPushDirection(attacker,defender,1,onComplete,`${weapon.name} Critical`);return; }
    if(weapon.critical==="gainEnergy"){attacker.energy+=1;addLog(`${weapon.name} Critical: ${attacker.name} ได้ Energy 1`);}
    if(weapon.critical==="push1"){beginPushDirection(attacker,defender,1,onComplete,`${weapon.name} Critical`);return;}
    if(weapon.critical==="destroyUpgrade"){chooseUpgradeForTactic(attacker.team,defender,`${weapon.name} Critical`,()=>onComplete());return;}
    onComplete();
  }

  function applyAttackerCritical(attacker,weapon,result) {
    if (!criticalEffectsActive(result)||weapon.critical!=="gainStrength") return;
    grantUpgrade(attacker,"strength",1);
    addLog(`Beam Saber Critical: ${attacker.name} รับ Strength Upgrade 1`);
  }

  function splashUnitTargets(attacker,target,weapon) {
    if(weapon.effect!=="splash")return [];
    return E.livingEnemies(state,attacker).filter(unit=>unit.id!==target.id&&E.distance(unit,target)===1);
  }

  function offerFederationShield(attacker,target,weapon,result,reductions,onComplete=()=>{}) {
    // The card protects the defending Unit from this attack. Cracker Grenade's
    // adjacent After Combat Damage is a separate direct-damage effect, not another
    // defending Unit for Earth Federation Shield.
    const owner=target?.team;
    if(E.responsesBlocked(attacker,[target],owner)||!target?.weapons||result.damage<=0||!factionHasTactic(owner,"federation-shield")||!inHand(owner,"federation-shield")||isUsed("federation-shield",owner)||state.activation.tacticUsed[owner]){onComplete();return;}
    const card=getTactic("federation-shield",owner);
    const totalShields=Math.max(0,target.upgrades?.shield||0);
    const inactiveShields=Math.min(totalShields,Math.max(0,target.inactiveShields||0));
    const activeShields=Math.max(0,totalShields-inactiveShields);
    openResponse([card],()=>{useResponse(card);reductions[target.id]=2;closeModal();renderAll();onComplete();},onComplete,{attacker,defenders:[target],damage:result.damage,effectiveDamage:Math.max(0,result.damage-activeShields),activeShields,hp:target.hp});
  }

  function planSplashDamage(attacker,target,weapon,result,reductions={}) {
    const amount=weapon.critical==="splashDamage1"&&criticalEffectsActive(result)?1:0;
    const adjacentUnits=splashUnitTargets(attacker,target,weapon);
    const adjacentGarrisons=state.garrisons.filter(garrison=>garrison.team!==attacker.team&&garrison.id!==target.id&&E.distance(garrison,target)===1);
    const adjacentRemote=E.deployedRws(state).filter(r=>r.team!==attacker.team&&r.id!==target.id&&E.distance(r,target)===1);
    const entries=[...adjacentRemote,...adjacentGarrisons,...adjacentUnits].map(t=>({target:t,bitReduction:E.blockingBitReduction(state,attacker,t),amount:Math.max(0,amount-(reductions[t.id]||0))}));
    return {entries,adjacentUnits,adjacentGarrisons,adjacentRemote,amount,penaltyOrder:E.reserveDefeatOrder(state,[target,...adjacentUnits])};
  }
  function resolveSplashDamage(attacker,target,weapon,result,reductions={},onComplete=()=>{},plan=null) {
    if(weapon.effect!=="splash"){onComplete({units:[],garrisons:[]});return {units:[],garrisons:[]};}
    // Snapshot prior to the primary hit: the central RWS may already have returned to supply.
    const {entries,adjacentUnits,adjacentGarrisons,adjacentRemote,amount,penaltyOrder}=plan||planSplashDamage(attacker,target,weapon,result,reductions);
    const queue=[...entries];
    const finish=()=>{
      if(entries.length)addLog(`Cracker Grenade: กระจาย Damage ${amount} ใส่ศัตรูรอบเป้าหมาย ${entries.length} จุด`);
      onComplete({units:adjacentUnits,garrisons:adjacentGarrisons,rws:adjacentRemote});
    };
    const next=()=>{
      const entry=queue.shift();if(!entry){finish();return;}
      const unit=entry.target;
      const reducedAmount=reducedAttackDamage(attacker,unit,entry.amount,entry.bitReduction);
      if(!unit.weapons){
        const info=damageGarrison(attacker,unit,reducedAmount,"Cracker Grenade AOE");
        if(reducedAmount>0)playDamageFeedback({to:{q:info.q,r:info.r},garrison:true,destroyed:info.destroyed});
        next();return;
      }
      if(unit.zone!=="board"){next();return;}
      damageUnitResolved(attacker,unit,reducedAmount,"Cracker Grenade AOE","attack",()=>next(),penaltyOrder);
    };
    next();return {units:adjacentUnits,garrisons:adjacentGarrisons,rws:adjacentRemote};
  }

  function offerCharFreeDash(attacker,label,onComplete=()=>{}) {
    addLog(`${label}: Char’s Zaku II สามารถ Dash โดยใช้ Timeline 0`);
    if(!isAiTeam(attacker.team)){
      const started=beginAdjustableCharDash(attacker,0,`${label} Dash`,onComplete,{primaryAction:false,onCancel:onComplete});
      if(!started)onComplete();
      return;
    }
    const started=startMoveFor(attacker,D.rules.dash.distance+1,0,`${label} Dash`,moved=>afterUnitMove(attacker,"dash",onComplete,moved),{allowStay:true,returnMenu:"main",onCancel:onComplete});
    if(started)scheduleAiResolveMode();
    if(!started)onComplete();
  }

  function offerWeaponCriticalFollowUp(attacker,weapon,result,onComplete=()=>{}) {
    if(!criticalEffectsActive(result)||attacker.zone!=="board"){onComplete();return;}
    if(["chars-zaku","red-comet-zaku"].includes((attacker?.originalId||attacker?.id))&&weapon.critical==="dashTimeline0"){
      offerCharFreeDash(attacker,`${weapon.name} Critical`,onComplete);return;
    }
    if((attacker?.originalId||attacker?.id)==="guncannon"&&weapon.critical==="dashRescueTimeline0"){
      addLog("240mm Critical: Guncannon สามารถ Dash โดยใช้ Timeline 0 แล้ว Rescue ใน Range 1");
      const started=startMoveFor(attacker,D.rules.dash.distance,0,"240mm Critical Dash",moved=>afterUnitMove(attacker,"dash",()=>offerGuncannonCriticalRescue(attacker,onComplete),moved),{allowStay:true,returnMenu:"main",onCancel:onComplete});
      if(started&&isAiTeam(attacker.team))scheduleAiResolveMode();
      if(!started)onComplete();
      return;
    }
    onComplete();
  }

  function offerGuncannonCriticalRescue(unit,onComplete=()=>{}) {
    if(unit.zone!=="board"||!hasOwnGarrisonInRange(unit,1)){onComplete();return;}
    if(isAiTeam(unit.team)){
      addLog("AI · 240mm Critical: ช่วยเหลือ Garrison ใน Range 1");
      rescueGarrison(unit,1,false,null,onComplete);
      if(mode?.type==="select-garrison")scheduleAiResolveMode();
      return;
    }
    const modal=ensureModal();modal.dataset.owner=unit.team;
    modal.innerHTML=`<div class="modal-card tactic-confirm-modal"><div class="tactic-confirm-layout"><img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(unit.card)||unit.card}" alt="Unit Card ${unit.name}"><div><span class="eyebrow">CRITICAL // AFTER DASH</span><h2>240mm Low-Recoil Cannon</h2><p>ช่วยเหลือ Garrison ฝ่ายเดียวกันใน Range 1 โดยใช้ Timeline 0 หรือข้ามเอฟเฟกต์นี้</p><div class="modal-actions"><button class="primary-btn" id="confirm-critical-rescue">Rescue</button><button class="action-btn" id="skip-critical-rescue">ข้าม</button></div></div></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelector("#confirm-critical-rescue").addEventListener("click",()=>{closeModal();rescueGarrison(unit,1,false,null,onComplete);});
    modal.querySelector("#skip-critical-rescue").addEventListener("click",()=>{closeModal();renderAll();onComplete();});
  }

  function beginPushDirection(source,target,steps,onComplete=()=>{},label="PUSH") {
    const targetIsGarrison=()=>state.garrisons.some(garrison=>garrison.id===target.id);
    const targetIsUnit=()=>target.zone==="board";
    const targetPresent=()=>targetIsUnit()||targetIsGarrison();
    const targetName=()=>target.name||`${teamMeta(target.team).short} Garrison`;
    if(!source||!target||!targetPresent()||target.hp<=0){onComplete();return false;}
    let remaining=Math.max(0,steps);
    let movedAny=false;
    const forcedPath=[{q:target.q,r:target.r}];
    let finished=false;
    const finish=()=>{
      if(finished)return;
      finished=true;mode=null;menuOpen=false;renderAll();
      if(movedAny&&targetIsUnit()&&target.entityType!=="rws"){target.lastMovePath=forcedPath;afterUnitMove(target,"push",onComplete,true);}
      else onComplete();
    };
    const collide=step=>{
      const targetPos={q:target.q,r:target.r};
      const movingWasGarrison=targetIsGarrison();
      if(targetIsUnit()&&E.dropObjective(state,target)&&state.activeUnitId===target.id)state.activation.droppedObjective=true;
      const movingName=targetName();
      const pushedPending=movingWasGarrison
        ? null
        : applyUnitDamagePending(source,target,2,"Push Collision","collision");
      const pushedGarrison=movingWasGarrison
        ? {garrison:true,...damageGarrison(source,target,2,"Push Collision")}
        : null;
      const collidedPending=step.unit
        ? applyUnitDamagePending(source,step.unit,2,"Push Collision","collision")
        : null;
      const collidedGarrison=step.garrison
        ? damageGarrison(source,step.garrison,2,"Push Collision")
        : null;
      const finishCollision=()=>{
        const pushedAmount=pushedPending?.taken??pushedGarrison?.damage??0;
        if(step.unit){
          addLog(`${movingName} ชน ${step.unit.name} — ${movingName} รับ Damage ${pushedAmount}, ${step.unit.name} รับ Damage ${collidedPending?.taken??0}`);
        }else if(step.garrison){
          addLog(`${movingName} ชน Garrison — ${movingName} รับ Damage ${pushedAmount}, Garrison รับ Damage ${collidedGarrison?.damage??0}`);
          if(collidedGarrison)playDamageFeedback({to:{q:collidedGarrison.q,r:collidedGarrison.r},garrison:true,destroyed:collidedGarrison.destroyed});
        }else if(step.base){
          addLog(`${movingName} ชน Base ฝ่าย ${teamMeta(step.base.team).short} — รับ Damage ${pushedAmount}`);
        }else{
          addLog(`${movingName} ชนพื้นที่สูง — รับ Damage ${pushedAmount}`);
        }
        if(movingWasGarrison)playDamageFeedback({to:targetPos,garrison:true,destroyed:!state.garrisons.some(garrison=>garrison.id===target.id)});
        finish();
      };
      const penaltyOrder=E.reserveDefeatOrder(state,[pushedPending,collidedPending].filter(hit=>hit?.target.hp<=0).map(hit=>hit.target));
      if(pushedPending)pushedPending.penaltyOrder=penaltyOrder;if(collidedPending)collidedPending.penaltyOrder=penaltyOrder;
      const resolveCollided=()=>{
        if(collidedPending)resolvePendingUnitDamage(collidedPending,finishCollision);
        else finishCollision();
      };
      if(pushedPending)resolvePendingUnitDamage(pushedPending,resolveCollided);
      else resolveCollided();
    };
    const offerStep=()=>{
      if(remaining<=0||!targetPresent()||target.hp<=0){finish();return;}
      const options=E.pushDirectionOptions(state,source,target);
      if(!options.length){addLog(`${label}: ไม่มี Hex ที่ไกลจากต้นทางเพิ่มขึ้น — หยุด Push`);finish();return;}
      const choose=option=>{
        if(!option)return finish();
        mode=null;menuOpen=false;
        const step=E.forcedPushStep(state,target,option.direction);
        if(step.type==="collision"){collide(step);return;}
        if(step.type!=="move"){finish();return;}
        if(targetIsUnit()&&E.dropObjective(state,target)&&state.activeUnitId===target.id)state.activation.droppedObjective=true;
        target.q=step.q;target.r=step.r;forcedPath.push({q:step.q,r:step.r});movedAny=true;remaining-=1;
        addLog(`${label}: ${targetName()} ถูกผลักไป Hex ${target.q},${target.r} (${remaining} ช่องคงเหลือ)`);
        renderAll();offerStep();
      };
      if(isAiTeam(source.team)){
        const choice=A.choosePushDirection?.(state,source,target,options,remaining,E)||options[0],stop={id:"0",name:"stop the Push"};
        aiDecide(source.team,`${label} push`,[...options.map(o=>({...o,id:E.key(o.q,o.r)})),stop],!choice||choice.score<=0?stop:{id:E.key(choice.q,choice.r)},o=>{
          if(o===stop){addLog(`AI · ${source.name} เลือกหยุด Push`);finish();return;}
          addLog(`AI · ${source.name} เลือก Hex ถัดไปของ Push`);choose(o);
        });return;
      }
      mode={
        type:"push-direction",unitId:source.id,pushTargetId:target.id,remaining,label,required:true,canStop:true,
        targets:new Set(options.map(option=>E.key(option.q,option.r))),pushOptions:options,
        hint:`${label}: เลือก Hex สีแดงที่ไกลจากต้นทางขึ้น หรือหยุด Push (${remaining} ช่องคงเหลือ)`,
        callback:choose,stopCallback:finish
      };
      menuOpen=true;menuView="main";renderAll();
    };
    offerStep();return true;
  }

  function availablePostCombat(unit,role) {
    if (unit.zone!=="board"||state.activation.tacticUsed[unit.team]) return [];
    const ids=role==="attacker"?["exploited-chaos","sacrificial-overload"]:["return-fire","counter-attack","shattered-formation"];
    return ids.filter(id=>factionHasTactic(unit.team,id))
      .filter(id=>id!=="sacrificial-overload"||(unit?.originalId||unit?.id)==="wing-zero-ew")
      .map(id=>getTactic(id,unit.team))
      .filter(card=>inHand(unit.team,card.id)&&!isUsed(card.id,unit.team));
  }

  function openPostCombatResponses(windows,attacker,defender,index=0,onComplete=()=>{}) {
    const next=windows.slice(index).findIndex(responseWindow=>responseWindow.cards.length);
    if(next<0){onComplete();return;}
    const actualIndex=index+next; const responseWindow=windows[actualIndex];
    const continueQueue=()=>openPostCombatResponses(windows,attacker,defender,actualIndex+1,onComplete);
    const responders=(responseWindow.responders||[responseWindow.role==="defender"?defender:attacker]).filter(unit=>unit?.zone==="board");
    if(!responders.length)return continueQueue();
    const opposingUnit=responseWindow.role==="defender"?attacker:defender;
    const canAttack=responders.some(respondingUnit=>respondingUnit.weapons.some(weapon=>E.legalWeaponTargets(state,respondingUnit,weapon).some(target=>target.id===opposingUnit.id)));
    const legalCards=responseWindow.cards.filter(card=>
      !E.responsesBlocked(attacker,attacker.lastAoeTargets||[defender],tacticOwner(card))&&
      inHand(tacticOwner(card),card.id)&&
      !isUsed(card.id,tacticOwner(card))&&
      !state.activation.tacticUsed[tacticOwner(card)]&&
      (!["return-fire","counter-attack"].includes(card.id)||canAttack)&&
      (card.id!=="shattered-formation"||opposingUnit?.zone==="board")
    );
    if(!legalCards.length)return continueQueue();
    const sacrificialTargets=[...new Map((attacker.lastAoeTargets||[defender]).filter(target=>target&&(
      target.weapons||target.entityType==="rws"?target.zone==="board":state.garrisons.some(garrison=>garrison.id===target.id)
    )).map(target=>[target.id,target])).values()];
    const sacrificialKillVp=sacrificialTargets.reduce((total,target)=>{
      const activeShields=target.weapons?Math.max(0,(target.upgrades?.shield||0)-(target.inactiveShields||0)):0;
      const remainingHp=(target.hp||0)+activeShields;
      return total+(remainingHp<=2?(target.vp||D.rules.garrison?.defeatVp||2):0);
    },0);
    openResponse(legalCards,card=>resolvePostCombat(card,attacker,defender,responseWindow.role,continueQueue,responders),continueQueue,{
      attacker,defenders:[defender,...(attacker.lastAoeTargets||[])],inspectUnits:responders,canAttack,attackerAlive:attacker.zone==="board",attackerHp:attacker.hp,attackerVp:attacker.vp||0,
      sacrificialTargets:sacrificialTargets.length,sacrificialKillVp
    });
  }

  function resolvePostCombat(card,attacker,defender,role,done=()=>{},responders=[]) {
    useResponse(card);
    if (card.id==="return-fire"||card.id==="counter-attack") {
      const returnOptions=(responders.length?responders:[defender]).flatMap(unit=>unit.weapons
        .filter(weapon=>E.legalWeaponTargets(state,unit,weapon).some(target=>target.id===attacker.id))
        .map(weapon=>({unit,weapon})));
      if (!returnOptions.length) {
        addLog("Return Fire: ไม่มีอาวุธที่โจมตีผู้โจมตีได้");closeModal();renderAll();done();return;
      }
      const fireReturnWeapon=(returningUnit,weapon)=>{
        weapon={...weapon};
        E.advanceUnitTimeline(state,returningUnit,Math.max(0,weapon.timeline-1));
        closeModal();renderAll();
        const returnTargets=[attacker];
        const returnDone=uniScopedOptions(returningUnit,returnTargets,{onComplete:done}).onComplete;
        offerBeforeAttackRollTactics(returningUnit,returnTargets,weapon,canContinue=>{
          const returnTarget=returnTargets[0];
          if(!canContinue||returningUnit.zone!=="board"||returnTarget.zone!=="board"){
            addLog(`Return Fire · ${weapon.name}: การโจมตีจบก่อน Attack Roll`);renderAll();returnDone();return;
          }
          const result=E.rollAttack(state,returningUnit,returnTarget,weapon,RND);
          result.displayOwnerTeam=returningUnit.team;
          lastDice=result;renderAll();
          showAttackDiceRoll(result,weapon,`RETURN FIRE · ${weapon.name}`,()=>offerNewtypeReroll(returningUnit,returnTarget,weapon,result,()=>offerWeaponAfterRollEffect(returningUnit,returnTarget,weapon,()=>resolveDisarmReroll(returningUnit,returnTarget,weapon,result,()=>{
            const reductions={...(weapon.neutralizeReductionByTarget||{})};
            offerAfterAttackRollTactics(returningUnit,returnTarget,weapon,result,reductions,()=>{
              const from={q:returningUnit.q,r:returningUnit.r};
              const to={q:returnTarget.q,r:returnTarget.r};
              const finishReturnFire=()=>{
                let applied={incoming:0,blocked:0,taken:0,fractured:false};
                const splashPlan=returnTarget.zone==="board"&&weapon.effect==="splash"?planSplashDamage(returningUnit,returnTarget,weapon,result,reductions):null;
                const afterSplash=()=>{
                  addLog(`Return Fire ที่ยืนยันแล้ว: ${returningUnit.name} ยิงกลับด้วย ${weapon.name} และทำ Damage ${applied.taken}${applied.fractured?" (Fracture +3)":""}`);
                  resolveUnitDefeatWithTactics(returnTarget,returningUnit.team,defeated=>{
                    renderAll();
                    if(result.damage>0)playCombatFeedback({from,to,targetUnitId:returnTarget.id,destroyed:defeated});
                    resolveAfterCombatCritical(returningUnit,returnTarget,weapon,result,()=>{
                      // Only the actual defending Unit receives defender Response windows; splash
                      // recipients are secondary targets and cannot Return Fire/Shattered Formation.
                      const returnDefenderResponders=defeated?[]:[returnTarget].filter(unit=>unit.zone==="board");
                      const returnDefenderResponses=returnDefenderResponders.length?availablePostCombat(returnDefenderResponders[0],"defender"):[];
                      const returnAttackerResponses=availablePostCombat(returningUnit,"attacker");
                      openPostCombatResponses([
                        {cards:returnAttackerResponses,role:"attacker",responders:[returningUnit]},
                        {cards:returnDefenderResponses,role:"defender",responders:returnDefenderResponders}
                      ],returningUnit,returnTarget,0,returnDone);
                    });
                  },returningUnit,splashPlan?.penaltyOrder);
                };
                if(returnTarget.zone==="board"){
                  const damage=Math.max(0,result.damage-(reductions[returnTarget.id]||0));
                  applied=E.applyDamage(returnTarget,reducedAttackDamage(returningUnit,returnTarget,damage),{sourceType:"attack"});
                  if(applied.blocked)addLog(`Return Fire: Shield ป้องกัน Damage ${applied.blocked}`);
                  resolveSplashDamage(returningUnit,returnTarget,weapon,result,reductions,afterSplash,splashPlan);
                }else afterSplash();
              };
              if(criticalEffectsActive(result)&&weapon.criticalTiming!=="afterCombatDamage")applyCritical(returningUnit,returnTarget,weapon,result,finishReturnFire);
              else finishReturnFire();
            });
          }))));
        });
      };
      if(isAiTeam(tacticOwner(card))){
        const choice=returnOptions.slice().sort((a,b)=>(b.weapon.strength-b.weapon.timeline*.35)-(a.weapon.strength-a.weapon.timeline*.35))[0];
        addLog(`AI · Return Fire เลือก ${choice.unit.name} · ${choice.weapon.name}`);renderAll();fireReturnWeapon(choice.unit,choice.weapon);return;
      }
      const modal=ensureModal();modal.dataset.owner=tacticOwner(card);
      modal.innerHTML=`<div class="modal-card"><span class="eyebrow">RETURN FIRE // CHOOSE UNIT & WEAPON</span><h2>เลือกผู้ยิงกลับ</h2><p>เลือกยูนิตที่ได้รับ Combat Damage trigger และอาวุธที่โจมตี ${attacker.name} ได้</p><div class="modal-actions">${returnOptions.map((choice,index)=>`<button class="primary-btn" data-return-option="${index}">${choice.unit.name} · ${choice.weapon.name} · TL ${Math.max(0,choice.weapon.timeline-1)}</button>`).join("")}</div></div>`;
      modal.classList.add("show");lockResolutionModal(modal);
      modal.querySelectorAll("[data-return-option]").forEach(button=>button.addEventListener("click",()=>{
        const choice=returnOptions[Number(button.dataset.returnOption)];
        fireReturnWeapon(choice.unit,choice.weapon);
      }));
      return;
    } else if (card.id==="exploited-chaos") { attacker.energy+=1;grantUpgrade(attacker,"strength",1);addLog(`${attacker.name} รับ Energy 1 และ Strength Upgrade 1`); }
    else if(card.id==="sacrificial-overload"){
      const targets=[...new Map((attacker.lastAoeTargets||[defender]).filter(Boolean).map(target=>[target.id,target])).values()];
      const unitEntries=[];
      if(attacker.zone==="board")unitEntries.push({source:attacker,target:attacker,amount:2,label:"Sacrificial Overload",sourceType:"tactic"});
      targets.forEach(target=>{
        if(target.weapons&&target.zone==="board")unitEntries.push({source:attacker,target,amount:2,label:"Sacrificial Overload",sourceType:"tactic"});
        else {
          const garrison=target.entityType==="rws"&&target.zone==="board"?target:state.garrisons.find(item=>item.id===target.id);
          if(garrison)damageGarrison(attacker,garrison,2,"Sacrificial Overload");
        }
      });
      addLog(`Sacrificial Overload: Wing Gundam Zero และเป้าหมาย ${targets.length} ตัวรับ Damage 2`);
      closeModal();renderAll();
      damageUnitsResolved(unitEntries,()=>{renderAll();done();});
      return;
    }
    else if (card.id==="shattered-formation") {
      const responseUnit=responders[0]||defender;
      if(attacker.zone!=="board"){addLog("Shattered Formation: ผู้โจมตีถูกทำลายไปแล้ว — ไม่มีเป้าหมาย");closeModal();renderAll();done();return;}
      closeModal();renderAll();
      damageUnitResolved(responseUnit,attacker,2,"Shattered Formation","tactic",()=>{renderAll();done();});
      return;
    }
    closeModal();renderAll();done();
  }

  function useUnitAbility(unit,slot=1) {
    const ability=slot===2?unit.command2:unit.command;
    const energyCost=Math.max(0,ability?.energy||0);
    if (!canUseCommandAbility(unit,ability)) {
      if(typeof attackPrepCommandExpired==="function"&&attackPrepCommandExpired(unit,ability)){addLog(`${ability.name}: ไม่มีการโจมตีเหลือใน Activation นี้ — ไม่เสีย Energy`);menuOpen=true;renderAll();}
      return;
    }
    const spend=()=>{clearAdvanceUndo(unit);unit.energy-=energyCost;markCommandAbilityUsed(ability);};
    if(ability.id==="rescue-maneuver"){rescueGarrison(unit,3,false,spend,()=>renderAll(),{requireLos:true});return;}
    if(dxCommand(ability.id)){dxUseCommand(unit,ability,spend);return;}
    if(ability.id==="material-transfer"){exChoose(unit.team,uniTargets(unit).filter(t=>t.team===unit.team),ability.name,t=>uniTransfer(unit,t,spend),()=>renderAll(),t=>t.name,t=>t.upgrades.strength);return;}
    if(unit.rwsType){
      if(ability.id==="sundering-strike"){selectEnemy(unit,1,ability.name,t=>{spend();applyDebuff(t,"fracture");renderAll();},()=>true,{ignoreLos:true});return;}
      exDirect(unit,ability,spend);return;
    }
    if ((unit?.originalId||unit?.id)==="gundam") {
      const allies=state.units.filter(x=>x.team===unit.team&&x.zone==="board"&&E.distance(unit,x)<=3&&E.hasLineOfSight(state,unit,x)&&totalUpgrades(x)<=1);
      if (!allies.length) { addLog("White Base Unity: ไม่มีพันธมิตรใน Range 3 และ Line of Sight");menuOpen=true;renderAll();return; }
      mode={type:"select-unit",unitId:unit.id,targets:new Set(allies.map(x=>E.key(x.q,x.r))),hint:"White Base Unity: เลือกพันธมิตรใน LOS ที่มี Upgrade ไม่เกิน 1 ชิ้น",callback:target=>chooseWhiteBaseUpgrade(target,spend)};
    } else if ((unit?.originalId||unit?.id)==="guncannon") {
      selectEnemy(unit,3,"Critical Shot: เลือกศัตรู",target=>{spend();applyDebuff(target,"fracture");addLog(`${target.name} ติด Fracture`);});
    } else if ((unit?.originalId||unit?.id)==="guntank") {
      spend(); if(SIM){SIM.faces=[];simDice(5,face=>face>=9);} const dice=Array.from({length:5},()=>Math.floor(RND()*10)+1); const crit=dice.filter(x=>x>=9).length; lastDice={dice,results:dice.map(x=>x>=9?"critical":"miss"),hits:0,criticals:crit,damage:crit,accuracy:0};
      renderAll();showDiceRoll(lastDice,"SATURATED FIRE",()=>{const targets=E.livingEnemies(state,unit).filter(x=>E.distance(unit,x)<=4&&E.hasLineOfSight(state,unit,x));const entries=targets.map(target=>({source:unit,target,amount:crit,label:"Saturated Fire"}));addLog(`Saturated Fire: ${crit} Critical — สร้าง Damage ${crit} แก่ศัตรู ${targets.length} ตัวใน Range 4 และ Line of Sight`);damageUnitsResolved(entries,()=>renderAll());},{manualClose:!isAiTeam(unit.team),aiRoll:isAiTeam(unit.team)});return;
    } else if ((unit?.originalId||unit?.id)==="chars-zaku") {
      beginAttack(unit.weapons[0],{free:true,onDeclare:spend});
    }
    else if((unit?.originalId||unit?.id)==="hero-gundam"){
      const started=startMoveFor(unit,2,0,"Frenzied Charge",moved=>{spend();unit.heroBeamSaberBonus=state.rescuedGarrisons?.[unit.team]||0;afterUnitMove(unit,"ability",()=>{addLog(`Frenzied Charge: Beam Saber ได้ Strength +${unit.heroBeamSaberBonus}`);renderAll();},moved);});
      if(!started){menuOpen=true;renderAll();return;}
    }
    else if((unit?.originalId||unit?.id)==="red-comet-zaku"){
      spend();unit.tempAccuracy=2;unit.destroyUpgradeAfterAttack=true;addLog("Checkmate: Accuracy +2 และทำลาย Upgrade 1 ชิ้นบนเป้าหมายหลัง Attack Roll");
    }
    else if((unit?.originalId||unit?.id)==="gundam-epyon"){
      const started=selectEnemy(unit,2,"No Escape: เลือก Unit ศัตรูภายใน Range 2 และ Line of Sight",target=>{spend();applyDebuff(target,"slow");addLog(`${target.name} ติด Slow`);renderAll();},()=>true,{required:true});
      if(!started){menuOpen=true;renderAll();return;}
    }
    else if((unit?.originalId||unit?.id)==="eva-01"){
      if(unit.upgrades.shield>0){addLog("AT Field: EVA-01 มี Shield Upgrade อยู่แล้ว");menuOpen=true;renderAll();return;}
      spend();grantUpgrade(unit,"shield",1);addLog("AT Field: EVA-01 ได้รับ Shield Upgrade 1");
    }
    else if((unit?.originalId||unit?.id)==="mazinger-z"){
      spend();unit.critFloorOverride=6;addLog("Mazin Power: ผลทอย 6–8 เป็น Critical จนจบ Activation");
    }
    else if((unit?.originalId||unit?.id)==="gquuuuuux"){
      spend();unit.tempStrength+=2;addLog("Machu Kira Kira: GQuuuuuuX ได้ Strength +2 จนจบ Activation");
    }
    else if((unit?.originalId||unit?.id)==="gfred"){
      spend();unit.tempAccuracy+=1;unit.critFloorOverride=8;addLog("Nyaan Focus: Accuracy +1 และผล 8 เป็น Critical จนจบ Activation");
    }
    else if((unit?.originalId||unit?.id)==="mechazawa"){
      const before={energy:unit.energy,commandUsed:{...commandUsageMap()}};
      const rollback=()=>{
        unit.energy=before.energy;state.activation.commandUsed={...before.commandUsed};
        addLog("Motorcycle: ยกเลิกการเคลื่อนที่ — คืน Energy และ Command");
        menuOpen=true;menuView="main";renderAll();
      };
      const started=startMoveFor(unit,2,0,"Motorcycle",moved=>{
        addLog("Motorcycle: Mechazawa เคลื่อนที่เพิ่มโดยไม่ใช้ Primary Action");
        afterUnitMove(unit,"motorcycle",()=>{menuOpen=true;menuView="main";renderAll();},moved);
      },{allowStay:false,onCancel:rollback});
      if(!started){menuOpen=true;renderAll();return;}
      spend();
    }
    else if ((unit?.originalId||unit?.id)==="zaku-line") {
      const damagedEnemies=E.livingEnemies(state,unit).filter(enemy=>enemy.hp<enemy.maxHp);
      if(!damagedEnemies.length){addLog("Zeon Zealotry: ไม่มี Unit ศัตรูที่มี Damage");menuOpen=true;renderAll();return;}
      startMove(5,0,"Zeon Zealotry",moved=>{spend();afterUnitMove(unit,"ability",null,moved);},{ignoreElevation:true,allowStay:false,destinationFilter:hex=>damagedEnemies.some(enemy=>E.distance(hex,enemy)<E.distance(unit,enemy))});
    }
    else if ((unit?.originalId||unit?.id)==="zaku-enforcer") {
      if(!adjacentObjectives(unit).length){addLog("Domination: ไม่มี Objective ในช่องเดียวกันหรือช่องติดกัน");menuOpen=true;renderAll();return;}
      selectObjective(unit,"Domination",objective=>{spend();captureObjective(unit,objective,"Domination");},()=>{menuOpen=true;renderAll();});
    }
    else if((unit?.originalId||unit?.id)==="wing-zero-ew"){
      spend();unit.tempStrength+=3;addLog("Full Power: Wing Gundam Zero ได้ Strength +3 จนจบ Activation");
    }
    else if((unit?.originalId||unit?.id)==="gundam-vidar"&&slot===2){
      const controlled=state.objectives.filter(objective=>objective.owner===unit.team).length;
      if(controlled<2){addLog("Alaya-Vijnana Type E System: ต้องควบคุม Objective อย่างน้อย 2 จุด");menuOpen=true;renderAll();return;}
      startMoveFor(unit,2,0,"Alaya-Vijnana Type E",moved=>{spend();unit.tempStrength+=1;afterUnitMove(unit,"ability",()=>{addLog("Alaya-Vijnana Type E: Strength +1 จนจบ Activation");renderAll();},moved);},{allowStay:true});
    }
    else if((unit?.originalId||unit?.id)==="gundam-vidar"){
      const adjacent=E.allEnemies(state,unit).filter(enemy=>E.distance(unit,enemy)===1);
      if(!adjacent.length){addLog("Hunter’s Edge: ไม่มีศัตรูที่อยู่ติดกัน");menuOpen=true;renderAll();return;}
      selectEnemy(unit,1,"Hunter’s Edge: เลือกศัตรูที่อยู่ติดกัน",target=>{
        spend();
        beginPushDirection(unit,target,2,()=>{
          // A collision can already have removed the target. Never award VP twice.
          if(target.entityType==="rws"||!target.weapons){
            const present=target.entityType==="rws"?target.zone==="board":state.garrisons.includes(target);
            if(present){const impact=damageGarrison(unit,target,1,"Hunter’s Edge");playDamageFeedback({to:{q:impact.q,r:impact.r},garrison:true,destroyed:impact.destroyed});}
            renderAll();return;
          }
          if(target.zone!=="board"){renderAll();return;}
          damageUnitResolved(unit,target,1,"Hunter’s Edge","direct",()=>renderAll());
        },"Hunter’s Edge");
      },enemy=>adjacent.includes(enemy),{required:true,includeNonUnits:true,ignoreLos:true});
    }
    else if((unit?.originalId||unit?.id)==="barbatos-lupus-rex"&&slot===2){
      const legalMove=E.reachable(state,unit,2);
      if(!legalMove.size){addLog("Alaya-Vijnana Exertion: ไม่มีช่องเคลื่อนที่ที่ถูกกติกา");menuOpen=true;renderAll();return;}
      const before={hp:unit.hp,inactiveShields:unit.inactiveShields||0,energy:unit.energy,commandUsed:{...commandUsageMap()}};
      const rollback=()=>{
        unit.hp=before.hp;
        unit.inactiveShields=before.inactiveShields;
        unit.energy=before.energy;
        state.activation.commandUsed={...before.commandUsed};
        menuOpen=true;menuView="main";
        addLog("Alaya-Vijnana Exertion: ยกเลิกการเคลื่อนที่ — คืน Damage/Shield และ Command");
        renderAll();
      };
      spend();
      damageUnitResolved(unit,unit,3,"Alaya-Vijnana Exertion","ability",({defeated})=>{
        if(defeated){finishDefeatedActiveActivation(unit,"Alaya-Vijnana Exertion");return;}
        const started=startMoveFor(unit,2,0,"Alaya-Vijnana Exertion",moved=>afterUnitMove(unit,"ability",null,moved),{allowStay:false,onCancel:rollback});
        if(!started)rollback();
        else if(isAiTeam(unit.team))scheduleAiResolveMode();
      });
    }
    else if((unit?.originalId||unit?.id)==="barbatos-lupus-rex"){
      if(!unit.attackedWithTailBlade){addLog("Annihilate: ต้องโจมตีด้วย Tail Blade ใน Activation นี้ก่อน");menuOpen=true;renderAll();return;}
      const rex=unit.weapons.find(weapon=>weapon.id==="rex-claws");
      const legalTargets=rex?E.legalWeaponTargets(state,unit,rex):[];
      if(!rex||!legalTargets.length){addLog("Annihilate: ไม่มีเป้าหมาย Rex Claws ที่โจมตีได้ — ไม่เสีย Energy หรือ Command");menuOpen=true;renderAll();return;}
      spend();beginAttack(rex,{free:true,required:true,attackAgainPrompt:true});
    }
    renderAll();
  }

  function selectEnemy(unit,range,hint,callback,filter=()=>true,options={}) {
    const targets=(options.includeNonUnits?E.allEnemies(state,unit):E.livingEnemies(state,unit)).filter(x=>E.distance(unit,x)<=range&&(options.ignoreLos||E.hasLineOfSight(state,unit,x))&&filter(x));
    if (!targets.length) { addLog(`${hint}: ไม่มีเป้าหมายถูกกติกา`); renderAll(); return false; }
    mode={type:"select-unit",unitId:unit.id,targets:new Set(targets.map(x=>E.key(x.q,x.r))),returnMenu:"main",hint,callback,onCancel:options.onCancel,required:!!options.required,includeNonUnits:!!options.includeNonUnits};menuOpen=true;renderAll();return true;
  }

  function chooseWhiteBaseUpgrade(target,onChoose) {
    if(isAiTeam(activeUnit()?.team)){
      aiDecide(activeUnit().team,"White Base Unity",["shield","speed","strength"],A.chooseUpgrade(target,true),type=>{onChoose();grantUpgrade(target,type,1);addLog(`AI · White Base Unity: ${target.name} ได้รับ ${type.toUpperCase()} Upgrade 1`);renderAll();});return;
    }
    const modal=ensureModal();modal.dataset.owner=activeUnit()?.team;
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">WHITE BASE UNITY</span><h2>เลือก Upgrade ให้ ${target.name}</h2><div class="modal-actions">${["shield","speed","strength"].map(type=>`<button class="primary-btn" data-white-base-upgrade="${type}">${type.toUpperCase()}</button>`).join("")}<button class="action-btn" id="cancel-white-base">ยกเลิก</button></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelectorAll("[data-white-base-upgrade]").forEach(button=>button.addEventListener("click",()=>{onChoose();grantUpgrade(target,button.dataset.whiteBaseUpgrade,1);addLog(`White Base Unity: ${target.name} ได้รับ ${button.dataset.whiteBaseUpgrade.toUpperCase()} Upgrade 1`);closeModal();renderAll();}));
    modal.querySelector("#cancel-white-base").addEventListener("click",closeModal);
  }

  function selectAlly(unit,range,hint,callback,filter=()=>true,options={}) {
    const targets=state.units.filter(target=>target.team===unit.team&&target.zone==="board"&&E.distance(unit,target)<=range&&filter(target));
    if(!targets.length){addLog(`${hint}: ไม่มีเป้าหมายถูกกติกา`);renderAll();return false;}
    mode={type:"select-unit",unitId:unit.id,targets:new Set(targets.map(target=>E.key(target.q,target.r))),returnMenu:"main",hint,callback,onCancel:options.onCancel};menuOpen=true;renderAll();return true;
  }

  function offerRescueMechanics(unit,onComplete=()=>{}) {
    const damagedAllies=state.units.filter(target=>target.team===unit.team&&target.zone==="board"&&target.hp<target.maxHp);
    if((unit?.originalId||unit?.id)!=="zaku-line"||!damagedAllies.length){onComplete();return;}
    if(isAiTeam(unit.team)){
      aiDecide(unit.team,"Rescue the Mechanics",damagedAllies,damagedAllies.sort((a,b)=>(b.maxHp-b.hp)-(a.maxHp-a.hp))[0],ally=>{
        const repaired=Math.min(2,ally.maxHp-ally.hp);ally.hp+=repaired;
        addLog(`AI · Rescue the Mechanics: ${ally.name} ซ่อมแซม Damage ${repaired}`);renderAll();onComplete();
      });return;
    }
    const modal=ensureModal();modal.dataset.owner=unit.team;
    modal.innerHTML=`<div class="modal-card tactic-confirm-modal"><div class="tactic-confirm-layout"><img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(unit.card)||unit.card}" alt="Unit Card ${unit.name}"><div><span class="eyebrow">UNIT RESPONSE // AFTER RESCUE</span><h2>Rescue the Mechanics</h2><p>${globalThis.GA_I18N?.language === "en" ? (unit.response.textEn || unit.response.text) : unit.response.text}${englishCardText(unit.response)}</p><div class="modal-actions"><button class="primary-btn" id="confirm-rescue-mechanics">ใช้ Response</button><button class="action-btn" id="skip-rescue-mechanics">ไม่ใช้ Response <span>SKIP</span></button></div></div></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelector("#confirm-rescue-mechanics").addEventListener("click",()=>{
      closeModal();
      selectAlly(unit,Infinity,"Rescue the Mechanics: เลือก Unit ฝ่ายเรา 1 ตัว",ally=>{
        const repaired=Math.min(2,ally.maxHp-ally.hp);
        ally.hp+=repaired;
        addLog(`Rescue the Mechanics: ${ally.name} ซ่อมแซม Damage ${repaired}`);
        renderAll();
        onComplete();
      },target=>target.hp<target.maxHp,{onCancel:()=>offerRescueMechanics(unit,onComplete)});
    });
    modal.querySelector("#skip-rescue-mechanics").addEventListener("click",()=>{closeModal();renderAll();onComplete();});
  }

  function hackingUnitForTeam(team){
    return state.units.find(candidate=>(candidate?.originalId||candidate?.id)==="mechazawa"&&candidate.team===team&&candidate.zone==="board")||null;
  }

  function queueHackingSystem(team){
    const mechazawa=hackingUnitForTeam(team);
    if(!mechazawa)return false;
    mechazawa.hackingPending=(mechazawa.hackingPending||0)+1;
    return true;
  }

  function offerHackingSystem(triggerUnit,onComplete=()=>{}){
    const unit=hackingUnitForTeam(triggerUnit?.team);
    const pending=Math.max(0,Number(unit?.hackingPending)||0);
    if(!unit||pending<=0){onComplete();return;}
    if(uniCombatBlocked(unit.team)){unit.hackingPending=0;onComplete();return;}
    const continuePending=()=>offerHackingSystem(triggerUnit,onComplete);
    const damaged=state.units.filter(target=>target.team===unit.team&&target.zone==="board"&&target.hp<target.maxHp);
    const consumeTrigger=()=>{unit.hackingPending=Math.max(0,(unit.hackingPending||0)-1);};
    if(!damaged.length){consumeTrigger();addLog("Hacking System: ไม่มี Unit ฝ่ายเราที่มี Damage — ข้าม Response");continuePending();return;}
    const repair=target=>{consumeTrigger();const amount=Math.min(1,target.maxHp-target.hp);target.hp+=amount;addLog(`Hacking System: ${target.name} ซ่อม Damage ${amount}`);renderAll();continuePending();};
    if(isAiTeam(unit.team)){aiDecide(unit.team,"Hacking System",damaged,damaged.sort((a,b)=>(b.maxHp-b.hp)-(a.maxHp-a.hp))[0],repair);return;}
    const modal=ensureModal();modal.dataset.owner=unit.team;
    modal.innerHTML=`<div class="modal-card tactic-confirm-modal"><div class="tactic-confirm-layout"><img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(unit.card)||unit.card}" alt="${unit.name}"><div><span class="eyebrow">RESPONSE // GARRISON EVENT</span><h2>Hacking System</h2><p>Trigger ${pending}: ซ่อม Damage 1 ให้ Unit ฝ่ายเรา 1 ตัว หรือข้าม Response นี้</p><div class="modal-actions"><button class="primary-btn" id="use-hacking">USE</button><button class="action-btn" id="skip-hacking">SKIP</button></div></div></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelector("#use-hacking").addEventListener("click",()=>{
      closeModal();
      selectAlly(unit,Infinity,`Hacking System (${pending}): เลือก Unit ฝ่ายเราเพื่อซ่อม Damage 1`,repair,target=>target.hp<target.maxHp,{onCancel:()=>offerHackingSystem(unit,onComplete)});
    });
    modal.querySelector("#skip-hacking").addEventListener("click",()=>{consumeTrigger();addLog("Hacking System: SKIP");closeModal();renderAll();continuePending();});
  }

  function offerEscapeFromSide7(unit,onComplete=()=>{}){
    if((unit?.originalId||unit?.id)!=="hero-gundam"||uniCombatBlocked(unit.team)){onComplete();return;}
    if(isAiTeam(unit.team)){unit.energy+=1;addLog("AI · Escape from Side 7: Energy +1");renderAll();onComplete();return;}
    const modal=ensureModal();modal.dataset.owner=unit.team;
    modal.innerHTML=`<div class="modal-card tactic-confirm-modal"><div class="tactic-confirm-layout"><img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(unit.card)||unit.card}" alt="${unit.name}"><div><span class="eyebrow">UNIT RESPONSE // AFTER RESCUE</span><h2>Escape from Side 7</h2><p>รับ Energy 1 หรือข้าม Response นี้</p><div class="modal-actions"><button class="primary-btn" id="use-escape">ใช้ Response</button><button class="action-btn" id="skip-escape">ข้าม</button></div></div></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);
    modal.querySelector("#use-escape").addEventListener("click",()=>{unit.energy+=1;addLog("Escape from Side 7: Energy +1");closeModal();renderAll();onComplete();});
    modal.querySelector("#skip-escape").addEventListener("click",()=>{closeModal();onComplete();});
  }

  function rescueGarrison(unit,range,useAction,onSuccess=null,onComplete=()=>{},options={}) {
    const targets=state.garrisons.filter(g=>g.team===unit.team&&(!options.only||g===options.only)&&E.distance(unit,g)<=range&&(!options.requireLos||E.hasLineOfSight(state,unit,g))).sort((a,b)=>E.distance(unit,a)-E.distance(unit,b));
    if (!targets.length) { addLog("ไม่มีกองรักษาการณ์ฝ่ายเดียวกันในระยะ Rescue");renderAll();return false; }
    const commit=target=>{
      clearAdvanceUndo(unit);
      if(useAction){state.activation.actionUsed=true;payTimeline(unit,D.rules.rescue.timeline);}
      state.garrisons=state.garrisons.filter(g=>g.id!==target.id);state.vp[unit.team]+=D.rules.rescue.vp;E.recordGarrisonRescue(state,unit);
      if((unit?.originalId||unit?.id)==="mechazawa")queueHackingSystem(unit.team);
      if(onSuccess)onSuccess();
      addLog(`${unit.name} Rescue Garrison สำเร็จ — +${D.rules.rescue.vp} VP`);
      const continueResponses=()=>{const next=()=>dxVernier(unit,()=>offerEscapeFromSide7(unit,()=>offerRescueMechanics(unit,()=>offerHackingSystem(unit,onComplete))));if((unit.originalId||unit.id)==="torohachi")uniSupply(unit,next);else next();};
      const rescueCards=["shield-recovery","logistics-relay"].filter(id=>factionHasTactic(unit.team,id)&&inHand(unit.team,id)&&!isUsed(id,unit.team)).map(id=>getTactic(id,unit.team));
      if(rescueCards.length&&!state.activation.tacticUsed[unit.team])openResponse(rescueCards,card=>{useResponse(card);if(card.id==="shield-recovery")grantUpgrade(unit,"shield",1);else grantUpgrade(unit,"speed",1);closeModal();renderAll();continueResponses();},continueResponses,{inspectUnits:[unit]});
      else continueResponses();
      renderAll();
    };
    if(targets.length===1){commit(targets[0]);return true;}
    mode={type:"select-garrison",unitId:unit.id,targets:new Set(targets.map(target=>E.key(target.q,target.r))),returnMenu:"main",hint:`Rescue: เลือก Garrison ฝ่ายเดียวกันภายใน Range ${range}`,callback:commit,onCancel:onComplete};menuOpen=true;renderAll();return true;
  }

  function handleTactic(id) {
    const unit=activeUnit();
    const owner=matchMode==="ai"?humanTeam:unit?.team;
    const card=getTactic(id,owner); if (!card||!inHand(owner,id)) return;
    const issue=tacticPlayIssue(card,unit,owner);
    showCard(card,issue||"ตรวจความสามารถแล้วกด Confirm เพื่อใช้การ์ด",!issue?()=>{
      const use=()=>card.timing==="ATTACK"?useAttackTactic(card):useCommandTactic(card);
      if(movementDraft)commitMovementDraft(use);else use();
    }:null);
  }

  function tacticPlayIssue(card,unit,owner) {
    if(isUsed(card.id,owner))return "การ์ดใบนี้ถูกใช้แล้ว";
    if(!["COMMAND","ATTACK"].includes(card.timing))return "Response ใช้ได้เฉพาะเมื่อ Trigger เกิดขึ้น";
    if(state.activation.tacticUsed[owner])return "ฝ่ายนี้ใช้ Tactic ใน Activation นี้แล้ว";
    if(attackResolutionBusy())return "รอให้การโจมตีปัจจุบัน Resolve ให้เสร็จก่อน";
    if(mode)return "ยกเลิกการเลือกเป้าหมายปัจจุบันก่อน";
    if(card.timing==="ATTACK"&&state.activation.actionUsed)return "ใช้ Primary Action ไปแล้ว";
    return commandTacticIssue(card,unit);
  }

  function commandTacticIssue(card,unit) {
    // AI plans can name a Response as the activation Tactic (Linked Strike, 2026-12-18); it only plays at its trigger.
    if(card.timing==="RESPONSE")return "Response ใช้ได้เฉพาะเมื่อ Trigger เกิดขึ้น";
    if(!unit||unit.team!==tacticOwner(card))return "ใช้ได้เฉพาะ Activation ของฝ่ายเจ้าของการ์ด";
    if(card.id==="crimson-execution"&&state.factions?.[unit.team]?.startsWith("custom-")&&exUnitId(unit)!=="red-comet-zaku")return "Fast Encounter only";
    if(card.unitOnly&&exUnitId(unit)!==card.unitOnly)return `ใช้ได้เฉพาะ ${D.units.find(candidate=>candidate.id===card.unitOnly)?.name||"ยูนิตที่กำหนด"}`;
    if(card.team==="witch"&&card.timing==="COMMAND")return exCommandIssue(card,unit);
    if(card.team==="unicorn"&&card.timing==="COMMAND")return uniCommandIssue(card,unit);
    if(card.team==="pa01"&&card.timing==="COMMAND")return paCommandIssue(card,unit);
    if(card.team==="dx01"&&card.timing==="COMMAND")return dxCommandIssue(card,unit);
    if(card.id==="entrenched-position"&&(unit?.originalId||unit?.id)!=="guntank")return "ใช้ได้เมื่อ Guntank กำลังทำงาน";
    if(card.id==="forward-artillery"&&(unit?.originalId||unit?.id)!=="guncannon")return "ใช้ได้เมื่อ Guncannon กำลังทำงาน";
    if(card.id==="last-shot-counts"&&(unit?.originalId||unit?.id)!=="gundam")return "ใช้ได้เมื่อ Gundam กำลังทำงาน";
    if(card.id==="rescued-extraction"&&(unit?.originalId||unit?.id)!=="zaku-line")return "ใช้ได้เมื่อ Zaku II: Line Breaker กำลังทำงาน";
    if(card.id==="rescued-extraction"&&!hasOwnGarrisonInRange(unit,3,true))return "ไม่มี Garrison ฝ่ายเดียวกันใน Range 3 และ Line of Sight";
    if(card.id==="crimson-execution"&&!['chars-zaku','red-comet-zaku'].includes((unit?.originalId||unit?.id)))return "ใช้ได้เมื่อ Char’s Zaku II กำลังทำงาน";
    if(card.id==="heros-might"&&(state.rescuedGarrisons?.[unit.team]||0)<3)return "ต้อง Rescue Garrison รวมอย่างน้อย 3 แห่งก่อน";
    if(card.id==="field-engineers"&&unit.hp>=unit.maxHp)return "Unit นี้ไม่มี Damage ให้ Repair";
    if(card.id==="ghost-step"&&(unit.zone==="reserve"||!E.reachable(state,unit,2).size))return "ไม่มีช่องปลายทางที่ถูกกติกาสำหรับ Ghost Step";
    if(card.id==="armor-shatter"&&!E.livingEnemies(state,unit).some(target=>E.distance(unit,target)===1))return "ไม่มี Unit ศัตรูที่อยู่ติดกัน";
    if(card.id==="berserk"&&unit.hp<=1)return "EVA-01 ต้องมี HP มากกว่า 1";
    if(card.id==="kira-kira"&&state.activation.actionUsed)return "KIRA KIRA! ต้องใช้ก่อนประกาศการโจมตี และ Primary Action ยังต้องว่าง";
    if(card.id==="lock-down"&&!E.livingEnemies(state,unit).some(target=>E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target)))return "ไม่มี Unit ศัตรูใน Range 3 และ Line of Sight";
    if(card.id==="breaking-line"&&!E.livingEnemies(state,unit).some(target=>E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target)))return "ไม่มี Unit ศัตรูใน Range 3 และ Line of Sight";
    if(card.id==="sudden-pressure"){
      const hasUnit=E.livingEnemies(state,unit).some(target=>E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target));
      const hasGarrison=state.garrisons.some(target=>target.team!==unit.team&&E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target));
      if(!hasUnit&&!hasGarrison)return "ไม่มี Unit หรือ Garrison ศัตรูใน Range 3 และ Line of Sight";
    }
    return "";
  }

  function markCommand(card) { const team=tacticOwner(card);const unit=activeUnit();if(unit?.team===team)clearAdvanceUndo(unit);E.retireTacticCard(state,team,card.id);state.activation.tacticUsed[team]=true;addLog(`ใช้ Tactic: ${card.name}`); }
  function useResponse(card) { const team=tacticOwner(card);E.retireTacticCard(state,team,card.id);state.activation.tacticUsed[team]=true;addLog(card.timing==="COMMAND"?`ใช้ Tactic: ${card.name}`:`Response: ${card.name}`); }

  function continueCrimsonExecution(card,unit) {
    if(!unit||unit.id!==state.activeUnitId||unit.zone!=="board")return false;
    if(!isUsed(card.id,tacticOwner(card)))markCommand(card);
    const heatHawk=unit.weapons.find(weapon=>weapon.id==="char-heat-hawk"||weapon.id==="red-comet-heat-hawk");
    if(!heatHawk){addLog("Crimson Execution: ไม่พบข้อมูล Heat Hawk");renderAll();return false;}
    addLog("Crimson Execution: Heat Hawk Attack · Timeline 0");
    const started=beginAttack(heatHawk,{free:true,required:true,attackAgainPrompt:true});
    if(!started){
      // The Attack is mandatory only when a legal target exists. If the Dash ends
      // with no legal Heat Hawk target, the committed Tactic resolves safely here.
      addLog("Crimson Execution: ไม่มีเป้าหมาย Heat Hawk ที่ถูกกติกาหลัง Dash — ข้ามส่วน Attack และจบเอฟเฟกต์");
      mode=null;menuOpen=true;menuView="main";renderAll();
      return true;
    }
    return true;
  }

  function useAttackTactic(card){
    const unit=activeUnit();
    if(commandTacticIssue(card,unit)||!card.weapon)return false;
    const started=beginAttack({...card.weapon},{onDeclare:()=>markCommand(card)});
    if(!started)addLog(`${card.name}: ไม่มีแนวหรือเป้าหมายที่โจมตีได้`);
    return started;
  }

  function resolveGundamGo(card) {
    const unit=activeUnit();
    const owner=tacticOwner(card);
    const allies=state.units.filter(candidate=>candidate.team===owner&&candidate.zone==="board");
    markCommand(card);
    if(!allies.length){addLog("GUNDAM GO!: ไม่มี Unit บนสนามให้เคลื่อนที่");renderAll();return;}
    const remaining=new Set(allies.map(candidate=>candidate.id));
    const finish=()=>{mode=null;menuOpen=true;menuView="main";renderAll();};
    const moveOne=(ally,onDone)=>{
      if(!ally||ally.zone!=="board"){onDone();return;}
      const started=startMoveFor(ally,1,0,"GUNDAM GO!",moved=>afterUnitMove(ally,"tactic",onDone,moved),{allowStay:true,returnMenu:"main",onCancel:onDone});
      if(!started){onDone();return;}
      if(isAiTeam(owner)){
        const reachable=E.reachable(state,ally,1);
        const choice=A.chooseMove(state,ally,reachable.keys(),D,E,true);
        if(choice)aiPreferredTargetKey=E.key(choice.q,choice.r);
        scheduleAiResolveMode();
      }
    };
    if(isAiTeam(owner)){
      const queue=[...allies];
      const next=()=>{const ally=queue.shift();if(!ally){finish();return;}remaining.delete(ally.id);moveOne(ally,next);};
      next();return;
    }
    const chooseNext=()=>{
      const choices=[...remaining].map(id=>state.units.find(candidate=>candidate.id===id)).filter(candidate=>candidate?.zone==="board");
      if(!choices.length){finish();return;}
      const modal=ensureModal();modal.dataset.owner=tacticOwner(card);
      modal.innerHTML=`<div class="modal-card"><span class="eyebrow">GUNDAM GO! // TEAM MOVE</span><h2>เลือก Unit ที่จะ Move up to 1</h2><p>แต่ละ Unit ใช้สิทธิ์ได้ครั้งเดียว เป็น Movement ปกติทั้งหมด</p><div class="modal-actions">${choices.map(ally=>`<button class="primary-btn" data-gundam-go-unit="${ally.id}">${ally.name}</button>`).join("")}<button class="action-btn" id="finish-gundam-go">จบเอฟเฟกต์</button></div></div>`;
      modal.classList.add("show");lockResolutionModal(modal);
      modal.querySelectorAll("[data-gundam-go-unit]").forEach(button=>button.addEventListener("click",()=>{
        const ally=state.units.find(candidate=>candidate.id===button.dataset.gundamGoUnit);
        if(!ally)return;
        remaining.delete(ally.id);closeModal();moveOne(ally,chooseNext);
      }));
      modal.querySelector("#finish-gundam-go").addEventListener("click",()=>{closeModal();finish();});
    };
    chooseNext();
  }

  function useCommandTactic(card) {
    const unit=activeUnit();
    if(card.team==="witch"){exUseTactic(card,unit);return;}
    if(card.team==="unicorn"){uniUseTactic(card,unit);return;}
    if(card.team==="pa01"){paUseTactic(card,unit);return;}
    if(card.team==="dx01"){dxUseTactic(card,unit);return;}
    if(card.id==="gundam-go"){resolveGundamGo(card);return;}
    if(card.id==="kira-kira"){markCommand(card);unit.nextAttackCriticalOverdrive=true;addLog(`KIRA KIRA!: ${unit.name} เตรียมการโจมตี — Damage +1 ต่อ Critical ทุกลูก`);}
    else if (card.id==="built-to-last") { markCommand(card);const repair=totalUpgrades(unit);unit.hp=Math.min(unit.maxHp,unit.hp+repair);addLog(`${unit.name} ซ่อม HP ${repair}`); }
    else if(card.id==="renewed-power"){markCommand(card);grantUpgrade(unit,"strength",1);addLog(`Renewed Power: ${unit.name} ได้รับ Strength Upgrade 1`);}
    else if(card.id==="armor-upgrade"){markCommand(card);grantUpgrade(unit,"shield",1);addLog(`Armor Upgrade: ${unit.name} ได้รับ Shield Upgrade 1`);}
    else if(card.id==="heros-might"){
      const rescued=state.rescuedGarrisons?.[unit.team]||0;
      if(rescued<3)return showCard(card,"ต้อง Rescue Garrison รวมอย่างน้อย 3 แห่งก่อน");
      markCommand(card);unit.energy+=2;addLog(`Hero’s Might: ${unit.name} ได้รับ Energy 2 (Rescue ${rescued})`);
    }
    else if(card.id==="field-engineers"){
      const repair=Math.min(4,Math.max(0,unit.maxHp-unit.hp));
      if(repair<=0)return showCard(card,"Unit นี้ไม่มี Damage ให้ Repair");
      markCommand(card);unit.hp=Math.min(unit.maxHp,unit.hp+4);addLog(`Field Engineers: ${unit.name} Repair Damage ${repair}`);
    }
    else if(card.id==="thrust-boosters"){markCommand(card);grantUpgrade(unit,"speed",1);addLog(`Thrust Boosters: ${unit.name} ได้รับ Speed Upgrade 1`);}
    else if(card.id==="armor-shatter"){
      const valid=selectEnemy(unit,1,"Armor Shatter: เลือก Unit ศัตรูที่อยู่ติดกัน",target=>{markCommand(card);applyDebuff(target,"fracture");addLog(`Armor Shatter: ${target.name} ติด Fracture`);renderAll();},()=>true,{ignoreLos:true});
      if(!valid)return;
    }
    else if(card.id==="ghost-step"){
      const started=startMove(2,0,"Ghost Step",moved=>{markCommand(card);afterUnitMove(unit,"tactic",null,moved);},{returnMenu:"main"});
      if(!started)addLog("Ghost Step: ไม่มีช่องที่เคลื่อนที่ได้");
    }
    else if(card.id==="berserk"){
      if((unit?.originalId||unit?.id)!=="eva-01"||unit.hp<=1)return showCard(card,"EVA-01 ต้องมี HP มากกว่า 1");
      markCommand(card);unit.hp=1;grantUpgrade(unit,"speed",3);grantUpgrade(unit,"strength",3);grantUpgrade(unit,"shield",3);unit.berserkActive=true;
      addLog("Berserk: EVA-01 เหลือ HP 1 และได้รับ Speed/Strength/Shield +3");
    }
    else if(card.id==="jet-scrander"){
      if((unit?.originalId||unit?.id)!=="mazinger-z")return showCard(card,"ใช้ได้เฉพาะ Mazinger Z");
      const enemies=E.livingEnemies(state,unit);
      const closer=hex=>enemies.some(enemy=>E.distance(hex,enemy)<E.distance(unit,enemy));
      const started=startMoveFor(unit,5,0,"Jet Scrander",moved=>{markCommand(card);afterUnitMove(unit,"tactic",null,moved);},{ignoreElevation:true,destinationFilter:closer});
      if(!started)addLog("Jet Scrander: ไม่มีช่องที่เคลื่อนเข้าใกล้ศัตรูได้");
    }
    else if (card.id==="entrenched-position") {
      if((unit?.originalId||unit?.id)!=="guntank")return showCard(card,"ใช้ได้เมื่อ Guntank กำลังทำงาน");
      markCommand(card);grantUpgrade(unit,"shield",1);
      if(adjacentObjectives(unit).length)selectObjective(unit,"Entrenched Position",objective=>captureObjective(unit,objective,"Entrenched Position"),()=>{},true);
    }
    else if (card.id==="forward-artillery") { if((unit?.originalId||unit?.id)!=="guncannon")return showCard(card,"ใช้ได้เมื่อ Guncannon กำลังทำงาน");markCommand(card);unit.energy+=1;const rescued=state.rescuedGarrisons?.[unit.team]||0;unit.tempStrength+=rescued;addLog(`Forward Artillery: Strength ชั่วคราว +${rescued} (Garrison ที่ E.F.S.F. ช่วยไว้)`); }
    else if (card.id==="last-shot-counts") { if((unit?.originalId||unit?.id)!=="gundam")return showCard(card,"ใช้ได้เมื่อ Gundam กำลังทำงาน");markCommand(card);grantUpgrade(unit,"strength",1);unit.nextAttackDiscount=1;unit.lastShotBonus=true; }
    else if (card.id==="rookies-momentum") { markCommand(card);unit.tempStrength+=2;unit.critBoost=true; }
    else if (card.id==="lock-down"||card.id==="breaking-line") {
      const valid=selectEnemy(unit,3,`${card.name}: เลือก Unit ศัตรูใน Line of Sight`,target=>chooseUpgradeToDestroy(card,target));
      if(!valid)return;
    }
    else if (card.id==="rescued-extraction") { if((unit?.originalId||unit?.id)!=="zaku-line"||!hasOwnGarrisonInRange(unit,3,true))return showCard(card,"ต้องใช้โดย Zaku II: Line Breaker ที่มี Garrison ใน Range 3 และ Line of Sight");rescueGarrison(unit,3,false,()=>{markCommand(card);unit.energy+=1;},()=>{},{requireLos:true}); }
    else if (card.id==="drive-them-back") {
      const canPushFrom=hex=>E.livingEnemies(state,unit).some(enemy=>E.distance(hex,enemy)===1);
      startMove(2,0,"Drive Them Back",moved=>{
        markCommand(card);
        afterUnitMove(unit,"tactic",()=>{
          const started=selectEnemy(unit,1,"Drive Them Back: เลือกยูนิตศัตรูที่ติดกัน",enemy=>{
            beginPushDirection(unit,enemy,1,()=>{
              if(enemy.zone!=="board"){renderAll();return;}
              damageUnitResolved(unit,enemy,1,"Drive Them Back","tactic",()=>renderAll());
            },"Drive Them Back");
          },()=>true,{required:true});
          // Required resolution applies only when a legal target exists. A target can
          // disappear during an intervening Response, so never leave an empty required mode.
          if(!started){
            addLog("Drive Them Back: ไม่มี Unit ศัตรูที่ถูกกติกาให้ผลัก — ข้ามส่วน Push/Damage และจบเอฟเฟกต์");
            mode=null;menuOpen=true;menuView="main";renderAll();
          }
        },moved);
      },{allowStay:canPushFrom(unit)});
    }
    else if (card.id==="sudden-pressure") {
      markCommand(card);
      const enemyUnits=E.livingEnemies(state,unit).filter(target=>E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target));
      const enemyGarrisons=state.garrisons.filter(target=>target.team!==unit.team&&E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target));
      enemyGarrisons.slice().forEach(target=>damageGarrison(unit,target,2,"Sudden Pressure"));
      addLog(`Sudden Pressure: เป้าหมายใน Range 3 และ Line of Sight — Unit ${enemyUnits.length}, Garrison ${enemyGarrisons.length} รับ Damage 2`);
      damageUnitsResolved(enemyUnits.map(target=>({source:unit,target,amount:2,label:"Sudden Pressure",sourceType:"tactic"})),()=>renderAll());
    }
    else if (card.id==="crimson-execution") {
      if(!["chars-zaku","red-comet-zaku"].includes((unit?.originalId||unit?.id)))return showCard(card,"ใช้ได้เมื่อ Char’s Zaku II กำลังทำงาน");
      const commitCard=()=>{if(!isUsed(card.id,tacticOwner(card)))markCommand(card);};
      const attackAfterDash=()=>continueCrimsonExecution(card,unit);
      if(isAiTeam(unit.team)){
        startMove(D.rules.dash.distance+1,0,"Crimson Dash",moved=>{commitCard();afterUnitMove(unit,"dash",attackAfterDash,moved);});
      }else{
        const started=beginAdjustableCharDash(unit,0,"Crimson Dash",attackAfterDash,{primaryAction:false,onCommit:commitCard,onCancel:()=>{menuOpen=true;menuView="main";renderAll();}});
        if(!started){menuOpen=true;menuView="main";renderAll();}
      }
    }
    renderAll();
  }

  function chooseUpgradeToDestroy(card,target) {
    const choices=["shield","speed","strength"].filter(type=>target.upgrades[type]>0);
    const apply=type=>{markCommand(card);if(type){target.upgrades[type]-=1;if(type==="shield")target.inactiveShields=Math.min(target.inactiveShields||0,target.upgrades.shield);}const status=card.id==="lock-down"?"slow":"fracture";applyDebuff(target,status);addLog(`${target.name}${type?` เสีย ${type} Upgrade 1 และ`:""} ติด ${status==="slow"?"Slow":"Fracture"}`);closeModal();renderAll();};
    if(!choices.length){apply(null);return;}
    if(isAiTeam(tacticOwner(card))){aiUpgradeChoice(tacticOwner(card),card.name,target,choices,apply);return;}
    const modal=ensureModal();modal.dataset.owner=tacticOwner(card);
    modal.innerHTML=`<div class="modal-card"><button class="modal-close" aria-label="ปิด">×</button><span class="eyebrow">${card.name.toUpperCase()}</span><h2>เลือก Upgrade ที่จะทำลาย</h2><p>${target.name} — การทำลาย Upgrade เป็นตัวเลือก แต่ Status จะเกิดขึ้นเสมอ</p><div class="modal-actions">${choices.map(type=>`<button class="primary-btn" data-upgrade-choice="${type}">${type.toUpperCase()} · ${target.upgrades[type]}</button>`).join("")}<button class="action-btn" id="skip-upgrade-destroy">ไม่ทำลาย Upgrade</button></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal);modal.querySelector(".modal-close").addEventListener("click",()=>apply(null));modal.querySelectorAll("[data-upgrade-choice]").forEach(button=>button.addEventListener("click",()=>apply(button.dataset.upgradeChoice)));modal.querySelector("#skip-upgrade-destroy").addEventListener("click",()=>apply(null));
  }

  function responseStatusHtml(context={},pending=null,owner=null) {
    const en=globalThis.GA_I18N?.language==="en";
    const label=(th,english)=>en?english:th;
    const safe=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    const board=(state?.units||[]).filter(u=>u.zone==="board"||u.zone==="deploying");
    const attacker=context.attacker||pending?.attacker;
    const defenders=context.defenders||[pending?.defender].filter(Boolean);
    const related=[attacker,...defenders,...(context.inspectUnits||[])].filter(u=>u&&board.includes(u));
    const ordered=[...new Set([...related,...board])];
    if(!ordered.length)return "";
    const row=u=>{
      const shield=Math.max(0,u.upgrades?.shield||0),down=Math.min(shield,Math.max(0,u.inactiveShields||0));
      const effects=unitMapEffects(u).filter(e=>!["shield","shield-inactive","speed","strength"].includes(e.type));
      const role=u===attacker?label("ผู้โจมตี","ATTACKER"):defenders.includes(u)?label("ผู้ป้องกัน","DEFENDER"):u.team===owner?label("ฝ่ายเรา","ALLY"):label("ศัตรู","ENEMY");
      const upgrades=shield+(u.upgrades?.speed||0)+(u.upgrades?.strength||0);
      return `<div class="response-unit-status"><div class="response-unit-heading"><img src="${safe(u.icon)}" alt=""><div><small>${role}</small><strong>${safe(u.name)}${u.copyNumber?` #${u.copyNumber}`:""}</strong></div><span>HP ${u.hp}/${u.maxHp} · ${label("พลังงาน","Energy")} ${u.energy}</span></div><div class="response-upgrades"><span>Shield ×${shield-down}</span><span>${label("Shield (คว่ำ)","Shield (face down)")} ×${down}</span><span>Speed ×${u.upgrades?.speed||0}</span><span>Strength ×${u.upgrades?.strength||0}</span>${!upgrades?`<b>${label("ไม่มีอัปเกรด","NO UPGRADES")}</b>`:""}</div><div class="response-debuffs">${label("สถานะ","STATUS")}: ${effects.length?effects.map(e=>safe(e.text||e.title||e.type)).join(" · "):label("ไม่มี","None")}</div></div>`;
    };
    const primary=[...new Set(related)],others=ordered.filter(u=>!primary.includes(u));
    return `<section class="response-inspection" aria-label="${label("สถานะยูนิต","Unit status")}"><strong>${label("สถานะยูนิตก่อนตัดสินใจ","UNIT STATUS BEFORE RESPONSE")}</strong>${primary.map(row).join("")}${others.length?`<details ${primary.length?"":"open"}><summary>${label("ดูสถานะยูนิตอื่นบนกระดาน","Other units on the board")} (${others.length})</summary>${others.map(row).join("")}</details>`:""}</section>`;
  }

  // Challenger Cup with enforcement: a player at 0:00 makes no voluntary choices (OPRG 6.9.7).
  function timedOut(team) { return ccEnforce&&!!state?.clockOut?.[team]; }
  function openResponse(cards,onPlay,onSkip=closeModal,decisionContext={}) {
    if(cards?.length&&timedOut(tacticOwner(cards[0]))){onSkip();return;}
    cards=cards.filter(c=>!uniCombatBlocked(tacticOwner(c)));if(!cards.length){onSkip();return;}
    if(HEADLESS&&!isAiTeam(tacticOwner(cards[0]))){simEnemyMay(cards.map(c=>c.name));onSkip();return;} // the other player's hand is hidden: never played, never read
    const aiCards=cards.filter(card=>isAiTeam(tacticOwner(card)));
    if(aiCards.length){
      const responseTarget=pendingAttack?.defender;
      const damage=Math.max(0,pendingAttack?.result?.damage||0);
      const totalShields=Math.max(0,responseTarget?.upgrades?.shield||0);
      const inactiveShields=Math.min(totalShields,Math.max(0,responseTarget?.inactiveShields||0));
      const activeShields=Math.max(0,totalShields-inactiveShields);
      const context={damage,effectiveDamage:Math.max(0,damage-activeShields),activeShields,hp:responseTarget?.hp,attackerAlive:decisionContext.attackerAlive??(pendingAttack?.attacker?.zone==="board"),canAttack:true,...decisionContext};
      // Evaluate every legal AI Response in this timing window. Previously only the
      // first card was checked, so declining Breaking Blow could incorrectly skip a
      // usable Limiter Release in the same Before Attack Roll window.
      const contextFor=card=>({...context,...decisionContext.responseContexts?.[card.id]});
      if(claudeActive(tacticOwner(aiCards[0]))){
        const who=x=>x?.weapons?`${x.name} (HP ${x.hp}/${x.maxHp}, VP ${x.vp}, team ${x.team})`:x?.entityType==="rws"?`RWS ${x.name}`:x?"Garrison":null;
        const numbers=Object.fromEntries(Object.entries(context).filter(([,v])=>typeof v==="number"||typeof v==="boolean"));
        const w=decisionContext.weapon;
        const askClaude=()=>claudeAsk("response",{step:"response",attacker:who(decisionContext.attacker||pendingAttack?.attacker||activeUnit()),defenders:(decisionContext.defenders||[pendingAttack?.defender]).filter(Boolean).map(who),weapon:w?`${w.name} (Strength ${w.strength}${w.aoe?", AoE":""})`:undefined,numbers,
          cards:aiCards.map(c=>`${c.id}: ${c.name} [${c.timing}${c.trigger?" "+c.trigger:""}] - ${c.textEn||c.text}`),
          ifYouPass:claudeResponseStakes(pendingAttack?.defender,context.effectiveDamage)},answer=>{
          const card=claudeCardChoice(aiCards,answer?.use);
          if(card)showAiTacticCard(card,()=>onPlay(card));else onSkip();
        });
        if(AIX)aiDecide(tacticOwner(aiCards[0]),"card",aiCards,null,card=>card?showAiTacticCard(card,()=>onPlay(card)):onSkip(),{skip:true,ask:askClaude});else askClaude();
        return;
      }
      if(AIX){aiDecide(tacticOwner(aiCards[0]),"card",aiCards,null,card=>card?showAiTacticCard(card,()=>onPlay(card)):onSkip(),{skip:true});return;}
      const aiCard=aiCards.filter(card=>A.shouldUseResponse(card,contextFor(card))).sort((a,b)=>(contextFor(b).responsePriority??0)-(contextFor(a).responsePriority??0))[0];
      // Once the AI commits to a Response, reveal the played card and pause the
      // resolution until the human closes it. Declined cards remain private.
      if(aiCard)showAiTacticCard(aiCard,()=>onPlay(aiCard));
      else onSkip();
      return;
    }
    const modal=ensureModal();
    let selected=cards[0];
    const render=()=>{
      modal.dataset.owner=tacticOwner(selected);modal.dataset.private="1";
      modal.innerHTML=`<div class="modal-card tactic-confirm-modal"><span class="eyebrow">RESPONSE WINDOW // ${teamName(tacticOwner(selected))}</span><h2>ตรวจการ์ดก่อนยืนยัน</h2>${cards.length>1?`<div class="response-picker">${cards.map(card=>`<button class="${card.id===selected.id?"selected":""}" data-response-preview="${card.id}">${card.name}</button>`).join("")}</div>`:""}<div class="tactic-confirm-layout"><img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(selected.card)||selected.card}" alt="${selected.name}"><div><h3>${selected.name}</h3><p>${globalThis.GA_I18N?.language === "en" ? (selected.textEn || selected.text) : selected.text}${englishCardText(selected)}</p>${responseStatusHtml(decisionContext,pendingAttack,tacticOwner(selected))}<div class="modal-actions"><button class="primary-btn" id="confirm-response">Confirm ใช้ Response</button><button class="action-btn" id="skip-response">ไม่ใช้ Response <span>SKIP</span></button></div></div></div></div>`;
      modal.classList.add("show");lockResponseModal(modal);
      modal.querySelectorAll("[data-response-preview]").forEach(btn=>btn.addEventListener("click",()=>{selected=cards.find(card=>card.id===btn.dataset.responsePreview)||selected;render();}));
      modal.querySelector("#confirm-response").addEventListener("click",()=>onPlay(selected));
      modal.querySelector("#skip-response").addEventListener("click",()=>{closeModal();onSkip();});
    };
    render();
  }

  function showAiTacticCard(card,onContinue=()=>{}) {
    const modal=ensureModal();
    let continued=false;
    const proceed=()=>{
      if(continued)return;
      continued=true;
      closeModal();renderAll();onContinue();
    };
    modal.innerHTML=`<div class="modal-card tactic-confirm-modal ai-tactic-reveal"><button class="modal-close" id="close-ai-tactic" aria-label="ปิดและดำเนินการต่อ">×</button><span class="eyebrow">AI ${card.timing} // TACTIC REVEAL</span><h2>AI ใช้ ${card.name}</h2><div class="tactic-confirm-layout"><img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(card.card)||card.card}" alt="Tactic Card ${card.name}"><div><h3>${card.name}</h3><p>${globalThis.GA_I18N?.language === "en" ? (card.textEn || card.text) : card.text}${englishCardText(card)}</p><p class="chip">เกมจะหยุดรอจนกว่าผู้เล่นจะปิดการ์ดใบนี้</p><div class="modal-actions"><button class="primary-btn" id="continue-ai-tactic">ปิดและดำเนินการต่อ</button></div></div></div></div>`;
    modal.classList.add("show");
    lockResolutionModal(modal,"#continue-ai-tactic,#close-ai-tactic");
    modal.querySelector("#continue-ai-tactic").addEventListener("click",proceed);
    modal.querySelector("#close-ai-tactic").addEventListener("click",proceed);
  }

  function ensureModal() {
    let modal=$("#game-modal"); if(!modal){modal=document.createElement("div");modal.id="game-modal";modal.className="overlay";document.body.appendChild(modal);}delete modal.dataset.owner;delete modal.dataset.private;delete modal.dataset.local;return modal;
  }
  function lockResolutionModal(modal,preferredSelector="button,[href],[tabindex]:not([tabindex='-1'])") {
    if(!modal)return;
    setPeek(false);
    if(modal.dataset.modalLock!=="true")responseModalRestoreFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
    modal.dataset.modalLock="true";modal.setAttribute("role","dialog");modal.setAttribute("aria-modal","true");document.body.classList.add("modal-open");
    const shell=$(".game-shell");if(shell)shell.inert=true;
    requestAnimationFrame(()=>{const focusable=modal.querySelector(preferredSelector)||modal.querySelector("button:not([disabled]),[href],[tabindex]:not([tabindex='-1'])");if(focusable&&!focusable.disabled)focusable.focus?.({preventScroll:true});else{if(!modal.hasAttribute("tabindex"))modal.tabIndex=-1;modal.focus?.({preventScroll:true});}});
  }
  function lockResponseModal(modal) {
    if(!modal)return;
    modal.dataset.responseLock="true";
    lockResolutionModal(modal,"#confirm-response,[data-response-preview],#skip-response,button,[href],[tabindex]:not([tabindex='-1'])");
  }
  function releaseResolutionModalLock(modal) {
    if(!modal||modal.dataset.modalLock!=="true")return;
    setPeek(false);
    delete modal.dataset.modalLock;delete modal.dataset.responseLock;document.body.classList.remove("modal-open");
    const shell=$(".game-shell");if(shell&&!document.body.classList.contains("title-active"))shell.inert=false;
    const restore=responseModalRestoreFocus;responseModalRestoreFocus=null;
    if(restore?.isConnected&&!restore.closest?.("[inert]"))restore.focus?.({preventScroll:true});
  }
  function closeModal(){const m=$("#game-modal");if(m){releaseResolutionModalLock(m);m.classList.remove("show");}}

  // Peek: hide a blocking popup to look at the board, timeline and hand, then return to it
  // untouched. While peeking, taps on the game only open a read-only viewer, never an action.
  const peekText=on=>globalThis.GA_I18N?.language==="en"?(on?"↩ BACK TO POPUP":"👁 VIEW BOARD"):(on?"↩ กลับไปที่หน้าต่าง":"👁 ดูสนาม");
  function peekToggle(){
    let button=$("#peek-toggle");
    if(!button){
      button=document.createElement("button");button.id="peek-toggle";button.type="button";button.className="peek-toggle";button.dataset.noLocalize="";
      button.addEventListener("click",()=>setPeek(!document.body.classList.contains("peek-board")));
      document.body.appendChild(button);
    }
    return button;
  }
  function setPeek(on){
    const body=document.body,button=peekToggle();
    button.textContent=peekText(on);button.setAttribute("aria-pressed",String(on));
    if(on===body.classList.contains("peek-board"))return;
    const shell=$(".game-shell");
    body.classList.toggle("peek-board",on);
    if(on){body.classList.remove("modal-open");if(shell)shell.inert=false;}
    else{
      $("#peek-view")?.remove();
      if($("#game-modal.show[data-modal-lock='true'],#dice-roll-overlay.show[data-modal-lock='true']")){body.classList.add("modal-open");if(shell)shell.inert=true;}
    }
  }
  function showPeekView(html){
    $("#peek-view")?.remove();
    const view=document.createElement("div");view.id="peek-view";view.className="peek-view";view.setAttribute("role","dialog");
    view.innerHTML=`<div class="modal-card unit-card-modal"><button class="modal-close" type="button" aria-label="ปิด">×</button>${html}</div>`;
    view.addEventListener("click",event=>{if(event.target===view||event.target.closest(".modal-close"))view.remove();});
    document.body.appendChild(view);
  }
  function peekInspect(target){
    const unitId=target.closest("[data-unit-id]")?.dataset.unitId||target.closest("[data-timeline-unit-id]")?.dataset.timelineUnitId;
    const unit=unitId&&state.units.find(candidate=>candidate.id===unitId);
    if(unit){showPeekView(`<img class="modal-card-image unit-sheet" src="${globalThis.GA_I18N?.cardPath(unit.card)||unit.card}" alt="Unit Card ${unit.name}"><div class="unit-inspection-hud">${unitHudHtml(unit)}</div>`);return;}
    const rwsNode=target.closest("[data-rws-id]");
    const rws=rwsNode&&E.rwsAt(state,Number(rwsNode.dataset.q),Number(rwsNode.dataset.r));
    if(rws){showPeekView(`<img class="modal-card-image unit-sheet" src="${globalThis.GA_I18N?.cardPath(rws.card)||rws.card}" alt="${rws.name}"><h2>${rws.name} · HP 1</h2>`);return;}
    const cardId=target.closest("#tactic-hand [data-card]")?.dataset.card;
    const handTeam=online?online.seat:matchMode==="ai"?humanTeam:activeUnit()?.team;
    const card=cardId&&handTeam&&getTactic(cardId,handTeam);
    if(card)showPeekView(`<img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(card.card)||card.card}" alt="${card.name}"><h2>${card.name}</h2><p>${globalThis.GA_I18N?.language==="en"?(card.textEn||card.text):card.text}</p>`);
  }
  document.addEventListener("click",event=>{
    if(!document.body.classList.contains("peek-board"))return;
    const target=event.target;
    if(target.closest?.("#peek-toggle,#peek-view"))return;
    if(!target.closest?.(".game-shell")||target.closest("#log-toggle"))return;
    event.preventDefault();event.stopImmediatePropagation();
    if(!contextGesture?.moved)peekInspect(target);
  },true);

  function scheduleAiCallback(callback,delay=AI_PACE.between) {
    const epoch=gameEpoch;
    const timer=setTimeout(()=>{
      if(epoch!==gameEpoch||state?.status!=="playing")return;
      if(aiThinkingTimer===timer)aiThinkingTimer=null;
      callback();
    },delay);
    aiThinkingTimer=timer;
    return timer;
  }

  function scheduleAiTurn(unit,delay=AI_PACE.turnStart) {
    const unitId=unit?.id;
    scheduleAiCallback(()=>{
      const current=activeUnit();
      if(!current||current.id!==unitId||!isAiTeam(current.team))return;
      runAiTurn(current);
    },delay);
  }

  function aiClickHex(q,r) {
    aiPerforming=true;
    try{handleHexClick(q,r);}finally{aiPerforming=false;}
  }

  function scheduleAiResolveMode(delay=AI_PACE.target) { scheduleAiCallback(()=>aiResolveMode(),delay); }
  // The board is waiting for the AI side to pick a hex or a target (mode): list the legal picks and let aiDecide choose.
  function aiResolveMode() {
    const unit=modeUnit(),m=mode;
    if(!unit||!m||!(isAiTeam(unit.team)||HEADLESS)||claudeWaiting)return false;
    const hexPick=["move","ex-hex","push-direction","pull-target"].includes(m.type);
    const at=k=>{const [q,r]=E.fromKey(k),piece=hexPick?null:state.units.find(u=>u.zone!=="reserve"&&u.q===q&&u.r===r)||E.rwsAt(state,q,r)||(m.type==="select-objective"?state.objectives:state.garrisons).find(x=>x.q===q&&x.r===r);return {q,r,id:piece?.id||k,name:piece?.name||k};};
    const options=[...(m.targets||[])].map(at);
    if(m.type==="move"&&m.allowStay)options.push({q:unit.q,r:unit.r,id:"stay",name:"stay"});
    const cancel=()=>{const onCancel=m.onCancel;mode=null;menuOpen=false;if(onCancel)onCancel();renderAll();};
    if(!options.length){cancel();return true;}
    const kick=m.type==="char-kick",bot=()=>{const at=aiBotModeChoice(unit,m);return at?options.find(o=>o.q===at.q&&o.r===at.r):null;};
    aiDecide(unit.team,m.type==="attack"?`${m.weapon.name} target`:kick?"Char Kick":m.label||String(m.hint||m.type).split(":")[0],options,bot,o=>{
      if(mode!==m)return;
      if(!o){cancel();return;}
      if(o.id==="stay"){addLog(`AI · ${unit.name} เลือกคงตำแหน่งสำหรับ ${m.label||"Move"}`);aiPerforming=true;try{completeMove(unit.q,unit.r);}finally{aiPerforming=false;}return;}
      aiClickHex(o.q,o.r);
    },{skip:kick,ask:m.type==="move"&&!AIX&&m.label!=="Critical Rescue"?done=>{
      let options;
      try{options=claudeRepositionOptions(unit,m);}catch(e){console.warn("AI reposition options failed",e);options={step:"free move",unit:unit.name,move:m.label||"Move",at:[unit.q,unit.r],stay:m.allowStay?"allowed":"not allowed",hexes:[...m.targets]};}
      claudeAsk("reposition",options,answer=>{const h=answer?.hex;done(Array.isArray(h)?E.key(+h[0],+h[1]):answer&&m.allowStay?"stay":undefined);});
    }:null});
    return true;
  }
  function aiBotModeChoice(unit,m) {
    const preferred=aiPreferredTargetKey&&m.targets?.has(aiPreferredTargetKey)?aiPreferredTargetKey:null;aiPreferredTargetKey=null;
    if(preferred){const [q,r]=E.fromKey(preferred);return {q,r};}
    if(m.type!=="move")return A.chooseModeTarget(state,unit,m,D,E);
    if(m.label==="Critical Rescue"){
      const path=E.bestMovementPath(state,unit,m.allowance,m.reachOptions,null,uniRouteTargets(unit,m.label),h=>A.positionScore(state,unit,h.q,h.r,D,E)*.15);
      if(path)return path.at(-1);
    }
    const aggressive=/Drive Them Back|Crimson Dash/.test(m.label||"");
    const enemyPieces=aggressive?[
      ...state.units.filter(target=>target.team!==unit.team&&target.zone==="board"),
      ...(/Drive Them Back/.test(m.label||"")?[]:[...state.garrisons,...E.deployedRws(state)].filter(target=>target.team!==unit.team))
    ]:[];
    const attackKeys=aggressive?[...m.targets].filter(value=>{const [q,r]=E.fromKey(value);return enemyPieces.some(target=>E.distance({q,r},target)===1);}):[];
    return A.chooseMove(state,unit,attackKeys.length?attackKeys:m.targets,D,E,!!m.allowStay);
  }

  // ---- AI commands ----
  // The AI plays with command ids only, never free text. One command = one thing a player does on their activation:
  //   mv:10,8   mv:unslow   atk:<weapon>/<target>   dash:q,r   cmd:<ability>/<choices>   card:<card>/<choices>   rescue   energize   drop   pickup
  // Choices the rules ask for on the way follow in order after "/" (target, Pull hex or 0, Push hexes...). Optional extras are named with "+":
  //   atk:beam-rifle/vidar-zeon-2+limiter-release+psycho-frame-synchrony    dash:9,5+char-kick:vidar-zeon-2
  // The same runner plays them in the invisible copy (simCommand, every dice result) and in the real match (aiRunPlan).
  const aiKey=x=>typeof x==="string"?x:String(x.id??x.w?.id??x.m?.id??x.unit?.id??x.type??(x.q!==undefined?E.key(x.q,x.r):"use"));
  const aiSlug=label=>String(label).split(/[·:]/)[0].toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||"choice";
  // Every choice the AI side makes goes through here: options is the legal list, bot what the built-in bot would take
  // (undefined = the first option; a function is only worked out when needed), done(option) or done(null) to skip when skip is allowed.
  function aiDecide(owner,label,options,bot,done,{skip=false,ask=null}={}) {
    const keys=options.map(aiKey),name=aiSlug(label),x=AIX;
    const botKey=()=>{const b=typeof bot==="function"?bot():bot;return b===null?null:b===undefined?keys[0]:aiKey(b);};
    const byBot=()=>{const k=botKey();done(k===null?null:options[Math.max(0,keys.indexOf(k))]);};
    if(!x||owner!==x.team){
      if(HEADLESS&&x){simEnemyMay([String(label).split("·")[0].trim()]);return skip?done(null):byBot();}
      if(ask&&claudeActive(owner))return ask(k=>{const i=keys.indexOf(k);if(i>=0)done(options[i]);else byBot();});
      return byBot();
    }
    if(options.length===1&&!skip){if(x.args[x.n]===keys[0])x.n++;return done(options[0]);}
    const optional=skip&&(x.windows||!["card","cmd"].includes(x.verb));
    if(optional){
      for(const o of x.opts){
        const [n,k]=o.split(":"),i=n===name?(k===undefined?Math.max(0,keys.indexOf(botKey())):keys.indexOf(k)):keys.indexOf(o);
        if(i>=0)return done(options[i]);
      }
      if(x.no.has(name)||keys.every(k=>x.no.has(k)))return done(null);
    }else if(!x.rolled){
      const k=x.args[x.n];
      if(k!==undefined){
        x.n++;const i=keys.indexOf(k);
        if(i>=0)return done(options[i]);
        if(k==="skip"&&skip)return done(null);
        if(HEADLESS)throw new SimStop("illegal",`"${k}" is not a legal choice for ${label}; legal: ${keys.slice(0,40).join(" ")}${skip?" skip":""}`);
      }else if(HEADLESS)throw new SimStop("need",label,{label,name,keys:skip?[...keys,"skip"]:keys});
    }
    if(HEADLESS){
      const seen=x.rolled?x.asks:x.offers;
      if(!seen.some(o=>o.name===name))seen.push({label:String(label),name,keys,skip,optional});
      const pick=x.rolled&&x.picks.find(k=>keys.includes(k)||k==="skip"&&skip);
      if(pick)return done(pick==="skip"?null:options[keys.indexOf(pick)]);
      if(optional)return done(null);
      if(keys.includes("stay"))return done(options[keys.indexOf("stay")]);
      return done(options[Math.max(0,keys.indexOf(keys.includes(x.args[0])&&x.verb==="atk"?x.args[0]:botKey()))]); // a repeated attack hits the same target again
    }
    byBot();
  }
  function aiUpgradeChoice(owner,label,target,choices,done) {
    const selected=A.chooseUpgrade(target,false);
    aiDecide(owner,`${label}: destroy`,choices,choices.includes(selected)?selected:choices[0],done);
  }
  // Start one command. Returns "" or why it is not legal now. In the real match the caller then waits for the board to settle.
  function aiStart(unit,cmd,{picks=[],no=[]}={}) {
    const [head,...opts]=String(cmd).split("+"),cut=head.indexOf(":"),verb=cut<0?head:head.slice(0,cut),args=cut<0?[]:head.slice(cut+1).split("/").filter(Boolean);
    const act=state.activation,card=verb==="card"?getTactic(args[0],unit.team):null;
    AIX={team:unit.team,verb,args:["atk","cmd","card"].includes(verb)?args.slice(1):args,n:0,opts,picks,no:new Set(no),rolled:false,windows:false,offers:[],asks:[]};
    if(!unit||unit.id!==state.activeUnitId||unit.zone!=="board")return "the unit is not active on the board";
    if(["atk","dash","rescue","energize"].includes(verb)&&act.actionUsed)return "the Primary Action of this activation is already used";
    if(verb==="mv"){
      if(act.advanced)return "Advance is already used this activation";
      if(!!unit.statuses.slow!==(args[0]==="unslow"))return unit.statuses.slow?"this unit is Slowed: its Advance can only clear Slow (mv:unslow)":"this unit is not Slowed";
      if(unit.statuses.slow){handleAction("advance");return "";}
      return startMove(D.rules.advance.distance+(unit.upgrades.speed||0)+(unit.movementBonus||0),D.rules.advance.timeline,"Advance",moved=>afterUnitMove(unit,"advance",null,moved))?"":"no hex to Advance to";
    }
    if(verb==="dash"){handleAction("dash");return mode?"":"no hex to Dash to";}
    if(verb==="energize"){handleAction("energize");return "";}
    if(verb==="rescue")return rescueGarrison(unit,1,true)?"":"no allied Garrison within 1 hex";
    if(verb==="drop"||verb==="pickup"){handleAction(`${verb}-objective`);return "";}
    if(verb==="atk"){
      const weapon=unit.weapons.find(w=>w.id===args[0]);
      return !weapon?`no weapon "${args[0]}"`:beginAttack(weapon,{onComplete:()=>{aiAttackResolving=false;}})?"":`${weapon.name} has no legal target from here`;
    }
    if(verb==="cmd"){
      if(args[0]==="fusion"){if(!(unit.fusionCharges>0)||act.commandUsed.fusion)return "no Fusion Charges to place";gdPlaceCharges(unit);return "";}
      const slot=[unit.command,unit.command2].findIndex(a=>a&&a.id===args[0]),ability=slot?unit.command2:unit.command;
      if(slot<0)return `no Command "${args[0]}"`;
      if(!canUseCommandAbility(unit,ability))return commandAbilityUsed(ability)?"that Command is already used this activation":`that Command needs ${ability.energy||0} Energy and an attack still to come`;
      useUnitAbility(unit,slot+1);return "";
    }
    if(verb==="card"){
      if(!card||!inHand(unit.team,card.id))return `no card "${args[0]}" in hand`;
      const issue=tacticPlayIssue(card,unit,unit.team);if(issue)return issue;
      if(card.timing==="ATTACK")return useAttackTactic(card)?"":`${card.name} has no legal target from here`;
      useCommandTactic(card);return "";
    }
    return `unknown command "${verb}"`;
  }

  function aiWaitForSettled(unit,next,attempt=0) {
    if(!unit||unit.id!==state.activeUnitId||!isAiTeam(unit.team)){aiBusy=false;return;}
    if(claudeWaiting){scheduleAiCallback(()=>aiWaitForSettled(unit,next,attempt),AI_PACE.poll);return;}
    if(mode){
      const actor=modeUnit();
      const aiOwned=!!actor&&isAiTeam(actor.team);
      if(aiOwned&&attempt>AI_WATCHDOG_ATTEMPTS){
        const onCancel=mode.onCancel;mode=null;menuOpen=false;aiAttackResolving=false;
        addLog("AI ยกเลิกการเลือกเป้าหมายที่ใช้เวลานานผิดปกติ");
        renderAll();
        if(onCancel)onCancel();else next();
        return;
      }
      if(aiOwned)scheduleAiResolveMode(AI_PACE.target);
      scheduleAiCallback(()=>aiWaitForSettled(unit,next,aiOwned?attempt+1:0),AI_PACE.poll);
      return;
    }
    const modal=$("#game-modal");
    if(modal?.classList.contains("show")){
      // A visible prompt is progress: the watchdog only counts silent stalls.
      scheduleAiCallback(()=>aiWaitForSettled(unit,next,0),AI_PACE.poll);return;
    }
    if(diceAnimationTimer||pendingAttack||transitionBusy||aiResponsePending||aiEffectPending||attackTargetingBusy||aiAttackResolving){
      if(attempt>AI_WATCHDOG_ATTEMPTS){
        addLog("AI ยุติขั้นตอนภายในที่ใช้เวลานานผิดปกติ");
        clearAttackTargetingFx();mode=null;pendingAttack=null;aiResponsePending=false;aiEffectPending=false;aiAttackResolving=false;closeModal();renderAll();aiFinishTurn(unit);return;
      }
      scheduleAiCallback(()=>aiWaitForSettled(unit,next,attempt+1),AI_PACE.poll);return;
    }
    scheduleAiCallback(next,AI_PACE.between);
  }

  function aiUsePreMoveAbility(unit,onComplete) {
    if(unit?.londoBell&&unit.zone==="board"&&!state.activation.tacticUsed[unit.team]&&inHand(unit.team,"full-system-burn")&&!isUsed("full-system-burn",unit.team)){
      const standard=E.reachable(state,unit,D.rules.advance.distance+(unit.upgrades.speed||0));const boosted={...unit,temporaryHover:true};const extra=E.reachable(state,boosted,D.rules.advance.distance+(unit.upgrades.speed||0)+3);
      const score=keys=>A.chooseMove(state,unit,keys,D,E,true)?.score??-Infinity;
      if(score(extra.keys())>score(standard.keys())+20){const card=getTactic("full-system-burn",unit.team);showAiTacticCard(card,()=>{uniUseTactic(card,unit);aiWaitForSettled(unit,onComplete);});return;}
    }
    if((unit?.originalId||unit?.id)!=="mechazawa"||!canUseCommandAbility(unit,unit.command)){onComplete();return;}
    const choice=aiMotorcycleChoice(unit);
    if(!choice){onComplete();return;}
    aiPreferredTargetKey=E.key(choice.q,choice.r);
    addLog(`AI · ใช้ Command ${unit.command.name} เพื่อเคลื่อนที่แยกก่อน Advance`);renderAll();
    useUnitAbility(unit,1);
    aiWaitForSettled(unit,onComplete);
  }

  function aiMotorcycleChoice(unit){
    if((unit?.originalId||unit?.id)!=="mechazawa"||unit.zone!=="board")return null;
    const reachable=E.reachable(state,unit,2);
    const choice=A.chooseMove(state,unit,reachable.keys(),D,E,false);
    const currentScore=A.positionScore(state,unit,unit.q,unit.r,D,E);
    return choice&&choice.score>=currentScore+6?choice:null;
  }

  function aiAdvance(unit,onComplete) {
    if(unit.statuses.slow){handleAction("advance");scheduleAiCallback(onComplete,AI_PACE.between);return;}
    const allowance=D.rules.advance.distance+(unit.upgrades.speed||0)+(unit.movementBonus||0);
    const reachable=E.reachable(state,unit,allowance);
    let choice=A.chooseMove(state,unit,reachable.keys(),D,E,!onBase(unit)),claudeChoice=false;
    if((unit.originalId||unit.id)==="delta-plus"&&unit.energy>0&&!uniCombatBlocked(unit.team)&&reachable.size){const path=E.bestMovementPath(state,unit,allowance,{},null,E.allEnemies(state,unit),h=>A.positionScore(state,unit,h.q,h.r,D,E)*.3);if(path){const h=path.at(-1),targets=E.pathAdjacentTargets(path,E.allEnemies(state,unit));if(targets.length){const candidate={...h,score:A.positionScore(state,unit,h.q,h.r,D,E)+targets.length*24};if(state.aiMode!=="hard"||(!E.carriedObjective(state,unit)||A.strategicContext(state,unit.team,E).posture!=="defend")&&candidate.score>(choice?.score??-Infinity))choice=candidate;}}}
    const currentScore=unit.zone==="board"?A.positionScore(state,unit,unit.q,unit.r,D,E):-Infinity;
    const mustMove=onBase(unit);
    if(claudePlan&&"move" in claudePlan){
      const m=claudePlan.move;
      if(Array.isArray(m)&&reachable.has(E.key(m[0],m[1]))&&!(m[0]===unit.q&&m[1]===unit.r)){choice={q:m[0],r:m[1]};claudeChoice=true;}
      else if(!mustMove){onComplete();return;}
    }
    if(!choice&&mustMove){resolveBlockedDeployment(unit);return;}
    if(!choice||(!claudeChoice&&!mustMove&&choice.q===unit.q&&choice.r===unit.r)||(!claudeChoice&&!mustMove&&choice.score<currentScore+4)){
      onComplete();return;
    }
    const started=startMove(allowance,D.rules.advance.timeline,"Advance",moved=>afterUnitMove(unit,"advance",onComplete,moved));
    if(!started){onComplete();return;}
    aiPreferredTargetKey=E.key(choice.q,choice.r);
    scheduleAiResolveMode();
  }

  function aiUseTactic(unit,onComplete) {
    if(state.activation.tacticUsed[unit.team]){onComplete();return;}
    if(claudePlan?.action){
      const id=claudePlan.action.tactic,card=id&&inHand(unit.team,id)?getTactic(id,unit.team):null;
      if(!card||commandTacticIssue(card,unit)){onComplete();return;}
      showAiTacticCard(card,()=>{addLog(`AI · ใช้ Tactic ${card.name}`);renderAll();useCommandTactic(card);aiWaitForSettled(unit,onComplete);});
      return;
    }
    const card=A.chooseCommandTactic(state,unit,D,E,candidate=>!commandTacticIssue(candidate,unit));
    if(!card||commandTacticIssue(card,unit)){onComplete();return;}
    const specialAttack=A.tacticAttacksFrom(state,unit,D,E)[0],ordinary=A.chooseAttack(state,unit,D,E);
    // Do not spend a generic Command before a high-value special attack.
    if(specialAttack&&specialAttack.score>(ordinary?.score??0)+25&&specialAttack.score-(ordinary?.score??0)>A.commandTacticScore(state,unit,card,D,E)*0.65){onComplete();return;}
    addLog(`AI · เลือกใช้ Tactic ${card.name} — รอผู้เล่นปิดการ์ด`);renderAll();
    showAiTacticCard(card,()=>{
      addLog(`AI · ใช้ Tactic ${card.name}`);renderAll();
      useCommandTactic(card);
      aiWaitForSettled(unit,onComplete);
    });
  }

  function aiAbilityChoice(unit) {
    const command1=unit.command;
    const command2=unit.command2;
    const can1=canUseCommandAbility(unit,command1);
    if((unit.originalId||unit.id)==="torohachi"){
      if(can1&&state.garrisons.some(g=>g.team===unit.team&&uniInRange(unit,g,3)))return {slot:1,score:82};
      if(canUseCommandAbility(unit,command2)&&unit.upgrades.strength>0&&uniTargets(unit).some(t=>t.team===unit.team&&t.londoBell))return {slot:2,score:44};return null;
    }
    if(unit.rwsType){
      const remote=E.ownRws(state,unit),slot=unit.rwsType==="isvara"?2:1,ability=slot===2?unit.command2:unit.command;
      if(canUseCommandAbility(unit,ability)){
        const cells=E.rwsDestinations(state,unit,remote);const best=Math.max(-Infinity,...cells.map(h=>exPlacementScore(unit,remote,h)));
        const current=remote?.zone==="board"?exPlacementScore(unit,remote,remote):-Infinity;
        if(cells.length&&(remote.zone!=="board"||best>current+4))return {slot,score:remote.zone!=="board"?58:49};
      }
      if(unit.rwsType==="isvara"&&can1&&E.livingEnemies(state,unit).some(t=>E.distance(unit,t)===1&&!t.statuses.fracture))return {slot:1,score:45};return null;
    }
    const can2=canUseCommandAbility(unit,command2);
    if((unit?.originalId||unit?.id)==="gundam-vidar"){
      if(can2&&state.objectives.filter(objective=>objective.owner===unit.team).length>=2)return {slot:2,score:55};
      if(can1&&E.allEnemies(state,unit).some(target=>E.distance(unit,target)===1))return {slot:1,score:52};
      return null;
    }
    if((unit?.originalId||unit?.id)==="barbatos-lupus-rex"){
      const rexReady=A.attacksFrom(state,unit,D,E).some(choice=>choice.weapon.id==="rex-claws");
      return can2&&!rexReady&&unit.hp>3&&E.livingEnemies(state,unit).length?{slot:2,score:40}:null;
    }
    if(!can1)return null;
    if((unit?.originalId||unit?.id)==="gundam")return state.units.some(target=>target.team===unit.team&&target.zone==="board"&&E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target)&&totalUpgrades(target)<=1)?{slot:1,score:42}:null;
    if((unit?.originalId||unit?.id)==="guncannon")return E.livingEnemies(state,unit).some(target=>E.distance(unit,target)<=3&&E.hasLineOfSight(state,unit,target))?{slot:1,score:48}:null;
    if((unit?.originalId||unit?.id)==="guntank"){const score=E.livingEnemies(state,unit).filter(target=>E.distance(unit,target)<=4&&E.hasLineOfSight(state,unit,target)).length*24;return score?{slot:1,score}:null;}
    if((unit?.originalId||unit?.id)==="chars-zaku")return A.attacksFrom(state,unit,D,E).some(choice=>choice.weapon.id===unit.weapons[0].id)?{slot:1,score:58}:null;
    if((unit?.originalId||unit?.id)==="zaku-line"){
      const damaged=E.livingEnemies(state,unit).filter(target=>target.hp<target.maxHp);
      const reachable=E.reachable(state,unit,5,{ignoreElevation:true});
      return [...reachable.keys()].some(value=>{const [q,r]=E.fromKey(value);return damaged.some(target=>E.distance({q,r},target)<E.distance(unit,target));})?{slot:1,score:38}:null;
    }
    if((unit?.originalId||unit?.id)==="zaku-enforcer")return adjacentObjectives(unit).some(objective=>objective.owner!==unit.team)?{slot:1,score:95}:null;
    if((unit?.originalId||unit?.id)==="wing-zero-ew")return A.attacksFrom(state,unit,D,E).length?{slot:1,score:62}:null;
    if((unit?.originalId||unit?.id)==="hero-gundam")return E.livingEnemies(state,unit).length?{slot:1,score:44}:null;
    if((unit?.originalId||unit?.id)==="red-comet-zaku")return A.attacksFrom(state,unit,D,E).length?{slot:1,score:56}:null;
    if((unit?.originalId||unit?.id)==="gundam-epyon")return E.livingEnemies(state,unit).some(target=>E.distance(unit,target)<=2&&E.hasLineOfSight(state,unit,target)&&!Object.values(target.statuses||{}).some(Boolean))?{slot:1,score:48}:null;
    if((unit?.originalId||unit?.id)==="eva-01")return unit.upgrades.shield===0?{slot:1,score:46}:null;
    if((unit?.originalId||unit?.id)==="mazinger-z")return A.attacksFrom(state,unit,D,E).length?{slot:1,score:55}:null;
    if((unit?.originalId||unit?.id)==="gquuuuuux")return A.attacksFrom(state,unit,D,E).length?{slot:1,score:58}:null;
    if((unit?.originalId||unit?.id)==="gfred")return A.attacksFrom(state,unit,D,E).length?{slot:1,score:57}:null;
    if((unit?.originalId||unit?.id)==="mechazawa")return aiMotorcycleChoice(unit)?{slot:1,score:40}:null;
    if(exUnitId(unit)==="dx-guntank"){const w=unit.weapons.find(x=>x.id==="dx-120mm");return w&&!w.dxBase&&!state.activation.actionUsed&&E.legalWeaponTargets(state,unit,{...w,range:w.range+3,ignoreLos:true}).length>E.legalWeaponTargets(state,unit,w).length?{slot:1,score:50}:null;}
    if(exUnitId(unit)==="dx-ball")return (state.rescuedGarrisons?.[unit.team]||0)>0&&state.units.some(u=>u!==unit&&u.team===unit.team&&u.zone==="board"&&u.maxHp-u.hp>=2&&uniInRange(unit,u,3))?{slot:1,score:45}:null;
    if(exUnitId(unit)==="dx-zaku-minelayer")return dxMineSupply(unit)>0&&E.livingEnemies(state,unit).some(t=>E.distance(unit,t)<=5)&&dxMineCells(unit).length?{slot:1,score:42}:null;
    return null;
  }

  function aiAbilityScore(unit) { return aiAbilityChoice(unit)?.score??-Infinity; }

  function aiUseAbility(unit,onComplete,chainDepth=0) {
    if(claudePlan?.action){
      const slot=Number(claudePlan.action.command),ability=slot===2?unit.command2:slot===1?unit.command:null;
      if(chainDepth||!ability||!canUseCommandAbility(unit,ability)){onComplete();return;}
      addLog(`AI · ใช้ Command ${ability.name}`);renderAll();
      const ch=claudePlan.action.commandHex;claudeCommandHexKey=Array.isArray(ch)?E.key(+ch[0],+ch[1]):null;
      useUnitAbility(unit,slot);claudeCommandHexKey=null;aiWaitForSettled(unit,onComplete);return;
    }
    const choice=aiAbilityChoice(unit);
    if(!choice||choice.score<38){onComplete();return;}
    const slot=choice.slot;
    const ability=slot===2?unit.command2:unit.command;
    if((unit?.originalId||unit?.id)==="mechazawa"){
      const choice=aiMotorcycleChoice(unit);
      if(!choice){onComplete();return;}
      aiPreferredTargetKey=E.key(choice.q,choice.r);
    }
    addLog(`AI · ใช้ Command ${ability.name}`);renderAll();
    useUnitAbility(unit,slot);
    aiWaitForSettled(unit,()=>{
      if(((unit?.originalId||unit?.id)==="gundam-vidar"||unit.rwsType==="isvara"||(unit.originalId||unit.id)==="torohachi")&&chainDepth<1&&aiAbilityChoice(unit)?.score>=38){aiUseAbility(unit,onComplete,chainDepth+1);return;}
      onComplete();
    });
  }

  function aiTakePrimary(unit) {
    if(!unit||unit.id!==state.activeUnitId||unit.zone!=="board"){aiBusy=false;return;}
    if(state.activation.actionUsed){aiFinishTurn(unit);return;}
    if(claudePlan?.action){
      // The AI commands the whole activation. A roll that only wounds does not re-ask: the
      // dice paths in the plan already priced success and failure. The ONE mid-activation
      // re-ask is when the planned Primary Action cannot be executed at all (its target is
      // gone, the hex is out of reach, or the text named no action this activation can do);
      // one short "action" question finishes the activation.
      const planned=claudePlan.action.primary;
      if(planned&&claudePrimary(unit,String(planned).trim()))return;
      if(!claudePlan.replanned){
        claudePlan.replanned=true;
        const why=planned?(claudePlan.primaryWhy||"its target is gone or the hex is illegal"):"your answer did not name a Primary Action";
        claudeAudit(unit.id,planned||"(no primary)","replanned",why);
        claudeAsk("action",{...claudeActionOptions(unit),replanBecause:`your planned Primary Action could not be executed: ${why}. Finish the activation with the action that still serves that intent.`,
          plannedPrimary:planned||null,plannedNote:claudePlan.action.note||null},answer=>{
          if(answer)claudePlan.action=answer;
          aiUseTactic(unit,()=>aiWaitForSettled(unit,()=>aiUseAbility(unit,()=>aiWaitForSettled(unit,()=>aiTakePrimary(unit)))));
        });
        return;
      }
    }
    const normalAttack=A.chooseAttack(state,unit,D,E);
    const tacticAttack=A.tacticAttacksFrom?.(state,unit,D,E)?.[0]||null;
    const attack=tacticAttack&&(!normalAttack||tacticAttack.score>normalAttack.score)?tacticAttack:normalAttack;
    const dashAllowance=D.rules.dash.distance+dashBonus(unit);
    const dashReachable=E.reachable(state,unit,dashAllowance);
    const carrying=!!E.carriedObjective(state,unit);
    const hardObjective=carrying?null:A.chooseObjectiveMove?.(state,unit,dashReachable.keys(),D,E)||null;
    const strategy=state.aiMode==="hard"?A.strategicContext(state,unit.team,E):null;
    const lateObjective=state.aiMode==="hard"&&(state.round||1)>=8;
    const objectiveUrgency=lateObjective&&strategy?.posture==="attack"?24:0;
    const objectiveBeatsAttack=hardObjective&&["capture","neutralize"].includes(hardObjective.action)&&hardObjective.gain>=18&&hardObjective.objectiveScore+objectiveUrgency>=(attack?.score??0)+(lateObjective?-6:8);
    if(objectiveBeatsAttack){
      addLog(`AI ${state.aiMode==="hard"?"HARD":"NORMAL"} · ${unit.name} เลือก ${hardObjective.action==="capture"?"ยึด":"ล้าง"} Objective แทนการโจมตี`);renderAll();
      const started=startMove(dashAllowance,D.rules.dash.timeline,"Dash",moved=>afterUnitMove(unit,"dash",null,moved),{primaryAction:true});
      if(started){
        aiPreferredTargetKey=E.key(hardObjective.q,hardObjective.r);
        scheduleAiResolveMode();
        aiWaitForSettled(unit,()=>aiFinishTurn(unit));return;
      }
    }
    const rescue=state.garrisons.filter(garrison=>garrison.team===unit.team&&E.distance(unit,garrison)<=1).sort((a,b)=>E.distance(unit,a)-E.distance(unit,b))[0];
    if(rescue&&(!attack||attack.score<68)){
      claudeIntentDone(unit,"rescue");
      addLog(`AI · ${unit.name} เลือก Rescue เพื่อทำคะแนน`);renderAll();
      rescueGarrison(unit,1,true);
      if(mode)scheduleAiResolveMode();
      aiWaitForSettled(unit,()=>aiFinishTurn(unit));
      return;
    }
    const strategicDash=state.aiMode==="hard"?A.chooseMove(state,unit,dashReachable.keys(),D,E,false):null;
    const strategicCurrent=state.aiMode==="hard"?A.positionScore(state,unit,unit.q,unit.r,D,E):0;
    const strategyAction=state.aiMode==="hard"?A.strategicPrimary(state,unit,attack,strategicDash,strategicCurrent,D,E):null;
    if(strategyAction==="dash"&&!carrying&&strategicDash){
      const started=startMove(dashAllowance,D.rules.dash.timeline,"Dash",moved=>afterUnitMove(unit,"dash",null,moved),{primaryAction:true});
      if(started){
        aiPreferredTargetKey=E.key(strategicDash.q,strategicDash.r);scheduleAiResolveMode();aiWaitForSettled(unit,()=>aiFinishTurn(unit));return;
      }
    }
    if(strategyAction==="hold"){
      handleAction("energize");scheduleAiCallback(()=>aiFinishTurn(unit),AI_PACE.between);return;
    }
    if(attack){aiRunAttack(unit,attack);return;}
    const dashChoice=state.aiMode==="hard"?strategicDash:A.chooseMove(state,unit,dashReachable.keys(),D,E,false);
    const currentScore=state.aiMode==="hard"?strategicCurrent:A.positionScore(state,unit,unit.q,unit.r,D,E);
    // Dash costs real Timeline, so the AI only spends it when the destination is
    // materially better than staying put. Item pickups and objective pressure are
    // already reflected in positionScore and can justify the spend.
    if(!carrying&&dashChoice&&dashChoice.score>=currentScore+14){
      const started=startMove(dashAllowance,D.rules.dash.timeline,"Dash",moved=>afterUnitMove(unit,"dash",null,moved),{primaryAction:true});
      if(started){claudeIntentDone(unit,"dash");
        aiPreferredTargetKey=E.key(dashChoice.q,dashChoice.r);
        scheduleAiResolveMode();
        aiWaitForSettled(unit,()=>aiFinishTurn(unit));return;
      }
    }
    claudeIntentDone(unit,"energize");
    handleAction("energize");
    scheduleAiCallback(()=>aiFinishTurn(unit),AI_PACE.between);
  }

  function aiRunAttack(unit,attack) {
    const beginChosenAttack=()=>{
      claudeIntentDone(unit,"attack");
      addLog(`AI · ${unit.name} เลือก ${attack.weapon.name}`);renderAll();
      aiPreferredTargetKey=E.key(attack.target.q,attack.target.r);
      aiAttackResolving=true;
      if(!beginAttack(attack.weapon,{rotation:attack.rotation,onDeclare:attack.tactic?()=>markCommand({...attack.tactic,ownerTeam:unit.team}):null,onComplete:()=>{aiAttackResolving=false;}}))aiAttackResolving=false;
      scheduleAiResolveMode();
      aiWaitForSettled(unit,()=>aiUseAnnihilateFollowUp(unit));
    };
    if(attack.tactic){
      addLog(`AI · เลือกใช้ Tactic ${attack.tactic.name} — รอผู้เล่นปิดการ์ด`);renderAll();
      showAiTacticCard(attack.tactic,beginChosenAttack);
    }else beginChosenAttack();
  }

  // --- VS CLAUDE: legal options for Claude and carrying out its answer ---
  function claudeActive(team) { return claudeMatch&&isAiTeam(team)&&team===aiTeam&&!!globalThis.GA_CLAUDE; }
  // The offered card an answer names. Models copy the whole offered line ("id: Name [RESPONSE] - text") or the printed
  // name; an exact-id match read those as a pass and the card was lost (5 of 25 plays, audit 2026-12-22).
  function claudeCardChoice(cards,use) {
    const t=String(use??"").trim().toLowerCase(),head=t.split(":")[0].trim();
    return cards.find(c=>[t,head].includes(String(c.id).toLowerCase())||t===String(c.name).toLowerCase())||null;
  }
  function claudeAsk(kind,payload,done) {
    const epoch=gameEpoch;claudeWaiting=true;document.body.classList.add("claude-thinking");
    globalThis.GA_CLAUDE.ask(kind,payload).catch(()=>null).then(answer=>{
      claudeWaiting=false;document.body.classList.remove("claude-thinking");
      if(epoch===gameEpoch&&state?.status==="playing")done(answer||null);
    });
  }
  function claudeHexNote(q,r) {
    const f=featureAt(q,r),hex=state.board[E.key(q,r)];
    return `${q},${r}${hex?.elevation?` elev${hex.elevation}`:""}${hex?.terrain&&hex.terrain!=="ground"?` ${hex.terrain}`:""}${f&&!["base","garrison"].includes(f.type)?` ${f.type}`:""}${(state.interactionPoints||[]).some(p=>p.q===q&&p.r===r)?" interaction-point(+2 Fusion Charges)":""}`;
  }
  // Challenge (printed on e.g. Guncannon [In Position], Gundam [Elite Mobile Suit], GM, Gundam Aerial): "[Before Attack Roll] If this
  // unit is not defending, swap it with a defending ally within [Range 2]. This unit becomes the defender." The engine also needs
  // LoS and no Base (E.challengePairs). Interception gives it to any unit, Bold Stand gives GM Range 4: counted only while that
  // card is in their open deck, unplayed, and they hold cards (the hand stays hidden). Game 2026-12-19: the AI never saw it coming.
  function claudeChallengeNote(attacker,a) {
    const side=a.target?.team;if(!side||side===attacker.team)return "";
    const defs=[a.target,...(a.aoeTargets||[]).map(id=>state.units.find(u=>u.id===id)||(state.rws||[]).find(u=>u.id===id))].filter((t,i,l)=>t&&t.team===side&&l.indexOf(t)===i);
    if(E.responsesBlocked(attacker,defs,side))return "";
    const open=id=>(state.hands?.[side]||[]).length>0&&deckList(side).includes(id)&&!isUsed(id,side);
    const gms=open("bold-stand")?state.units.filter(u=>u.team===side&&dxIs(u,"dx-gm")):[],keep=gms.map(u=>u.challengeRange);
    let pairs=[];
    try{gms.forEach(u=>u.challengeRange=4);pairs=E.challengePairs(state,defs,side).filter(p=>p.unit.challenge||open("interception"));}
    finally{gms.forEach((u,i)=>u.challengeRange=keep[i]);}
    const notes=pairs.slice(0,3).map(({unit:c,defender:d})=>{
      let st=null;
      try{E.swapChallenge(c,d);st=A.attackOutcomeStats?.(state,attacker,c,a.weapon,E);}finally{E.swapChallenge(c,d);}
      const via=!c.challenge?"with Interception, not played yet":E.distance(c,d)>2?"with Bold Stand (Range 4), not played yet":"its own Challenge ability";
      return `${c.name} HP${c.hp} swaps onto ${d.q},${d.r} and takes this attack instead of ${d.weapons?d.name:"the Garrison"} (${via}${st?`; vs it ~${(+st.expectedTaken||0).toFixed(1)} dmg, kill ${Math.round((st.killChance||0)*100)}%`:""})`;
    });
    return notes.length?` · enemy may CHALLENGE before the roll: ${notes.join(" / ")}`:"";
  }
  // Dice outcome paths for one attack: what a kill gains and what the target does back if it
  // survives. Precomputed, so the AI commits to a plan knowing both endings without a re-ask.
  function claudeDicePath(unit,a,memo) {
    const t=a.target;
    if(!t||!t.weapons)return {onKill:t?.entityType==="rws"?"+0 VP":"+2 VP"};
    const carried=E.carriedObjective(state,t);
    const onKill=`+${t.vp||0} VP${carried?`, it drops ${carried.id||"the crate"}`:""}`;
    memo=memo||new Map();
    if(!memo.has(t.id))memo.set(t.id,claudeReachAttacks(t));
    const back=memo.get(t.id).find(x=>x.target.id===unit.id);
    return {onKill,onFail:back?`it hits back ~${(+back.expectedDamage||0).toFixed(1)} dmg kill ${Math.round((back.killChance||0)*100)}% on its next activation`:"it cannot hit back from where it stands"};
  }
  // One compact attack line: identity, dice paths, and (own attacks) who could Challenge the
  // target before the roll. Replaces the old verbose attack prose.
  function claudeAttackLine(attacker,a,i,fromHex,ctx) {
    ctx=ctx||{};
    const t=a.target,name=t.weapons?t.name:t.entityType==="rws"?`RWS ${t.name}`:"Garrison";
    const p=claudeDicePath(attacker,a,ctx.memo),aoe=(a.aoeTargets||[]).length>1?` AoE×${a.aoeTargets.length}`:"";
    const chal=fromHex===undefined?claudeChallengeNote(attacker,a):"";
    const g=ctx.gap?.(a.weapon.timeline);
    const gapTxt=g&&g.n?` | gap: ${g.n} enemy act${g.n>1?"s":""} before you again${g.kill?`, counter-kill ${g.kill}%`:": no kill threat"}`:"";
    return `A${i}${fromHex?` (from ${fromHex})`:""}: ${a.tactic?`[Tactic ${a.tactic.name}] `:""}${a.weapon.name} TL${a.weapon.timeline} S${a.weapon.strength} -> ${name} at ${t.q},${t.r} HP${t.hp} VP${t.vp??(t.weapons||t.entityType==="rws"?0:2)}${aoe} | kill ${Math.round((a.killChance||0)*100)}% avg ${(+a.expectedDamage||0).toFixed(1)} | if kill: ${p.onKill}${p.onFail?` | if fail: ${p.onFail}`:""}${gapTxt}${chal?` | ${chal}`:""}`;
  }
  function claudeAttacks(unit) { const legal={includeBlockedGarrison:true};return [...A.attacksFrom(state,unit,D,E,legal),...(A.tacticAttacksFrom?.(state,unit,D,E,legal)||[])]; }
  // Best attack per target over the unit's whole free Advance, kept as attack objects with the
  // hex each was computed from (weapons only, so the opponent's hidden hand stays hidden).
  function claudeReachAttacks(u) {
    const allowance=D.rules.advance.distance+(u.upgrades?.speed||0)+(u.movementBonus||0),at={q:u.q,r:u.r},best=new Map();
    try{
      for(const k of [E.key(u.q,u.r),...E.reachable(state,u,allowance).keys()]){
        const [q,r]=E.fromKey(k);Object.assign(u,{q,r});
        for(const a of A.attacksFrom(state,u,D,E,{includeBlockedGarrison:true})){a.from=[q,r];const p=best.get(a.target.id);
          if(!p||a.killChance>p.killChance||(a.killChance===p.killChance&&a.expectedDamage>p.expectedDamage))best.set(a.target.id,a);}
      }
    }finally{Object.assign(u,at);}
    return [...best.values()];
  }
  // A few steps ahead without a search: the best hits a unit can make on its next activation
  // (free Advance, then a weapon attack). shortcut: ignores Dash-then-no-attack and Slow.
  function claudeNextHits(u) {
    const all=claudeReachAttacks(u).sort((a,b)=>b.killChance-a.killChance||b.expectedDamage-a.expectedDamage);
    // Units first (the trades to plan around), then the best Garrison/RWS hit.
    return [...all.filter(a=>a.target.weapons).slice(0,2),...all.filter(a=>!a.target.weapons).slice(0,1)].map(a=>{
      const t=a.target,name=t.weapons?t.name:`${t.entityType==="rws"?`RWS ${t.name}`:"Garrison"} at ${t.q},${t.r}`;
      return `${name} HP${t.hp} (${a.weapon.name} TL${a.weapon.timeline}: ~${(+a.expectedDamage||0).toFixed(1)} dmg, kill ${Math.round((a.killChance||0)*100)}%)`;
    });
  }
  function claudeLookahead(unit) {
    const me=unit.team,phaseEnd=state.phase*10,supply=E.supplyScenario(state),board=state.units.filter(u=>u.zone==="board");
    const side=u=>u.team===me?"your":"enemy",acts=u=>`acts tick ${u.nextAt}${u.nextAt>phaseEnd?" (not again this phase)":""}`;
    const nextActivations=board.filter(u=>u.id!==unit.id).sort((a,b)=>a.nextAt-b.nextAt).map(u=>{
      const hits=claudeNextHits(u);
      const st=Object.keys(u.statuses||{}).filter(k=>u.statuses[k]),mv=D.rules.advance.distance+(u.upgrades?.speed||0)+(u.movementBonus||0);
      return `${side(u)} ${u.name} HP${u.hp}/${u.maxHp} at ${u.q},${u.r}, moves ${mv} (+${D.rules.dash.distance+dashBonus(u)} Dash)${st.length?`, ${st.join("/")}`:""}, ${acts(u)}: ${hits.length?"can then hit "+hits.join(" / "):"no attack next activation"}`;
    });
    // Movement cost to each hex (terrain-aware), to count activations to an Objective.
    const costs=new Map(board.map(u=>[u.id,E.reachable(state,u,12,{ignoreEngagement:true})]));
    const objectives=state.objectives.map(o=>{
      const reach=board.map(u=>{
        const adv=D.rules.advance.distance+(u.upgrades?.speed||0)+(u.movementBonus||0),dash=D.rules.dash.distance+dashBonus(u);
        let cost=E.distance(u,o)<=(supply?0:1)?0:Infinity;
        for(const [k,c] of costs.get(u.id)){const [q,r]=E.fromKey(k);if(c<cost&&E.distance({q,r},o)<=(supply?0:1))cost=c;}
        if(cost>12)return null;
        const how=cost===0?"already there":cost<=adv?"1 activation (Advance)":cost<=adv+dash?"1 activation (Advance+Dash, +2 TL)":`${Math.ceil(cost/(adv+dash))} activations`;
        return {cost,text:`${side(u)} ${u.name} ${how}, ${acts(u)}`};
      }).filter(Boolean).sort((a,b)=>a.cost-b.cost).slice(0,4).map(x=>x.text);
      const holder=o.owner?(o.owner===me?"you":"enemy"):"nobody";
      return `${o.id} (${E.objectiveVp(o)} VP) at ${o.q},${o.r}, held by ${holder}${o.carrierId?` (carried by ${state.units.find(u=>u.id===o.carrierId)?.name})`:""}: ${reach.join(" · ")||"nobody close"}`;
    });
    return {now:`Timeline tick ${state.currentTick}; Phase ${state.phase} ends after tick ${phaseEnd} and Objectives score then`,
      objectiveRule:supply?"Azure Fang: pick up by ending on the hex; Dash, Push, Pull or defeat drops it; 5 VP per carried crate at Phase end":({
        "operation-lockdown":"Operation Lockdown: contest by ending an activation on or next to it; Objective 1 = 8 VP, 2-4 = 5 VP at Phase end. Impassable hexes: only Hover passes, nobody ends there",
        "operation-gravedigger":"Operation Gravedigger: contest by ending an activation on or next to it; Objective 1 = 5 VP, 2-3 = 8 VP at Phase end. Minovsky Particles: -2 Accuracy for non-adjacent attacks into or out of them. End a move on an Interaction Point for 2 Fusion Charges (Command: place up to 2 within Range 3; an enemy ending a move on/next to one takes Damage 1 + Fracture)",
        "shattered-vortex":"Shattered Vortex: contest by ending an activation on or next to it; contesting an enemy Objective takes it straight over; 5 VP each at Phase end. Holding all 4 Nodes (Objectives 2-5) once: +8 VP. Singularity (Objective 1) pulses at end of ticks 5/10/15/20: its holder picks the effect and earns Data Cores (2=3 VP, 3=6, 4=10)"
      })[state.scenarioId]||"Sleeping Leviathan: contest by ending an activation on or next to it; held Objectives score at Phase end",
      nextActivations,objectives};
  }
  // What ending a move on a hex means, in numbers: the Objectives it contests, and each enemy's best
  // hit on this unit there at its next activation (free Advance + weapon). The model misjudged hex
  // geometry: it farmed 100%-kill 2 VP Garrisons over flags and walked into counter-kills.
  // Also counts what the enemy can do around the hit (Mark's game 2026-12-18 lost Aerial twice on "safe"/0% hexes):
  // free Command moves (Alaya Move 2), Command push + collision, repeat-on-Crit weapons, and the biggest
  // attacker boost among their not-played open-deck cards while they hold cards.
  // shortcut: ignores enemy Dash-then-attack and Reserve deploys (Challenge: claudeChallengeNote + cover in claudeHexStakes); upgrade if threats are still misread.
  function claudeEnemyReach(unit) {
    const CLAUDE_ATTACK_BOOSTS={"limiter-release":3,"linked-strike":3,"breaking-blow":2,"formative-strength":2,"systematic-elimination":4};
    return state.units.filter(e=>e.team!==unit.team&&e.zone==="board").map(e=>{
      const cmds=[e.command,e.command2].filter(a=>a&&(a.energy||0)<=(e.energy||0)),txt=a=>a.textEn||"";
      const freeMove=Math.max(0,...cmds.map(a=>+(/\bMoves? (\d)/.exec(txt(a))?.[1]||0)));
      // Any affordable Command that adds Strength (Alaya Move 2 +1, Wing Zero Full Power +3).
      const strengthCmd=cmds.map(a=>({a,n:+(/this unit gains \[Strength \+(\d)\]/i.exec(txt(a))?.[1]||0)})).sort((x,y)=>y.n-x.n)[0],freeStrength=strengthCmd?.n||0;
      const push=cmds.find(a=>/Push \d/.test(txt(a)));
      const card=(state.hands?.[e.team]||[]).length?deckList(e.team).filter(id=>CLAUDE_ATTACK_BOOSTS[id]&&!isUsed(id,e.team)).sort((a,b)=>CLAUDE_ATTACK_BOOSTS[b]-CLAUDE_ATTACK_BOOSTS[a])[0]:null;
      const adv=D.rules.advance.distance+(e.upgrades?.speed||0)+(e.movementBonus||0)+freeMove;
      return {e,hexes:[{q:e.q,r:e.r},...[...E.reachable(state,e,adv).keys()].map(k=>{const [q,r]=E.fromKey(k);return {q,r};})],range:Math.max(1,...e.weapons.map(weaponRange)),
        freeMove,freeStrength,strengthName:freeStrength?strengthCmd.a.name:"",push,boost:card?{name:getTactic(card,e.team)?.name||card,str:CLAUDE_ATTACK_BOOSTS[card]}:null,
        repeat:e.weapons.filter(w=>/repeat/i.test(w.critical||"")).map(w=>w.name)};
    });
  }
  function claudeHexStakes(unit,q,r,reach) {
    const supply=E.supplyScenario(state),out=[],at={q:unit.q,r:unit.r},crate=E.carriedObjective(state,unit),hitters=[];
    // Game 2026-12-19 09:43: Pharact read "2% (49% with Systematic Elimination)" per enemy and stayed; Wing Zero + Vidar together were ~80%+.
    const myNext=Math.max(unit.nextAt||0,(state.currentTick||0)+2),dist=a=>A.attackOutcomeStats?.(state,a.e,unit,a.weapon,E)?.takenDist;
    const flags=state.objectives.filter(o=>E.distance({q,r},o)<=(supply?0:1)).map(o=>`${o.id} (${E.objectiveVp(o)} VP, ${o.owner?(o.owner===unit.team?"yours":"enemy's"):"open"})`);
    try{
      Object.assign(unit,{q,r});
      for(const {e,hexes,range,freeMove,freeStrength,strengthName,push,boost,repeat} of reach){
        const eat={q:e.q,r:e.r},ews=e.weapons,ets=e.tempStrength;let best=null,puller=null;
        const scan=()=>{let top=null;
          for(const h of hexes){
            if((h.q===q&&h.r===r)||E.distance(h,{q,r})>range+1)continue;
            Object.assign(e,h);
            for(const a of A.attacksFrom(state,e,D,E,{includeBlockedGarrison:true})){
              if(a.target!==unit&&!(a.aoeTargets||[]).includes(unit.id))continue;
              if(a.target===unit&&/^(pull|push)/.test(a.weapon.preAttack||"")&&(a.weapon.preAttack.startsWith("push")||E.distance(h,{q,r})>1))puller=puller||a.weapon.name;
              // AoE: one roll, every target in the pattern takes its own full damage (game 2026-12-18 21:16: split damage hid a 34-damage Twin Buster on 3 clumped units).
              const own=a.perTarget?.[unit.id],dmg=own?own.dmg:a.expectedDamage,kill=own?own.kill:a.target===unit?a.killChance:0;
              const mates=(a.aoeTargets||[]).map(id=>state.units.find(u=>u.id===id&&u.team===unit.team&&u!==unit)||(state.rws||[]).find(u=>u.id===id&&u.team===unit.team)).filter(Boolean).map(u=>u.name);
              if(!top||kill>top.kill||(kill===top.kill&&(dmg>top.dmg||dmg===top.dmg&&mates.length>top.mates.length)))top={kill,dmg,w:a.weapon.name,mates,dist:dist({e,weapon:a.weapon})};
            }
          }
          return top;};
        let boosted=null;
        try{
          e.tempStrength=(ets||0)+freeStrength;best=scan();
          if(best&&boost){e.weapons=ews.map(w=>({...w,tacticStrengthBonus:(w.tacticStrengthBonus||0)+boost.str}));boosted=scan();}
        }finally{Object.assign(e,eat);e.weapons=ews;e.tempStrength=ets;}
        const pushHit=push&&hexes.some(h=>E.distance(h,{q,r})===1&&!(h.q===q&&h.r===r));
        const extras=[freeMove?`after a free Move ${freeMove}${freeStrength?` (+${freeStrength} Strength)`:""}`:freeStrength?`with ${strengthName} (+${freeStrength} Strength)`:"",best?.mates?.length?`one AoE roll also hits your ${best.mates.join(", ")} for full damage each: do not stand together in its pattern`:"",best&&repeat.includes(best.w)?`${best.w} attacks AGAIN on a Crit, so real damage can be about double`:"",
          boosted?`with ${boost.name} (+${boost.str} Strength, not played yet) ~${boosted.dmg.toFixed(1)} dmg, kill ${Math.round(boosted.kill*100)}%`:"",
          pushHit?`${push.name} can Push you and deal 1 + 2 collision damage${unit.hp<=3?" = LETHAL at your HP":""}`:"",
          // game 2026-12-19 04:18: AI called 13,7 "safe" (kill 0%) and Epyon's Heat Rod Pull dropped its 5 VP crate on the last tick.
          crate&&(puller||pushHit)?`its ${puller||push.name} ${puller?"Pull":"Push"} makes you DROP your carried crate (-${E.objectiveVp(crate)} VP at Phase end) even with no kill`:""].filter(Boolean);
        if(best?.dist&&e.nextAt<=myNext)hitters.push({e,dist:best.dist,boosted:boosted?.dist,card:boost?.name});
        if(best)out.push(`${e.name} (acts tick ${e.nextAt}) ${best.w} ~${best.dmg.toFixed(1)} dmg, kill ${Math.round(best.kill*100)}%${extras.length?` [${extras.join("; ")}]`:""}`);
        else if(pushHit)out.push(`${e.name} (acts tick ${e.nextAt}) no attack, but ${extras.join("; ")}`);
      }
    }finally{Object.assign(unit,at);}
    // shortcut: ignores Shields/Fracture used up by the first hit and enemies acting twice; upgrade if combined odds look off.
    if(hitters.length>1){
      const plain=claudeKillAll(unit.hp,hitters.map(h=>h.dist)),card=hitters.map((h,i)=>h.boosted?{k:claudeKillAll(unit.hp,hitters.map((x,j)=>j===i?x.boosted:x.dist)),name:h.card,by:h.e.name}:null).filter(Boolean).sort((a,b)=>b.k-a.k)[0];
      out.push(`COMBINED: ${hitters.map(h=>h.e.name).join(" + ")} all act before you (tick ${myNext}+): kill ${Math.round(plain*100)}%${card?`, ${Math.round(card.k*100)}% if ${card.by} also plays ${card.name}`:""}`);
    }
    const engages=(()=>{try{Object.assign(unit,{q,r});return E.engagedEnemies(state,unit).map(e=>e.name);}finally{Object.assign(unit,at);}})();
    // Your own Challenge units that could take a hit for this one here (the AI is asked when the attack comes).
    const cover=out.length?(()=>{try{Object.assign(unit,{q,r});return E.challengePairs(state,[unit],unit.team,true).map(p=>`${p.unit.name} HP${p.unit.hp}`);}finally{Object.assign(unit,at);}})():[];
    if(cover.length)out.push(`cover: your ${cover.join(", ")} can Challenge (swap onto this hex before the roll and take the attack; you are asked when an enemy attacks)`);
    return `${flags.length?` | contests ${flags.join(", ")}`:""}${engages.length?` | engages ${engages.join(", ")}`:""} | ${out.length?`danger (your HP ${unit.hp}): ${out.join("; ")}`:"safe: no enemy can attack or push you here next activation"}`;
  }
  // Probability of being defeated by a sequence of hits (takenDist arrays); shared by the
  // full hex stakes and the one-line brief.
  function claudeKillAll(hpMax,list) {
    let hp=new Array(hpMax+1).fill(0);hp[hpMax]=1;
    for(const d of list){const next=new Array(hpMax+1).fill(0);hp.forEach((p,left)=>{if(!p)return;if(!left){next[0]+=p;return;}d.forEach((q,t)=>{next[Math.max(0,left-t)]+=p*q;});});hp=next;}
    return hp[0];
  }
  // Timeline-gap pricing (user 2026-12-20): after an action costing `cost` TL, how many enemy
  // activations happen before this unit acts again, and their combined kill chance on it where
  // it stands. This is the cost a failed big shot hands the enemy for free - and the reason a
  // skilled player sometimes chips with TL2 instead of killing with TL4.
  function claudeGap(unit,cost,reach,memo) {
    reach=reach||claudeEnemyReach(unit);memo=memo||new Map();
    const end=(state.currentTick||0)+Math.max(1,cost||1);
    const inGap=state.units.filter(e=>e.team!==unit.team&&e.zone==="board"&&e.weapons&&e.nextAt<=end);
    const hitters=[];
    for(const {e,hexes,range} of reach){
      if(!inGap.some(x=>x.id===e.id))continue;
      if(memo.has(e.id)){const m=memo.get(e.id);if(m)hitters.push(m);continue;}
      const eat={q:e.q,r:e.r},ews=e.weapons;let top=null;
      try{
        for(const h of hexes){
          if(E.distance(h,unit)>range+1)continue;
          Object.assign(e,h);
          for(const a of A.attacksFrom(state,e,D,E,{includeBlockedGarrison:true})){
            if(a.target!==unit&&!(a.aoeTargets||[]).includes(unit.id))continue;
            const own=a.perTarget?.[unit.id],kill=own?own.kill:a.target===unit?a.killChance:0;
            if(!top||kill>top.kill)top={kill,dist:a.takenDist};
          }
        }
      }finally{Object.assign(e,eat);e.weapons=ews;}
      const dist=top?(top.dist||A.attackOutcomeStats?.(state,e,unit,e.weapons.find(w=>w.name===top.w)||e.weapons[0],E)?.takenDist):null;
      memo.set(e.id,dist);if(dist)hitters.push(dist);
    }
    return {n:inGap.length,kill:hitters.length?Math.round(claudeKillAll(unit.hp,hitters.filter(Boolean))*100):0};
  }
  // One gap lookup per distinct TL cost per prompt.
  function claudeGapMemo(unit,reach) {
    const cache=new Map(),memo=new Map();
    return tl=>{tl=Math.max(1,tl|0);if(!cache.has(tl))cache.set(tl,claudeGap(unit,tl,reach,memo));return cache.get(tl);};
  }
  // Compact one-line hex brief for the FREQUENT prompts (activation, action, free moves):
  // position, what the hex contests, engagement, the single worst enemy hit and one combined
  // number — instead of the per-enemy prose wall, which grew the prompts and made weak models
  // over-react to small percentages (user 2026-12-20: drop/optimize the risk percentages).
  const claudeBrief=(unit,q,r,reach)=>claudeHexFacts(unit,q,r,reach).text;
  function claudeHexFacts(unit,q,r,reach) {
    const supply=E.supplyScenario(state);
    const flags=state.objectives.filter(o=>E.distance({q,r},o)<=(supply?0:1)).map(o=>`${o.id}(${E.objectiveVp(o)}VP,${o.owner?(o.owner===unit.team?"ours":"enemy"):"open"})`);
    const crate=E.carriedObjective(state,unit),at={q:unit.q,r:unit.r},hitters=[];
    let worst=null;
    try{
      Object.assign(unit,{q,r});
      for(const {e,hexes,range} of reach){
        const eat={q:e.q,r:e.r},ews=e.weapons;let top=null;
        try{
          for(const h of hexes){
            if((h.q===q&&h.r===r)||E.distance(h,{q,r})>range+1)continue;
            Object.assign(e,h);
            for(const a of A.attacksFrom(state,e,D,E,{includeBlockedGarrison:true})){
              if(a.target!==unit&&!(a.aoeTargets||[]).includes(unit.id))continue;
              const own=a.perTarget?.[unit.id],dmg=own?own.dmg:a.expectedDamage,kill=own?own.kill:a.target===unit?a.killChance:0;
              if(!top||kill>top.kill||(kill===top.kill&&dmg>top.dmg))top={kill,dmg,w:a.weapon.name,dist:a.takenDist};
            }
          }
        }finally{Object.assign(e,eat);e.weapons=ews;}
        if(top){hitters.push({e,dist:top.dist||A.attackOutcomeStats?.(state,e,unit,e.weapons.find(w=>w.name===top.w)||e.weapons[0],E)?.takenDist});
          if(!worst||top.kill>worst.kill||(top.kill===worst.kill&&top.dmg>worst.dmg))worst={...top,who:e.name,id:e.id,tick:e.nextAt};}
      }
    }finally{Object.assign(unit,at);}
    const engages=(()=>{try{Object.assign(unit,{q,r});return E.engagedEnemies(state,unit).map(e=>e.name);}finally{Object.assign(unit,at);}})();
    const myNext=Math.max(unit.nextAt||0,(state.currentTick||0)+2),before=hitters.filter(h=>h.e.nextAt<=myNext&&h.dist);
    const parts=[claudeHexNote(q,r)];
    if(flags.length)parts.push(`contests ${flags.join(", ")}`);
    if(engages.length)parts.push(`engages ${engages.join(", ")}`);
    if(worst)parts.push(`worst: ${worst.who} (tick ${worst.tick}) ${worst.w} ~${worst.dmg.toFixed(1)} dmg kill ${Math.round(worst.kill*100)}%`);
    // The crate-drop trap kept from the full stakes: a Push/Pull hex can cost the carried Objective with no kill at all.
    const push=reach.some(x=>x.push&&x.hexes.some(h=>E.distance(h,{q,r})===1&&!(h.q===q&&h.r===r)));
    if(push)parts.push(crate?`Push/Pull here DROPS your carried crate (-${E.objectiveVp(crate)} VP)`:"Push/Pull here deals collision damage");
    const kill=before.length?claudeKillAll(unit.hp,before.map(h=>h.dist)):0;
    if(before.length>1)parts.push(`combined kill ${Math.round(kill*100)}% if all ${before.length} act before you`);
    return {text:parts.join(" | "),note:claudeHexNote(q,r),flags,engages,worst,kill,push,crate:!!crate,dmg:worst?.dmg||0};
  }
  // Response timing: what happens to the AI's defender if it passes now. Who can hit it again before it acts,
  // with kill chances at its HP after this hit, and which of them ban Responses (Unicorn's Newtype Destroyer):
  // the card can wait for a later hit only if that hit allows Responses. Also every unit's next activation,
  // so the AI sees a counter-kill on an attacker that just spent big TL.
  function claudeResponseStakes(def,effective) {
    if(!def?.weapons||!isAiTeam(def.team)||def.zone!=="board")return undefined;
    const hp0=def.hp,left=hp0-Math.max(0,effective||0);
    if(left<=0)return {hpLeft:0,note:"defeated by this hit unless a card saves it"};
    try{
      def.hp=left;
      const reach=claudeEnemyReach(def),blockers=reach.filter(x=>E.responsesBlocked(x.e,[def],def.team)).map(x=>x.e.name);
      return {hpLeft:left,yourNextActivation:`tick ${def.nextAt}`,
        threatsHere:claudeHexStakes(def,def.q,def.r,reach).replace(/^ \| /,""),
        enemiesThatBanYourResponses:blockers.length?blockers.map(n=>`${n}: no Response card can be played while it attacks this unit`):"none",
        nextActivations:claudeLookahead(def).nextActivations};
    }finally{def.hp=hp0;}
  }
  function claudeRepositionOptions(unit,m) {
    const reach=claudeEnemyReach(unit);
    return {step:"free move",unit:unit.name,hp:unit.hp,move:m.label||"Move",at:[unit.q,unit.r],
      stay:m.allowStay?`allowed: ${claudeBrief(unit,unit.q,unit.r,reach)}`:"not allowed",
      hexes:[...m.targets].map(k=>{const [q,r]=E.fromKey(k);return claudeBrief(unit,q,r,reach);}),
      dossier:claudeDossier(unit),objectives:claudeLookahead(unit).objectives};
  }
  // Cards that move several units ("Each allied ... unit Moves 1"): each unit's end hexes go in the activation
  // prompt, so one answer (freeMoves) moves them all instead of one prompt per unit (user 2026-12-19).
  // shortcut: matches the printed English wording; a card worded otherwise still asks once per unit.
  function claudeFreeMoveHexes(cards,unit) {
    const out={};
    for(const c of cards){
      const t=String(c?.textEn||""),m=/each allied(?: (.+?))? units? (?:may )?moves? (?:up to )?(\d+)/i.exec(t);
      if(!m)continue;
      const trait=m[1]?.toLowerCase(),ignore=/ignoring/i.test(t),hexes={};
      for(const u of state.units.filter(u=>u.team===unit.team&&u.zone==="board"&&u.weapons&&(!trait||dxTraits(u).some(x=>String(x).toLowerCase()===trait)))){
        const reach=claudeEnemyReach(u),at=`${u.id} (${u.name}${u.id===unit.id?", active: counted from its hex AFTER your Advance":""})`;
        hexes[at]=u.id===unit.id?`Move ${m[2]} from your Advance hex`:[`stay ${claudeHexNote(u.q,u.r)}${claudeBrief(u,u.q,u.r,reach)}`,
          ...[...E.reachable(state,u,+m[2],ignore?{ignoreEngagement:true,ignoreElevation:true,ignoreWater:true}:{}).keys()].map(k=>{const [q,r]=E.fromKey(k);return claudeHexNote(q,r)+claudeBrief(u,q,r,reach);})];
      }
      out[c.id]=hexes;
    }
    return Object.keys(out).length?out:undefined;
  }
  // Forecast (user 2026-12-19): the activation answer may guess what the enemies acting before the AI's next
  // activation will do and plan that activation too. If the human does what it guessed, the engine plays the
  // plan without a prompt. exact = every enemy that acted ended on the guessed hex and hit the guessed unit;
  // close = each within 1 hex, same targets, same engagement with the planned hex; off = anything else.
  // Always asks again on: Phase change, a unit defeated or deployed, any enemy HP change, an enemy Tactic,
  // an Objective or Garrison change, a new status on the active unit, an unguessed enemy acting, an illegal
  // planned hex, or two forecast activations in a row.
  function claudeSnap() {
    return {phase:state.phase,foeCards:[...(state.usedTactics||[])].filter(k=>!k.startsWith(`${aiTeam}:`)).length,
      flags:JSON.stringify((state.objectives||[]).map(o=>[o.id,o.owner??o.team??null,o.carrierId||null])),garrisons:(state.garrisons||[]).map(g=>`${g.id}:${g.hp}`).join(),
      units:Object.fromEntries(state.units.map(u=>[u.id,{zone:u.zone,q:u.q,r:u.r,hp:u.hp,nextAt:u.nextAt,statuses:Object.keys(u.statuses||{}).filter(k=>u.statuses[k]).sort().join()}]))};
  }
  // One plan, not branches: the AI's "next" activation replays without a prompt while nothing
  // on its trigger list happened. The AI itself decides how much enemy deviation it accepts
  // ("flex" ignores positions; "strict" also re-asks when an expected enemy drifts 2+ hexes).
  // Hard triggers for both: new Phase, a defeat or deploy, an enemy Tactics card, an Objective
  // or Garrison change, a new status on the planned unit, an unexpected enemy acting, or an
  // unreachable planned hex.
  function claudeNextCheck(unit,f) {
    if(!f?.snap)return {ok:false,why:["no plan"]};
    const s0=f.snap,s1=claudeSnap(),hard=[],find=id=>state.units.find(u=>u.id===id||u.name===id);
    if(find(f.unit)?.id!==unit.id)hard.push(`plan was for ${f.unit}, ${unit.name} acts`);
    if(s1.phase!==s0.phase)hard.push("new Phase");
    if(claudeForecastStreak>=3)hard.push("3 replays in a row: review the plan");
    if(s1.foeCards!==s0.foeCards)hard.push("the enemy played a Tactics card");
    if(s1.flags!==s0.flags||s1.garrisons!==s0.garrisons)hard.push("an Objective or Garrison changed");
    const expect={};
    for(const x of f.expect||[]){
      if(typeof x==="string"){const e=find(x);if(e)expect[e.id]=null;}
      else if(x&&typeof x==="object"&&find(x.id))expect[find(x.id).id]=Array.isArray(x.to)?{q:+x.to[0],r:+x.to[1]}:null;
    }
    for(const u of state.units){
      const a=s0.units[u.id],b=s1.units[u.id];if(!a)continue;
      if(a.zone!==b.zone){hard.push(`${u.name} ${b.zone==="board"?"deployed":"defeated"}`);continue;}
      if(u.team===unit.team){if(u.id===unit.id&&b.statuses!==a.statuses)hard.push(`${u.name} statuses changed`);continue;}
      const acted=b.nextAt!==a.nextAt||b.q!==a.q||b.r!==a.r;
      if(!acted)continue;
      if(!(u.id in expect)){hard.push(`${u.name} acted, not in expect`);continue;}
      const to=expect[u.id];
      if(f.variability==="strict"&&to){const d=E.distance(to,u);if(d>1)hard.push(`${u.name} ended ${d} hexes from your guess`);}
    }
    if(!hard.length&&Array.isArray(f.move)){
      const allowance=D.rules.advance.distance+(unit.upgrades.speed||0)+(unit.movementBonus||0);
      if(unit.statuses.slow||!E.reachable(state,unit,allowance).has(E.key(+f.move[0],+f.move[1])))hard.push(`planned hex ${f.move} not reachable`);
    }
    return {ok:!hard.length,why:hard};
  }
  // The engine-computed legal actions of EVERY unit on the board, both sides, in activation
  // order — the AI decides top-down from this instead of prose per hex. Enemy hits use printed
  // weapons only; their hidden hand never leaves the engine. enemyCards lists the unplayed cards
  // of their OPEN deck a board unit could legally use, with the chance each is still in hand.
  function claudeDossier(active) {
    const me=aiTeam,foe=me==="fed"?"zeon":"fed",c=globalThis.GA_CUSTOM;
    const board=state.units.filter(u=>u.zone==="board"&&u.weapons).sort((a,b)=>a.nextAt-b.nextAt||String(a.id).localeCompare(String(b.id)));
    const upg=u=>Object.values(u.upgrades||{}).reduce((s,v)=>s+v,0);
    const gapCount=(u,tl)=>{const end=(state.currentTick||0)+Math.max(1,tl||1);
      return state.units.filter(x=>x.zone==="board"&&x.weapons&&x.team!==u.team&&x.nextAt<=end).length;};
    const reach=new Map(),reachOf=u=>{if(!reach.has(u.id))reach.set(u.id,claudeReachAttacks(u));return reach.get(u.id);};
    const hits=(u)=>{
      const here=A.attacksFrom(state,u,D,E,{includeBlockedGarrison:true}).sort((a,b)=>(b.score||0)-(a.score||0)).map(a=>({...a,from:[u.q,u.r]}));
      const key=a=>`${a.weapon.id}|${a.target.id}|${a.rotation??""}|${a.tactic?.id||""}`,seen=new Set(here.map(key));
      const best=reachOf(u).filter(a=>a.from&&(a.from[0]!==u.q||a.from[1]!==u.r)&&!seen.has(key(a)));
      // Every legal weapon-target pair, in the bot's own evaluation order; pointless shots
      // (no kill chance, no damage, no AoE spread) are dropped, not capped.
      const all=[...here,...best].sort((a,b)=>(b.score||0)-(a.score||0))
        .filter(a=>(a.killChance||0)>0||(+a.expectedDamage||0)>=0.5||(a.aoeTargets||[]).filter(id=>state.units.some(x=>x.id===id&&x.team!==u.team)).length>1);
      return all.map((a,i)=>({w:a.weapon.name,tl:a.weapon.timeline,s:a.weapon.strength,tgtId:a.target.id,
        tgt:a.target.weapons?a.target.name:a.entityType==="rws"?`RWS ${a.target.name}`:"Garrison",at:[a.target.q,a.target.r],
        kill:Math.round((a.killChance||0)*100),dmg:+(+a.expectedDamage||0).toFixed(1),from:a.from,gap:gapCount(u,a.weapon.timeline),
        sc:Math.round(a.score||0),top:i===0||undefined}));
    };
    const units=board.filter(u=>u.id!==active?.id).map(u=>({id:u.id,side:u.team===me?"you":"enemy",name:u.name,hp:u.hp,max:u.maxHp,
      at:[u.q,u.r],tl:u.nextAt,st:Object.keys(u.statuses||{}).filter(k=>u.statuses[k]),upg:upg(u),
      reach:D.rules.advance.distance+(u.upgrades?.speed||0)+(u.movementBonus||0),dash:D.rules.dash.distance+dashBonus(u),hits:hits(u)}));
    const open=deckList(foe).filter(id=>!isUsed(id,foe)),inHand=(state.hands?.[foe]||[]).length;
    const foeIds=board.filter(u=>u.team===foe).map(u=>u.originalId||u.id);
    const enemyCards=open.filter(id=>{const k=getTactic(id);return k&&(!c?.eligible||c.eligible(k,foeIds));}).slice(0,9)
      .map(id=>{const k=getTactic(id);return {id,n:k.name,t:k.timing,x:String(k.textEn||k.text||"").slice(0,120),p:Math.round(100*Math.min(1,inHand/Math.max(1,open.length)))};});
    return {units,enemyCards,roster:claudeRoster(),engine:claudeEngine(),bank:claudeBank(active,reachOf),idle:claudeIdle(active,reachOf),
      roles:claudeRoles(),crates:claudeCrates(),upgradeValue:claudeUpgradeValue(),ledger:claudeLedgerView(),
      planAudit:claudePlanAudit.slice(-8)};
  }

  // --- GROUNDING / ENGINE / BANK / ROLES / PLAN AUDIT (2026-12-22) -------------------
  // Game 2026-12-22 09:45 (Azure Fang, the AI lost 22-66 as Londo Bell): 23 of its 63
  // decisions planned around "Wing Zero [EW]" and "Hero Gundam", neither of which was in
  // that match, and one answer put an enemy id into its own unit field. Aerial (HP16/VP10,
  // Challenge, TL2 saber, TL4 rifle) attacked once in seven activations while banking
  // Energy, and the squad engine never assembled: the only STRENGTH token went to the
  // Garrison farmer, so Psycho-Frame Synchrony was +0 and Psycho-Frame Overload would have
  // dealt 1. These blocks hand the model the closed roster, the current value of its own
  // engine, the damage its unspent units still hold this Phase, what an idle activation
  // costs, its own role drift and its past intents - data, not orders, so the choice
  // stays the model's.
  const claudeClip=(x,n=110)=>{const s=String(x??"").replace(/\s+/g," ").trim();return s.length>n?s.slice(0,n)+"…":s;};
  function claudeTickTag(){return `P${state.phase}R${state.round}`;}
  function claudeMeterFor(id){let m=claudeMeter.get(id);if(!m)claudeMeter.set(id,m={acts:0,attacks:0,chalOffered:0,chalTaken:0,chalPassed:0,minDist:null});return m;}
  // The card's tactical job, read from its kit (the printed "role" is flavour: "Protective Heroine").
  function claudeRoleOf(u){
    const ws=(u.weapons||[]).filter(w=>w.strength).sort((a,b)=>(b.range||0)-(a.range||0)),far=ws[0],near=ws[ws.length-1];
    if(u.response&&/synchrony/i.test(String(u.response.id||"")))return `engine: upgrade-scaled buffer (${u.response.name})`;
    if(u.challenge&&near&&(near.range||9)<=1)return `bruiser: close in, Challenge the hit onto this ${u.hp} HP body, finish with ${near.name}${far&&far.range>1?` (${far.name} only when the TL pays)`:""}`;
    if(far&&(far.range||0)>=3)return `gunner: hold range ${far.range} with ${far.name}, do not trade up close`;
    if(u.rwsType)return `drone user: keep the ${u.rwsType} placed and useful`;
    return "line unit: take trades the damage bank pays for";
  }
  // The roster is closed: a unit outside it does not exist in this game, whoever remembers it.
  function claudeRoster(){
    const me=aiTeam;
    return {units:state.units.filter(u=>u.zone!=="out").map(u=>({id:u.id,name:u.name,side:u.team===me?"you":"enemy",
      zone:u.zone==="board"?"board":u.zone,at:u.zone==="board"?[u.q,u.r]:null,hp:u.hp,max:u.maxHp,vp:u.vp??0})),
      note:"Closed list: these are the only units in this game. Never plan around a name that is not here. Enemy reserve units can redeploy: plan against them, never invent one."};
  }
  // The squad's own combo priced as it stands now: what its Energy, Upgrades, cards and
  // printed abilities are worth this turn. A combo at 0 is three expensive bodies.
  function claudeEngine(){
    const me=aiTeam;
    const hand=((state.hands&&state.hands[me])||[]).map(id=>getTactic(id)).filter(Boolean);
    const pfo=hand.some(c=>c.id==="psycho-frame-overload");
    const units=state.units.filter(u=>u.team===me&&u.zone!=="out").map(u=>{
      const uid=String(u.originalId||u.id),str=(u.upgrades&&u.upgrades.strength)||0,energy=u.energy||0,links=[];
      const totalUpg=Object.values(u.upgrades||{}).reduce((n,v)=>n+(+v||0),0);
      if(u.response&&/synchrony/i.test(String(u.response.id||"")))
        links.push(`Synchrony: +${str} Strength to one ally attack in Range 3 for 1 Energy${energy>=1?" (READY)":str?" (needs 1 Energy)":" (+0: this unit carries no STRENGTH Upgrade)"}`);
      if(pfo&&/unicorn-gundam/.test(uid))links.push(`Psycho-Frame Overload (card in hand): ${totalUpg} damage in Range 2${totalUpg?` (${totalUpg} Upgrades carried)`:" (carries no Upgrades)"}`);
      if(u.challenge){
        const melee=(u.weapons||[]).filter(w=>(w.range||0)<=1&&w.strength).sort((a,b)=>b.strength-a.strength)[0];
        links.push(`Challenge: free swap with a defending ally within 2; this ${u.hp} HP body takes the hit instead${melee?`; then ${melee.name} TL${melee.timeline} S${melee.strength}${melee.critical?` (crit: ${melee.critical})`:""}`:""}`);
      }
      if(u.rwsType==="bit-stave"){
        const rifle=(u.weapons||[]).find(w=>w.effect==="rwsAdjacentStrength");
        if(rifle){const stave=E.ownRws(state,u),adj=!!(stave&&stave.zone==="board"&&E.distance(u,stave)<=1);
          links.push(`${rifle.name}: TL${rifle.timeline} S${rifle.strength}${adj?" +1 (BIT Stave adjacent)":" +0 (no BIT Stave adjacent; BIT Stave Direct places one for 0 Energy)"}`);}
      }
      if(u.command&&(u.command.energy||0)>0)links.push(`${u.command.name}: Command, ${u.command.energy} Energy${energy>=u.command.energy?" (READY)":""} - ${claudeClip(u.command.textEn||u.command.text,90)}`);
      if(u.ongoing)links.push(`${u.ongoing.name}: Ongoing - ${claudeClip(u.ongoing.textEn||u.ongoing.text,80)}`);
      return {unit:u.name,id:u.id,card:uid,hp:u.hp,energy,str,
        upgrades:Object.entries(u.upgrades||{}).filter(([,n])=>n).map(([k,n])=>`${n} ${k}`).join(", ")||"none",links};
    });
    return {units,sinks:units.filter(x=>x.energy>0&&x.links.length).map(x=>`${x.unit} E${x.energy}`),
      note:"Your engine at its CURRENT value: build it before the fight and route every Upgrade to the unit that converts it (a STRENGTH token on a unit that never attacks or never buffs is wasted). Energy that no listed ability or card spends is 0 VP."};
  }
  // Damage your unspent units can still add this Phase, per enemy: when the sum reaches its
  // HP the kill exists this window, and the chip and the finisher belong in the same window.
  // Each part also prices the target's answer (its best hit back on that attacker), so a chip
  // that hands over a counter-kill reads as one line instead of a hope.
  function claudeBank(active,reachOf){
    const me=aiTeam,phaseEnd=state.phase*10;
    // A unit whose next activation is past this Phase cannot add to this Phase's bank (the
    // active unit is acting now, so it counts).
    const mine=state.units.filter(u=>u.team===me&&u.zone==="board"&&u.weapons&&(u.id===active?.id||u.nextAt<=phaseEnd));
    const foes=state.units.filter(u=>u.team!==me&&u.zone==="board"&&u.weapons);
    const rows=foes.map(f=>{
      const parts=mine.map(u=>{
        const a=(reachOf(u)||[]).filter(x=>x.target&&x.target.id===f.id).sort((x,y)=>(y.expectedDamage||0)-(x.expectedDamage||0))[0];
        if(!a)return null;
        const back=(reachOf(f)||[]).filter(x=>x.target&&x.target.id===u.id).sort((x,y)=>(y.killChance||0)-(x.killChance||0))[0];
        return {unit:u.name,id:u.id,w:a.weapon.name,tl:a.weapon.timeline,dmg:+(+a.expectedDamage||0).toFixed(1),
          kill:Math.round((a.killChance||0)*100),
          reply:back?`${back.weapon.name} TL${back.weapon.timeline} back on it: ~${(+back.expectedDamage||0).toFixed(1)} dmg, kill ${Math.round((back.killChance||0)*100)}%`:"cannot hit that unit from where it stands"};
      }).filter(Boolean);
      const ready=parts.reduce((s,p)=>s+p.dmg,0);
      return {target:f.name,id:f.id,hp:f.hp,acts:f.nextAt,ready:+ready.toFixed(1),enough:ready>=f.hp,
        finisher:parts.filter(p=>p.kill>0).map(p=>p.unit),parts,
        read:ready>=f.hp?"enough damage is on the board this window: chip with one unit, finish with the next":`~${(f.hp-ready).toFixed(1)} HP short with weapons alone`};
    });
    return {rows,note:"weapons only (no cards), only units that can still act this Phase; ready sums each unit's single best hit on that target. A 0-damage activation leaves this bank unused and hands the enemy a tick."};
  }
  // What this activation gives up if it does not attack: the best hit on the table, the Energy
  // that is only worth a sink you can name, and the enemy activation it hands over.
  function claudeIdle(active,reachOf){
    const me=aiTeam,phaseEnd=state.phase*10;
    const mine=state.units.filter(u=>u.team===me&&u.zone==="board"&&u.weapons);
    let best=null;
    if(active&&active.weapons){
      const a=(reachOf(active)||[]).filter(x=>x.target&&x.target.weapons).sort((x,y)=>(y.expectedDamage||0)-(x.expectedDamage||0))[0];
      best=a?`${a.weapon.name} TL${a.weapon.timeline} -> ${a.target.name} ~${(+a.expectedDamage||0).toFixed(1)} dmg, kill ${Math.round((a.killChance||0)*100)}%`:null;
    }
    const nextFoe=state.units.filter(u=>u.team!==me&&u.zone==="board").sort((a,b)=>a.nextAt-b.nextAt)[0];
    const sinks=active?[...(active.command&&(active.command.energy||0)>0?[`${active.command.name} (${active.command.energy} E)`]:[]),
      ...(active.response&&(active.response.energy||0)>0?[`${active.response.name} (${active.response.energy} E)`]:[])]:[];
    return {activationsLeftThisPhase:mine.filter(u=>u.nextAt<=phaseEnd).length,bestAttackNow:best,
      bankedEnergy:mine.filter(u=>u.energy>0).map(u=>`${u.name} E${u.energy}`),
      energizeSinks:sinks.length?sinks:"none on this unit - its Energy buys nothing this activation",
      handsOver:nextFoe?`${nextFoe.name} acts next (tick ${nextFoe.nextAt})`:null,
      note:"An activation that deals no damage, scores no VP and moves no flag buys nothing. Price Energize at 0 VP unless a listed sink turns the Energy into damage, a kill or a score this Phase, and count the enemy activation it hands over."};
  }
  // Role vs what the unit actually did: the card says the job, the counters say whether it
  // happened. A drift line is an observation for the model to explain, never an order.
  function claudeRoles(){
    const me=aiTeam;
    return state.units.filter(u=>u.team===me&&u.zone!=="out").map(u=>{
      const m=claudeMeterFor(u.id),role=claudeRoleOf(u);
      const drift=[];
      if(m.acts&&!m.attacks)drift.push(`${m.acts} activations, 0 attacks: this card's job is "${role}" - if this activation also ends without one, why`);
      else if(m.acts)drift.push(`${m.acts} activations, ${m.attacks} attacks`);
      if(m.chalOffered&&!m.chalTaken)drift.push(`${m.chalOffered} Challenge offer${m.chalOffered>1?"s":""}, none taken${m.chalPassed?` (passed ${m.chalPassed})`:""}`);
      return {unit:u.name,id:u.id,role,hp:u.hp,vp:u.vp??0,acts:m.acts,attacks:m.attacks,
        challenges:`${m.chalTaken} taken / ${m.chalOffered} offered`,closestEnemyHexes:m.minDist,read:drift.join("; ")};
    });
  }
  // Carry maps (Azure Fang): the crate, not the hex, is the score. The carrier's death hands
  // over the crate as well as its own VP, so the carrier is worth its card + the crate.
  function claudeCrates(){
    if(!E.supplyScenario(state))return null;
    const me=aiTeam,unit=id=>state.units.find(u=>u.id===id);
    const carriers=(state.objectives||[]).filter(o=>o.carrierId).map(o=>{const u=unit(o.carrierId);
      return {unit:u?u.name:o.carrierId,id:o.carrierId,side:u&&u.team===me?"you":"enemy",crate:o.number??o.id,vp:E.objectiveVp(o),
        carrierVp:u?(u.vp??0):0,hp:u?u.hp:null,at:u&&u.zone==="board"?[u.q,u.r]:null};});
    const ground=(state.objectives||[]).filter(o=>!o.carrierId).map(o=>({id:o.number??o.id,vp:E.objectiveVp(o),at:[o.q,o.r]}));
    return {carriers,ground,note:"carry map: each crate is worth its VP at Phase end and it travels with its carrier. Defeat or Push the carrier and it drops (pick it up by ending a move on that hex); a living carrier is how the score is held, so a 2 VP Garrison detour pays with crate tempo, and a carrier is worth its card VP + its crate."};
  }
  // What one more Upgrade is worth, per unit: route each token to the unit that converts it.
  function claudeUpgradeValue(){
    const me=aiTeam;
    return state.units.filter(u=>u.team===me&&u.zone!=="out").map(u=>{
      const wk=(u.weapons||[]).filter(w=>w.strength),rows=[],pfo=((state.hands&&state.hands[me])||[]).includes("psycho-frame-overload");
      if(wk.length)rows.push(`STRENGTH: +1 die on ${wk.length} weapon${wk.length>1?"s":""}`);
      if(u.response&&/synchrony/i.test(String(u.response.id||"")))rows.push(`STRENGTH: +1 Synchrony (now +${(u.upgrades&&u.upgrades.strength)||0}) and +1 Overload damage${pfo?"":" (card not in hand)"}`);
      if(u.rwsType==="bit-stave")rows.push(`SPEED: reach now ${D.rules.advance.distance+((u.upgrades&&u.upgrades.speed)||0)+(u.movementBonus||0)} - the plus-1 hex that puts the saber in Reach 1 while the BIT Stave stays in Range 3`);
      else rows.push(`SPEED: +1 hex Advance (reach now ${D.rules.advance.distance+((u.upgrades&&u.upgrades.speed)||0)+(u.movementBonus||0)})`);
      rows.push("SHIELD: prevents 1 damage from each incoming attack");
      return {unit:u.name,id:u.id,role:claudeRoleOf(u),carries:Object.entries(u.upgrades||{}).filter(([,n])=>n).map(([k,n])=>`${n} ${k}`).join(", ")||"none",value:rows};
    });
  }
  function claudeLedgerView(){
    const ids=new Set(state.units.filter(u=>u.zone!=="out").map(u=>u.id));
    const gone=id=>!!id&&!ids.has(id);
    return (claudeLedger||[]).slice(-8).map(e=>({unit:e.unit,intent:claudeClip(e.intent,60),target:e.target||null,by:e.by??null,
      stale:gone(e.unit)||gone(e.target)}));
  }
  function claudeAudit(unitId,planned,result,why){
    claudePlanAudit.push({at:claudeTickTag(),unit:unitId,planned:claudeClip(planned,70),result,why:why?claudeClip(why,90):null});
    if(claudePlanAudit.length>24)claudePlanAudit.splice(0,claudePlanAudit.length-24);
  }
  function claudeIntentKind(primary){
    const p=String(primary??"").trim().toLowerCase();
    if(/^#?a\s*\d+\b/.test(p)||/^(attack|strike|shoot|fire|swing|slash|hit)\b/.test(p))return "attack";
    if(/^(dash|charge|rush|run|move|advance|reposition)\b/.test(p))return "dash";
    if(/^(rescue|recover|save)\b/.test(p))return "rescue";
    return "energize";
  }
  // The intent the model wrote for a unit, kept until that unit's activation runs: the engine
  // replays it (forecast), executes it, or records that it never happened. Aerial 2026-12-22
  // declared "attack Beam Rifle -> Zaku" three times and Energized instead each time; nothing
  // in the loop noticed.
  function claudeRememberIntent(unitId,plan,tick){
    const u=state.units.find(x=>x.id===unitId||x.name===unitId);
    if(!u)return;
    const old=claudePlanByUnit.get(u.id);
    if(old)claudeAudit(u.id,old.planned,"missed","a fresh answer replaced it before the unit acted");
    claudePlanByUnit.set(u.id,{planned:claudeClip(plan,90),kind:claudeIntentKind(plan),at:tick||state.currentTick,phase:state.phase});
  }
  function claudeIntentDone(unit,kind){
    if(claudePlan)claudePlan.acted=kind;
    if(!unit)return;
    if(kind==="attack")claudeMeterFor(unit.id).attacks++;
    claudePlanByUnit.delete(unit.id);
  }
  // Grounding check on an answer: names outside the closed roster are a hallucination, not a
  // plan (Wing Zero [EW], "Hero Gundam", and an enemy id used as its own unit, 2026-12-22).
  function claudeGroundIssue(answer){
    if(!answer||typeof answer!=="object")return null;
    const live=state.units.filter(u=>u.zone!=="out"),ids=new Set(live.map(u=>u.id));
    const names=live.map(u=>String(u.name).toLowerCase());
    const known=t=>{t=String(t||"").toLowerCase();return !!t&&(names.includes(t)||names.some(n=>n.includes(t)||t.includes(n)));};
    const bad=[];// a unit id shaped like "name-slot-n" that is not in this game
    const chk=(v,where)=>{if(typeof v!=="string")return;const t=v.trim();
      if(!t||ids.has(t)||known(t))return;
      if(/-\d+$/.test(t))bad.push(`${where} "${t}"`);};
    if(answer.next)chk(answer.next.unit,"next.unit");
    (Array.isArray(answer.expect)?answer.expect:[]).forEach((e,i)=>chk(typeof e==="string"?e:e&&e.id,`expect[${i}]`));
    Object.keys(answer.freeMoves||{}).forEach(k=>chk(k,`freeMoves key`));
    (Array.isArray(answer.ledger)?answer.ledger:[]).forEach((e,i)=>{chk(e&&e.unit,`ledger[${i}].unit`);chk(e&&e.target,`ledger[${i}].target`);});
    const nm=/^attack\s+.+?\s*->\s*(.+)$/i.exec(String(answer.primary||""));
    if(nm){const t=nm[1].trim();if(!known(t)&&!/^(garrison|rws)\b/i.test(t)&&!ids.has(t))bad.push(`primary target "${t}"`);}
    return bad.length?`your answer named ${[...new Set(bad)].join(", ")} - not in this game. Name only units listed in roster (ids or exact names).`:null;
  }
  // One prompt plans the whole activation: Advance hex, Tactic, Command and Primary Action.
  // Board context = the engine-computed dossier (both sides' legal actions) + one-line hex
  // briefs. Attack ids (A0, A1...) are unique across the whole payload; claudePrimary matches
  // them again after the move.
  function claudeMoveOptions(unit) {
    const allowance=D.rules.advance.distance+(unit.upgrades.speed||0)+(unit.movementBonus||0),list=[],reach=claudeEnemyReach(unit),memo=new Map();
    const gap=claudeGapMemo(unit,reach),ctx={memo,gap};
    const label=(a,fromHex)=>{list.push(a);return claudeAttackLine(unit,a,list.length-1,fromHex,ctx);};
    const all=claudeAttacks(unit),top=all.slice().sort((a,b)=>(b.score||0)-(a.score||0)).slice(0,6);
    const here=[...top,...all.filter(a=>!top.includes(a)&&(a.aoeTargets||[]).filter(id=>state.units.some(x=>x.id===id&&x.team!==unit.team)).length>1)];
    const seen=new Set(here.map(a=>`${a.weapon.id}|${a.target.id}|${a.rotation??""}|${a.tactic?.id||""}`));
    const attacksHere=here.map(a=>label(a));
    const attacksAfterMove=claudeReachAttacks(unit).filter(a=>a.from&&(a.from[0]!==unit.q||a.from[1]!==unit.r)&&!seen.has(`${a.weapon.id}|${a.target.id}|${a.rotation??""}|${a.tactic?.id||""}`))
      .sort((a,b)=>(b.score||0)-(a.score||0)).slice(0,6).map(a=>label(a,`${a.from[0]},${a.from[1]}`));
    claudeAttackList=list;claudeAttackUnit=unit.id;
    const {tacticsUsableNow,commandsUsableNow,canRescue,freeMoveHexes}=claudeActionOptions(unit,true);
    // The deterministic bot's own pick (it once beat a human): a strong default the model can override.
    const botHex=A.chooseMove(state,unit,E.reachable(state,unit,allowance).keys(),D,E,!onBase(unit));
    const botSuggest=(()=>{
      const probe=botHex?{...unit,q:botHex.q,r:botHex.r}:unit;
      const sim=botHex?{...state,units:state.units.map(x=>x.id===unit.id?probe:x)}:state;
      const atk=A.chooseAttack(sim,probe,D,E);
      const tac=A.chooseCommandTactic(state,unit,D,E,c=>!commandTacticIssue(c,unit));
      return {move:botHex&&(botHex.q!==unit.q||botHex.r!==unit.r)?[botHex.q,botHex.r]:null,
        primary:atk?`attack ${atk.weapon.name} -> ${atk.target.weapons?atk.target.name:atk.target.entityType==="rws"?`RWS ${atk.target.name}`:"Garrison"}`:"energize",
        tactic:tac?tac.id:null,sc:atk?Math.round(atk.score||0):0};})();
    const challengeRisk=[...new Map(here.filter(a=>a.target?.team!==unit.team).map(a=>[a.target.id,a])).values()]
      .map(a=>claudeChallengeNote(unit,a)).filter(Boolean).slice(0,3).join(" / ")||undefined;
    // The ranked plan scores, best first: the server's effort routing reads the top-1/top-2 gap
    // (AUTO effort, user 2026-12-20) without re-deriving the board itself.
    const setScores=top.map(a=>Math.round(a.score||0));
    if(botSuggest.sc)setScores.push(botSuggest.sc),setScores.sort((x,y)=>y-x);
    return {step:"activation",you:{id:unit.id,name:unit.name,hp:unit.hp,max:unit.maxHp,at:[unit.q,unit.r],tl:unit.nextAt,
        st:Object.keys(unit.statuses||{}).filter(k=>unit.statuses[k]),upg:totalUpgrades(unit)},
      mustLeaveBase:onBase(unit),allowance,
      dash:`"dash q,r" up to ${D.rules.dash.distance+dashBonus(unit)} hexes from your NEW hex (+${D.rules.dash.timeline} TL) - only with a job. A hex your own Advance already reaches is NOT a Dash: it spends the Primary Action for nothing (the engine advances there and Energizes instead)`,
      advanceHexes:[...E.reachable(state,unit,allowance).keys()].map(k=>{const [q,r]=E.fromKey(k);return claudeBrief(unit,q,r,reach);}),
      attacksHere,attacksAfterMove,challengeRisk,botSuggest,canRescueFromCurrentHex:canRescue,tacticsUsableNow,commandsUsableNow,freeMoveHexes,setScores,
      dossier:claudeDossier(unit),objectives:claudeLookahead(unit).objectives};
  }
  function claudeActionOptions(unit,skipList=false) {
    const dashAllowance=D.rules.dash.distance+dashBonus(unit);
    const tactics=state.activation.tacticUsed[unit.team]?[]:(state.hands?.[unit.team]||[]).map(id=>getTactic(id,unit.team)).filter(c=>c&&c.timing!=="RESPONSE"&&!commandTacticIssue(c,unit));
    let attacks;
    let setScores=[];
    if(skipList)attacks=[]; // the move prompt builds its own attack lists; nothing to reuse here
    else{const l=claudeAttacks(unit);claudeAttackList=l;claudeAttackUnit=unit.id;const gap=claudeGapMemo(unit,claudeEnemyReach(unit));attacks=l.map((a,i)=>claudeAttackLine(unit,a,i,undefined,{gap}));
      setScores=l.map(a=>Math.round(a.score||0)).sort((x,y)=>y-x).slice(0,6);}
    return {step:"action",unit:unit.name,
      attacks,setScores,dicePath:"per attack: kill %, average damage, what a kill gains, what the target does back if it survives",
      dashHexes:(reach=>[...E.reachable(state,unit,dashAllowance).keys()].map(k=>{const [q,r]=E.fromKey(k);return claudeBrief(unit,q,r,reach);}))(claudeEnemyReach(unit)),
      canRescue:state.garrisons.some(g=>g.team===unit.team&&E.distance(unit,g)<=1),
      tacticsUsableNow:tactics.map(c=>`${c.id}: ${c.name} - ${c.textEn||c.text}`),freeMoveHexes:claudeFreeMoveHexes(tactics,unit),
      commandsUsableNow:[1,2].filter(slot=>canUseCommandAbility(unit,slot===2?unit.command2:unit.command)).map(slot=>{const a=slot===2?unit.command2:unit.command;return `${slot}: ${a.name} (${a.energy||0} Energy) - ${a.textEn||a.text}`;}),
      dossier:skipList?undefined:claudeDossier(unit),objectives:claudeLookahead(unit).objectives};
  }
  // --- reading the answer's Primary Action ------------------------------------------------
  // The model does not always answer in the engine's grammar: it copies the prompt's own attack
  // line ("A0: Beam Rifle TL4 S6 -> Garrison at 11,2 | kill 100% ...", "A0 (from 14,4): ..."),
  // names the target instead of an id ("attack Aerial Zeon 3"), gives only a hex ("attack 13,6"),
  // or writes "no action" when the Advance WAS the activation. The engine used to accept only a
  // bare "A3", so every other answer looked impossible: it asked a second question mid-activation
  // and the model, seeing the plan it had just written, re-answered the Dash it had already
  // decided (2026-12-22: 14 of 35 primaries were unreadable, and "move [12,7] + no action" turned
  // into an extra prompt and a Dash to 13,6). Reading what the answer MEANS is the engine's job;
  // the choice - which attack, which target, which hex - stays the model's.
  const claudeFlat=x=>String(x??"").toLowerCase().replace(/[^a-z0-9]+/g,"");
  const claudeNoop=/^(no[ _-]?action|none|nothing|no[ _-]?attack|no[ _-]?move|hold|wait|skip|pass|idle|stand|stay|end|done|move[ _-]?only|advance[ _-]?only|hold[ _-]?position)\b/i;
  const claudeHexList=t=>[...String(t||"").matchAll(/(\d{1,2})\s*,\s*(\d{1,2})/g)].map(m=>[+m[1],+m[2]]);
  const claudeNameStop=new Set(["attack","strike","shoot","fire","swing","slash","hit","that","this","unit","garrison","kill","avg","damage","range","hex","from","into","with","then","than","your","side","team","zone","save","rescue","energize","dash","move","advance","reposition","nothing"]);
  const claudeNameTokens=t=>[...new Set(String(t||"").toLowerCase().match(/[a-z][a-z0-9]{3,}/g)||[])].filter(w=>!claudeNameStop.has(w));
  // Who the answer means: a unit id, a unit name, a unit standing on a named hex, or a Garrison.
  function claudeTargetOf(unit,text){
    const raw=String(text||""),live=state.units.filter(u=>u.zone==="board"&&u.id!==unit.id);
    const byId=live.find(u=>new RegExp(`(^|[^a-z0-9])${u.id.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}($|[^a-z0-9])`,"i").test(raw));
    if(byId)return {unit:byId};
    const flat=claudeFlat(raw);
    const byName=live.map(u=>({u,n:claudeFlat(u.name)})).filter(x=>x.n.length>=4&&flat.includes(x.n)).sort((a,b)=>b.n.length-a.n.length)[0];
    if(byName)return {unit:byName.u};
    // A short name ("Epyon", "Aerial") instead of the full card name - but only when exactly one
    // live unit covers every word the answer's target phrase uses: "Unicorn Gundam (Destroy Mode)"
    // is not "Wing Gundam Zero [EW]" because "unicorn" names nothing on this board.
    const toks=claudeNameTokens(claudeAttackParts(raw).target||raw);
    if(toks.length){
      const hits=live.filter(u=>{const n=claudeNameTokens(u.name);return toks.every(t=>n.some(w=>w===t||w.startsWith(t)||t.startsWith(w)));});
      if(hits.length===1)return {unit:hits[0]};
    }
    const hexes=claudeHexList(raw).map(([q,r])=>E.key(q,r));
    for(const k of hexes){const u=live.find(x=>x.zone==="board"&&E.key(x.q,x.r)===k);if(u)return {unit:u};}
    for(const k of hexes){const g=(state.garrisons||[]).find(x=>E.key(x.q,x.r)===k);if(g&&g.team!==unit.team)return {garrison:g};}
    return /garrison/i.test(raw)?{garrison:true}:null;
  }
  function claudeWeaponOf(unit,text){
    const flat=claudeFlat(String(text||"").replace(/^#?a\d+\b/i,"")),ws=(unit.weapons||[]).filter(w=>w&&w.id&&w.name);
    const hit=ws.map(w=>{const n=claudeFlat(w.name);return n.length>=4&&flat.includes(n)?{w,len:n.length}:null;}).filter(Boolean).sort((a,b)=>b.len-a.len)[0];
    return hit?hit.w:null;
  }
  // "attack Beam Rifle at 12,12" / "A0: Beam Rifle TL4 S6 -> Garrison at 11,2 | kill 90%":
  // split what was written into the weapon part and the target part.
  function claudeAttackParts(text){
    const t=String(text||"").replace(/^#?a\s*\d+\b/i,"");
    const m=/\s*(?:->|→|=>|\bat\b|\binto\b|\bon\b|\bvs\b)\s*/i.exec(t);
    return m?{weapon:t.slice(0,m.index).trim(),target:t.slice(m.index+m[0].length).trim()}:{weapon:t.trim(),target:""};
  }
  // Returns {kind:"attack"|"dash"|"rescue"|"energize", ...} or {kind:null,why} when the answer
  // names nothing this activation can do. `loose` means the engine had to read a parameter (the
  // rotation, the target, the exact hex) from what was legal instead of from the text.
  function claudeResolvePrimary(unit,choice){
    const raw=String(choice??"").replace(/^[\s"'`*•·-]+|[\s"'`*·]+$/g,"").trim(),low=raw.toLowerCase();
    if(!raw)return {kind:null,why:"the answer had no Primary Action"};
    if(claudeNoop.test(low))return {kind:"energize",loose:true};
    const idm=/^#?a\s*(\d+)\b/i.exec(raw),attackish=!!idm||/^(attack|strike|shoot|fire|swing|slash|hit)\b/i.test(low);
    if(attackish){
      const pool=claudeAttacks(unit).filter(x=>x.target);
      // Only attacks that do not spend a Tactic card: the model did not name one here.
      const pick=f=>pool.filter(x=>!x.tactic&&f(x)).sort((a,b)=>(b.score||0)-(a.score||0))[0]||null;
      if(idm){
        // An "A3" only means something inside the prompt that printed it, for the unit it was printed for.
        const want=claudeAttackUnit===unit.id?claudeAttackList[+idm[1]]:null;
        if(want&&want.weapon&&want.target){
          const exact=pool.find(x=>x.weapon.id===want.weapon.id&&x.target.id===want.target.id&&(x.rotation??null)===(want.rotation??null)&&(x.tactic?.id||null)===(want.tactic?.id||null));
          if(exact)return {kind:"attack",attack:exact};
          const same=pool.find(x=>x.weapon.id===want.weapon.id&&x.target.id===want.target.id);
          if(same)return {kind:"attack",attack:same,loose:true};
          // Same job (that target), cheaper weapon if the planned one lost its line of fire.
          const on=pick(x=>x.target.id===want.target.id);
          if(on)return {kind:"attack",attack:on,loose:true};
          return {kind:null,why:`the target of ${idm[0].toUpperCase().replace(/^#/,"")} is not in range from your new hex`};
        }
        return {kind:null,why:`${idm[0].toUpperCase().replace(/^#/,"")} is not an attack in this game`};
      }
      const parts=claudeAttackParts(raw),tgt=claudeTargetOf(unit,raw),weapon=claudeWeaponOf(unit,raw);
      const at=tgt?.unit||(tgt?.garrison&&tgt.garrison!==true?tgt.garrison:null),garrison=!!tgt?.garrison||(/garrison/i.test(parts.target)&&!at);
      // A target was written but cannot be found: that is not "attack something else".
      if(parts.target&&!at&&!garrison)return {kind:null,why:`the attack's target "${claudeClip(parts.target,32)}" is not on the board`};
      if(at){
        const on=pick(x=>x.target.id===at.id&&(!weapon||x.weapon.id===weapon.id))||pick(x=>x.target.id===at.id);
        if(on)return {kind:"attack",attack:on,loose:true};
        return {kind:null,why:`${at.name||at.id||"that target"} is not in range from your new hex`};
      }
      if(weapon){
        const hit=pick(x=>x.weapon.id===weapon.id&&(!garrison||!x.target.weapons));
        if(hit)return {kind:"attack",attack:hit,loose:true};
        return {kind:null,why:`no legal ${weapon.name} target from your new hex`};
      }
      if(garrison){const g=pick(x=>!x.target.weapons&&x.target.entityType!=="rws");if(g)return {kind:"attack",attack:g,loose:true};}
      return {kind:null,why:"no legal attack for the weapon/target your answer named"};
    }
    const dm=/^(dash|charge|rush|run|move|advance|reposition)\b/i.exec(low);
    if(dm){
      const allowance=D.rules.dash.distance+dashBonus(unit),reach=E.reachable(state,unit,allowance),hexes=claudeHexList(raw),here=E.key(unit.q,unit.r);
      const named=hexes.length?E.key(hexes[0][0],hexes[0][1]):null;
      // A Dash to the hex the unit already stands on is not a Dash: it is Energize (keep the
      // Energy) - the 04:01 failure ended an activation with a no-op Dash and no action.
      if(named===here)return {kind:"energize",loose:true};
      if(named&&reach.has(named))return {kind:"dash",k:named};
      if(!reach.size)return {kind:null,why:"no hex in Dash range"};
      if(hexes.length){
        // The hex was the parameter, not the decision: keep the reachable hex nearest to it.
        const [wq,wr]=hexes[0];let k=null,sc=Infinity;
        for(const key of reach.keys()){const [q,r]=E.fromKey(key),d=E.distance({q:wq,r:wr},{q,r}),v=d*100-(A.positionScore?A.positionScore(state,unit,q,r,D,E):0);if(v<sc){sc=v;k=key;}}
        if(k&&k!==here)return {kind:"dash",k,loose:true};
      }
      const pick=A.chooseMove?A.chooseMove(state,unit,reach.keys(),D,E,!onBase(unit)):null;
      if(pick&&!(pick.q===unit.q&&pick.r===unit.r))return {kind:"dash",k:E.key(pick.q,pick.r),loose:true};
      return {kind:null,why:"Dash with no hex worth moving to"};
    }
    if(/^(rescue|recover|save)\b/i.test(low)){
      if(state.garrisons.some(g=>g.team===unit.team&&E.distance(unit,g)<=1))return {kind:"rescue"};
      return {kind:null,why:"no allied Garrison within 1 hex to rescue"};
    }
    if(/^(energize|energy|bank|rest|recharge)\b/i.test(low))return {kind:"energize"};
    return {kind:null,why:`"${claudeClip(raw,40)}" is not one of A<n>, attack <weapon> -> <target>, dash q,r, rescue, energize`};
  }
  // A Dash to a hex the free Advance already reaches is a wasted Primary Action: the unit could
  // have advanced there and still attacked or Energized. 2026-12-22 04:01 (hard failure): the AI
  // advanced, then dashed to a hex its Advance covered, and the activation ended with nothing done.
  // This is geometry, not a decision: the model's END HEX is kept, only the route changes.
  // It runs BEFORE the Advance, so only the hex as written is tested against the Advance range. It must
  // not go through claudeResolvePrimary: that counts a Dash from the current hex and would pull a
  // legal Advance+Dash destination back to a nearer hex.
  function claudeDashToAdvanceHex(unit,primary){
    const p=String(primary??"").replace(/^[\s"'`*•·-]+/,""),hex=claudeHexList(p)[0];
    if(!hex||!/^(dash|charge|rush|run|move|advance|reposition)\b/i.test(p))return null;
    const allowance=D.rules.advance.distance+(unit.upgrades.speed||0)+(unit.movementBonus||0),k=E.key(hex[0],hex[1]);
    if(k===E.key(unit.q,unit.r)||!E.reachable(state,unit,allowance).has(k))return null; // a real extension: the Dash stands
    return {q:hex[0],r:hex[1]};
  }
  // Rewrites such a plan before the Advance runs: move to the dash hex, then Energize.
  function claudeConvertDashPlan(unit,plan){
    // A Tactic/Command is played at the Advance hex: moving the Advance changes its trigger, so
    // those plans are left exactly as written.
    if(!plan||plan.tactic||plan.command)return null;
    const conv=claudeDashToAdvanceHex(unit,plan.primary);
    if(!conv)return null;
    // Upgrades/Energy are collected where a movement action ends: keep a via-hex that collects one.
    const via=Array.isArray(plan.move)&&E.key(plan.move[0],plan.move[1]);
    if(via&&via!==E.key(conv.q,conv.r)&&[...(state.energy||[]),...(state.upgrades||[])].some(t=>E.key(t.q,t.r)===via))return null;
    plan.primary="energize";
    return conv;
  }
  function claudePrimary(unit,choice) {
    const r=claudeResolvePrimary(unit,choice);
    if(claudePlan)claudePlan.primaryWhy=r?.kind?null:(r?.why||"the answer did not name a legal Primary Action");
    if(!r||!r.kind)return false;
    if(r.kind==="attack"){
      if(r.loose)addLog(`AI · อ่านคำสั่ง "${claudeClip(choice,60)}" เป็น ${r.attack.weapon.name} -> ${r.attack.target.name||r.attack.target.id||"Garrison"}`);
      aiRunAttack(unit,r.attack);return true;
    }
    if(r.kind==="dash"){
      const allowance=D.rules.dash.distance+dashBonus(unit),k=r.k;
      if(!startMove(allowance,D.rules.dash.timeline,"Dash",moved=>afterUnitMove(unit,"dash",null,moved),{primaryAction:true}))return false;
      if(r.loose){const [q,r2]=E.fromKey(k);addLog(`AI · Dash ${unit.name} ไป ${q},${r2} (hex ที่สั่งไว้ไปไม่ถึง ใช้ hex ที่ใกล้ที่สุด)`);}
      claudeIntentDone(unit,"dash");
      aiPreferredTargetKey=k;scheduleAiResolveMode();aiWaitForSettled(unit,()=>aiFinishTurn(unit));return true;
    }
    if(r.kind==="rescue"){
      claudeIntentDone(unit,"rescue");
      rescueGarrison(unit,1,true);if(mode)scheduleAiResolveMode();aiWaitForSettled(unit,()=>aiFinishTurn(unit));return true;
    }
    claudeIntentDone(unit,"energize");handleAction("energize");scheduleAiCallback(()=>aiFinishTurn(unit),AI_PACE.between);return true;
  }

  function aiUseAnnihilateFollowUp(unit) {
    if((unit?.originalId||unit?.id)!=="barbatos-lupus-rex"||!unit.attackedWithTailBlade||!canUseCommandAbility(unit,unit.command)){aiFinishTurn(unit);return;}
    const rex=unit.weapons.find(weapon=>weapon.id==="rex-claws");
    if(!rex||!E.legalWeaponTargets(state,unit,rex).length){aiFinishTurn(unit);return;}
    addLog(`AI · ใช้ Command ${unit.command.name} โจมตี Rex Claws เพิ่มที่ Timeline 0`);renderAll();
    useUnitAbility(unit,1);
    aiWaitForSettled(unit,()=>aiFinishTurn(unit));
  }

  function aiFinishTurn(unit) {
    // Keep the next-activation plan when this activation went as planned (no replan);
    // ifTarget ("killed"/"alive") drops it when the attack's outcome broke its premise.
    if(claudeForecast&&!claudeForecast.snap){
      const tgt=state.units.find(u=>u.id===claudeForecast.targetId),dead=tgt&&tgt.zone!=="board";
      if(claudePlan?.replanned||(claudeForecast.ifTarget==="killed"&&!dead)||(claudeForecast.ifTarget==="alive"&&dead))claudeForecast=null;
      else claudeForecast.snap=claudeSnap();
    }
    if(unit&&claudeActive(unit.team)){
      // Did this activation do what its own answer said? The 2026-12-22 Aerial declared
      // "attack Beam Rifle -> Zaku" three times and ended on Energize each time; nothing
      // compared the two, so the drift ran all Phase.
      if(claudePlan?.action?.primary){
        const want=claudeIntentKind(claudePlan.action.primary);
        const got=claudePlan.acted||(state.activation.actionUsed?null:"energize");
        if(got&&want!==got){claudeAudit(unit.id,claudePlan.action.primary,"missed",`the activation ended with ${got} instead`);
          addLog(`AI · ${unit.name} วางแผน ${want} แต่จบด้วย ${got} — บันทึกเป็น plan drift`);}
      }
      const pend=claudePlanByUnit.get(unit.id);
      // an intent written for an earlier Phase is not evidence about this one
      if(pend&&pend.phase===state.phase){
        claudeAudit(unit.id,pend.planned,"missed",`the activation ended with ${claudePlan?.acted||(state.activation.actionUsed?"another action":"energize")} instead`);
        claudePlanByUnit.delete(unit.id);
      }else if(pend)claudePlanByUnit.delete(unit.id);
      const m=claudeMeterFor(unit.id);m.acts++;
      const foes=unit.zone==="board"?E.livingEnemies(state,unit):[];
      if(foes.length)m.minDist=Math.min(...foes.map(f=>E.distance(unit,f)));
    }
    claudePlan=null;
    if(!unit||unit.id!==state.activeUnitId){aiBusy=false;return;}
    if(!state.activation.actionUsed){handleAction("energize");}
    aiBusy=false;
    addLog(`AI · ${unit.name} จบ Activation`);renderAll();
    scheduleAiCallback(()=>{if(state.activeUnitId===unit.id)endActivation();},AI_PACE.finish);
  }

  function runAiTurn(unit) {
    if(aiBusy||!unit||unit.id!==state.activeUnitId||!isAiTeam(unit.team))return;
    aiBusy=true;aiAttackResolving=false;
    menuOpen=false;mode=null;renderAll();
    const primary=()=>aiWaitForSettled(unit,()=>aiTakePrimary(unit));
    const afterAdvance=()=>aiWaitForSettled(unit,()=>{if(unit.rwsType)aiUseAbility(unit,()=>aiWaitForSettled(unit,()=>aiUseTactic(unit,primary)));else aiUseTactic(unit,()=>aiWaitForSettled(unit,()=>aiUseAbility(unit,primary)));});
    if(claudeActive(unit.team)){
      claudePlan={};
      const check=claudeForecast?.snap?claudeNextCheck(unit,claudeForecast):null,f=check?.ok?claudeForecast:null;
      if(f){
        claudeForecastStreak++;claudeAudit(f.unit,f.primary,"replayed",null);
        addLog(`AI · ${unit.name} เล่นตามแผนที่เดาไว้ — engine เล่นต่อจากแผนเดิม ไม่ได้ถาม AI รอบใหม่${f.note?` · ${String(f.note).slice(0,120)}${String(f.note).length>120?"…":""}`:""}`);
        claudePlan={move:Array.isArray(f.move)?f.move:null,action:{tactic:f.tactic||null,command:f.command||null,commandHex:f.commandHex||null,primary:f.primary||"energize",freeMoves:f.freeMoves},fromForecast:true};
        const dashToAdvance=claudeConvertDashPlan(unit,claudePlan.action);
        if(dashToAdvance){claudePlan.move=[dashToAdvance.q,dashToAdvance.r];addLog(`AI · แผนเดิม Dash ไป ${dashToAdvance.q},${dashToAdvance.r} ที่ Advance ไปถึงอยู่แล้ว — เล่นเป็น Advance แล้ว Energize`);}
        aiAdvance(unit,()=>aiWaitForSettled(unit,afterAdvance));
        return; // the plan survives (aiFinishTurn re-snapshots it), so it can replay again
      }
      claudeForecast=null; // a plan that did not hold is not kept: the fresh answer replaces it
      claudeForecastStreak=0;
      const missed=check?.why?.length?`your last plan did not hold: ${check.why.join("; ")}`:undefined;
      const take=answer=>{
        if(answer&&"move" in answer)claudePlan.move=answer.move;
        if(answer)claudePlan.action=answer;
        if(Array.isArray(answer?.ledger))claudeLedger=answer.ledger.slice(0,8);
        if(answer){
          const dashToAdvance=claudeConvertDashPlan(unit,claudePlan.action);
          if(dashToAdvance){
            claudePlan.move=[dashToAdvance.q,dashToAdvance.r];
            claudeAudit(unit.id,answer.primary,"converted",`${dashToAdvance.q},${dashToAdvance.r} is inside this activation's Advance range: advance there and Energize, the Dash spent the Primary Action for nothing`);
            addLog(`AI · ${unit.name} สั่ง Dash ไป ${dashToAdvance.q},${dashToAdvance.r} ที่ Advance ไปถึงอยู่แล้ว — เล่นเป็น Advance แล้ว Energize แทน`);
          }
        }
        const n=answer?.next;
        if(n&&(n.unit||n.primary)){
          const pid=/^A(\d+)$/i.exec(String(n.primary||"")),named=/^attack\s+.+?\s*->\s*(.+)$/i.exec(String(n.primary||""));
          const pick=pid?claudeAttackList[+pid[1]]:null; // "A3" only means something inside this prompt
          const tgt=pick?.target?.id||(named?state.units.find(u=>String(u.name).toLowerCase()===named[1].trim().toLowerCase())?.id:undefined);
          // Store the plan as a NAME ("attack Beam Rifle -> vidar-fed-2") so a later replay can
          // find it again after the attack ids are gone.
          const primary=pick?`attack ${pick.weapon.name} -> ${pick.target?.id||pick.target?.name}`:(n.primary||"energize");
          claudeForecast={unit:n.unit||answer?.you?.id,move:n.move??null,tactic:n.tactic||null,command:n.command||null,commandHex:n.commandHex||null,
            primary,freeMoves:n.freeMoves||null,expect:Array.isArray(n.expect)?n.expect:[],variability:n.variability==="strict"?"strict":"flex",
            ifTarget:n.ifTarget||null,targetId:tgt,note:n.note||"",snap:null};
          if(n.unit)claudeRememberIntent(n.unit,primary,state.currentTick);
        }
        aiAdvance(unit,()=>aiWaitForSettled(unit,answer?afterAdvance:askAction));
      };
      // Grounding (2026-12-22): an answer that names a unit outside the closed roster is asked
      // again once, with the violation spelled out, instead of executing a plan about a unit
      // that is not in the game.
      const advance=()=>{
        const ask=extra=>claudeAsk("move",{...claudeMoveOptions(unit),variabilityMissed:missed,...extra},answer=>{
          const issue=claudeGroundIssue(answer);
          if(issue&&!extra.groundingError){claudeAudit(unit.id,issue,"regrounded",null);addLog("AI · คำตอบอ้างยูนิตที่ไม่มีในเกม — ถามใหม่");return ask({groundingError:issue});}
          take(answer);
        });
        ask({});
      };
      const askAction=()=>{
        const ask=extra=>claudeAsk("action",{...claudeActionOptions(unit),...extra},plan=>{
          const issue=claudeGroundIssue(plan);
          if(issue&&!extra.groundingError){claudeAudit(unit.id,issue,"regrounded",null);return ask({groundingError:issue});}
          if(plan)claudePlan.action=plan;
          if(Array.isArray(plan?.ledger))claudeLedger=plan.ledger.slice(0,8);
          afterAdvance();
        });
        ask({});
      };
      if(unit.statuses.slow)aiAdvance(unit,()=>aiWaitForSettled(unit,askAction));
      else advance();
      return;
    }
    aiUsePreMoveAbility(unit,()=>aiWaitForSettled(unit,()=>aiAdvance(unit,afterAdvance)));
  }

  function englishCardText(item) {
    return globalThis.GA_I18N?.language !== "en" && item?.textEn ? `<small class="card-translation" lang="en">${item.textEn}</small>` : "";
  }

  function showCard(card,note="",onConfirm=null) {
    const modal=ensureModal();modal.dataset.private="1";modal.dataset.owner=activeUnit()?.team;
    modal.innerHTML=`<div class="modal-card tactic-confirm-modal"><button class="modal-close" aria-label="ปิด">×</button><div class="tactic-confirm-layout"><img class="modal-card-image" src="${globalThis.GA_I18N?.cardPath(card.card)||card.card}" alt="${card.name}"><div><span class="eyebrow">${card.timing}${card.trigger?` // ${card.trigger}`:""}</span><h2>${card.name}</h2><p>${globalThis.GA_I18N?.language === "en" ? (card.textEn || card.text) : card.text}${englishCardText(card)}</p>${note?`<p class="chip ${onConfirm?"good":"bad"}">${globalThis.GA_I18N?.issueText(note)||note}</p>`:""}<div class="modal-actions">${onConfirm?`<button class="primary-btn" id="confirm-tactic">Confirm ใช้การ์ด</button>`:""}<button class="action-btn" id="close-tactic">กลับ</button></div></div></div></div>`;
    modal.classList.add("show");
    lockResolutionModal(modal,"#confirm-tactic,#close-tactic,.modal-close");
    modal.querySelector(".modal-close").addEventListener("click",closeModal);modal.querySelector("#close-tactic").addEventListener("click",closeModal);
    if(onConfirm)modal.querySelector("#confirm-tactic").addEventListener("click",()=>{closeModal();onConfirm();});
  }

  // Open deck lists (OPRG 6.8.2: squads and 9-card decks are revealed for legality before play).
  // Shown once before play only: during the game lists are closed and players must remember (the AI may).
  function deckList(team) { return E.tacticCardIds(factionForSide(team)); }
  function showDeckLists(onClose=closeModal) {
    const modal=ensureModal(),en=globalThis.GA_I18N?.language==="en",esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
    modal.dataset.owner="fed";
    const txt=x=>x?(en?(x.textEn||x.text):x.text)||"":"";
    const src=x=>globalThis.GA_I18N?.cardPath(x.card)||x.card;
    const items={};
    const side=team=>{
      const units=state.units.filter(u=>u.team===team&&u.zone!=="out"),who=matchMode==="ai"?(team===humanTeam?(en?"YOU":"คุณ"):"AI"):(team==="fed"?"PLAYER 1":"PLAYER 2");
      const unitHtml=units.map(u=>{const k=`u:${u.id}`;items[k]={img:src(u),name:u.name,text:["command","command2","ongoing","ongoing2","response","response2","response3"].map(f=>u[f]&&`${u[f].name}: ${txt(u[f])}`).filter(Boolean).join("\n")};return `<button class="deck-list-card unit" data-deck-item="${esc(k)}"><img src="${esc(src(u))}" alt="${esc(u.name)}"></button>`;}).join("");
      const cardHtml=deckList(team).map(id=>{const c=getTactic(id);if(!c)return "";const k=`t:${team}:${id}`,used=isUsed(id,team);items[k]={img:src(c),name:c.name,text:`[${c.timing}] ${txt(c)}`};return `<button class="deck-list-card ${used?"used":""}" data-deck-item="${esc(k)}"><img src="${esc(src(c))}" alt="${esc(c.name)}">${used?`<span class="card-state">${en?"PLAYED":"ใช้แล้ว"}</span>`:""}</button>`;}).join("");
      return `<section class="deck-list-side"><h3>${esc(teamName(team))} · ${who}</h3><div class="deck-list-row">${unitHtml}</div><div class="deck-list-row tactics">${cardHtml}</div></section>`;
    };
    modal.innerHTML=`<div class="modal-card deck-list-modal"><button class="modal-close" aria-label="ปิด">×</button><span class="eyebrow">${en?"OPEN DECK LISTS · LEGALITY CHECK":"ดูทีมและเด็ค 9 ใบของทั้งสองฝ่าย"}</span><h2>${en?"Squads & Tactics":"ทีมและเด็ค"}</h2><p class="chip">${en?"Tap a card for its text. Lists close once the game starts: remember them.":"แตะการ์ดเพื่อดูคำอธิบาย · เริ่มเกมแล้วจะปิด ต้องจำเอง"}</p><div class="deck-list-detail" hidden></div>${side("fed")}${side("zeon")}<div class="modal-actions"><button class="primary-btn" id="deck-list-continue">${en?"CONTINUE":"ดำเนินการต่อ"}</button></div></div>`;
    modal.classList.add("show");lockResolutionModal(modal,"#deck-list-continue,.modal-close");
    const done=()=>{closeModal();onClose===closeModal||onClose();};
    modal.querySelector("#deck-list-continue").addEventListener("click",done);modal.querySelector(".modal-close").addEventListener("click",done);
    modal.querySelector(".deck-list-modal").addEventListener("click",e=>{
      const d=modal.querySelector(".deck-list-detail");if(d&&e.target.closest(".deck-list-detail")){d.hidden=true;return;} // tap the open detail (or its ×) to fold it
      const b=e.target.closest("[data-deck-item]");if(!b||!d)return;const it=items[b.dataset.deckItem];if(!it)return;
      d.hidden=false;d.innerHTML=`<button type="button" class="deck-list-detail-close" aria-label="${en?"Close":"ปิด"}">×</button><img class="modal-card-image" src="${esc(it.img)}" alt="${esc(it.name)}"><div><h3>${esc(it.name)}</h3><p style="white-space:pre-line">${esc(it.text)}</p></div>`;d.scrollIntoView?.({block:"nearest"});
    });
  }
  function showUnitCard(unit,{inspection=false}={}) {
    const modal=ensureModal();
    modal.innerHTML=`<div class="modal-card unit-card-modal ${inspection?"timeline-inspection-modal":""}"><button class="modal-close" aria-label="ปิด">×</button>${inspection?'<span class="eyebrow timeline-inspection-label">TIMELINE // UNIT DATA</span>':""}<img class="modal-card-image unit-sheet" src="${globalThis.GA_I18N?.cardPath(unit.card)||unit.card}" alt="Unit Card ${unit.name}"><div class="unit-inspection-hud" aria-label="สถานะปัจจุบันของ ${unit.name}">${unitHudHtml(unit)}</div><div class="unit-card-summary"><span class="eyebrow">${unit.model} // ${unit.role}</span><h2>${unit.name}${unit.weaponBadge?` · ${unit.weaponBadge}`:""}</h2>${unit.command?`<p>${unit.command.name}: ${globalThis.GA_I18N?.language === "en" ? (unit.command.textEn || unit.command.text) : unit.command.text}${englishCardText(unit.command)}</p>`:""}${unit.command2?`<p>${unit.command2.name}: ${globalThis.GA_I18N?.language === "en" ? (unit.command2.textEn || unit.command2.text) : unit.command2.text}${englishCardText(unit.command2)}</p>`:""}${unit.ongoing?`<p>${unit.ongoing.name}: ${globalThis.GA_I18N?.language === "en" ? (unit.ongoing.textEn || unit.ongoing.text) : unit.ongoing.text}${englishCardText(unit.ongoing)}</p>`:""}${unit.ongoing2?`<p>${unit.ongoing2.name}: ${globalThis.GA_I18N?.language === "en" ? (unit.ongoing2.textEn || unit.ongoing2.text) : unit.ongoing2.text}${englishCardText(unit.ongoing2)}</p>`:""}${unit.response?`<p>${unit.response.name}: ${globalThis.GA_I18N?.language === "en" ? (unit.response.textEn || unit.response.text) : unit.response.text}${englishCardText(unit.response)}</p>`:""}${unit.response2?`<p>${unit.response2.name}: ${globalThis.GA_I18N?.language === "en" ? (unit.response2.textEn || unit.response2.text) : unit.response2.text}${englishCardText(unit.response2)}</p>`:""}${unit.response3?`<p>${unit.response3.name}: ${globalThis.GA_I18N?.language === "en" ? (unit.response3.textEn || unit.response3.text) : unit.response3.text}${englishCardText(unit.response3)}</p>`:""}${unit.rwsType?`<div class="modal-actions"><button class="action-btn" data-show-rws>RWS CARD · ${D.rwsTypes[unit.rwsType].name}</button></div>`:""}</div></div>`;
    modal.classList.add("show");
    lockResolutionModal(modal,".modal-close");
    modal.querySelector(".modal-close").addEventListener("click",closeModal);
    modal.querySelector("[data-show-rws]")?.addEventListener("click",()=>showRwsCard(E.ownRws(state,unit)||D.rwsTypes[unit.rwsType]));
  }

  function showRules() {
    const modal=ensureModal();modal.dataset.local="1";
    modal.innerHTML=`<div class="modal-card"><button class="modal-close" aria-label="ปิด">×</button><span class="eyebrow">CORE FLOW // V1</span><h2>กติกาย่อ</h2><ul class="rules-list"><li>ทุก Unit เริ่มใน Reserve; เมื่อ Timeline มาถึงจึง Deploy บน Base และต้อง Advance ออกจาก Base</li><li>Advance เดินได้สูงสุด 3 ช่องและไม่เสีย Timeline; Dash เดินได้สูงสุด 2 ช่องและเสีย Timeline 2 — Char’s Zaku II ทั้งสองแบบและ Red Gundam (Three Times Faster) Dash ได้เพิ่ม 1 ช่อง</li><li>Speed เพิ่มระยะ Advance; การขึ้นที่สูงใช้ระยะเพิ่ม 1 ต่อระดับ ส่วน Hover ไม่สนผลภูมิประเทศ</li><li>คลิกหัว Unit ที่กำลังทำงานเพื่อเปิด Command จากนั้นใช้ Advance ได้ 1 ครั้งและ Primary Action 1 ครั้ง</li><li>Timeline มีช่อง 1–10 ต่อ Phase และค่า Timeline ของ Action จะเลื่อนไอคอนไปยังช่องที่จะ Activate ครั้งถัดไป</li><li>White Devil และ The Rival สุ่ม Deck แยกกัน: Base 3 ใบ + Common Pool 6 จาก 12 ใบ แล้วสับทั้ง 9 ใบก่อนจั่ว; ทุกฝ่ายเริ่มด้วย Tactic 3 ใบ; E.F.S.F., ZEON, White Devil, The Rival, The Witch from Mercury และ Unicorn Gundam ใช้ Deck 9 ใบและจั่วเพิ่ม 3 ใบในแต่ละ Phase ส่วน Secret และ GQX ใช้ชุดคงที่ 3 ใบตลอดเกม</li><li>ผู้เล่นแต่ละฝ่ายใช้ Tactic ได้สูงสุด 1 ใบต่อ Activation; การ์ด ATTACK ใช้ Primary Action ด้วย</li><li>War Edge, God Drill, Twin Buster Rifle และ Breast Fire เป็น AoE แบบ SP: ทอยครั้งเดียว ไม่โจมตีฝ่ายเดียวกันหรือ Base ตรวจ LOS ของภูมิประเทศและ Base ศัตรู แต่ Unit/Garrison ไม่บัง</li><li>d10: 4–8 = Hit, 9–10 = Critical; ยิงจากที่สูงได้ Accuracy +1 และยิงขึ้นที่สูงได้ -1</li><li>Azure Fang: Unit ที่เริ่มการเคลื่อนที่ใน Water ลดระยะ 1 Hex; Attacker และ Target ใน Water ลด Accuracy ฝั่งละ 1 (อยู่ในน้ำทั้งคู่ = -2)</li><li>Shield ที่ Active ป้องกัน Damage ชิ้นละ 1 แล้วคว่ำจนถึงต้น Activation ถัดไป, Strength เพิ่มลูกเต๋า, Speed เพิ่มระยะ Advance</li><li>Sleeping Leviathan: Contest เมื่อจบ Activation บนหรือติดกับ Objective; 1–2 = 5 VP, 3–4 = 8 VP. Azure Fang: เก็บธงเมื่ออยู่บนช่องเดียวกันโดยไม่ Contest; ถือได้หนึ่งธงต่อ Unit, 5 VP ต่อธง; Dash, Push, Pull และ Defeat ทำธงตก; สามารถ Drop Objective ได้</li><li>Garrison มี HP 1; คิดคะแนน Objective เมื่อจบแต่ละ Phase โดยไม่รีเซ็ตการครอบครอง; ทำลาย Unit ได้ VP ตามการ์ด และทำลาย/Rescue Garrison ได้ 2 VP</li></ul></div>`;
    modal.classList.add("show");
    lockResolutionModal(modal,".modal-close");
    modal.querySelector(".modal-close").addEventListener("click",closeModal);
  }

  function showResult() {
    const modal=ensureModal();modal.dataset.local="1";const title=`${teamName(state.winner)} WINS`;
    modal.innerHTML=`<div class="modal-card"><span class="eyebrow">MISSION COMPLETE</span><h2>${title}</h2><div class="result-grid"><div>${teamMeta("fed").icon?`<img class="custom-score-icon" src="${teamMeta("fed").icon}" alt="" onerror="this.onerror=null;this.src='assets/icons/custom-team.svg'">`:""}${teamMeta("fed").short}<b>${state.vp.fed}</b>VP</div><div>${teamMeta("zeon").icon?`<img class="custom-score-icon" src="${teamMeta("zeon").icon}" alt="" onerror="this.onerror=null;this.src='assets/icons/custom-team.svg'">`:""}${teamMeta("zeon").short}<b>${state.vp.zeon}</b>VP</div></div><button class="primary-btn" id="play-again">กลับหน้า Title</button></div>`;modal.classList.add("show");lockResolutionModal(modal,"#play-again");modal.querySelector("#play-again").addEventListener("click",returnToTitle);
  }

  function renderSoundButton() {
    const titleButton=$("#title-sound-btn");
    if(titleButton){titleButton.textContent=soundMuted?"🔇":"🔊";titleButton.setAttribute("aria-pressed",String(soundMuted));}
    const button=$("#sound-btn");if(!button)return;
    const off=soundMuted||BGM.getSelection()==="off";
    button.textContent=off?"🔇":"🔊";
    button.setAttribute("aria-pressed",String(off));
    button.setAttribute("aria-label","เลือกเพลงและเสียง");
    button.title="เลือกเพลงและเสียง";
  }

  function showSoundMenu() {
    const modal=ensureModal();modal.dataset.local="1";
    const current=soundMuted?"off":BGM.getSelection();
    modal.innerHTML=`<div class="modal-card sound-menu-modal"><button class="modal-close" aria-label="ปิด">×</button><span class="eyebrow">AUDIO</span><h2>เพลงในเกม</h2><p>เลือกเพลงที่จะเล่นระหว่างการต่อสู้ หรือปิดเสียงทั้งหมด</p><div class="sound-choice-list"><button class="action-btn sound-choice ${current==="song1"?"selected":""}" data-sound-choice="song1"><strong>เพลง 1</strong><small>Battle BGM</small></button><button class="action-btn sound-choice ${current==="song2"?"selected":""}" data-sound-choice="song2"><strong>เพลง 2</strong><small>Alternate BGM</small></button><button class="action-btn sound-choice ${current==="getter"?"selected":""}" data-sound-choice="getter"><strong>Getter Robo!</strong><small>Getter Robo! BGM</small></button><button class="action-btn sound-choice ${current==="beyond"?"selected":""}" data-sound-choice="beyond"><strong>BEYOND THE TIME</strong><small>BEYOND THE TIME BGM</small></button><button class="action-btn sound-choice ${current==="secret"?"selected":""}" data-sound-choice="secret"><strong>เพลง Secret</strong><small>Mazinger Z (SRW Z)</small></button><button class="action-btn sound-choice danger ${current==="off"?"selected":""}" data-sound-choice="off"><strong>ปิดเสียง</strong><small>ปิดทั้ง BGM และ Sound Effects</small></button></div></div>`;
    modal.classList.add("show");
    lockResolutionModal(modal,"[data-sound-choice],.modal-close");
    modal.querySelector(".modal-close").addEventListener("click",closeModal);
    modal.querySelectorAll("[data-sound-choice]").forEach(button=>button.addEventListener("click",()=>{
      const choice=button.dataset.soundChoice;
      if(choice==="off"){
        soundMuted=true;
        SFX.setMuted(true);
        BGM.select("off");
        BGM.setMuted(true);
        TitleBGM.setMuted(true);
      }else{
        soundMuted=false;
        SFX.setMuted(false);
        TitleBGM.setMuted(false);
        if(document.body.classList.contains("title-active")){
          BGM.select(choice);
          TitleBGM.start();
        }else{
          TitleBGM.stop();
          BGM.select(choice);
        }
      }
      saveSound();
      renderSoundButton();
      closeModal();
    }));
  }

  function renderLosButton() {
    const button=$("#los-btn");if(!button)return;
    const unit=activeUnit();
    const available=state?.status==="playing"&&unit&&unit.zone==="board";
    document.body.classList.toggle("los-inspection-active",!!available&&losInspection.enabled);
    button.disabled=!available;
    button.setAttribute("aria-pressed",String(!!available&&losInspection.enabled));
    const maximumRange=unit?Math.max(0,...inspectionWeaponsFor(unit).map(weaponRange)):0;
    button.innerHTML=`<span class="los-eye" aria-hidden="true"><i></i></span><span>LINE OF SIGHT${available?` · R${maximumRange}`:""}</span>`;
    button.setAttribute("aria-label",available&&losInspection.enabled?"ปิดการตรวจสอบ Line of Sight":`เปิดการตรวจสอบ Line of Sight ระยะ ${maximumRange}`);
    button.title=available&&losInspection.enabled?`กำลังแสดง Unit และ Garrison ศัตรูภายในระยะอาวุธสูงสุด ${maximumRange} · กดอีกครั้งเพื่อปิด`:`แสดง Line of Sight ตามระยะอาวุธไกลที่สุด (${maximumRange})`;
  }

  function toggleLosInspection() {
    if($("#los-btn")?.disabled)return;
    losInspection.enabled=!losInspection.enabled;
    renderAll();
  }

  // ---------- Game save (CONTINUE on any device) and TRAINING (undo, snapshots) ----------
  // A checkpoint is the whole game where nothing is in flight. The latest activation-start one is the game save:
  // localStorage ga-save-v1, which sync.js copies to the account. Training games (ticked in PLAY) also keep
  // the human's idle points (no menu target, move preview, modal, dice or AI call open) for UNDO, and up to 8 pinned SNAPs.
  // AI calls already made stay paid: undo skips back past the AI's activations without asking it again; it decides
  // again only when its activation comes up in the replayed game. Its carried plan/forecast go back with the checkpoint.
  function packGame() {
    const sides=[...new Set(Object.values(matchFactions))];
    return JSON.stringify({v:1,state,scenario:selectedScenarioId,
      match:{matchMode,matchAiMode,humanTeam,aiTeam,claudeMatch,ccClock,ccEnforce,matchFactions,claudeForecast,claudeForecastStreak},
      // Custom and AI-built squads live in D, not in the state: the other device may not have them.
      teams:Object.fromEntries(sides.map(f=>[f,{team:D.teams?.[f]||null,deck:D.tacticDecks?.[f]||null,custom:D.customTeams?.[f]||null}])),
      ai:claudeMatch?globalThis.GA_CLAUDE?.memory||null:null},packReplacer);
  }
  // The position only: the clock ticks every second and log lines (UNDO/SNAP notes too) do not make a new position.
  const positionKey=()=>JSON.stringify(state,(k,v)=>k==="clock"||k==="log"||k==="history"?undefined:packReplacer(k,v));
  // --- Replay history (user 2026-12-20): one snapshot per activation start, shipped in the match
  // record and replayable from the battle report with play/pause/step/speed. Thinking waits disappear
  // naturally: every step is a full board state, shown as the game looked at that moment.
  let replayBuf=[],replayMode=false,replaySteps=[],replayIdx=0,replayTimer=null;
  const REPLAY_MAX=240;
  function replayPush(body){
    replayBuf.push({n:(state.history||[]).length,body});
    if(replayBuf.length>REPLAY_MAX)replayBuf=replayBuf.filter((_,i)=>i%2===0);  // keep every other: halve resolution, keep order
  }
  function replayShow(i){
    if(i<0||i>=replaySteps.length)return;
    replayIdx=i;
    const hud0=$("#replay-hud");
    if(replayLogMode){  // log-only replay: no snapshots exist, walk the recorded event lines
      replayIdx=i;
      if(hud0){const box=hud0.querySelector(".replay-delta");
        if(box){const from=Math.max(0,i-6);
          box.innerHTML=replayLines.slice(from,i+1).map((l,k)=>`<li${from+k===i?' class="replay-now"':""}>${String(l).replace(/</g,"&lt;")}</li>`).join("");
          box.scrollTop=box.scrollHeight;}
        const c=hud0.querySelector(".replay-count");if(c)c.textContent=`${i+1} / ${replayLines.length}`;}
      return;
    }
    const s=replaySteps[i];
    restoreGame(s.body,{fromTitle:i===0,view:true});
    const prev=i>0?replaySteps[i-1]:null,delta=(state.history||[]).slice(prev?prev.n:0);
    const hud=$("#replay-hud");
    if(hud){const box=hud.querySelector(".replay-delta");
      if(box)box.innerHTML=delta.length?delta.map(l=>`<li>${String(l).replace(/</g,"&lt;")}</li>`).join(""):"<li>—</li>";
      const c=hud.querySelector(".replay-count");if(c)c.textContent=`${i+1} / ${replaySteps.length}`;}
  }
  function replayStep(d){replayShow(Math.max(0,Math.min(replaySteps.length-1,replayIdx+d)));}
  function replayPlayPause(btn){
    if(replayTimer){clearInterval(replayTimer);replayTimer=null;btn.textContent="▶";return;}
    const ms=Number($("#replay-hud select")?.value||1200);
    btn.textContent="⏸";
    replayTimer=setInterval(()=>{if(replayIdx>=replaySteps.length-1){clearInterval(replayTimer);replayTimer=null;btn.textContent="▶";return;}replayStep(1);},ms);
  }
  function replayExit(){
    if(replayTimer){clearInterval(replayTimer);replayTimer=null;}
    replayMode=false;$("#replay-hud")?.remove();
    returnToTitle();
  }
  // Two replay sources: snapshot games (full board states) and log-only fallback for records
  // recorded before snapshots existed - the log has every event line, so the timeline still replays.
  let replayLogMode=false,replayLines=[];
  async function replayOpen(text,logLines){
    let arr=null;
    if(text){try{arr=JSON.parse(await gzipText(text,"gunzip"));}catch(_){return;}}
    if(Array.isArray(arr)&&arr.length){replayLogMode=false;replayLines=[];}
    else if(Array.isArray(logLines)&&logLines.length){replayLogMode=true;replayLines=logLines.map(l=>String(l));arr=replayLines.map((l,i)=>({n:i+1}));}
    else return;
    replaySteps=arr;replayIdx=0;replayMode=true;
    $("#replay-hud")?.remove();
    const hud=document.createElement("div");
    hud.id="replay-hud";
    hud.innerHTML=`<span class="replay-cap">REPLAY</span><span class="replay-count"></span>
      <button type="button" data-rp="start" title="ไปต้นเกม">⏮</button>
      <button type="button" data-rp="back" title="ย้อน 1 activation">◀</button>
      <button type="button" data-rp="play" title="เล่น / พัก">▶</button>
      <button type="button" data-rp="fwd" title="ไป 1 activation">▶|</button>
      <select aria-label="ความเร็ว"><option value="2500">ช้า</option><option value="1200" selected>ปกติ</option><option value="600">เร็ว</option><option value="250">เร็วมาก</option></select>
      <button type="button" data-rp="exit" title="ออกจาก replay">✕</button>
      <ol class="replay-delta"></ol>`;
    hud.addEventListener("click",e=>{const b=e.target.closest("[data-rp]");if(!b)return;
      const a=b.dataset.rp;
      if(a==="exit")replayExit();
      else if(a==="start")replayShow(0);
      else if(a==="back")replayStep(-1);
      else if(a==="fwd")replayStep(1);
      else if(a==="play")replayPlayPause(b);
    });
    document.body.appendChild(hud);
    replayShow(0);
  }
  function checkpoint(idle=false) {
    if(!state||state.status!=="playing"||replayMode)return;  // replay viewing must never write the real save
    const body=packGame();
    replayPush(body);
    if(online){globalThis.GA_ONLINE?.checkpoint(positionKey(),body,online.rng);return;}  // never touches the solo CONTINUE save
    try{localStorage.setItem(SAVE_KEY,JSON.stringify({at:Date.now(),body,idle}));}catch(_){/* full or private mode */}
    persistReplay();
    persistTraining();
  }
  // TRAINING history follows the save too (user 2026-12-19): ga-train-v1 holds the UNDO points and SNAPs of the saved game,
  // gzipped. Undo points drop the board (never changes), squads and history (append-only on the undo path: cut from the
  // save's own history), so each is ~15 KB and gzip's 32 KB window packs it against the one before.
  const TRAIN_KEY="ga-train-v1",TRAIN_MAX=590000;
  const b64=bytes=>{let s="";for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);};
  async function gzipText(text,way) {
    const S=way==="gzip"?globalThis.CompressionStream:globalThis.DecompressionStream;
    if(!S)return way==="gzip"?"j"+text:text.slice(1);  // no streams (old browser): plain JSON, marked "j"
    if(way!=="gzip"&&text[0]==="j")return text.slice(1);
    const data=way==="gzip"?new TextEncoder().encode(text):Uint8Array.from(atob(text.slice(1)),c=>c.charCodeAt(0));
    const out=await new Response(new Blob([data]).stream().pipeThrough(new S("gzip"))).arrayBuffer();
    return way==="gzip"?"z"+b64(new Uint8Array(out)):new TextDecoder().decode(out);
  }
  let trainWrite=Promise.resolve();
  function persistTraining() {
    if(!state?.training||state.status!=="playing")return;
    const id=state.startedAt,undo=undoStack.map(e=>{const g=JSON.parse(e.body);g.state.board=undefined;g.state.history=g.state.history?.length||0;g.teams=undefined;return {label:e.label,at:e.at,g};});
    const snap=pins.map(p=>({label:p.label,body:p.body}));
    trainWrite=trainWrite.then(async()=>{
      for(let drop=0;drop<=undo.length;drop+=5){  // too big for one synced value: oldest undo points go first
        const text=await gzipText(JSON.stringify({id,undo:undo.slice(drop),pins:snap}),"gzip");
        if(text.length<=TRAIN_MAX){try{localStorage.setItem(TRAIN_KEY,text);}catch(_){/* full or private mode */}return;}
      }
    }).catch(()=>{});
  }
  async function loadTraining(saveBody) {
    try{
      const text=localStorage.getItem(TRAIN_KEY);if(!text)return;
      const t=JSON.parse(await gzipText(text,"gunzip")),save=JSON.parse(saveBody);
      if(t.id!==save.state.startedAt)return;  // another game's history
      undoStack=t.undo.map(e=>{
        const g=e.g;g.state.board=save.state.board;g.state.history=(save.state.history||[]).slice(0,g.state.history);g.teams=save.teams;
        const body=JSON.stringify(g),st=JSON.parse(body,unpackReviver).state;
        return {label:e.label,at:e.at,body,key:JSON.stringify(st,(k,v)=>k==="clock"||k==="log"||k==="history"?undefined:packReplacer(k,v))};
      });
      pins=t.pins||[];
      if(state)renderTraining();
    }catch(_){/* unreadable: start this device's undo fresh */}
  }
  // The replay snapshots and the command/dice tape must travel WITH the save: CONTINUE on this or
  // another device resumes the full history, not just snapshots created after the reload. Stored
  // gzipped in its own synced key (same 600k server limit as TRAIN), tied to state.startedAt.
  let replayWrite=Promise.resolve();
  function persistReplay() {
    if(!state||state.status!=="playing"||replayMode)return;
    const payload={id:state.startedAt,replay:replayBuf.slice(),commands:CMD.log.slice(),rand:CMD.tape.slice()};
    replayWrite=replayWrite.then(async()=>{
      let p=payload;
      for(let i=0;i<8;i++){
        const text=await gzipText(JSON.stringify(p),"gzip");
        if(text.length<=REPLAY_SAVE_MAX){try{localStorage.setItem(REPLAY_KEY,text);}catch(_){/* full or private mode */}return;}
        const r=p.replay;
        if(i>=2&&!p.commands.length&&!p.rand.length&&r.length<=1)break;
        p={...p,replay:r.length>1?r.filter((_,k)=>k%2===0||k===r.length-1):r,commands:i<2?p.commands:[],rand:i<2?p.rand:[]};
      }
      try{localStorage.removeItem(REPLAY_KEY);}catch(_){/* ignore */}
    }).catch(()=>{});
  }
  async function loadReplaySave(id) {
    try{
      const text=localStorage.getItem(REPLAY_KEY);if(!text||id==null)return false;
      const t=JSON.parse(await gzipText(text,"gunzip"));
      if(!t||String(t.id)!==String(id)||!Array.isArray(t.replay))return false;
      replayBuf=t.replay.filter(entry=>entry&&typeof entry.body==="string");
      CMD.on=true;CMD.replay=false;
      CMD.log=Array.isArray(t.commands)?t.commands.slice():[];
      CMD.tape=Array.isArray(t.rand)?t.rand.slice():[];
      CMD.ti=CMD.tape.length;
      return true;
    }catch(_){return false;}
  }
  addEventListener("pagehide",persistTraining);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)persistTraining();});
  function trainingIdle() {
    const u=state?.status==="playing"&&activeUnit();
    return !!u&&!!state.training&&!isAiTeam(u.team)&&!mode&&!movementDraft&&!pendingAttack&&!aiBusy&&!aiPerforming&&!claudeWaiting&&!transitionBusy&&!aiResponsePending&&!aiEffectPending&&!aiAttackResolving&&!attackTargetingBusy
      &&!$("#game-modal.show")&&!$("#dice-roll-overlay.show")&&!$("#phase-transition-overlay.show");
  }
  function idleCheckpoint() {
    if(!trainingIdle())return;
    const key=positionKey();
    if(undoStack.at(-1)?.key===key)return;
    const body=packGame();
    const u=activeUnit();
    undoStack.push({key,body,label:`P${state.phase} R${state.round} · ${u.name}${state.activation.actionUsed?" · after action":state.activation.advanced?" · after move":""}`,at:Date.now()});
    if(undoStack.length>MAX_UNDO)undoStack.shift();
    renderTraining();
  }
  function renderTraining() {
    const on=!!state?.training;
    document.body.classList.toggle("training-mode",on);
    const idle=on&&trainingIdle(),bar=$("#training-bar");
    if(bar)bar.hidden=!on;
    if(!on)return;
    const cur=undoStack.at(-1),key=idle&&cur?positionKey():null;  // after an action, the top entry may not be the current position yet
    const back=undoStack.length-(key===cur?.key?1:0);
    if($("#undo-btn"))$("#undo-btn").disabled=!idle||back<1;
    if($("#snap-btn"))$("#snap-btn").disabled=!idle;
    if($("#rollback-btn")){$("#rollback-btn").disabled=!idle||!pins.length;$("#rollback-btn").textContent=`⟲ ROLLBACK${pins.length?` (${pins.length})`:""}`;}
    clearTimeout(idleTimer);
    if(idle)idleTimer=setTimeout(idleCheckpoint,350);  // after this render's FX and follow-up calls settle
  }
  // idle: a training point inside the human's turn (go on from it); otherwise the top of an activation (start it).
  // view: replay — draw the board only, never run it (snapshots are activation tops, so startActivation would play on).
  function restoreGame(body,{fromTitle=false,idle=false,view=false}={}) {
    const snap=JSON.parse(body,unpackReviver);
    gameEpoch+=1;
    if(aiThinkingTimer){clearTimeout(aiThinkingTimer);aiThinkingTimer=null;}
    if(activationResumeTimer){clearTimeout(activationResumeTimer);activationResumeTimer=null;}
    if(diceAnimationTimer){clearTimeout(diceAnimationTimer);diceAnimationTimer=null;}
    if(diceRollInterval){clearInterval(diceRollInterval);diceRollInterval=null;}
    clearAttackTargetingFx();
    document.querySelectorAll(".attack-targeting-fx,.combat-shot-fx,.combat-impact-fx,.combat-explosion-fx,.bazooka-bonus-fx,.unit-state-fx").forEach(node=>node.remove());
    closeModal();hidePhaseTransition();
    $("#pass-overlay")?.classList.remove("show");setPassControlLock(false);
    aiBusy=aiPerforming=aiResponsePending=aiEffectPending=aiAttackResolving=transitionBusy=claudeWaiting=false;aiPreferredTargetKey=null;
    document.body.classList.remove("claude-thinking");
    for(const [f,t] of Object.entries(snap.teams||{})){
      if(t.team)(D.teams||={})[f]=t.team;
      if(t.deck)(D.tacticDecks||={})[f]=t.deck;
      if(t.custom)D.customTeams={...(D.customTeams||{}),[f]:t.custom};
    }
    selectedScenarioId=D.maps?.[snap.scenario]?snap.scenario:selectedScenarioId;
    D.map=D.maps?.[selectedScenarioId]||D.map;
    ({matchMode,matchAiMode,humanTeam,aiTeam,claudeMatch,ccClock,ccEnforce,matchFactions,claudeForecast,claudeForecastStreak}=snap.match);
    claudePlan=null;
    if(!view&&claudeMatch&&snap.ai&&globalThis.GA_CLAUDE?.post){globalThis.GA_CLAUDE.memory=snap.ai;globalThis.GA_CLAUDE.post("/api/claude/memory",snap.ai);}
    state=snap.state;
    lastDice=null;mode=null;pendingAttack=null;movementDraft=null;advanceUndo=null;losInspection={enabled:false};menuOpen=false;menuView="main";contextAnchor=null;
    const go=()=>{
      $("#board")?.setAttribute("aria-label",`กระดาน Hex ${D.map.name}`);
      renderAll();
      if(view)return;
      const u=activeUnit();
      // An idle point (training) is the human's turn already under way; the game save is the top of an activation.
      if(idle&&u)focusCameraOnUnit(u);
      else startActivation();
    };
    if(fromTitle){
      if(Object.values(matchFactions).includes("secret"))BGM.select("secret");else BGM.start();
      leaveTitle(go);
    }else go();
  }
  function trainingUndo() {
    if(!trainingIdle())return;
    const key=positionKey();
    while(undoStack.length&&undoStack.at(-1).key===key)undoStack.pop();  // the position on screen now
    const to=undoStack.at(-1);if(!to)return renderTraining();
    restoreGame(to.body,{idle:true});checkpoint(true);  // CONTINUE resumes from here, not from the undone future
    addLog(`TRAINING · UNDO → ${to.label}`);renderAll();
  }
  function trainingSnap() {
    if(!trainingIdle())return;
    const u=activeUnit();
    pins.push({body:packGame(),label:`P${state.phase} R${state.round} · ${u.name} · ${new Date().toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",second:"2-digit"})}`});
    if(pins.length>MAX_PINS)pins.shift();
    addLog(`TRAINING · SNAP ${pins.length}: ${pins.at(-1).label}`);renderAll();persistTraining();
  }
  function trainingRollback() {
    if(!trainingIdle()||!pins.length)return;
    const esc=x=>String(x??"").replace(/[&<>"']/g,c=>`&#${c.charCodeAt(0)};`);
    const modal=ensureModal();
    modal.innerHTML=`<div class="modal-card"><button class="modal-close" aria-label="ปิด">×</button><span class="eyebrow">TRAINING · ROLLBACK</span><h2>ย้อนไป SNAP ไหน</h2><div class="training-pins">${pins.map((p,i)=>`<button type="button" class="action-btn" data-pin="${i}">SNAP ${i+1} · ${esc(p.label)}</button>`).join("")}</div></div>`;
    modal.classList.add("show");
    modal.querySelector(".modal-close").addEventListener("click",()=>{closeModal();renderAll();});
    modal.querySelectorAll("[data-pin]").forEach(b=>b.addEventListener("click",()=>{
      const p=pins[+b.dataset.pin];closeModal();restoreGame(p.body,{idle:true});checkpoint(true);addLog(`TRAINING · ROLLBACK → SNAP ${+b.dataset.pin+1}: ${p.label}`);renderAll();
    }));
  }
  $("#undo-btn")?.addEventListener("click",trainingUndo);
  $("#snap-btn")?.addEventListener("click",trainingSnap);
  $("#rollback-btn")?.addEventListener("click",trainingRollback);
  function savedGame() {
    try{const s=JSON.parse(localStorage.getItem(SAVE_KEY)||"null");if(!s?.body)return null;const g=JSON.parse(s.body);return g?.state?.status==="playing"?{at:s.at,body:s.body,idle:!!s.idle,g}:null;}catch(_){return null;}
  }
  // CONTINUE on the title screen: shown while the account has a game in progress (any device).
  function renderContinue() {
    const nav=$("#title-menu");if(!nav)return;
    let btn=$("#title-continue");const s=savedGame();
    if(!s){btn?.remove();return;}
    if(!btn){btn=document.createElement("button");btn.id="title-continue";btn.type="button";btn.className="action-btn title-continue";nav.insertBefore(btn,$("#title-play")?.nextSibling||null);
      btn.addEventListener("click",async()=>{const cur=savedGame();if(!cur||!document.body.classList.contains("title-active"))return;SFX.unlock();SFX.menuConfirm();TitleBGM.stop();
        const restoredReplay=await loadReplaySave(cur.g.state.startedAt);
        restoreGame(cur.body,{fromTitle:true,idle:cur.idle});
        if(!restoredReplay){replayBuf=[];CMD.on=true;CMD.replay=false;CMD.log=[];CMD.tape=[];CMD.ti=0;}
        if(cur.g.state.training)loadTraining(cur.body);});}
    const st=s.g.state,name=f=>D.teams?.[f]?.short||s.g.teams?.[f]?.team?.short||f,m=s.g.match;
    btn.textContent=`⏵ CONTINUE · เล่นต่อ — ${name(m.matchFactions.fed)} ${st.vp.fed} : ${st.vp.zeon} ${name(m.matchFactions.zeon)} · P${st.phase} R${st.round}${st.training?" · TRAINING":""}`;
  }
  addEventListener("storage",e=>{if(e.key===SAVE_KEY)renderContinue();});

  // --- Cross-device save status (sync.js drives it): one small pill in the top bar ---
  // The save (ga-save-v1) and TRAINING history follow the account; this shows what the cloud copy
  // is doing: waiting, syncing, synced, offline (this device only), or a save arriving from elsewhere.
  function syncPillText(s) {
    if(!s)return null;
    if(s.pulled&&Date.now()-s.pulled<12000)return {t:"☁ รับเซฟจากอีกเครื่องแล้ว",c:"pulled"};
    if(s.phase==="syncing")return {t:"⟳ ซิงก์…",c:"busy"};
    if(s.phase==="offline")return {t:"☁ ออฟไลน์ · เซฟเฉพาะเครื่องนี้",c:"off"};
    if(s.dirty>0)return {t:"☁ รอซิงก์",c:"wait"};
    if(s.phase==="ok")return {t:"☁ ซิงก์แล้ว",c:"ok"};
    return null;
  }
  const syncEl=$("#sync-state");
  function renderSync() {
    if(!syncEl)return;
    const inGame=state&&state.status&&!document.body.classList.contains("title-active");
    syncEl.hidden=!inGame||!globalThis.GA_SYNC?.state;
    if(syncEl.hidden)return;
    const pill=syncPillText(globalThis.GA_SYNC.state());
    syncEl.hidden=!pill;
    if(!pill)return;
    syncEl.textContent=pill.t;syncEl.className=`sync-pill ${pill.c}`;
    const s=globalThis.GA_SYNC.state();
    syncEl.title=s.at?`ซิงก์ล่าสุด ${new Date(s.at).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})} · เซฟ: ${s.dirty?"รอส่ง":"พร้อมบนทุกเครื่อง"}`:"เซฟเกมตามบัญชี (sync.js)";
  }
  addEventListener("ga-sync",renderSync);
  setInterval(renderSync,5000);
  new MutationObserver(()=>{if(document.body.classList.contains("title-active"))renderContinue();}).observe(document.body,{attributes:true,attributeFilter:["class"]});
  renderContinue();
  $("#restart-btn").addEventListener("click",()=>{window.GA_CUSTOM_UI.confirm(window.GA_I18N.t("เริ่มเกมใหม่และล้างสถานะปัจจุบัน?"),resetGame);});
  $("#exit-btn")?.addEventListener("click",()=>{window.GA_CUSTOM_UI.confirm(window.GA_I18N.t("ออกจากเกมนี้แล้วกลับหน้า Title?"),returnToTitle);});
  // Each side's thinking time: the clock of the team whose unit is active runs.
  let clockTick=0;
  const clockText=ms=>{const s=Math.floor(ms/1000),h=Math.floor(s/3600),m=Math.floor(s/60)%60;return `${h?h+":"+String(m).padStart(2,"0"):m}:${String(s%60).padStart(2,"0")}`;};
  setInterval(()=>{
    const now=Date.now(),dt=now-(clockTick||now);clockTick=now;
    if(!state||state.status!=="playing"||document.body.classList.contains("title-active"))return;
    state.clock??={fed:0,zeon:0};
    const team=activeUnit()?.team;
    // A sleeping tab or phone does not count, nor time the AI spends thinking (slow models ate the clock, user 2026-12-18).
    if(team&&dt<5000&&!claudeWaiting)state.clock[team]+=dt;
    // Challenger Cup: 30:00 chess clock each (OPRG 6.9); at 0:00 that player may start no new activation.
    const limit=ccClock?30*60000:0;
    for(const t of ["fed","zeon"]){
      const out=limit&&state.clock[t]>=limit;
      if(out&&!state.clockOut?.[t]){(state.clockOut||={})[t]=true;addLog(`⏱ ${teamName(t)} หมดเวลา 0:00${ccEnforce?" — ห้ามเริ่ม Activation ใหม่ (OPRG 6.9)":""}`);renderAll();}
      const el=$(`#${t}-clock`);if(el){el.textContent=limit?clockText(Math.max(0,limit-state.clock[t])):clockText(state.clock[t]);el.classList.toggle("running",t===team);el.classList.toggle("out",!!out);}
    }
  },1000);
  $("#sound-btn")?.addEventListener("click",showSoundMenu);
  // Title screen: manual reload next to the mute toggle (user 2026-12-20) — always fetches
  // fresh assets so the page catches the newest deploy without hunting for hard-reload chords.
  $("#title-reload-btn")?.addEventListener("click",()=>location.reload());
  // Title screen: plain mute toggle. Battle music picks up soundMuted when a match starts.
  $("#title-sound-btn")?.addEventListener("click",()=>{
    soundMuted=!soundMuted;
    SFX.setMuted(soundMuted);TitleBGM.setMuted(soundMuted);
    if(soundMuted)BGM.setMuted(true);else TitleBGM.start();
    saveSound();
    renderSoundButton();
  });
  $("#los-btn")?.addEventListener("click",toggleLosInspection);
  BGM.choose(volume.song);
  renderSoundButton();
  $("#log-toggle").addEventListener("click",()=>{
    const feed=$("#combat-feed");
    const button=$("#log-toggle");
    const open=!feed.classList.contains("open");
    feed.classList.toggle("open",open);
    button.setAttribute("aria-expanded",String(open));
  });
  // Suppress synthetic clicks after a map drag or cancelled touch gesture.
  document.addEventListener("pointerdown",event=>{
    if(!event.isPrimary){if(contextGesture)contextGesture.moved=true;return;}
    contextGesture=event.target.closest?.(".game-shell")&&!event.target.closest("#command-dock,button,a,input,select,textarea")?{id:event.pointerId,x:event.clientX,y:event.clientY,moved:false}:null;
  },{passive:true});
  document.addEventListener("pointermove",event=>{
    if(contextGesture?.id===event.pointerId&&Math.hypot(event.clientX-contextGesture.x,event.clientY-contextGesture.y)>10)contextGesture.moved=true;
  },{passive:true});
  document.addEventListener("pointercancel",event=>{if(contextGesture?.id===event.pointerId)contextGesture.moved=true;},{passive:true});
  document.addEventListener("click",event=>{
    if(contextGesture?.moved&&event.detail!==0&&event.target.closest?.(".game-shell")&&!event.target.closest("#command-dock,button,a,input,select,textarea")){
      event.preventDefault();event.stopImmediatePropagation();
    }
    contextGesture=null;
  },true);
  document.addEventListener("click",event=>{
    // Hex handlers own targeting and unit inspection. Never reopen on a target
    // click, modal dismissal, timeline, tactic or another UI control.
    const target=event.target;
    if(!target.closest?.(".game-shell")||target.closest("[data-q],#command-dock,button,a,input,select,textarea,[role='button'],#tactics-panel,#combat-feed,.timeline-panel"))return;
    contextMenuTap(event);
  });
  const refreshContextPosition=()=>{if(state?.status==="playing"&&menuOpen)positionCommandMenu();};
  window.addEventListener("resize",refreshContextPosition,{passive:true});
  window.addEventListener("scroll",refreshContextPosition,{passive:true});
  window.visualViewport?.addEventListener("resize",refreshContextPosition,{passive:true});
  window.visualViewport?.addEventListener("scroll",refreshContextPosition,{passive:true});
  if(window.ResizeObserver){const observer=new ResizeObserver(refreshContextPosition);observer.observe($("#command-dock"));}
  document.addEventListener("keydown",event=>{
    if(document.body.classList.contains("peek-board")){
      if(event.key==="Escape"){event.preventDefault();if($("#peek-view"))$("#peek-view").remove();else setPeek(false);}
      return;
    }
    const passOverlay=$("#pass-overlay.show");
    if(passOverlay){
      const ready=passOverlay.querySelector("#ready-btn");
      if(event.key==="Tab"){event.preventDefault();ready?.focus();return;}
      if(event.key==="Escape"){event.preventDefault();return;}
    }
    const lockedModal=$("#game-modal.show[data-modal-lock='true'],#dice-roll-overlay.show[data-modal-lock='true']");
    if(lockedModal){
      if(event.key==="Tab"){
        const focusable=[...lockedModal.querySelectorAll("button:not([disabled]),[href],summary,[tabindex]:not([tabindex='-1'])")].filter(node=>!node.inert&&node.offsetParent!==null);
        if(focusable.length){const first=focusable[0],last=focusable[focusable.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}}
        return;
      }
      if(event.key==="Escape"){event.preventDefault();return;}
    }
    if(event.key!=="Escape"||!state)return;
    // Resolution dialogs have explicit Confirm/Skip controls. Closing one without running
    // its continuation would strand pending combat, so Escape deliberately leaves it open.
    if($("#game-modal")?.classList.contains("show"))return;
    // Adjustable Advance/Dash keeps a movement draft alive after previewing a destination.
    // Escape must roll that draft back through the canonical cancel path, otherwise the
    // previewed hex can be silently committed by the next Action.
    if(movementDraft&&(!mode||mode.adjustableMovement)){
      const actor=state.units.find(candidate=>candidate.id===movementDraft.unitId);
      if(actor&&isAiTeam(actor.team))return;
      event.preventDefault();
      cancelMovementDraft();
      return;
    }
    if(mode){
      const actor=modeUnit();
      if(actor&&isAiTeam(actor.team))return;
      const currentMode=mode;
      if(currentMode.required)return;
      const back=currentMode.returnMenu||"main";
      mode=null;menuOpen=true;menuView=back;
      if(currentMode.onCancel)currentMode.onCancel();
      renderAll();
      return;
    }
    menuOpen=false;menuView="main";renderAll();
  });
  // Hooks for online.js: whose decision is on screen, is the game mid-animation, and the two inputs whose
  // elements differ between the two browsers (hand) or repeat (hex).
  Object.assign(globalThis.GA_ONLINE_GAME||={},{
    owner(){const m=$("#game-modal.show");return m?.dataset.owner||(mode&&modeUnit()?.team)||activeUnit()?.team||"fed";},
    busy(){return !!(transitionBusy||attackTargetingBusy||diceAnimationTimer||diceRollInterval||activationResumeTimer);},
    ready(){return !!state&&!document.body.classList.contains("title-active")&&!$("#title-screen.leaving");},
    resync(body,rng){if(!online)return;online.rng=rng;restoreGame(body);},
    hex(q,r){handleHexClick(q,r);},
    card(id){handleTactic(id);},
    cardImage(id){const c=online&&getTactic(id,online.seat);return c&&(globalThis.GA_I18N?.cardPath(c.card)||c.card);},
  });
  // ---- The invisible copy (ai-sim-host.js): plays one command on a copy of the board through the real rules code above ----
  let simBase=null,simUnseen=[];
  class SimStop extends Error { constructor(kind,why,need){super(why);this.kind=kind;this.need=need;} }
  function simEnemyMay(names) { if(SIM)names.forEach(n=>SIM.enemyMay.add(n)); }
  // One random event with n results: follow the branch being explored, or take the likeliest and note the others for later.
  function simBranch(probs) {
    const at=SIM.path.length,forced=SIM.prefix[at];let i=forced;
    if(i===undefined){i=0;probs.forEach((p,j)=>{if(p>probs[i])i=j;});probs.forEach((p,j)=>{if(j!==i&&p>0)SIM.later.push({prefix:[...SIM.path,j],p:SIM.p*p});});}
    SIM.path.push(i);SIM.p*=probs[i];return i;
  }
  function simDie() {
    if(AIX)AIX.rolled=true;
    if(SIM.faces?.length)return SIM.faces.shift();
    const kinds=SIM.kinds||[1,2,3,4,5,6,7,8,9,10].map(f=>({f,p:.1}));
    return kinds[simBranch(kinds.map(k=>k.p))].f;
  }
  // Attack dice come in handfuls, and only how many of each result matters. Faces that give the same result on every target are one
  // kind; a handful is a count of each kind with its exact (multinomial) chance.
  function simDice(n,resultOf) {
    const kinds=[];
    for(let f=1;f<=10;f++){const key=resultOf(f),k=kinds.find(x=>x.key===key);if(k)k.p+=.1;else kinds.push({key,f,p:.1});}
    SIM.kinds=kinds;
    const sets=[],go=(i,left,p,counts)=>{if(i===kinds.length-1){sets.push({p:p*kinds[i].p**left,counts:[...counts,left]});return;}for(let c=0,ways=1;c<=left;ways=ways*(left-c)/(c+1),c++)go(i+1,left-c,p*ways*kinds[i].p**c,[...counts,c]);};
    if(n>0)go(0,n,1,[]);else return;
    sets[simBranch(sets.map(x=>x.p))].counts.forEach((c,i)=>{for(let j=0;j<c;j++)SIM.faces.push(kinds[i].f);});
  }
  const simWrapDice=(fn,count)=>{const real=E[fn];E[fn]=(...a)=>{
    if(!SIM)return real(...a);
    const [st,attacker,defender,weapon]=a,targets=(weapon.aoeTargets||[].concat(defender)).map(t=>t.weapons?t:{...t,upgrades:{shield:0,speed:0,strength:0},statuses:{}});
    const resultOf=f=>targets.map(t=>E.attackResultFromDice(st,attacker,t,weapon,[f]).results[0]).join();
    AIX&&(AIX.rolled=true);SIM.faces=[];simDice(count(real,a,resultOf),resultOf);
    try{return real(...a.slice(0,-1),RND);}finally{SIM.faces=null;}
  };};
  function simClone(s) { return Object.assign(structuredClone({...s,board:null,log:[],history:[]}),{board:s.board}); }
  // Two results are the same position when the whole saved state is equal.
  const simKey=s=>JSON.stringify({...s,board:0,log:0,history:0,clock:0},(k,v)=>v instanceof Set||v instanceof Map?[...v]:v);
  function simRun(from,cmd,prefix,options) {
    state=simClone(from);mode=null;pendingAttack=null;lastDice=null;movementDraft=null;advanceUndo=null;aiPreferredTargetKey=null;aiPerforming=aiBusy=attackTargetingBusy=transitionBusy=false;
    SIM={prefix,path:[],p:1,later:[],faces:null,kinds:null,enemyMay:new Set()};
    globalThis.GA_SIM_TIMERS.clear();
    try{
      const why=aiStart(activeUnit(),cmd,options);
      if(why)throw new SimStop("illegal",why);
      for(let i=0;i<60;i++){globalThis.GA_SIM_TIMERS.drain();if(!mode)break;if(!aiResolveMode())throw new SimStop("illegal",`${cmd}: stuck at ${mode?.type}`);}
      if(mode)throw new SimStop("illegal",`${cmd}: did not finish`);
      if(AIX.n<AIX.args.length)throw new SimStop("illegal",`${cmd}: "${AIX.args.slice(AIX.n).join("/")}" is not a choice this command asks for`);
      const hits=lastDice&&{hits:lastDice.hits,crits:lastDice.criticals};
      return {p:SIM.p,later:SIM.later,state,crit:!!lastDice?.criticals,rolled:AIX.rolled,dice:hits,asks:AIX.asks,offers:AIX.offers,enemyMay:SIM.enemyMay};
    }finally{SIM=null;AIX=null;}
  }
  // Every result of a command, likeliest first, until `cover` of all dice results is played out (or `max` runs): {leaves:[{p,state,...}],covered}.
  // Throws SimStop: "need" lists the choice the command id still has to name, "illegal" says why it cannot be played.
  function simCommand(from,cmd,{cover=.995,max=400,...options}={}) {
    const heap=[{prefix:[],p:1}],leaves=new Map(),offers=new Map(),asks=new Map(),enemyMay=new Set();let covered=0,runs=0;
    while(heap.length&&runs<max&&covered<cover){
      let best=0;for(let i=1;i<heap.length;i++)if(heap[i].p>heap[best].p)best=i;
      const [next]=heap.splice(best,1),run=simRun(from,cmd,next.prefix,options);runs++;
      heap.push(...run.later);covered+=run.p;
      run.offers.forEach(o=>offers.set(o.name,o));run.enemyMay.forEach(n=>enemyMay.add(n));
      run.asks.forEach(o=>{const a=asks.get(o.name);if(a){a.p+=run.p;o.keys.forEach(k=>a.keys.includes(k)||a.keys.push(k));}else asks.set(o.name,{...o,keys:[...o.keys],p:run.p});});
      const key=simKey(run.state)+run.crit,same=leaves.get(key);
      if(same)same.p+=run.p;else leaves.set(key,{p:run.p,state:run.state,crit:run.crit,rolled:run.rolled,asks:run.asks});
    }
    const list=[...leaves.values()].sort((a,b)=>b.p-a.p);
    if(list.length===1&&simKey(list[0].state)===simKey(from))throw new SimStop("illegal",`${cmd} changes nothing here`);
    return {leaves:list,covered,runs,offers:[...offers.values()],asks:[...asks.values()],enemyMay:[...enemyMay]};
  }
  // body = packGame() of the match on screen; team = the side whose AI is about to decide. Hidden things are dropped here.
  function simLoad(body,team) {
    const snap=JSON.parse(body,unpackReviver);
    for(const [f,t] of Object.entries(snap.teams||{})){
      if(t.team)(D.teams||={})[f]=t.team;
      if(t.deck)(D.tacticDecks||={})[f]=t.deck;
      if(t.custom)D.customTeams={...(D.customTeams||{}),[f]:t.custom};
    }
    selectedScenarioId=D.maps?.[snap.scenario]?snap.scenario:selectedScenarioId;D.map=D.maps?.[selectedScenarioId]||D.map;
    matchFactions=snap.match.matchFactions;matchMode="ai";aiTeam=team;humanTeam=team==="fed"?"zeon":"fed";claudeMatch=false;
    state=simBase=snap.state;
    const count=(list,type)=>list.filter(x=>x===type).length,seen=(simBase.history||[]).map(l=>/Mystery Upgrade: ([A-Z]+)/.exec(typeof l==="string"?l:l.message||l.text||"")?.[1]?.toLowerCase()).filter(Boolean);
    simUnseen=["shield","speed","strength"].map(type=>({type,n:Math.max(0,count(D.mysteryPool,type)-count(seen,type))}));
    simBase.upgrades.forEach(t=>{t.type="unknown";});
    return simBase;
  }
  if(HEADLESS) {
    const none=()=>{},now=(...a)=>{a.find(f=>typeof f==="function")?.();};
    renderAll=renderBoard=renderActions=renderHeader=closeModal=playDamageFeedback=playCombatFeedback=playResolvedAttackFeedback=queueUnitStateFx=queueObjectiveCaptureFx=playPickupFeedback=focusCameraOnUnit=none;
    scheduleAiResolveMode=scheduleAiCallback=scheduleAiTurn=scheduleStartActivation=cmdRecord=none;
    showDiceRoll=appendDiceRoll=showAiTacticCard=vortexNotice=now;
    playAttackTargetingFx=({onComplete})=>onComplete?.();
    ensureModal=()=>{throw new SimStop("illegal","a choice of the other player is needed");};
    simWrapDice("rollAttack",(real,a)=>real(...a.slice(0,-1),()=>0).dice.length);
    simWrapDice("addAttackDice",(real,a)=>a[5]);
    simWrapDice("rerollAttackPool",(real,a)=>a[4]?.dice?.length||0);
    for(const fn of ["resolveDisarmAttack","resolveSharedDisarmAttack"])simWrapDice(fn,(real,a,resultOf)=>a[1]?.statuses?.disarm&&a[4]?.disarmedPending?a[4].dice.filter(f=>resultOf(f).split(",").some(x=>x!=="miss")).length:0);
    // Mystery Upgrades: what lies on the hex is hidden from the AI, so all three types are played out with their real odds.
    const pickup=E.pickupAt;
    E.pickupAt=(st,unit)=>{
      const token=SIM&&st.upgrades.find(t=>t.q===unit.q&&t.r===unit.r);
      if(token){const left=simUnseen,total=left.reduce((n,x)=>n+x.n,0);token.type=left[simBranch(left.map(x=>x.n/total))].type;}
      return pickup(st,unit);
    };
  }
  // Read-only hooks for remote-seat.js (a remote player on a LAN server).
  globalThis.GA_REPLAY_OPEN=(text,logLines)=>replayOpen(text,logLines);  // match-history's battle-report button calls this
globalThis.GA_BRIDGE={replayLog:()=>replayBuf,replaying:()=>replayMode,gzipText:(t,w)=>gzipText(t,w),replayOpen:(text,logLines)=>replayOpen(text,logLines),cmdDump:()=>({log:CMD.log.slice(),tape:CMD.tape.slice(),stopped:CMD.stopped}),cmdOn:on=>{CMD.on=!!on;if(!on){CMD.log=[];CMD.tape=[];CMD.ti=0;}},cmdReplay:record=>cmdReplayRun(record),volume:()=>({...volume}),setVolume:(kind,v)=>{volume[kind]=Math.max(0,Math.min(1,Number(v)||0));try{localStorage.setItem(VOLUME_KEY,JSON.stringify(volume));}catch(_){/* private mode */}SFX.applyVolume();BGM.applyVolume();TitleBGM.applyVolume();},state:()=>state,activeUnit,featureAt,getTactic,teamName,deckList,setClaudeMatch:on=>{claudeMatch=!!on;},setCcClock:(on,enforce)=>{ccClock=!!on;ccEnforce=!!on&&!!enforce;},setTraining:on=>{trainingNext=!!on;},claudeMatch:()=>claudeMatch,aiTeam:()=>aiTeam,matchInfo:()=>({mode:matchMode,aiMode:matchAiMode,ccClock,ccEnforce,humanTeam,aiTeam})};
  // ai-routes.js (the list of activations offered to the AI) works on these; at(s,f) runs f with s as the current game.
  if(HEADLESS)globalThis.GA_BRIDGE.sim={D,E,A,load:simLoad,command:simCommand,base:()=>simBase,unseen:()=>simUnseen,
    at:(s,f)=>{const keep=state;state=s;try{return f(activeUnit());}finally{state=keep;}},
    commands:u=>[...[u.command,u.command2].filter(a=>a&&canUseCommandAbility(u,a)).map(a=>a.id),...(u.fusionCharges>0&&!state.activation.commandUsed.fusion?["fusion"]:[])],
    cards:u=>(state.hands?.[u.team]||[]).map(id=>getTactic(id,u.team)).filter(c=>c&&c.timing==="COMMAND"&&!tacticPlayIssue(c,u,u.team)).map(c=>c.id),
    onBase,facts:claudeHexFacts,reach:claudeEnemyReach,reachAttacks:claudeReachAttacks,attacks:claudeAttacks,card:getTactic};
  else initTitle();
})();
