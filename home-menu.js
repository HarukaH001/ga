// Home menu (title screen): PLAY, TEAM, SETTING.
// PLAY: pick from top to bottom 1. opponent (BOT / AI / PLAYER) 2. mode (Standard / Challenger Cup, AI only)
//       3. bot difficulty, or the AI agent + effort 4. the AI's team style; then choose a team (or open the team builder).
// SETTING: music/SFX volume, Thai assets, Agent setup (owner: keys, each tested on the provider's cheapest model; guest default + allow list), account links.
(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
  const AI = () => globalThis.GA_CLAUDE, B = () => globalThis.GA_BRIDGE;
  const PREF = "ga-play-v1", WEAK = /lite|nano/i; // WEAK mirrors the server's TOO_WEAK
  const BYPASS_OR = new Set(["claude-code"]);
  const play = $("#play-dialog"), settings = $("#settings-dialog");
  if (!play || !settings) return;
  let pref = { opponent: "bot", mode: "standard", bot: "normal", agent: "", map: "random", mapTiming: "after", p1: null, p2: null, aiPool: "new", enforce: true, training: false, mapPool: ["sleeping-leviathan", "azure-fang"] };
  try { pref = { ...pref, ...JSON.parse(localStorage.getItem(PREF) || "{}") }; } catch { /* defaults */ }
  let st = null; // /api/claude/status; null on a static host (no AI there)
  const save = () => { try { localStorage.setItem(PREF, JSON.stringify(pref)); } catch { /* private mode */ } };
  const loadStyle = () => { try { return JSON.parse(localStorage.getItem(AI()?.STYLE_KEY) || "{}"); } catch { return {}; } };
  const refresh = async () => { st = AI() ? await AI().status() : null; };
  const scenarios = () => [...document.querySelectorAll("#scenario-select [data-scenario]")].map(b => [b.dataset.scenario, esc(b.querySelector("strong")?.textContent || b.dataset.scenario), esc(b.querySelector("small")?.textContent || "")]);
  // 🎲 picks only from the ticked scenarios (default: the two original maps); an empty or stale pool falls back to every map.
  const mapPool = () => { const all = scenarios().map(([v]) => v), p = (pref.mapPool || []).filter(v => all.includes(v)); return p.length ? p : all; };
  const randomMap = () => { const p = mapPool(); return p[Math.floor(Math.random() * p.length)]; };
  const poolSlots = () => (globalThis.GA_CUSTOM_UI?.slots() || []).map((t, i) => [t, i]).filter(([t]) => t && !globalThis.GA_CUSTOM.validate(t) && globalThis.GA_CUSTOM.isPool(t));
  // Standard modes: the scenario picked in PLAY is clicked for the player when the map step comes up after team selection.
  let pendingMap = null;
  const mapStep = $("#scenario-select");
  if (mapStep) new MutationObserver(() => {
    if (!pendingMap || !mapStep.classList.contains("show")) return;
    const id = pendingMap; pendingMap = null;
    $("#planned-map").hidden = true;
    setTimeout(() => mapStep.querySelector(`[data-scenario="${id}"]`)?.click(), 0);
  }).observe(mapStep, { attributes: true, attributeFilter: ["class"] });

  const tiles = (name, items, cur) => `<div class="home-tiles" data-pick="${name}">${items.map(([v, label, sub, off]) =>
    `<button type="button" class="home-tile" data-v="${esc(v)}" aria-pressed="${v === cur}" ${off ? "disabled" : ""}><span>${label}</span>${sub ? `<small>${sub}</small>` : ""}</button>`).join("")}</div>`;
  const row = (name, body) => `<div class="home-row"><span class="home-row-label">${name}</span>${body}</div>`;
  const label = (p, m) => `${AI()?.PROVIDERS[p]?.label || p} · ${m}`;
  // Models a player may pick: the owner gets every model of every provider with a key, a guest the owner's allow list.
  // PLAY note: Artificial Analysis score + speed (fetched daily by the server) and est. price per game from real token use.
  function modelNote(p, m, effort) {
    const e = st?.modelCatalog?.[p]?.find(x => x.id === m);
    if (!e) return "";
    const aa = e.aa || {}, key = aa[effort]?.[0] != null ? effort : Object.keys(aa).sort((a, b) => (aa[b][0] ?? -1) - (aa[a][0] ?? -1))[0];
    const [score, tps] = aa[key] || [];
    return [score != null ? `คะแนน AA ${score}${key === effort ? "" : ` (${key})`}` : "ยังไม่มีคะแนน AA",
      p === "claude-code" ? "เหมาจ่าย" : p === "ollama" ? "ฟรี · Mac ในบ้าน" : e.gameCost != null ? `~$${e.gameCost.toFixed(2)}/เกม` : "ไม่รู้ราคา",
      tps ? "⚡".repeat(tps >= 150 ? 3 : tps >= 60 ? 2 : 1) : ""].filter(Boolean).join(" · ");
  }
  // Agent choices as standard {provider, model} objects.
  const choices = () => !st ? [] : st.owner
    ? Object.entries(st.models || {}).flatMap(([p, ms]) => (ms || []).filter(m => !WEAK.test(m)).map(m => ({ provider: p, model: m })))
    : (st.guestAllow || []).map(a => Array.isArray(a) ? { provider: a[0], model: a[1] } : { provider: a.provider, model: a.model });
  // parseAgent: the stored pick is {"provider","model"} JSON; legacy "provider|model" strings tolerated once.
  const parseAgent = v => {
    if (!v) return { provider: "", model: "" };
    if (v.startsWith("{")) { try { const o = JSON.parse(v); return { provider: o.provider || "", model: o.model || "" }; } catch { /* legacy */ } }
    const [p, m] = v.split("|");
    return { provider: p || "", model: m || "" };
  };
  const agentKey = a => JSON.stringify({ provider: a.provider, model: a.model });

  function modelEfforts(p, m) {
    if (!p || !m) return [];
    if (BYPASS_OR.has(p)) {
      const fromCat = st?.modelCatalog?.[p]?.find(x => x.id === m)?.efforts;
      const base = Array.isArray(fromCat) && fromCat.length ? fromCat : ["low", "medium", "high"];
      return ["low", ...base.filter(e => e !== "low")];
    }
    const entry = st?.modelCatalog?.[p]?.find(x => x.id === m);
    if (entry && Array.isArray(entry.efforts)) return entry.efforts;
    if (st?.provider === p && st?.model === m && Array.isArray(st?.efforts)) return st.efforts;
    return [];
  }

  function renderPlay() {
    if (!st && pref.opponent === "ai") pref.opponent = "bot";
    if (pref.opponent === "bot") pref.mode = "standard"; // the bot can't build a 4/12 pool
    const list = choices(), cur = { provider: st?.provider || "", model: st?.model || "" };
    if (!list.some(a => a.provider === parseAgent(pref.agent).provider && a.model === parseAgent(pref.agent).model))
      pref.agent = list.some(a => a.provider === cur.provider && a.model === cur.model) ? agentKey(cur) : list[0] ? agentKey(list[0]) : "";
    const sel = parseAgent(pref.agent), selProv = sel.provider, selModel = sel.model;
    const availEfforts = modelEfforts(selProv, selModel);
    const style = loadStyle();
    const online = pref.opponent === "online", joining = online && pref.room === "join";
    let html = `<header><h2>PLAY · เล่น</h2><button type="button" data-close aria-label="Close">×</button></header>
      <h3>1. เล่นกับอะไร</h3>${tiles("opponent", [["bot", "VS BOT", "บอทในเครื่อง"], ["ai", "VS AI", st ? "Claude · GPT · Gemini" : "ต้องเล่นผ่านเซิร์ฟเวอร์", !st], ["player", "VS PLAYER", "2 คน เครื่องเดียว"], ["online", "ONLINE", "เล่นกับเพื่อน"]], pref.opponent)}
      ${online ? `<h3>ห้อง</h3>${tiles("room", [["create", "สร้างห้อง", "ตั้งค่าแล้วรอเพื่อน"], ["join", "เข้าห้อง", "ใส่รหัส 4 ตัว"]], joining ? "join" : "create")}` : ""}
      ${joining ? "" : `<h3>2. โหมด</h3>${tiles("mode", [["standard", "STANDARD", "ทีม 3/9"], ["cc", "CHALLENGER CUP", pref.opponent === "bot" ? "VS AI / PLAYER" : "pool 4/12 · นาฬิกา 30:00", pref.opponent === "bot"]], pref.mode)}`}`;
    if (pref.opponent === "bot") html += `<h3>3. ความยาก</h3>${tiles("bot", [["normal", "NORMAL", "STANDARD"], ["hard", "HARD", "TACTICAL"]], pref.bot)}`;
    if (pref.opponent === "ai") {
      // Brand first, then only that brand's models. choices() is {provider, model} objects (#121).
      const prov = selProv, provs = [...new Set(list.map(a => a.provider))];
      html += `<h3>Agent</h3>${list.length ? row("ยี่ห้อ · Brand", tiles("prov", provs.map(p => [p, esc(AI().PROVIDERS[p]?.label || p)]), prov))
        + row("โมเดล · Model", `<p class="model-note">${esc(modelNote(selProv, selModel, "high"))}</p>` + tiles("model", list.filter(a => a.provider === prov).map(a => [agentKey(a), esc(a.model.split("/").pop()), a.model.includes("/") ? esc(a.model.split("/")[0]) : ""]), pref.agent))
        : `<p class="home-hint">ยังไม่มีโมเดลให้เลือก: เจ้าของต้องใส่ key ใน SETTING ก่อน</p>`}
        ${availEfforts.length ? (st.owner || st.guestAutoEffort !== false
          ? `<p class="home-hint">AUTO · ตาที่ชัดอยู่แล้วคิดสั้น ตาอื่นคิดลึก${st.owner ? " (ล็อกค่าเองได้ที่แถบโมเดลตอนเล่น)" : ""}</p>`
          : `<p class="home-hint">${esc(st.effort || availEfforts[0])} (เจ้าของกำหนด)</p>`) : ""}`;
      html += `<h3>4. แนวทีมของ AI</h3>${tiles("style", [["aggro", "AGGRO", "บุกเร็ว"], ["mid", "MID", "ยืดหยุ่น"], ["balance", "BALANCE", "สมดุล"], ["defensive", "DEFENSIVE", "ตั้งรับ"], ["custom", "CUSTOM", "เขียนเอง"], ["", "ปล่อย AI เลือก", ""]], style.style || "")}
        ${style.style === "custom" ? `<textarea data-custom rows="3" maxlength="400" placeholder="เช่น เน้นยูนิตบิน ยึด objective ไกล">${esc(style.custom || "")}</textarea>` : ""}`;
    }
    if (joining) html += `<h3>รหัสห้อง</h3><input class="online-code-input" data-code inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000" value="${esc(joinCode)}">`;
    if (online && globalThis.GA_ONLINE?.last()) html += `<button type="button" class="action-btn" data-rejoin>กลับเข้าห้อง ${esc(globalThis.GA_ONLINE.last())}</button>`;
    // Everything about the match is set here: pools (Challenger Cup), then the scenario or random; team picking comes after.
    if (pref.mode === "cc" || joining) {
      const pools = poolSlots(), item = ([t, i]) => [String(i), `SLOT 0${i + 1} · ${esc(t.name)}`, esc(t.units.map(id => globalThis.GA_CUSTOM.U.get(id)?.name || id).join(", "))];
      if (!pools.some(([, i]) => String(i) === pref.p1)) pref.p1 = pools[0] ? String(pools[0][1]) : null;
      if (!pools.some(([, i]) => String(i) === pref.p2)) pref.p2 = pools[1] ? String(pools[1][1]) : pref.p1;
      html += `<h3>Pool 4/12${joining ? " (ถ้าห้องเป็น Challenger Cup)" : ""}</h3>${!pools.length ? `<p class="home-hint">ยังไม่มีทีม 4 ยูนิต / 12 การ์ด: กด TEAM แล้วสร้างก่อน</p>`
        : `<p class="home-hint">${pref.opponent === "player" ? "ผู้เล่น 1" : "Pool ของคุณ"}</p>${tiles("p1", pools.map(item), pref.p1)}`
        + (pref.opponent === "player" ? `<p class="home-hint">ผู้เล่น 2</p>${tiles("p2", pools.map(item), pref.p2)}`
          : `<p class="home-hint">Pool ของ AI</p>${tiles("aiPool", [["new", "สร้างใหม่", "AI จัด pool เอง"], ["keep", "ใช้ pool เดิม", "pool ล่าสุดของ AI"]], pref.aiPool)}`)}
        ${online ? "" : `<label class="home-check"><input type="checkbox" data-enforce ${pref.enforce ? "checked" : ""}> บังคับนาฬิกา 0:00 (OPRG 6.9)</label>`}`;
    }
    // "After": teams/pools are locked before anyone (AI included) knows the scenario; "before": everyone knows it while picking.
    if (pref.mode !== "cc" && pref.mapTiming === "pool") pref.mapTiming = "before"; // no pool outside Challenger Cup: same as map first
    if (!joining) html += `<h3>ด่าน · Scenario</h3>${row("เปิดด่านเมื่อไร", tiles("mapTiming", [["before", "MAP FIRST", "รู้ด่านก่อนทุกอย่าง"],
      ...(pref.mode === "cc" ? [["pool", "POOL → MAP", "ล็อก pool แล้วเปิดด่าน ค่อยจัดทีมจาก pool"]] : []),
      ["after", "BLIND PICK", "ล็อกทีมก่อน แล้วค่อยเปิดด่าน"]], pref.mapTiming))}
      ${pref.mapTiming === "before" ? row("ด่าน", tiles("map", [...scenarios(), ["random", "🎲 สุ่ม", "RANDOM"]], pref.map)) : ""}
      ${row("🎲 สุ่มจาก", `<div class="home-map-pool">${scenarios().map(([v, l]) => `<label class="home-check"><input type="checkbox" data-map-pool value="${esc(v)}" ${mapPool().includes(v) ? "checked" : ""}> ${l}</label>`).join("")}</div>`)}`;
    if (online && !joining) html += `<h3>ลูกเต๋า · Dice</h3>${tiles("dice", [["game", "เกมทอยให้", ""], ["physical", "ทอยเต๋าจริง", "กรอกว่าติดกี่ลูก คริกี่ลูก ใช้ทั้งสองฝั่ง"]], pref.dice || "game")}`;
    if (!(online && !joining && pref.dice === "physical")) html += `<h3>เต๋า 3D · 3D Dice</h3><label class="home-check"><input type="checkbox" data-dice3d ${globalThis.GA_DICE3D?.on() ? "checked" : ""}> ทอยเป็นเต๋า 3D กลิ้งในถาด</label><button type="button" class="action-btn" data-dice3d-set>ตั้งค่าเต๋า</button>`;
    if (!online) html += `<h3>โหมดฝึก · Training</h3><label class="home-check home-check-training"><input type="checkbox" data-training ${pref.training ? "checked" : ""}> TRAINING: ย้อนการกระทำ (UNDO), ปักหมุด SNAP แล้ว ROLLBACK ได้ · ไม่นับในประวัติแข่ง</label>`;
    html += `<p class="home-msg" aria-live="polite"></p><div class="home-actions"><button type="button" class="action-btn" data-team>TEAM · จัดทีม</button><button type="button" class="primary-btn" data-go>${joining ? "เข้าห้อง ›" : "เลือกทีม ›"}</button></div>`;
    let n = 0;
    play.innerHTML = html.replace(/<h3>(?:\d+\. )?/g, () => `<h3>${++n}. `); // sections numbered top to bottom
  }

  play.addEventListener("click", e => {
    if (e.target.closest("[data-close]")) return play.close();
    if (e.target.closest("[data-team]")) { play.close(); return $("#title-team-builder")?.click(); }
    if (e.target.closest("[data-dice3d-set]")) return globalThis.GA_DICE3D.open(renderPlay);
    if (e.target.closest("[data-go]")) return go();
    if (e.target.closest("[data-rejoin]")) { play.close(); return globalThis.GA_ONLINE.rejoin(); }
    const tile = e.target.closest(".home-tile"), group = tile?.closest("[data-pick]")?.dataset.pick;
    if (!tile || tile.disabled) return;
    if (group === "style") { const s = loadStyle(); localStorage.setItem(AI().STYLE_KEY, JSON.stringify({ ...s, style: tile.dataset.v })); }
    else if (group === "prov") {
      const next = choices().find(a => a.provider === tile.dataset.v);
      pref.agent = next ? agentKey(next) : "";
      save();
    }
    else if (group === "model") {
      pref.agent = tile.dataset.v;
      save();
    }
    else { pref[group] = tile.dataset.v; save(); }
    renderPlay();
  });
  play.addEventListener("change", e => {
    if (e.target.matches("[data-enforce]")) { pref.enforce = e.target.checked; save(); }
    if (e.target.matches("[data-dice3d]")) globalThis.GA_DICE3D.turn(e.target.checked);
    if (e.target.matches("[data-training]")) { pref.training = e.target.checked; save(); }
    if (e.target.matches("[data-map-pool]")) {
      const ticked = [...play.querySelectorAll("[data-map-pool]:checked")].map(c => c.value);
      if (!ticked.length) { e.target.checked = true; return; } // keep at least one map in the pool
      pref.mapPool = ticked; save();
    }
  });
  let joinCode = "";
  play.addEventListener("input", e => { if (e.target.matches("[data-code]")) joinCode = e.target.value; });
  // An invite link lands here: PLAY opens on "join" with the code filled in.
  globalThis.GA_HOME_ONLINE = async code => {
    pref.opponent = "online"; pref.room = "join"; joinCode = code;
    pendingMap = null; await refresh(); renderPlay(); if (!play.open) play.showModal();
  };
  play.addEventListener("input", e => { if (e.target.matches("[data-custom]")) localStorage.setItem(AI().STYLE_KEY, JSON.stringify({ style: "custom", custom: e.target.value })); });

  async function go() {
    const msg = play.querySelector(".home-msg"), maps = scenarios().map(([v]) => v);
    const map = pref.mapTiming === "pool" ? "@pool" : pref.mapTiming !== "before" ? "" : pref.map === "random" || !maps.includes(pref.map) ? randomMap() : pref.map;
    if (pref.opponent === "online") {
      const join = pref.room === "join", pool = pref.p1 === null ? null : globalThis.GA_CUSTOM_UI.slots()[Number(pref.p1)];
      if (join && !/^\d{4}$/.test(joinCode.trim())) { msg.textContent = "รหัสห้องคือเลข 4 ตัว"; return; }
      if (!join && pref.mode === "cc" && !pool) { msg.textContent = "สร้างทีม 4/12 ใน TEAM ก่อน"; return; }
      play.close();
      return globalThis.GA_ONLINE.open({ code: join ? joinCode.trim() : "", mode: pref.mode === "cc" ? "cc" : "std", timing: pref.mapTiming, map, slot: Number(pref.p1), pool, physical: pref.dice === "physical" });
    }
    if (pref.mode === "cc" && (pref.p1 === null || pref.p2 === null)) { msg.textContent = "สร้างทีม 4/12 ใน TEAM ก่อน"; return; }
    const cc = { map, slot: Number(pref.p1), p1: Number(pref.p1), p2: Number(pref.p2), enforce: pref.enforce, keepAi: pref.aiPool === "keep" };
    pendingMap = pref.mode === "cc" || !map || map === "@pool" ? null : map;
    const banner = $("#planned-map"), name = scenarios().find(([v]) => v === map)?.[1] || "";
    if (banner) { banner.hidden = !pendingMap; banner.innerHTML = `ด่าน: <b>${name}</b>${pref.map === "random" ? " (🎲 สุ่มได้)" : ""}`; }
    B().setTraining(!!pref.training); // read by the next new game (returnToTitle clears it)
    if (pref.opponent !== "ai") {
      play.close();
      B().setClaudeMatch(false); B().setCcClock(false);
      if (pref.opponent === "player") return pref.mode === "cc" ? AI().startCcHotseat(cc) : $("#title-two-player").click();
      $("#title-one-player").click();
      return $(`[data-ai-mode="${pref.bot === "hard" ? "hard" : "normal"}"]`)?.click();
    }
    const agent = parseAgent(pref.agent), provider = agent.provider, model = agent.model;
    if (provider) { // owner: the server-wide setting; guest: their own pick, checked against the allow list
      const r = await AI().post("/api/claude/settings", { provider, model });
      if (!r || r.error) { msg.textContent = r?.error || "บันทึกโมเดลไม่สำเร็จ"; return; }
    }
    play.close();
    pref.mode === "cc" ? AI().startCc(cc) : AI().startVsAi();
  }

  // ---------- SETTING ----------
  function renderAgent() {
    try {
    const box = settings.querySelector(".agent-setup");
    box.hidden = !st?.owner;
    if (!st?.owner) return;
    const P = AI().PROVIDERS;
    box.querySelector(".agent-keys").innerHTML = Object.entries(P).map(([p, x]) => {
      if (x.keyless) return `<div class="agent-key-row"><span>${esc(x.label)} · ${(st.models?.[p] || []).length ? `✓ ไม่ต้องใช้ key · ${st.models[p].length} models` : "ไม่ต้องใช้ key · ยังติดต่อ Mac ไม่ได้"}</span></div>`;
      // OpenRouter is read-only: its catalog gives the other brands' real effort levels, it is never an opponent.
      const statusText = !st.keys?.[p] ? (p === "openrouter" ? "optional · ใช้ดึงรายการ effort ของแต่ละโมเดล" : "no key")
        : p === "openrouter" ? "✓ key · read-only catalog" : `✓ key · ${(st.models?.[p] || []).length} models`;
      return `<div class="agent-key-row"><span>${esc(x.label)} · ${esc(statusText)}</span><button type="button" class="action-btn" data-key="${esc(p)}">${st.keys?.[p] ? "Replace" : "Set key"}</button>${st.keys?.[p] ? `<button type="button" class="action-btn" data-unkey="${esc(p)}">Remove</button>` : ""}</div>`;
    }).join("");

    const fmt = b => !b ? "—" : `${b.tokens >= 1e6 ? (b.tokens / 1e6).toFixed(2) + "M" : Math.round(b.tokens / 1e3) + "k"}${b.cost ? `<br><small>$${b.cost.toFixed(2)}</small>` : ""}`;
    const used = Object.entries(st.usage || {});
    box.querySelector(".agent-usage").innerHTML = used.length ? `<table class="usage-table"><thead><tr><th></th><th>วันนี้</th><th>เดือนนี้</th><th>ทั้งหมด</th></tr></thead><tbody>${used.map(([p, u]) => `<tr><th>${esc(P[p]?.label || p)}</th><td>${fmt(u.today)}</td><td>${fmt(u.month)}</td><td>${fmt(u.all)}</td></tr>`).join("")}</tbody></table>` : `<p class="home-hint">ยังไม่มีการใช้งาน</p>`;

    // models: {provider: [ids]} — tolerate missing providers
    const all = Object.entries(st.models || {}).flatMap(([p, ms]) => (ms || []).filter(m => !WEAK.test(m)).map(m => [p, m]));
    const d = st.guestDefault || {};
    // guestAllow entries: standard {provider, model} objects (arrays from the old API tolerated)
    const pairKey = a => Array.isArray(a) ? a.join("|") : `${a.provider}|${a.model}`;
    const allowed = new Set((st.guestAllow || []).map(pairKey));
    const opts = all.length ? all : (d.provider && d.model ? [[d.provider, d.model]] : []);
    const gp = guestProv && opts.some(([p]) => p === guestProv) ? guestProv : (opts.some(([p]) => p === d.provider) ? d.provider : (opts[0]?.[0] || ""));
    const gm = opts.some(([p, m]) => p === gp && p === d.provider && m === d.model)
      ? d.model
      : (opts.find(([p]) => p === gp)?.[1] || "");
    const gEfforts = modelEfforts(gp, gm);
    const curGeff = gEfforts.includes(d.effort) ? d.effort : (gEfforts[0] || "");
    box.querySelector(".guest-default").innerHTML = opts.length
      ? `<label class="home-check"><input type="checkbox" data-gauto ${st.guestAutoEffort !== false ? "checked" : ""}> AUTO · ระบบเลือกความลึกคิดของ AI ให้ guest ด้วย${st.guestAutoEffort !== false ? "" : " (ปิด: guest ใช้ค่าด้านล่าง)"}</label>
      <select data-gprov aria-label="Guest default brand">${[...new Set(opts.map(([p]) => p))].map(p => `<option value="${esc(p)}" ${p === gp ? "selected" : ""}>${esc(P[p]?.label || p)}</option>`).join("")}</select>
      <select data-gdef aria-label="Guest default model">${opts.filter(([p]) => p === gp).map(([p, m]) => `<option value="${esc(m)}" data-provider="${esc(p)}" ${p === gp && m === gm ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
      ${gEfforts.length && st.guestAutoEffort === false ? `<select data-geff aria-label="Guest effort">${gEfforts.map(v => `<option value="${esc(v)}" ${v === curGeff ? "selected" : ""}>${v}</option>`).join("")}</select>` : `<span class="home-hint">effort = AUTO (เลือกให้ทุกเทิร์น)</span>`}`
      : `<p class="home-hint">Set a key to list models.</p>`;

    box.querySelector(".guest-allow").innerHTML = all.map(([p, m]) => `<label><input type="checkbox" data-gallow data-provider="${esc(p)}" value="${esc(m)}" ${allowed.has(`${p}|${m}`) ? "checked" : ""}> ${esc(label(p, m))}</label>`).join("") || `<p class="home-hint">Set a key to list models.</p>`;
 
    const lf = st.lastFallback || { provider: "openrouter-play", model: "z-ai/glm-5.3-flash", effort: "medium" };
    // Final fallback is a last resort: use the uncapped model list (pricier models allowed here).
    const lfAll = Object.entries(st.fallbackModels || st.models || {}).flatMap(([p, ms]) => (ms || []).filter(m => !WEAK.test(m)).map(m => [p, m]));
    const lfOpts = lfAll.some(([p, m]) => p === lf.provider && m === lf.model) ? lfAll : [...lfAll, [lf.provider, lf.model]];
    const lp = lfProv && lfOpts.some(([p]) => p === lfProv) ? lfProv : (lfOpts.some(([p]) => p === lf.provider) ? lf.provider : (lfOpts[0]?.[0] || ""));
    const lpModels = lfOpts.filter(([p]) => p === lp);
    const lm = lfModel && lpModels.some(([p, m]) => m === lfModel) ? lfModel
      : (lfOpts.some(([p, m]) => p === lp && m === lf.model) ? lf.model : (lpModels[0]?.[1] || ""));
    const lfEfforts = modelEfforts(lp, lm);
    const leff = lfEffort && lfEfforts.includes(lfEffort) ? lfEffort : (lfEfforts.includes(lf.effort) ? lf.effort : (lfEfforts[0] || ""));
    box.querySelector(".last-fallback").innerHTML = `<select data-lfprov aria-label="Fallback brand">${[...new Set(lfOpts.map(([p]) => p))].map(p => `<option value="${esc(p)}" ${p === lp ? "selected" : ""}>${esc(P[p]?.label || p)}</option>`).join("")}</select>
      <select data-lfmodel aria-label="Fallback model">${lpModels.map(([p, m]) => `<option value="${esc(m)}" data-provider="${esc(p)}" ${p === lp && m === lm ? "selected" : ""}>${esc(m)}</option>`).join("")}</select>
      ${lfEfforts.length ? `<select data-lfeff aria-label="Fallback effort">${lfEfforts.map(v => `<option value="${esc(v)}" ${v === leff ? "selected" : ""}>${v}</option>`).join("")}</select>` : ""}
      <button type="button" class="action-btn" data-save-fallback>บันทึก Fallback</button>`;
    } catch (e) {
      const m = settings.querySelector(".agent-setup .home-msg");
      if (m) m.textContent = "แสดงผล Agent setup ไม่ได้: " + String(e?.message || e).slice(0, 120);
    }
  }




  async function saveGuest() {
    const gdefEl = settings.querySelector("[data-gdef]");
    if (!gdefEl?.value) return;
    const provider = gdefEl.selectedOptions[0]?.dataset.provider || "", model = gdefEl.value;
    const geffEl = settings.querySelector("[data-geff]");
    const effort = geffEl ? geffEl.value : null;
    const allow = [...settings.querySelectorAll("[data-gallow]:checked")].map(c => ({ provider: c.dataset.provider, model: c.value }));
    const r = await AI().post("/api/claude/guest", { default: { provider, model, effort }, allow });
    settings.querySelector(".agent-setup .home-msg").textContent = r?.ok ? "บันทึกแล้ว" : r?.error || "บันทึกไม่สำเร็จ";
    await refresh(); renderAgent();
  }

  settings.addEventListener("click", async e => {
    if (e.target.closest("[data-close]")) return settings.close();
    const keyBtn = e.target.closest("[data-key]");
    if (keyBtn && !keyBtn.disabled) {
      const key = keyBtn.dataset.key;
      AI().tokenDialog(async () => { await refresh(); renderAgent(); }, key, !!st.keys?.[key]);
      return;
    }
    const saveFb = e.target.closest("[data-save-fallback]");
    if (saveFb) {
      const lfSel = settings.querySelector("[data-lfmodel]");
      const p = lfSel?.selectedOptions[0]?.dataset.provider || "", m = lfSel?.value || "";
      const eff = settings.querySelector("[data-lfeff]")?.value || null;
      const r = await AI().post("/api/claude/settings", { provider: st.provider, model: st.model, effort: st.effort, lastFallback: p && m ? { provider: p, model: m, effort: eff } : null });
      settings.querySelector(".agent-setup .home-msg").textContent = r?.ok ? "บันทึก Fallback แล้ว" : r?.error || "บันทึกไม่สำเร็จ";
      if (r?.ok) { lfProv = ""; lfModel = ""; lfEffort = ""; }
      await refresh(); renderAgent();
      return;
    }
    const unkey = e.target.closest("[data-unkey]")?.dataset.unkey;
    if (unkey) globalThis.GA_CUSTOM_UI.confirm(`ลบ key ของ ${AI().PROVIDERS[unkey].label} ออกจากเซิร์ฟเวอร์?`, async () => {
      await AI().post("/api/claude/token", { provider: unkey, remove: true }); await refresh(); renderAgent();
    });
  });

  let guestProv = "", lfProv = "", lfModel = "", lfEffort = "";
  settings.addEventListener("change", e => {
    if (e.target.matches("[data-gauto]")) { // the AUTO-effort switch for guests (owner SETTING)
      AI().post("/api/claude/settings", { guestAutoEffort: e.target.checked }).then(r => { if (!r?.ok) { e.target.checked = !e.target.checked; } });
      return renderAgent();
    }
    if (e.target.matches("[data-gprov]")) { guestProv = e.target.value; renderAgent(); return saveGuest(); } // the brand's first model becomes the default
    if (e.target.matches("[data-gdef],[data-geff],[data-gallow]")) saveGuest();
    if (e.target.matches("[data-lfprov]")) { lfProv = e.target.value; lfModel = ""; lfEffort = ""; renderAgent(); return; }
    if (e.target.matches("[data-lfmodel]")) { lfModel = e.target.value; lfProv = e.target.selectedOptions[0]?.dataset.provider || lfProv; lfEffort = ""; renderAgent(); return; }
    if (e.target.matches("[data-lfeff]")) { lfEffort = e.target.value; }
  });

  // The scenario's name while it is preset for the next team step (claude-ai.js tells the AI squad builder).
  globalThis.GA_HOME = { plannedMap: () => pendingMap && scenarios().find(([v]) => v === pendingMap)?.[1] || "", mapPool };
  $("#title-play")?.addEventListener("click", async () => {
    pendingMap = null; await refresh(); renderPlay(); play.showModal(); });
  const showVolume = () => settings.querySelectorAll("[data-volume]").forEach(r => { r.value = Math.round((B()?.volume()[r.dataset.volume] ?? 1) * 100); r.nextElementSibling.value = `${r.value}%`; });
  settings.addEventListener("input", e => { const r = e.target.closest("[data-volume]"); if (r) { B().setVolume(r.dataset.volume, r.value / 100); r.nextElementSibling.value = `${r.value}%`; } });
  // Random map on the game's own scenario screen (used when the scenario is chosen after the teams).
  $("#scenario-select-random")?.addEventListener("click", () => document.querySelector(`#scenario-select [data-scenario="${randomMap()}"]`)?.click());
  // SETTING opens immediately; agent data loads into it after (standard dialog practice —
  // a failed fetch/render must never leave the button dead, user 2026-12-20).
  $("#title-settings")?.addEventListener("click", () => { showVolume(); settings.showModal(); loadAgent(); });
  async function loadAgent() {
    const msg = settings.querySelector(".agent-setup .home-msg");
    try {
      await refresh();
      renderAgent();
      if (msg) msg.textContent = "";
    } catch (e) {
      if (msg) msg.textContent = "โหลดข้อมูล AI ไม่สำเร็จ: " + String(e?.message || e).slice(0, 120);
    }
  }
})();