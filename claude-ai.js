// VS CLAUDE: Claude plays the AI side of a 1 Player game, through the LAN
// server remote_server.py. The game engine asks GA_CLAUDE.ask(kind, payload)
// at each decision (squad, advance, action, response) and carries out the
// answer itself; Claude never clicks the UI, and its hand stays hidden.
(function () {
  "use strict";
  const B = () => globalThis.GA_BRIDGE;
  const C = () => globalThis.GA_CUSTOM;
  const T = () => globalThis.GA_AI_TEAMS;
  const $ = s => document.querySelector(s);
  let squadError = "", squadBusy = false, seen = 0, activePreset = null, presetEdited = false; // seen: game history length at Claude's last activation
  const playing = () => !!B()?.claudeMatch() && !document.body.classList.contains("title-active");

  const weaponText = w => `${w.name} TL${w.timeline} R${w.range ?? (w.aoe ? "AoE" : "-")} S${w.strength}${w.textEn ? " - " + w.textEn : `${w.critical ? " crit:" + w.critical : ""}${w.effect ? " eff:" + w.effect : ""}`}`;
  const ABILITY_SLOTS = [["command", "Command 1"], ["command2", "Command 2"], ["response", "Response"], ["response2", "Response"], ["response3", "Response"], ["ongoing", "Ongoing"], ["ongoing2", "Ongoing"]];
  const abilityText = u => [...ABILITY_SLOTS.filter(([k]) => u[k]).map(([k, label]) => `${label} ${u[k].name}${/command|response/.test(k) ? ` (${u[k].energy ?? 0} Energy)` : ""}: ${u[k].textEn || u[k].text || ""}`),
    u.challenge && !ABILITY_SLOTS.some(([k]) => u[k]?.id === "challenge") && "Challenge: [Before Attack Roll] If this unit is not defending, swap it with a defending ally within [Range 2]. This unit becomes the defender."].filter(Boolean);
  // Printed English card (card-text.js) when we have it: weapons, Criticals, AoE pattern and every ability as printed.
  const printed = u => globalThis.GA_CARD_TEXT?.[u.originalId || u.id];
  const AOE_NOTE = "AoE (q,r) on a printed card: flat-top axial from the attacker at (0,0), N=(0,-1), NE=(1,-1), SE=(1,0); the attacker may rotate the pattern in 60 degree steps. The engine lists the real legal AoE placements as attack options.";

  function unitView(u, st) {
    return {
      id: u.id, name: u.name, team: u.team, zone: u.zone, q: u.q, r: u.r,
      traits: C()?.traits?.(u.originalId || u.id), hp: u.hp, maxHp: u.maxHp, vp: u.vp, nextAt: u.nextAt,
      energy: u.energy, upgrades: u.upgrades,
      statuses: Object.keys(u.statuses || {}).filter(k => u.statuses[k]),
      active: u.id === st.activeUnitId || undefined,
    };
  }

  // Static map. Hex grid is odd-q (odd columns shifted down half a hex).
  function mapView() {
    const m = globalThis.GA_DATA?.map || {};
    return { id: m.id, name: m.name, cols: m.cols, rows: m.rows, layout: "odd-q columns, odd q shifted down half a hex", bases: m.featureCoordinates?.bases, elevation1: m.elevation1, elevation2: m.elevation2, water: m.water };
  }

  function rosterOf(faction) {
    const D = globalThis.GA_DATA;
    const custom = D.customTeams?.[faction];
    const units = custom ? custom.units.map(id => D.units.find(u => u.id === id)) : D.units.filter(u => u.team === faction);
    return { team: D.teams?.[faction]?.name || faction, units: units.map(u => `${u.name} (HP ${u.hp}, VP ${u.vp}, TL ${u.tl})`), unitIds: units.map(u => u.id) };
  }

  // Real printed cards only (Classic DEMO cards are not tournament legal).
  function catalog() {
    const c = C();
    return {
      aoeNote: AOE_NOTE,
      units: c.units.filter(u => !c.isDemo(u)).map(u => printed(u) ? { id: u.id, card: printed(u) } : { id: u.id, name: u.name, hp: u.hp, vp: u.vp, startTL: u.tl, traits: c.traits(u.id), weapons: (u.weapons || []).map(weaponText), abilities: abilityText(u) }),
      tactics: c.tactics.filter(t => !c.isDemo(t)).map(t => { const r = c.requirement(t); return `${t.id}: ${t.name} [${t.timing}${t.trigger ? " " + t.trigger : ""}] needs ${r.kind === "universal" ? "nothing" : r.kind + " " + r.label} - ${t.textEn || t.text || ""}`; }),
    };
  }

  // Scenarios come from the scenario screen in index.html, so a new map there shows up everywhere (pickers, AI prompts).
  const scenarioList = () => [...document.querySelectorAll("#scenario-select [data-scenario]")].map(b => [b.dataset.scenario, b.querySelector("strong")?.textContent.trim() || b.dataset.scenario]);
  const scenarioNames = () => scenarioList().map(([, l]) => l).join(", ");

  function squadPayload() {
    const first = B().firstFaction?.();
    const opponent = first ? rosterOf(first) : null;
    const presets = T()?.forSquad?.(opponent?.unitIds || []) || null;
    return {
      step: "squad",
      rules: "Build the strongest legal squad: exactly 3 units (no duplicate unit ids unless it has the Mass Produced trait) and exactly 9 different Tactics cards; a signature card needs its unit, a trait card needs a unit with that trait. Real printed cards only.",
      opponent: opponent || "unknown",
      // Curated preset squads with synergy and simulated head-to-head / history matchup scores.
      presets: presets || undefined,
      // Known only when the players chose "scenario before teams" in PLAY; otherwise nobody knows it yet.
      scenario: globalThis.GA_HOME?.plannedMap?.() || `chosen after both squads, one of: ${scenarioNames()}`,
      lastSquadError: squadError || undefined,
      catalog: catalog(),
    };
  }

  // What Claude may know: the board, both squads, its own hand only.
  function gameState() {
    const st = B().state(), me = B().aiTeam(), foe = me === "fed" ? "zeon" : "fed";
    return {
      you: me, phase: st.phase, round: st.round, vp: st.score || st.vp, currentTick: st.currentTick, phaseEndsAfterTick: st.phase * 10,
      activeUnit: B().activeUnit()?.name,
      units: st.units.map(u => unitView(u, st)),
      garrisons: (st.garrisons || []).map(g => ({ id: g.id, team: g.team, q: g.q, r: g.r, hp: g.hp })),
      rws: (st.rws || []).filter(r => r.zone === "board").map(r => ({ id: r.id, name: r.name, team: r.team, q: r.q, r: r.r })),
      energyTokens: (st.energy || []).map(x => [x.q, x.r]),
      upgradeTokens: (st.upgrades || []).map(x => [x.q, x.r]), // no type: Mystery Upgrades lie face down for both players
      objectives: (st.objectives || []).map(o => ({ id: o.id, q: o.q, r: o.r, owner: o.owner ?? o.team ?? null, carrierId: o.carrierId || undefined })),
      yourHand: (st.hands?.[me] || []).map(id => { const c = B().getTactic(id, me); return `${id}: ${c?.name} [${c?.timing || ""}${c?.trigger ? " " + c.trigger : ""}] - ${c?.textEn || c?.text || ""}`; }),
      gameplan: st.aiMind?.gameplan, activationsSoFar: st.aiMind?.done?.slice(-10).map(d => `${d.at} ${d.unit}: ${d.cmds.join(" ; ")}`),
      // Both sides' moves, rolls and results since Claude's last activation, for its plan review.
      sinceYourLastActivation: (st.history || []).slice(seen > (st.history || []).length ? 0 : seen).slice(-14),
      // Same for the whole game: the server puts it in the cached system prompt.
      fixed: { map: mapView(), aoeNote: AOE_NOTE, unitCards: Object.fromEntries(st.units.map(u => [u.id, printed(u) ? { card: printed(u) } : { weapons: (u.weapons || []).map(weaponText), abilities: abilityText(u) }])) },
    };
  }

  // Registers a 3/9 squad as a playable team id. Returns "" or what is wrong with it.
  function registerSquad(id, squad, fallbackName) {
    const c = C(), D = globalThis.GA_DATA;
    const t = { name: String(squad?.name || fallbackName).replace(/[<>&"'`]/g, "").slice(0, 30) || fallbackName, units: squad?.units, deck: squad?.deck, icon: "" };
    const demo = [...(t.units || []).map(x => c.U.get(x)), ...(t.deck || []).map(x => c.T.get(x))].some(x => x && c.isDemo(x));
    const issue = c.validate(t) || (t.units.length !== 3 ? "Pick exactly 3 units and 9 cards." : "") || (demo ? "Use real printed cards only (no Classic DEMO cards)." : "");
    if (issue) return issue;
    D.customTeams = { ...(D.customTeams || {}), [id]: c.clean(t) };
    D.teams[id] = { name: t.name, short: t.name, color: "#d9b76a", icon: D.units.find(u => u.id === t.units[0])?.icon || c.DEFAULT_ICON, phaseTwoTacticDraw: 3 };
    D.tacticDecks[id] = [...t.deck];
    return "";
  }
  function playSquad(squad) {
    squadError = registerSquad("custom-claude", squad, "AI");
    if (squadError) return false;
    B().chooseFaction("custom-claude");
    return true;
  }

  // --- Challenger Cup (OPRG 6.7.4 / 6.9, Thai event format: one 4/12 pool for every round) ---
  const CC_KEY = "ga-cc-pool-v1";
  const legalUnits = () => C().units.filter(u => !C().isDemo(u));
  // Aggregated issue text: every retry gets ONE message listing ALL the problems, so a weak
  // model that fails three ways in a row still hears all three fixes at once instead of one per
  // attempt burning the whole askValid budget (user 2026-12-20: CC pool never built — 9-card decks,
  // hallucinated ids, a repeated card; each old message named only the first fault found).
  // Aggregated issue text: every retry gets ONE message listing ALL the problems at once, so a weak
  // model that fails three ways in a row hears all three fixes together instead of one per attempt
  // burning the whole askValid budget (user 2026-12-20: the CC pool never built — one 9-card deck,
  // hallucinated ids, a repeated card; each old message named only the first fault found).
  function poolIssue(p) {
    const c = C();
    if (!c) return "Team catalog is unavailable.";
    const units = p?.units, deck = p?.deck;
    if (!Array.isArray(units) || !Array.isArray(deck)) return "Send both arrays: units = exactly 4 catalog unit ids, deck = exactly 12 DIFFERENT catalog tactic ids.";
    const issues = [];
    const dup = list => [...new Set(list.filter((x, i) => list.indexOf(x) !== i))];
    if (units.length !== 4) issues.push(`units: sent ${units.length}, need exactly 4`);
    for (const id of dup(units)) if (!c.traits(id).includes("Mass Produced")) issues.push(`units: "${id}" appears twice — only Mass Produced units may repeat`);
    const badU = [...new Set(units)].filter(id => !c.U.has(id) || c.isDemo(c.U.get(id)));
    if (badU.length) issues.push(`units: ${badU.map(u => `"${u}"`).join(", ")} are not legal catalog units (unknown or demo)`);
    if (deck.length !== 12) issues.push(`deck: sent ${deck.length} cards, need exactly 12 DIFFERENT ids`);
    const dupD = dup(deck);
    if (dupD.length) issues.push(`deck: ${dupD.map(d => `"${d}"`).join(", ")} listed twice — every card must be different`);
    const badD = [...new Set(deck)].filter(id => !c.T.has(id) || c.isDemo(c.T.get(id)));
    if (badD.length) issues.push(`deck: ${badD.map(d => `"${d}"`).join(", ")} are not legal tactic ids (unknown or demo) — copy ids from the catalog lines ("id: name ...")`);
    const ineligible = [...new Set(deck)].filter(id => c.T.has(id) && !c.isDemo(c.T.get(id)) && !c.eligible(c.T.get(id), units));
    if (ineligible.length) issues.push(`deck: ${ineligible.join(", ")} cannot be used by any of your 4 units (signature/trait requirement)`);
    return issues.join("; ");
  }

  const pickIssue = (pool, s) => C().pickIssue(pool, s);
  // Variety (user 2026-12-25: the AI replayed the same PA pool every Challenger Cup): the AI may not register any of its
  // last 3 pools again, and may not pick the same 3 units as its last pick, even in a rematch with a kept pool.
  const CC_RECENT_KEY = "ga-cc-ai-recent-v1";
  const unitKey = units => [...(units || [])].map(String).sort().join("+");
  const ccRecent = () => { try { const r = JSON.parse(localStorage.getItem(CC_RECENT_KEY) || "{}"); return { pools: Array.isArray(r.pools) ? r.pools : [], picks: Array.isArray(r.picks) ? r.picks : [] }; } catch { return { pools: [], picks: [] }; } };
  function ccRemember(pool, pick) {
    const r = ccRecent(), add = (list, k, n) => [k, ...list.filter(x => x !== k)].slice(0, n);
    localStorage.setItem(CC_RECENT_KEY, JSON.stringify({ pools: add(r.pools, unitKey(pool.units), 3), picks: add(r.picks, unitKey(pick.units), 3) }));
  }
  const freshPoolIssue = p => poolIssue(p) || (ccRecent().pools.includes(unitKey(p.units)) ? "you registered these same 4 units in one of your last 3 Challenger Cups: register a different pool (another preset pool, or change units)" : "");
  const freshPickIssue = (pool, s) => pickIssue(pool, s) || (ccRecent().picks[0] === unitKey(s.units) ? "you played these same 3 units last game: pick a different 3/9 from your pool" : "");
  const nameOf = id => C().U.get(id)?.name || C().T.get(id)?.name || id;
  const poolText = p => `${p.units.map(nameOf).join(", ")} | ${p.deck.map(nameOf).join(", ")}`;
  const ccDialog = document.createElement("dialog");
  ccDialog.className = "cc-dialog";
  const ccEsc = s => String(s).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);

  function ccNotice(html) { ccDialog.innerHTML = `<div class="cc-notice">${html}</div>`; if (!ccDialog.open) ccDialog.showModal(); }

  // Weaker models copy a whole catalog line ("id: name [timing] ...") or a card name instead of the id.
  function fixIds(s) {
    if (!s || typeof s !== "object") return s;
    // Weaker models mistype ids too ("hero-s-might" for heros-might, "Hero's Might" with the punctuation
    // shifted): match names with every separator and punctuation stripped, not just lowercased.
    const c = C(), norm = x => String(x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const toId = (map, list) => {
      const byNorm = new Map(list.map(x => [norm(x.name), x.id]));
      return v => {
        const t = String(v ?? "").trim(), head = t.split(":")[0].trim(), low = t.toLowerCase(), n = norm(t);
        return map.has(t) ? t : map.has(head) ? head : list.find(x => x.name?.toLowerCase() === low)?.id ?? byNorm.get(n) ?? byNorm.get(norm(head)) ?? t;
      };
    };
    return { ...s, units: Array.isArray(s.units) ? s.units.map(toId(c.U, c.units)) : s.units, deck: Array.isArray(s.deck) ? s.deck.map(toId(c.T, c.tactics)) : s.deck };
  }
  globalThis.GA_CLAUDE_FIX_IDS = fixIds;

  let failReason = "";
  async function askValid(kind, payload, key, issueOf, presetOf = null) {
    for (let i = 0; i < 3; i++) {
      const ans = await ask(kind, payload);
      const picked = presetOf?.(ans);
      const val = picked ? fixIds(picked.value) : fixIds(ans?.[key]), issue = val ? issueOf(val) : lastAskError || "no answer";
      if (!issue) {
        if (picked) { activePreset = picked.base || null; presetEdited = !!picked.modified; }
        return val;
      }
      failReason = issue;
      payload = { ...payload, lastError: issue };
    }
    return null;
  }

  // A pool with full data: each unit's printed card + traits, each card's catalog line (timing, what it needs, text). Same data as the squad step.
  function poolForPick(pool) {
    const cat = catalog(), c = C();
    return {
      units: pool.units.map(id => ({ ...(cat.units.find(u => u.id === id) || { id, name: c.U.get(id)?.name }), traits: c.traits(id) })),
      deck: pool.deck.map(id => cat.tactics.find(l => l.startsWith(id + ":")) || `${id}: ${c.T.get(id)?.name || id}`),
    };
  }

  // First legal 3/9 from a 4/12 pool (3 of 4 units, 9 of 12 cards), or null.
  function legalPick(pool, avoid = null) {
    const n = pool.units.length, deck = pool.deck;
    const order = [...Array(n).keys()].reverse().map(skip => pool.units.filter((_, i) => i !== skip));
    for (const units of [...order.filter(u => unitKey(u) !== avoid), ...order.filter(u => unitKey(u) === avoid)]) {
      for (let a = 0; a < deck.length; a++) for (let b = a + 1; b < deck.length; b++) for (let c = b + 1; c < deck.length; c++) {
        const s = { units, deck: deck.filter((_, i) => i !== a && i !== b && i !== c) };
        if (!pickIssue(pool, s)) return s;
      }
    }
    return null;
  }

  // rematch: Claude keeps its 4/12 pool (one pool for every round); you pick scenario, pool slot and 3/9 again.
  // Scenario chosen after both secret picks are locked (map "" = "after" in PLAY): pick one or random.
  // POOL → MAP ("@pool"): the same, after both 4/12 pools are locked and before the 3/9 picks.
  function chooseMap(maps, lead = "ทีมล็อกแล้ว เลือกด่านหรือสุ่ม") {
    ccNotice(`<form method="dialog"><h2>เลือกด่าน · Scenario</h2><p>${lead}</p><menu class="cc-maps"><button value="random" class="primary-btn">🎲 สุ่มด่าน · RANDOM</button>${maps.map(([v, l]) => `<button value="${v}">${l}</button>`).join("")}</menu></form>`);
    return new Promise(resolve => {
      ccDialog.querySelector("form").onsubmit = e => {
        const v = e.submitter?.value || "random";
        if (v !== "random") return resolve(v);
        const pool = globalThis.GA_HOME?.mapPool?.() || [], pick = maps.filter(([v]) => pool.includes(v)), from = pick.length ? pick : maps;
        const [id, name] = from[Math.floor(Math.random() * from.length)];
        e.preventDefault(); // tell the players what the dice gave before starting
        ccNotice(`<form method="dialog"><h2>🎲 สุ่มได้: ${name}</h2><menu><button class="primary-btn">OK · ${name}</button></menu></form>`);
        ccDialog.querySelector("form").onsubmit = () => resolve(id);
      };
    });
  }
  const noMap = () => `not chosen yet: one of ${scenarioNames()}, picked after both 3/9 picks are locked`;

  // preset (from PLAY): {map, slot, enforce, keepAi} skips the setup form; map "" = choose after the picks.
  async function challengerCup(rematch = false, preset = null) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(CC_KEY) || "{}"); } catch { /* start empty */ }
    const maps = scenarioList();
    // The human's pool is a 4/12 team saved in MY CUSTOM TEAMS (same builder as every other mode).
    const pools = (globalThis.GA_CUSTOM_UI?.slots() || []).map((t, i) => [t, i]).filter(([t]) => t && !C().validate(t) && C().isPool(t));
    if (!pools.length) { ccNotice("<h2>No 4/12 team yet</h2><p>Open 1 PLAYER → MY CUSTOM TEAMS, add 4 units and 12 real Tactics cards, save it, then come back.</p><p>สร้างทีม 4 ยูนิต / 12 การ์ด ใน MY CUSTOM TEAMS ก่อน แล้วกลับมาที่ CHALLENGER CUP</p><form method='dialog'><button class='primary-btn'>OK</button></form>"); return; }
    if (preset?.keepAi) rematch = true;
    const keptPool = rematch && saved.claudePool && !poolIssue(saved.claudePool) ? saved.claudePool : null;
    const mine = preset ? { extra: { map: preset.map, slot: String(preset.slot), enforce: preset.enforce ? "on" : "" }, team: pools.find(([, i]) => i === preset.slot)?.[0] } : await new Promise(resolve => {
      ccNotice(`<form method="dialog"><h2>Challenger Cup${keptPool ? " · REMATCH" : ""}</h2><p>Both 4/12 pools are open information. Each player then secretly picks 3/9; the rest is the sideboard.</p>${keptPool ? `<p>AI keeps its pool: ${ccEsc(poolText(keptPool))}</p>` : ""}
        <label>Scenario <select name="map">${maps.map(([v, l]) => `<option value="${v}" ${saved.map === v ? "selected" : ""}>${l}</option>`).join("")}<option value="@pool" ${saved.map === "@pool" ? "selected" : ""}>POOL → MAP: choose after the pools</option><option value="" ${saved.map === "" ? "selected" : ""}>BLIND PICK: choose after the picks</option></select></label>
        <div class="cc-pools">${pools.map(([t, i], n) => `<label><input type="radio" name="slot" value="${i}" ${saved.slot === i || (saved.slot === undefined && !n) ? "checked" : ""}> SLOT 0${i + 1} · ${ccEsc(t.name)} <small>${ccEsc(t.units.map(nameOf).join(", "))}</small></label>`).join("")}</div>
        <label class="cc-enforce"><input type="checkbox" name="enforce" ${saved.enforce === false ? "" : "checked"}> Enforce chess clock 0:00 (no new activations, OPRG 6.9)</label>
        <p class="cc-msg" aria-live="polite"></p><menu><button value="cancel" formnovalidate>Cancel</button><button value="ok" class="primary-btn">Next</button></menu></form>`);
      const form = ccDialog.querySelector("form");
      form.onsubmit = e => {
        if (e.submitter?.value !== "ok") { ccDialog.close(); resolve(null); return; }
        e.preventDefault();
        const extra = Object.fromEntries(new FormData(form)), t = pools.find(([, i]) => i === Number(extra.slot))?.[0];
        const issue = poolIssue(t);
        if (issue) { ccDialog.querySelector(".cc-msg").textContent = `${issue} (Classic DEMO cards are not tournament legal.)`; return; }
        ccDialog.close(); resolve({ extra, team: t });
      };
      ccDialog.oncancel = () => resolve(null);
    });
    if (!mine) return;
    if (preset && poolIssue(mine.team)) { ccNotice(`<h2>${ccEsc(poolIssue(mine.team))}</h2><form method='dialog'><button class='primary-btn'>OK</button></form>`); return; }
    let map = mine.extra.map || "";
    const afterPool = map === "@pool";
    if (afterPool) map = "";
    let mapName = maps.find(m => m[0] === map)?.[1] || "";
    const pool = { name: mine.team.name, units: mine.team.units, deck: mine.team.deck };
    const enforce = mine.extra.enforce === "on";
    let claudePool = keptPool;
    if (keptPool) globalThis.GA_CLAUDE.memory = (await post("/api/claude/newgame", {}))?.memory || null; // the pool call is skipped, so reset Claude's per-game notes here
    if (!claudePool) {
      ccNotice("<h2>AI is building its 4/12 pool…</h2>");
      document.body.classList.add("claude-thinking");
      // The pool is for every round, so it never sees a scenario (no map-tailored 4th unit or cards).
      activePreset = null; presetEdited = false;
      claudePool = await askValid("pool", { step: "pool", scenario: `unknown: the pool is used for every round; the scenario will be one of: ${scenarioNames()}`, rules: "Challenger Cup pool: exactly 4 units (no duplicates unless Mass Produced) and exactly 12 different Tactics cards, each usable by a unit in the pool. Before each game you secretly pick 3 units + 9 cards from it. Real printed cards only.", catalog: catalog(), presetPools: (T()?.pools || []).filter(p => !ccRecent().pools.includes(unitKey(p.units))), yourLastPools: ccRecent().pools }, "pool", freshPoolIssue, ans => {
        const p = T()?.poolById?.[ans?.presetPool];
        if (ans?.pool) return { value: ans.pool, base: p ? "pool:" + p.id : null, modified: !!p };
        if (!p) return null;
        return { value: { name: p.name, units: p.units, deck: p.deck }, base: "pool:" + p.id, modified: false };
      });
      document.body.classList.remove("claude-thinking");
      if (!claudePool) { ccNotice(`<h2>AI could not build a legal pool.</h2><p>${ccEsc(failReason)}</p><p>Try again, or pick a stronger model.</p><form method='dialog'><button class='primary-btn'>OK</button></form>`); return; }
    }
    localStorage.setItem(CC_KEY, JSON.stringify({ map: mine.extra.map || "", enforce, slot: Number(mine.extra.slot), claudePool }));
    if (afterPool) {
      ccNotice(`<h2>Pools</h2><p><b>You:</b> ${ccEsc(poolText(pool))}</p><p><b>AI:</b> ${ccEsc(poolText(claudePool))}</p><form method="dialog"><button class="primary-btn">NEXT · เปิดด่าน</button></form>`);
      await new Promise(r => ccDialog.addEventListener("close", r, { once: true }));
      map = await chooseMap(maps, "pool ล็อกแล้ว เลือกด่านหรือสุ่ม แล้วค่อยจัดทีม 3/9");
      mapName = maps.find(m => m[0] === map)?.[1] || "";
    }
    // Both pick secretly at the same time: the AI sees both pools, and the scenario only if it was chosen before the picks.
    const pickPresets = T()?.forPool?.(claudePool) || [];
    const claudePickP = askValid("pick", { step: "pick", scenario: mapName || noMap(), yourPool: poolForPick(claudePool), opponentPool: poolForPick(pool), aoeNote: AOE_NOTE, presets: pickPresets.filter(p => unitKey(p.units) !== ccRecent().picks[0]), yourLastPick: ccRecent().picks[0] || null }, "squad", s => freshPickIssue(claudePool, s), ans => {
      const p = pickPresets.find(x => x.id === ans?.preset);
      if (!p) return null;
      if (ans?.squad) return { value: ans.squad, base: "squad:" + p.id, modified: true };
      return { value: { units: p.units, deck: p.deck }, base: "squad:" + p.id, modified: false };
    });
    ccDialog.close();
    const pick = await globalThis.GA_CUSTOM_UI.pick(pool, { key: `cc-${mine.extra.slot}`, map: mapName, intro: `<small>${mapName || "ด่าน: เลือกหลังล็อกทีม"} · AI: ${ccEsc(poolText(claudePool))}</small>` });
    if (!pick) return;
    ccNotice("<h2>Waiting for the AI's secret pick…</h2>");
    document.body.classList.add("claude-thinking");
    const claudePick = await claudePickP || legalPick(claudePool, ccRecent().picks[0]); // 3 illegal answers: play a legal 3/9 from its pool, don't end the match
    document.body.classList.remove("claude-thinking");
    if (!claudePick) { ccNotice(`<h2>AI could not pick a legal 3/9.</h2><p>${ccEsc(failReason)}</p><form method='dialog'><button class='primary-btn'>OK</button></form>`); return; }
    const issue = registerSquad("custom-cc-human", { name: pool.name, ...pick }, "Your Squad") || registerSquad("custom-claude", { name: claudePool.name || "AI", ...claudePick }, "AI");
    if (issue) { ccNotice(`<h2>${ccEsc(issue)}</h2><form method='dialog'><button class='primary-btn'>OK</button></form>`); return; }
    // the whole 4/12 pools go into the match record, so copying a team from HISTORY brings all of it
    for (const [id, p] of [["custom-cc-human", pool], ["custom-claude", claudePool]]) globalThis.GA_DATA.customTeams[id].pool = { units: [...p.units], deck: [...p.deck] };
    ccRemember(claudePool, claudePick);
    ccNotice(`<h2>Reveal</h2><p><b>You:</b> ${ccEsc(poolText(pick))}</p><p><b>AI:</b> ${ccEsc(poolText(claudePick))}</p><form method="dialog"><button class="primary-btn">${mapName ? `START · ${mapName}` : "NEXT · เลือกด่าน"}</button></form>`);
    await new Promise(r => ccDialog.addEventListener("close", r, { once: true }));
    if (!map) { map = await chooseMap(maps); ccDialog.close(); }
    ccStarting = true;
    B().setClaudeMatch(true); B().setCcClock(true, enforce);
    $("#title-one-player")?.click();
    B().chooseFaction("custom-cc-human");
    B().chooseFaction("custom-claude");
    ccStarting = false;
    $(`[data-scenario="${map}"]`)?.click();
  }
  let ccStarting = false;

  // Challenger Cup VS PLAYER on one device: each player picks a saved 4/12 pool (both open), then secretly picks 3/9
  // while the other looks away. shortcut: hot-seat only; an online version needs rooms on the server first.
  // preset (from PLAY): {map, p1, p2, enforce} skips the setup form.
  async function challengerCupHotseat(preset = null) {
    const maps = scenarioList();
    const pools = (globalThis.GA_CUSTOM_UI?.slots() || []).map((t, i) => [t, i]).filter(([t]) => t && !C().validate(t) && C().isPool(t));
    if (!pools.length) { ccNotice("<h2>No 4/12 team yet</h2><p>สร้างทีม 4 ยูนิต / 12 การ์ด ใน TEAM ก่อน (ทั้งสองคนเลือกจากช่องในเครื่องนี้)</p><form method='dialog'><button class='primary-btn'>OK</button></form>"); return; }
    const radios = (name, n) => pools.map(([t, i], k) => `<label><input type="radio" name="${name}" value="${i}" ${k === Math.min(n, pools.length - 1) ? "checked" : ""}> SLOT 0${i + 1} · ${ccEsc(t.name)} <small>${ccEsc(t.units.map(nameOf).join(", "))}</small></label>`).join("");
    const team = i => pools.find(([, j]) => j === i)?.[0];
    const presetIssue = preset && (poolIssue(team(preset.p1)) || poolIssue(team(preset.p2)));
    if (presetIssue) { ccNotice(`<h2>${ccEsc(presetIssue)}</h2><form method='dialog'><button class='primary-btn'>OK</button></form>`); return; }
    const setup = preset ? { f: { map: preset.map, p1: String(preset.p1), p2: String(preset.p2), enforce: preset.enforce ? "on" : "" }, teams: [team(preset.p1), team(preset.p2)] } : await new Promise(resolve => {
      ccNotice(`<form method="dialog"><h2>Challenger Cup · VS PLAYER</h2><p>Both 4/12 pools are open information. Each player then secretly picks 3/9 on this device.</p>
        <label>Scenario <select name="map">${maps.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}<option value="@pool">POOL → MAP: choose after the pools</option><option value="">BLIND PICK: choose after the picks</option></select></label>
        <h3>Player 1 pool</h3><div class="cc-pools">${radios("p1", 0)}</div><h3>Player 2 pool</h3><div class="cc-pools">${radios("p2", 1)}</div>
        <label class="cc-enforce"><input type="checkbox" name="enforce" checked> Enforce chess clock 0:00 (no new activations, OPRG 6.9)</label>
        <p class="cc-msg" aria-live="polite"></p><menu><button value="cancel" formnovalidate>Cancel</button><button value="ok" class="primary-btn">Next</button></menu></form>`);
      const form = ccDialog.querySelector("form");
      form.onsubmit = e => {
        if (e.submitter?.value !== "ok") { ccDialog.close(); resolve(null); return; }
        e.preventDefault();
        const f = Object.fromEntries(new FormData(form)), team = n => pools.find(([, i]) => i === Number(f[n]))?.[0];
        const issue = poolIssue(team("p1")) || poolIssue(team("p2"));
        if (issue) { ccDialog.querySelector(".cc-msg").textContent = `${issue} (Classic DEMO cards are not tournament legal.)`; return; }
        resolve({ f, teams: [team("p1"), team("p2")] });
      };
      ccDialog.oncancel = () => resolve(null);
    });
    if (!setup) return;
    let map = setup.f.map || "";
    if (map === "@pool") map = await chooseMap(maps, "pool ทั้งสองฝ่ายล็อกแล้ว เลือกด่านหรือสุ่ม แล้วค่อยจัดทีม 3/9");
    const mapName = maps.find(m => m[0] === map)?.[1] || "", ids = [];
    for (const n of [0, 1]) {
      ccNotice(`<h2>Player ${n + 1}</h2><p>ส่งเครื่องให้ผู้เล่น ${n + 1} แล้วเลือก 3/9 แบบลับ</p><form method="dialog"><button class="primary-btn">พร้อม · Ready</button></form>`);
      await new Promise(r => ccDialog.addEventListener("close", r, { once: true }));
      const t = setup.teams[n], other = setup.teams[1 - n];
      const s = await globalThis.GA_CUSTOM_UI.pick(t, { key: `cc-p${n + 1}-${setup.f["p" + (n + 1)]}`, map: mapName, intro: `<small>Player ${n + 1} · ${mapName || "ด่าน: เลือกหลังล็อกทีม"} · opponent pool: ${ccEsc(poolText(other))}</small>` });
      if (!s) return;
      ids.push(globalThis.GA_CUSTOM_UI.registerPick(t, s));
    }
    ccNotice(`<h2>Reveal</h2><p>ทั้งสองฝ่ายเลือกแล้ว</p><form method="dialog"><button class="primary-btn">${mapName ? `START · ${mapName}` : "NEXT · เลือกด่าน"}</button></form>`);
    await new Promise(r => ccDialog.addEventListener("close", r, { once: true }));
    if (!map) { map = await chooseMap(maps); ccDialog.close(); }
    B().setClaudeMatch(false); B().setCcClock(true, setup.f.enforce === "on");
    $("#title-two-player")?.click();
    B().chooseFaction(ids[0]);
    B().chooseFaction(ids[1]);
    $(`[data-scenario="${map}"]`)?.click();
  }

  // Every call is kept for the owner's debug panel (🐞): what went out, what came back, how long it took.
  const DEBUG_KEY = "ga-ai-debug-v1";
  const debugLog = (() => { try { return JSON.parse(localStorage.getItem(DEBUG_KEY) || "[]"); } catch { return []; } })();
  function logCall(entry) {
    debugLog.unshift(entry); debugLog.length = Math.min(debugLog.length, 30);
    try { localStorage.setItem(DEBUG_KEY, JSON.stringify(debugLog)); } catch { /* full or private mode */ }
  }
  // Returns the parsed JSON, or {error} that says what really happened (network down, Cloudflare page, server restart).
  async function post(path, body) {
    const t0 = Date.now(), entry = { at: new Date().toISOString(), path, kind: body?.kind, request: JSON.stringify(body?.payload ?? body).slice(0, 4000) };
    let res = null, status = 0, text = "";
    try {
      const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      status = r.status; text = await r.text();
      try { res = JSON.parse(text); }
      catch { res = { error: `HTTP ${status} from ${status === 524 ? "Cloudflare: the AI took over 100 s" : status >= 500 ? "the tunnel: game server down or restarting" : "the server"} (not JSON: ${text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)})`, http: status }; }
    } catch (e) { res = { error: `network: ${e.message || e} (offline, or the game server restarted)`, http: 0 }; }
    if (path.startsWith("/api/claude/ask") && !res?.job) logCall({ ...entry, ms: Date.now() - t0, status, error: res?.error || "", fallback: res?.fallback || "", response: (text || "").slice(0, 4000) });
    return res;
  }

  let lastAskError = "", currentJob = null;
  async function ask(kind, payload) {
    const setup = ["squad", "pool", "pick"].includes(kind);
    statusPill.textContent = setup ? "AI is building its squad…" : "AI is thinking…";
    const state = setup ? undefined : gameState(), board = B().state(), left = () => !setup && B().state() !== board; // left: TRAINING undo or a new game while the AI was thinking
    if (kind === "turn") seen = (B().state().history || []).length;
    const teamStyle = styleText();
    const { stakes, ...shown } = payload; // stakes: for AUTO effort on the server, never in the prompt
    const body = { kind, stakes, payload: teamStyle ? { ...shown, teamStyle } : shown, state };
    const wait = ms => new Promise(r => setTimeout(r, ms));
    // Async: the server answers with a job at once and the AI may think up to 10 min (slow models), past Cloudflare's 100 s cut.
    const t0 = Date.now();
    let res = await post("/api/claude/ask", { ...body, async: true });
    // A deploy restarts the server for a few seconds: one retry covers that.
    if (res?.http !== undefined) { await wait(4000); res = await post("/api/claude/ask", { ...body, async: true }); }
    const job = res?.job;
    currentJob = job || null;
    for (let misses = 0; res?.job;) {
      await wait(3000);
      const r = await post("/api/claude/job", { job: res.job });
      if (r?.http !== undefined && ++misses < 5) continue;  // a poll lost to a pod switch: the job file is shared, ask again
      if (r?.pending && left()) continue;
      if (r?.pending) { statusPill.textContent = `${setup ? "AI is building its squad" : "AI is thinking"}… ${r.seconds} s`; continue; }
      res = r;
    }
    if (currentJob === job) currentJob = null;
    if (job) logCall({ at: new Date(t0).toISOString(), path: "/api/claude/ask", kind, request: JSON.stringify(body.payload).slice(0, 4000), ms: Date.now() - t0,
      status: 200, error: res?.error || "", fallback: res?.fallback || "", response: JSON.stringify(res).slice(0, 4000) });
    if (left()) { // nobody waits for this answer; the server kept its plan and note, so the board's own ones go back
      if (B().state() && globalThis.GA_CLAUDE.memory) post("/api/claude/memory", globalThis.GA_CLAUDE.memory);
      return null;
    }
    lastAskError = res?.error || "";
    if (lastAskError) console.warn("AI:", lastAskError);
    // Quota or key trouble must not go unnoticed: the server already tried every provider with a key.
    if (lastAskError) warn(`AI call failed: ${lastAskError.slice(0, 140)}. The built-in bot plays this ${setup ? "squad" : "decision"}.`);
    else if (res.fallback) warn(`${res.fallback}.`);
    if (res?.memory) globalThis.GA_CLAUDE.memory = res.memory; // the server's carried plan + note: game.js keeps it in each checkpoint
    return res && !res.error ? res : null;
  }
  globalThis.GA_CLAUDE = { ask, challengerCup };

  // After EVERY AI game (including training and guest games), send the whole game log
  // (both sides) so the server can update the playbook, the knowledge it carries from
  // game to game. The game dispatches ga-game-finished at the exact finish; the poll is
  // only a fallback. Unacknowledged reviews persist in localStorage and retry.
  const REVIEW_Q = "ga-review-pending-v1";
  const reviewSent = new WeakSet();
  let reviewBusy = false;
  const loadReviewQ = () => { try { const q = JSON.parse(localStorage.getItem(REVIEW_Q) || "[]"); return Array.isArray(q) ? q : []; } catch { return []; } };
  const saveReviewQ = q => { try { if (q.length) localStorage.setItem(REVIEW_Q, JSON.stringify(q.slice(-5))); else localStorage.removeItem(REVIEW_Q); } catch { /* private mode */ } };
  function reviewPayload(st) {
    const me = B().aiTeam(), foe = me === "fed" ? "zeon" : "fed";
    const squad = team => st.units.filter(u => u.team === team).map(u => u.name).join(", ");
    const units = team => st.units.filter(u => u.team === team).map(u => u.originalId || u.id);
    return { result: { claudeVP: st.vp[me], humanVP: st.vp[foe], map: globalThis.GA_DATA?.map?.name, claudeSquad: squad(me), humanSquad: squad(foe), claudeSquadIds: units(me), humanSquadIds: units(foe), claudeTactics: globalThis.GA_DATA?.tacticDecks?.["custom-claude"], claudePreset: activePreset || undefined, claudePresetEdited: presetEdited || undefined, training: !!st.training }, log: st.history || [] };
  }
  // An online match has no AI in it: both sides are people to learn from. The host's browser sends it, once.
  const onlineHost = () => document.body.dataset?.onlineSeat === "fed";
  const onlinePayload = st => ({ result: { humanVsHuman: true, winner: st.winner, map: globalThis.GA_DATA?.map?.name,
    sides: Object.fromEntries(["fed", "zeon"].map(t => [t, { squad: st.units.filter(u => u.team === t).map(u => u.originalId || u.id), tactics: globalThis.GA_DATA?.tacticDecks?.[st.factions?.[t]], vp: st.vp[t] }])) }, log: st.history || [], decisions: [] });
  function queueReview(st) {
    if (!st || reviewSent.has(st)) return;
    reviewSent.add(st);
    const q = loadReviewQ();
    const payload = onlineHost() ? onlinePayload(st) : reviewPayload(st);
    activePreset = null; presetEdited = false;
    q.push({ id: String(Date.now()) + "-" + Math.random().toString(36).slice(2, 8), at: Date.now(), payload });
    saveReviewQ(q);
    flushReviews();
  }
  function flushReviews() {
    if (reviewBusy) return;
    const q = loadReviewQ();
    if (!q.length) return;
    reviewBusy = true;
    const item = q[0];
    post("/api/claude/review", item.payload).then(res => {
      reviewBusy = false;
      if (res && !res.error) saveReviewQ(loadReviewQ().filter(x => x.id !== item.id));
    }).catch(() => { reviewBusy = false; });
  }
  document.addEventListener("ga-game-finished", e => { const st = e.detail?.state; if (st && (B()?.claudeMatch() || onlineHost())) queueReview(st); });
  let lastStatus = "";
  setInterval(() => {
    const st = B()?.state(), status = st?.status || "";
    if (status === "finished" && lastStatus === "playing" && (B().claudeMatch() || onlineHost())) queueReview(st);
    lastStatus = status;
  }, 2000);
  setInterval(flushReviews, 15000);

  // Claude picks its squad on the second team step of a 1 Player game.
  async function squadTick() {
    if (squadBusy || ccStarting || !B()?.claudeMatch() || !$("#faction-select.show.opponent-step")) return;
    squadBusy = true;
    document.body.classList.add("claude-thinking");
    try {
      let units;
      activePreset = null; presetEdited = false;
      for (let i = 0; i < 3; i++) {
        const ans = await ask("squad", squadPayload());
        if (!$("#faction-select.show.opponent-step")) return;
        if (!ans && lastAskError) break; // every provider already failed: asking again only makes the player wait
        const preset = ans?.preset ? T()?.byId?.[ans.preset] : null;
        if (preset && !ans?.squad) {
          if (playSquad({ name: preset.name, units: preset.units, deck: preset.deck })) { activePreset = "squad:" + preset.id; presetEdited = false; return; }
          continue;
        }
        const sq = fixIds(ans?.squad);
        if (sq && preset) {
          if (playSquad(sq)) { activePreset = "squad:" + preset.id; presetEdited = true; return; }
        } else if (sq && playSquad(sq)) {
          activePreset = null; presetEdited = false; return;
        }
        if (sq && !C().unitIssue(sq?.units) && !sq.units.some(id => C().isDemo(C().U.get(id)))) units = sq.units;
      }
      const fb = fallbackSquad(units);
      if (fb?.units && !units) { activePreset = "fallback:" + (fb.name || ""); presetEdited = false; }
      if (playSquad(fb)) return;
      $("#faction-select [data-faction]:not(:disabled)")?.click(); // last resort: a preset team
    } finally { squadBusy = false; document.body.classList.remove("claude-thinking"); }
  }

  // Legal 3/9 from real cards: the model's units if they were legal, else 3 random legal units; deck filled by autoDeck.
  function fallbackSquad(units) {
    const c = C(), presets = T()?.squads || [];
    if (!units && presets.length) {
      const p = presets[Math.floor(Math.random() * presets.length)];
      return { name: p.name, units: p.units, deck: p.deck };
    }
    units ||= legalUnits().map(u => u.id).sort(() => Math.random() - 0.5).slice(0, 3);
    return { name: "Claude", units, deck: c.autoDeck(units, Math.random, { legalOnly: true }) };
  }

  // --- VS CLAUDE title button and token setup (only when served by remote_server.py) ---
  async function status() { try { const r = await fetch("/api/claude/status", { cache: "no-store" }); return r.ok ? r.json() : null; } catch { return null; } }

  // AI providers the owner can pick; secrets stay in the server's 600 env file and never come back.
  const PROVIDERS = {
    "claude-code": { label: "Claude Code", key: "Claude token", models: [["sonnet", "Sonnet"], ["opus", "Opus"], ["haiku", "Haiku"]],
      help: "On any computer with Claude Code, run <code>claude setup-token</code> and paste the token here.", placeholder: "sk-ant-oat01-..." },
    anthropic: { label: "Anthropic API", key: "Anthropic API key", models: [["claude-sonnet-5-5", "Claude Sonnet 5.5"], ["claude-opus-5-5", "Claude Opus 5.5"], ["claude-haiku-5-5", "Claude Haiku 5.5"]],
      help: "Create a key at platform.claude.com (API keys). Billed per token to that account.", placeholder: "sk-ant-api03-..." },
    openai: { label: "OpenAI", key: "OpenAI API key", models: [["gpt-6.2-sol", "GPT-6.2 Sol"], ["gpt-6.3-astra", "GPT-6.3 Astra"], ["gpt-6.1-terra", "GPT-6.1 Terra"], ["gpt-6-luna", "GPT-6 Luna"]],
      help: "Create a key at platform.openai.com (API keys).", placeholder: "sk-..." },
    gemini: { label: "Gemini", key: "Gemini API key", models: [["gemini-3.8-flash", "Gemini 3.8 Flash"], ["gemini-4-carbon", "Gemini 4 Carbon"], ["gemini-4-neon", "Gemini 4 Neon"], ["gemini-4-hydrogen", "Gemini 4 Hydrogen"]],
      help: "Create a key at aistudio.google.com (Get API key).", placeholder: "AIza..." },
    deepinfra: { label: "DeepInfra", key: "DeepInfra API key", models: [["deepseek-ai/DeepSeek-V4-Pro", "DeepSeek V4 Pro"], ["anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5"]],
      help: "Create a key at deepinfra.com/dash/api_keys. Billed per token from your DeepInfra balance.", placeholder: "..." },
    tokenme: { label: "TokenMe", key: "TokenMe API key", models: [["deepseek-ai/deepseek-v4.1-flash-1017", "DeepSeek V4.1 Flash"], ["unsloth/qwen3.8-27b-nvfp4", "Qwen 3.8 27B"]],
      help: "Create a key at tokenme.limited. OpenAI-compatible (base https://api.tokenme.limited/api/v1); the model list comes from that key's /models. Billed from your monthly quota.", placeholder: "..." },
    "openrouter-play": { label: "OpenRouter (play)", key: "OpenRouter API key for play", models: [["deepseek/deepseek-v4-pro", "DeepSeek V4 Pro"], ["anthropic/claude-sonnet-5.5", "Claude Sonnet 5.5"]],
      help: "Plays games, billed from your OpenRouter credit. Use a different key from the read-only catalog key below. Create one at openrouter.ai/keys.", placeholder: "sk-or-v1-..." },
    ollama: { label: "Ollama (Mac)", keyless: true, models: [["qwen3.5:9b", "Qwen 3.5 9B"]],
      help: "The owner's Mac on the LAN (OLLAMA_URL on the server). Free, no key. Asks Claude Haiku on hard decisions." },
    openrouter: { label: "OpenRouter", key: "OpenRouter API key", models: [["openrouter/auto", "OpenRouter Auto"]],
      help: "Read-only: only lists models and their effort levels, never plays (OpenRouter (play) above is the one that plays). Create a key at openrouter.ai/keys.", placeholder: "sk-or-v1-..." },
  };

  function tokenDialog(onSaved, provider = "claude-code", saved = false) {
    const p = PROVIDERS[provider] || PROVIDERS["claude-code"];
    const d = document.createElement("dialog");
    d.className = "claude-token-dialog";
    d.innerHTML = `<form method="dialog"><h2>${p.key}</h2>
      <p>${p.help} It is saved on the game server only and never shown again.${saved ? " A key is already saved: a new one replaces it." : ""}</p>
      <input name="token" type="password" autocomplete="off" placeholder="${p.placeholder}" required>
      <p class="claude-token-msg" aria-live="polite"></p>
      <menu><button value="cancel" formnovalidate>Cancel</button><button value="save" class="primary-btn">Save</button></menu></form>`;
    document.body.appendChild(d);
    d.querySelector("form").addEventListener("submit", async e => {
      if (e.submitter?.value !== "save") return;
      e.preventDefault();
      const msg = d.querySelector(".claude-token-msg");
      msg.textContent = "Checking...";
      const token = d.querySelector("input").value.trim();
      // E2EE: seal the key with the Pi's public key, so the Cloudflare tunnel only carries ciphertext.
      // No WebCrypto on plain http (LAN), where the key goes straight to the Pi anyway.
      let body = { provider, token };
      if (crypto.subtle) {
        try {
          const { spki } = await (await fetch("/api/claude/pubkey", { cache: "no-store" })).json();
          const pub = await crypto.subtle.importKey("spki", Uint8Array.from(atob(spki), c => c.charCodeAt(0)), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
          const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, pub, new TextEncoder().encode(token)));
          body = { provider, sealed: btoa(String.fromCharCode(...sealed)) };
        } catch { msg.textContent = "Could not encrypt the key."; return; }
      }
      const res = await post("/api/claude/token", body);
      if (res?.ok) { d.close(); onSaved?.(); } else msg.textContent = res?.error || "Could not save the key.";
    });
    d.addEventListener("close", () => d.remove());
    d.showModal();
  }

  // Mid-game model switch (user 2026-12-20): tap the usage bar on the game screen to move the AI to
  // another provider/model; the next decision uses it, no restart. Owner: every enabled provider with
  // its models, efforts and est. per-game cost. Guest: only the owner's allow list (the server enforces
  // that too). The per-game AI memory (plan/note) carries over: it is not provider-specific.
  function modelDialog(onSaved) {
    // The dialog opens before the server answers, and one at a time: taps during a slow status() must not stack popups.
    if (document.querySelector(".ga-model-switch")) return;
    const d = document.createElement("dialog");
    d.className = "cc-dialog ga-model-switch";
    d.innerHTML = `<form method="dialog"><h2>เปลี่ยน AI กลางเกม</h2><p>กำลังโหลด...</p><menu><button>ยกเลิก</button></menu></form>`;
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
    status().catch(() => null).then(now => {
      if (!d.open) return; // cancelled while loading
      if (!now) { d.close(); ccNotice("<h2>AI is not reachable</h2><p>The game server did not answer.</p><form method='dialog'><button class='primary-btn'>OK</button></form>"); return; }
      const owner = !!now.owner, esc = ccEsc;
      const providers = owner ? Object.keys(now.enabledProviders || {}).filter(p => now.enabledProviders[p]) : [...new Set((now.guestAllow || []).map(a => a[0]))];
      const modelsOf = p => owner ? (now.models?.[p] || []) : (now.guestAllow || []).filter(a => a[0] === p).map(a => a[1]);
      if (!providers.length) { d.close(); ccNotice("<h2>No other model available</h2><p>No other provider has a key saved (owner) and the allow list is empty (guest).</p><form method='dialog'><button class='primary-btn'>OK</button></form>"); return; }
      const entry = (p, m) => (now.modelCatalog?.[p] || []).find(x => x.id === m);
      const curLabel = `${PROVIDERS[now.provider]?.label || now.provider} · ${now.model} · ${now.effort || "AUTO"}`;
      d.innerHTML = `<form method="dialog"><h2>เปลี่ยน AI กลางเกม</h2>
        <p>ใช้ตั้งแต่ decision ถัดไป · ตอนนี้: <b>${esc(curLabel)}</b></p>
        <label>Provider <select name="provider">${providers.map(p => `<option value="${esc(p)}" ${p === now.provider ? "selected" : ""}>${esc(PROVIDERS[p]?.label || p)}</option>`).join("")}</select></label>
        <label>Model <select name="model"></select></label>
        <label class="cc-effort" hidden>Effort <select name="effort"></select></label>
        <p class="cc-msg" aria-live="polite"></p>
        <menu><button value="cancel" formnovalidate>ยกเลิก</button><button value="ok" class="primary-btn">เปลี่ยน</button></menu></form>`;
      const form = d.querySelector("form"), msg = d.querySelector(".cc-msg"), effLabel = d.querySelector(".cc-effort");
      const fillEffort = () => {
        const e = entry(form.provider.value, form.model.value), eff = e?.efforts?.length ? e.efforts : (owner ? ["low", "medium", "high"] : []);
        effLabel.hidden = !owner || !eff.length;
        form.effort.innerHTML = `<option value="">AUTO · ระบบเลือกให้แต่ละตา</option>` + eff.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
        if (eff.includes(now.effort)) form.effort.value = now.effort;
      };
      const fillModels = () => {
        const p = form.provider.value, ms = modelsOf(p);
        form.model.innerHTML = ms.map(m => { const e = entry(p, m);
          return `<option value="${esc(m)}">${esc(m.split("/").pop())}${e?.gameCost != null ? ` · ~$${e.gameCost}/เกม` : ""}${e?.aa ? ` · II ${e.aa}` : ""}</option>`; }).join("");
        if (p === now.provider && ms.includes(now.model)) form.model.value = now.model;
        fillEffort();
      };
      form.provider.onchange = fillModels;
      form.model.onchange = fillEffort;
      fillModels();
      form.onsubmit = async e => {
        if (e.submitter?.value !== "ok") { d.close(); return; }
        e.preventDefault();
        msg.textContent = "กำลังบันทึก...";
        const body = { provider: form.provider.value, model: form.model.value };
        if (!effLabel.hidden) body.effort = form.effort.value;
        const res = await post("/api/claude/settings", body);
        if (res?.ok) { d.close(); onSaved?.(); } else msg.textContent = res?.error || "บันทึกไม่ได้";
      };
    });
  }

  // PLAY (home-menu.js) picks the AI's team style; every decision carries it so squad and play follow it.
  const STYLE_KEY = "ga-ai-style-v1";
  const STYLES = { aggro: "Aggro: attack early, trade hits, push into the enemy side.", mid: "Midrange: flexible, fight for the centre and objectives, punish mistakes.",
    balance: "Balanced: even attack and defence, take good trades only.", defensive: "Defensive: hold objectives, use cover, make the opponent come to you." };
  function styleText() {
    let v = {};
    try { v = JSON.parse(localStorage.getItem(STYLE_KEY) || "{}"); } catch { /* none */ }
    return v.style === "custom" ? String(v.custom || "").slice(0, 400) : STYLES[v.style] || "";
  }
  // The opponent model goes into the game save (game.js): each of the 3 games in progress keeps its own.
  const setAgent = s => { if (s?.provider && s.model) globalThis.GA_CLAUDE.agent = { provider: s.provider, model: s.model, effort: s.effort || "" }; };
  function withKey(fn) {
    return status().then(now => {
      setAgent(now);
      if (now?.hasToken) fn();
      else if (now?.owner) tokenDialog(fn, now?.provider);
      else ccNotice("<h2>AI is not set up yet</h2><p>The owner has to add an AI key first.</p><form method='dialog'><button class='primary-btn'>OK</button></form>");
    });
  }
  const startVsAi = () => withKey(() => { squadError = ""; B().setCcClock(false); B().setClaudeMatch(true); $("#title-one-player")?.click(); });
  Object.assign(globalThis.GA_CLAUDE, { PROVIDERS, status, post, tokenDialog, startVsAi, startCc: preset => withKey(() => challengerCup(false, preset)), startCcHotseat: challengerCupHotseat, STYLE_KEY, STYLES });

  // Tap the "AI is thinking" pill to skip to the next provider in the chain (user 2026-12-20):
  // the slow model's call is abandoned and the rest of the chain answers now.
  // Surface silent UI errors (user 2026-12-20: a dead button with no visible reason). The red pill
  // already exists for AI warnings; route window errors and unhandled rejections into it too.
  window.addEventListener("error", e => warn(`UI error: ${String(e.message || e).slice(0, 140)}`));
  window.addEventListener("unhandledrejection", e => warn(`UI error: ${String(e.reason?.message || e.reason || e).slice(0, 140)}`));
  const statusPill = document.createElement("div");
  statusPill.className = "remote-seat-status";
  statusPill.setAttribute("aria-live", "polite");
  statusPill.title = "แตะเพื่อข้ามไปโมเดลถัดไปใน chain";
  statusPill.style.cursor = "pointer";
  statusPill.onclick = () => { if (currentJob) post("/api/claude/skip", { job: currentJob }); };
  document.body.appendChild(statusPill);
  const warnPill = document.createElement("div");
  warnPill.className = "remote-seat-warn";
  warnPill.setAttribute("role", "alert");
  warnPill.hidden = true;
  document.body.appendChild(warnPill);
  let warnTimer;
  function warn(text) { warnPill.textContent = text; warnPill.hidden = false; clearTimeout(warnTimer); warnTimer = setTimeout(() => { warnPill.hidden = true; }, 12000); }
  // Keep the phone screen on while the AI thinks (user 2026-12-19: slow local models take minutes). Wake Lock needs https (the public URL);
  // the browser drops it when the tab is hidden, so it is asked again on return.
  let wakeLock = null;
  async function syncWakeLock() {
    const want = document.body.classList.contains("claude-thinking") && !document.hidden;
    if (want && !wakeLock && navigator.wakeLock) {
      wakeLock = navigator.wakeLock.request("screen").catch(() => null);
      if (!(await wakeLock)) wakeLock = null;
    } else if (!want && wakeLock) {
      const l = await wakeLock; wakeLock = null; l?.release().catch(() => {});
    }
  }
  new MutationObserver(syncWakeLock).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", () => { if (document.hidden) wakeLock = null; syncWakeLock(); });
  // Token use of this game, from the server (it counts every claude -p call).
  const usageBadge = document.createElement("div");
  usageBadge.className = "remote-seat-usage";
  usageBadge.hidden = true;
  usageBadge.title = "แตะเพื่อเปลี่ยนโมเดล/สลับ AI กลางเกม";
  usageBadge.onclick = () => modelDialog();
  document.body.appendChild(usageBadge);
  setInterval(async () => {
    if (document.hidden) return; // no network wake-ups while the phone is locked or the tab is in the background
    const st = playing() ? await status() : null, g = st?.game;
    if (playing()) setAgent(st);
    usageBadge.hidden = !st || !(g?.calls || st.chain?.length);
    document.body.classList.toggle("ga-usage-bar", !usageBadge.hidden); // reserves the strip so it never covers game buttons
    if (usageBadge.hidden) return;
    // Escalation chain in one line (user 2026-12-19): dot per brand, the one thinking now marked 💭 with its seconds; then this game's usage.
    const chain = (st.chain || []).map(c => `<span class="ai-chain-item${c.active ? " on" : ""}" title="${ccEsc(`${c.provider} ${c.model} · ${c.state}${c.why ? ": " + c.why : ""}`)}"><i class="ai-dot ${c.state}"></i><b>${ccEsc(shortModel(c))}</b>${c.active && st.thinking ? ` 💭 ${st.thinking.seconds} s${st.thinking.effort ? ` · ${ccEsc(st.thinking.effort)}` : ""}` : ""}</span>`).join("<em>›</em>");
    const used = g?.calls ? `${g.calls} calls · ${(g.total / 1e6).toFixed(2)}M${g.cost ? ` · $${g.cost.toFixed(2)}` : ""}` : "";
    usageBadge.title = g?.calls ? `${g.model || "AI"}: in ${((g.input + g.cacheWrite) / 1e6).toFixed(2)}M, cached ${(g.cacheRead / 1e6).toFixed(2)}M, out ${(g.output / 1e3).toFixed(1)}k` : "";
    usageBadge.classList.toggle("thinking", !!st.thinking);
    usageBadge.innerHTML = `<span class="ai-chain">${chain}</span>${used ? `<span class="ai-used">${ccEsc(used)}</span>` : ""}`;
  }, 5000);
  // Short label for the status strip: haiku -> Haiku, anthropic/claude-sonnet-5-5 -> sonnet-5-5, qwen3.5:9b -> qwen3.5:9b.
  const shortModel = c => c.provider === "claude-code" ? c.model[0].toUpperCase() + c.model.slice(1) : c.model.split("/").pop().replace(/^claude-/, "");
  const style = document.createElement("style");
  style.textContent = `
    .remote-seat-usage{display:flex;gap:10px;justify-content:center;align-items:center}
    .ai-chain{display:inline-flex;gap:4px;align-items:center;min-width:0;overflow:hidden}.ai-chain em{font-style:normal;color:#56738c}
    .ai-chain-item{display:inline-flex;align-items:center;gap:3px;color:#8fa9bf}.ai-chain-item b{font-weight:500}
    .ai-chain-item.on{color:#fff}.ai-chain-item.on b{font-weight:700}
    .ai-dot{width:8px;height:8px;border-radius:50%;flex:none;background:#3fbf5f}.ai-dot.slow{background:#e0b030}.ai-dot.failed,.ai-dot.down{background:#e04838}
    .ai-used{flex:none;color:#d9b76a}
    @media (max-width:520px){.ai-chain-item:not(.on) b{display:none}.remote-seat-usage.thinking .ai-used{display:none}}
    .remote-seat-status{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9999;padding:6px 14px;border-radius:14px;background:#d9b76a;color:#111;font:600 13px system-ui;display:none}
    body.claude-thinking .remote-seat-status{display:block}
    .remote-seat-warn{position:fixed;top:48px;left:50%;transform:translateX(-50%);z-index:9999;max-width:min(92vw,560px);padding:6px 14px;border-radius:10px;background:#b8322a;color:#fff;font:600 13px system-ui;text-align:center}
    .remote-seat-usage{position:fixed;left:0;right:0;bottom:0;z-index:26;box-sizing:border-box;height:calc(24px + env(safe-area-inset-bottom));padding:4px 10px env(safe-area-inset-bottom);background:#06111d;border-top:1px solid #3e9ed2;color:#d9b76a;font:12px/16px system-ui;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    @media (max-width:520px){.remote-seat-usage{font-size:10px}}
    body.ga-usage-bar{padding-bottom:calc(24px + env(safe-area-inset-bottom))}
    body.ga-usage-bar .peek-toggle{bottom:calc(34px + env(safe-area-inset-bottom))}
    .claude-token-dialog{max-width:440px;background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:8px}
    .claude-token-dialog input{width:100%;box-sizing:border-box;padding:8px;margin:6px 0}
    .cc-dialog{width:min(640px,94vw);max-height:90dvh;background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:8px;padding:14px}
    .cc-dialog h2{margin:0 0 6px;font-size:1.1rem}.cc-dialog h3{margin:10px 0 4px;font-size:.9rem;color:#d9b76a}.cc-dialog p{font-size:.85rem;margin:4px 0}
    .cc-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:2px 10px;max-height:32dvh;overflow-y:auto;border:1px solid #23435c;padding:6px;font-size:.85rem}
    .cc-list small{color:#8fa9bf}.cc-msg{color:#ff8a8a;min-height:1.2em}.cc-dialog menu{display:flex;gap:8px;justify-content:flex-end;padding:0;margin:8px 0 0}
    .cc-enforce{display:block;margin-top:6px;font-size:.85rem}
    .cc-dialog select{background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;padding:4px}
    .claude-token-dialog menu{display:flex;gap:8px;justify-content:flex-end;padding:0}
    .ai-debug-btn{display:none;position:fixed;left:4px;bottom:calc(4px + env(safe-area-inset-bottom));z-index:10000;padding:2px 4px;background:none;border:0;font-size:14px;opacity:.3;cursor:pointer}
    body.ga-owner .ai-debug-btn{display:block}body.ga-usage-bar .ai-debug-btn{bottom:calc(28px + env(safe-area-inset-bottom))}
    .ai-debug details{border-top:1px solid #23435c;padding:4px 0;font-size:.8rem}.ai-debug details.bad summary{color:#ff8a8a}.ai-debug-head{display:flex;justify-content:space-between;align-items:center;margin:0 0 4px}.ai-debug-head h2{margin:0}
.ai-debug-actions{display:flex;gap:2px}.ai-debug-actions button{background:none;border:0;font-size:20px;line-height:1;cursor:pointer;color:#8fa9bf;padding:2px 6px}.ai-debug-actions button:hover{color:#fff}
    .ai-debug pre{white-space:pre-wrap;word-break:break-all;max-height:30dvh;overflow:auto;background:#06111d;padding:6px;font-size:.72rem}`;
  document.head.appendChild(style);
  document.body.appendChild(ccDialog);

  // Owner-only debug panel: a faint 🐞 in the bottom-left corner lists recent AI calls (errors first in red).
  const debugBtn = document.createElement("button");
  debugBtn.type = "button"; debugBtn.className = "ai-debug-btn"; debugBtn.textContent = "🐞"; debugBtn.setAttribute("aria-label", "AI call log");
  const debugDlg = document.createElement("dialog");
  debugDlg.className = "cc-dialog ai-debug";
  debugBtn.onclick = async () => {
    const row = e => `<details${e.error ? " class='bad'" : ""}><summary>${ccEsc(e.at.slice(11, 19))} · ${ccEsc(e.kind || e.path)} · ${(e.ms / 1000).toFixed(1)} s · HTTP ${e.status}${e.error ? " · " + ccEsc(e.error.slice(0, 160)) : e.fallback ? " · " + ccEsc(e.fallback) : " · ok"}</summary>
      <h3>Request</h3><pre>${ccEsc(e.request)}</pre><h3>Response</h3><pre>${ccEsc(e.response || "(none)")}</pre></details>`;
    // Server audit (user 2026-12-20): every model call with its full prompt, raw thinking and tokens.
    const tok = u => u ? `in ${(u.input + u.cacheWrite) / 1e6 | 0 || "<1"}M${u.cacheRead ? ` (cached ${(u.cacheRead / 1e6).toFixed(2)}M)` : ""} out ${(u.output / 1e3).toFixed(1)}k` : "no usage";
    // Brief entries lazily load their full bodies the first time they are expanded — the phone
    // froze rendering 25 audit entries with all prompt/thinking bodies at once (user 2026-12-21).
    const auditRow = (e, idx) => {
      const brief = !!e.brief;
      const clip = s => { s = s || "(none)"; return ccEsc(s.length > 240 ? s.slice(0, 240) + " …" : s); };
      const body = brief
        ? `<h3>Thinking</h3><pre>${clip(e.thinking)}</pre><h3>Answer</h3><pre>${clip(e.out)}</pre><p class='home-hint'>ขยายเพื่อโหลดเนื้อเต็ม…</p>`
        : `<h3>Thinking</h3><pre>${ccEsc(e.thinking || "(none)")}</pre><h3>Answer</h3><pre>${ccEsc(e.out || "(none)")}</pre><h3>Prompt</h3><pre>${ccEsc(e.prompt)}</pre>`;
      return `<details data-idx="${idx}"${e.err ? " class='bad'" : ""}><summary>${ccEsc(e.t.slice(11, 19))} · ${ccEsc(e.kind || "?")}${Number.isInteger(e.try) ? ` #${e.try + 1}` : ""} · ${ccEsc(shortModel(e))} · ${(e.ms / 1000).toFixed(1)} s · ${tok(e.usage)} · ${e.systemChars}+${e.promptChars} chars${e.err ? " · " + ccEsc(e.err.slice(0, 120)) : ""}</summary>${body}</details>`;
    };
    debugDlg.innerHTML = `<header class="ai-debug-head"><h2>AI debug</h2><span class="ai-debug-actions"><button type="button" data-clear title="ล้าง log ฝั่งเครื่องนี้">🗑</button><button type="button" data-close title="ปิด">×</button></span></header>
      <h3>AI calls (last ${debugLog.length})</h3>${debugLog.map(row).join("") || "<p>No AI calls yet.</p>"}
      <h3>Server audit <small>· prompt/thinking/tokens ต่อ call</small></h3><p class="ga-audit-loading">กำลังโหลด…</p>`;
    debugDlg.querySelector("[data-close]").onclick = () => debugDlg.close();
    debugDlg.querySelector("[data-clear]").onclick = () => { debugLog.length = 0; localStorage.removeItem(DEBUG_KEY); debugDlg.close(); };
    debugDlg.showModal();
    try {
      const r = await fetch("/api/claude/audit?n=25&brief=1", { cache: "no-store" });
      const list = r.ok ? await r.json() : [];
      const box = debugDlg.querySelector(".ga-audit-loading");
      if (box) {
        if (!list.length) {
          box.outerHTML = "<p class='home-hint'>ยังไม่มี audit (ต้อง deploy หลัง PR #104 แล้วมีการเล่นก่อน)</p>";
        } else {
          box.outerHTML = `<div class="ga-audit-list">${list.map((entry, i) => auditRow(entry, list.length - 1 - i)).join("")}</div>`;
          // lazy: expanding a brief entry fetches that one entry unabridged
          debugDlg.querySelectorAll(".ga-audit-list details[data-idx]").forEach(d => {
            d.addEventListener("toggle", async () => {
              if (!d.open || d.dataset.loaded) return;
              d.dataset.loaded = "1";
              try {
                const fr = await fetch(`/api/claude/audit?n=25&full=${d.dataset.idx}`, { cache: "no-store" });
                const full = fr.ok ? (await fr.json())[0] : null;
                if (full) d.insertAdjacentHTML("beforeend", `<h3>Thinking</h3><pre>${ccEsc(full.thinking || "(none)")}</pre><h3>Answer</h3><pre>${ccEsc(full.out || "(none)")}</pre><h3>Prompt</h3><pre>${ccEsc(full.prompt)}</pre>`);
                d.querySelector(".home-hint")?.remove();
              } catch { /* the brief text stays */ }
            });
          });
        }
      }
    } catch { /* offline: the client log above still shows */ }
  };
  document.body.append(debugBtn, debugDlg);
  setInterval(squadTick, 600);
})();