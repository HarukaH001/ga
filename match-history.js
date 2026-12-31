// Match history, rematch and UX telemetry. Needs remote_server.py (SQLite on the
// server); on a plain static host it does nothing.
// - Every finished game (any mode) is saved: both squads, cards used, final units, whole log.
// - HISTORY on the title screen: past games, battle report, both teams' cards,
//   copy a squad into MY CUSTOM TEAMS, REMATCH with the same setup.
// - Telemetry: button presses, board taps, think time (ms since the previous event), activations.
(function () {
  "use strict";
  const B = () => globalThis.GA_BRIDGE, C = () => globalThis.GA_CUSTOM, D = () => globalThis.GA_DATA;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
  const SIDES = ["fed", "zeon"];
  const session = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  let online = false;

  async function api(path, body) {
    try {
      const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
      return await r.json();
    } catch { return null; }
  }

  // ---------- telemetry ----------
  let queue = [], lastAt = Date.now();
  function track(kind, label, data) {
    if (!online) return;
    const now = Date.now(), st = B()?.state();
    if (st?.training) return; // training games (undo/rollback) would skew think times and outcomes
    queue.push({ session, at: now, kind, label, ms: now - lastAt, data: { ...data, phase: st?.phase, round: st?.round, screen: document.body.classList.contains("title-active") ? "title" : st ? "game" : "menu" } });
    lastAt = now;
    if (queue.length >= 50) flush();
  }
  function flush(beacon) {
    if (!queue.length) return;
    const body = JSON.stringify({ events: queue });
    queue = [];
    if (beacon && navigator.sendBeacon) navigator.sendBeacon("/api/telemetry", new Blob([body], { type: "application/json" }));
    else fetch("/api/telemetry", { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => {});
  }
  document.addEventListener("click", e => {
    const el = e.target.closest?.("button,[role=button],a,summary,.hex,.unit-node");
    if (!el || el.closest(".mh-dialog")) return;
    const hex = el.closest(".hex");
    if (hex) return track("hex", `${hex.dataset.q},${hex.dataset.r}`);
    const label = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    track("click", label || el.id || el.className, { id: el.id || undefined, unit: el.dataset?.unitId });
  }, true);
  addEventListener("error", e => track("error", String(e.message).slice(0, 120)));
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(true); });
  setInterval(flush, 15000);

  // ---------- record a finished game ----------
  const unitCard = id => D().units.find(u => u.id === id);
  const tacticCard = id => D().tactics.find(t => t.id === id);
  function modeOf() {
    const info = B().matchInfo();
    return document.body.dataset?.onlineSeat ? "online" : info.ccClock ? "cc" : B().claudeMatch() ? "claude" : info.mode;
  }
  async function buildRecord(st) {
    const info = B().matchInfo(), mode = modeOf(), d = D();
    const seat = document.body.dataset?.onlineSeat;  // online: both sides are people, each browser saves its own copy
    const player = s => mode === "online" ? (s === seat ? "human" : "friend") : mode === "hotseat" || s === info.humanTeam ? "human" : mode === "claude" || mode === "cc" ? "claude" : "bot";
    const sides = Object.fromEntries(SIDES.map(s => {
      const f = st.factions?.[s] || s, custom = d.customTeams?.[f], units = st.units.filter(u => u.team === s);
      return [s, {
        faction: f, name: d.teams?.[f]?.name || f, player: player(s),
        units: units.map(u => u.originalId || u.id),
        deck: custom?.deck || globalThis.GA_ENGINE?.tacticCardIds?.(f) || [],
        pool: custom?.pool, // the 4/12 pool this 3/9 was picked from
        used: [...(st.retiredTactics?.[s] || [])], handAtEnd: [...(st.hands?.[s] || [])],
        final: units.map(u => ({ id: u.originalId || u.id, name: u.name, hp: u.hp, maxHp: u.maxHp, zone: u.zone })),
      }];
    }));
    const rec = { mode, training: !!st.training, aiMode: mode === "ai" ? info.aiMode : undefined, ccEnforce: mode === "cc" ? info.ccEnforce : undefined,
      scenario: st.scenarioId, scenarioName: d.maps?.[st.scenarioId]?.name || st.scenarioId, winner: st.winner, vp: { ...st.vp }, phaseHands: st.phaseHands, bases: d.map?.featureCoordinates?.bases, // where units redeploy: the analysis coach needs it
      durationMs: Date.now() - (st.startedAt || startedAt), session, sides, log: st.history || [] };
    const raw = B().replayLog?.();
    let replay = null;
    if (raw && raw.length) {  // gzipped activation snapshots (user 2026-12-20); halve until it fits the record
      let list = raw;
      for (let i = 0; i < 4; i++) {
        replay = await B().gzipText(JSON.stringify(list), "gzip");
        if (replay.length <= 1500000) break;
        list = list.filter((_, k) => k % 2 === 0);
      }
      if (replay.length > 1500000) replay = null;
    }
    // the command stream + dice tape: a finished game can be re-run, not only replayed (user 2026-12-20)
    const cmd = B().cmdDump?.();
    const commands = cmd?.log?.length ? cmd.log : undefined;
    const rand = cmd?.tape?.length ? cmd.tape : undefined;
    // rolls that fell back to Math.random because the server dice pool was empty (0 = every die came from the server)
    return { ...rec, replay, commands, rand, diceFallbacks: rand ? cmd.diceFallbacks || 0 : undefined };
  }

  let lastState = null, lastStatus = "", lastActive = null, lastPhase = null, startedAt = Date.now(), lastRecord = null;
  setInterval(async () => {
    if (!online || !B()?.matchInfo) return;
    const st = B().state();
    // A resumed game (CONTINUE) or a training undo is a new state object too: only a game at its first activation is a start.
    if (st && st !== lastState && st.status === "playing" && !(st.activationSerial > 1)) { startedAt = Date.now(); track("game_start", modeOf(), { factions: st.factions, scenario: st.scenarioId }); }
    if (st?.activeUnitId && st.activeUnitId !== lastActive) {
      const u = st.units.find(x => x.id === st.activeUnitId);
      track("activation", u?.name, { side: u?.team, by: ["hotseat", "online"].includes(modeOf()) || u?.team === B().matchInfo().humanTeam ? "human" : "ai" });
    }
    lastActive = st?.activeUnitId || null;
    // Hand size per side at each Phase start: state vs cards on screen (bug report 2026-12-18: "no draw at new phase").
    if (st?.status === "playing" && st.phase !== lastPhase && lastPhase) {
      setTimeout(() => { const hum = B().matchInfo().humanTeam;
      track("phase", String(st.phase), { hands: { fed: st.hands?.fed?.length, zeon: st.hands?.zeon?.length }, decks: { fed: st.tacticDecks?.fed?.length, zeon: st.tacticDecks?.zeon?.length }, humanTeam: hum, shown: document.querySelectorAll("#tactic-hand .tactic-card").length, title: $("#hand-title")?.textContent }); }, 3000);  // after the Phase banner, once the hand has rendered
    }
    lastPhase = st?.status === "playing" ? st.phase : null;
    // Training games (undo/rollback) are saved too, flagged training, and the post-game review teaches the AI from them like every other AI game.
    // Replay viewer guard: restoreGame swaps in historical snapshots — a finished-looking snapshot
    // must NEVER save a new record (the two empty 68-byte rows on 2026-12-21 were exactly that).
    const finishedNow = st && st === lastState && st.status === "finished" && lastStatus === "playing" && !B().replaying?.();
    if (finishedNow) {
      // buildRecord is async (gzip replay snapshots): await it! Without await rec is a Promise,
      // whose .mode/.scenario/.winner are undefined -> the guard below silently drops every game.
      // Mark the state transition first so the next 700ms tick cannot save the same game twice.
      lastState = st; lastStatus = st.status || "";
      lastRecord = null; // the result buttons wait for this game's record, never show the one before
      try {
        const rec = await buildRecord(st);
        if (rec.mode && rec.scenario && rec.winner) { // never post an empty shell
          track("game_end", rec.winner, { vp: rec.vp });
          flush();
          const res = await api("/api/history", { record: rec });
          lastRecord = res?.id ? { ...rec, id: res.id } : rec;
        }
      } catch (e) {
        track("error", ("history save: " + (e?.message || e)).slice(0, 120));
      }
      addResultButtons();
      return;
    }
    lastState = st; lastStatus = st?.status || "";
    addResultButtons();
  }, 700);

  // Match id = the record id "20261223-082639-123-abc" (server-made, unique across players): what the user pastes to Claude or a friend.
  const copyIdBtn = id => id ? `<button type="button" class="action-btn mh-id" data-copy-id="${esc(id)}" title="${esc(id)}">📋 รหัสเกม</button>` : "";
  document.addEventListener("click", async e => {
    const b = e.target.closest?.("[data-copy-id]");
    if (!b) return;
    const text = b.dataset.copyId;
    try { await navigator.clipboard.writeText(text); }
    catch { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
    b.textContent = "คัดลอกแล้ว ✓"; setTimeout(() => { b.textContent = "📋 รหัสเกม"; }, 1500);
    track("copy_match_id", text);
  });

  // REMATCH / REPORT on the result screen.
  function addResultButtons() {
    const again = $("#play-again");
    if (!again || !lastRecord || again.parentElement.querySelector(".mh-result")) return;
    const box = document.createElement("div");
    box.className = "mh-result";
    box.innerHTML = `<button class="action-btn" type="button" data-mh="rematch">REMATCH สู้ซ้ำ</button>${lastRecord.id ? `<button class="action-btn" type="button" data-mh="report">BATTLE REPORT</button>${copyIdBtn(lastRecord.id)}` : ""}`;
    again.after(box);
    const rec = lastRecord;
    box.querySelector('[data-mh="rematch"]').onclick = () => { again.click(); whenTitle(() => rematch(rec)); };
    box.querySelector('[data-mh="report"]')?.addEventListener("click", () => { again.click(); whenTitle(() => openHistory(rec.id)); });
  }
  function whenTitle(fn, tries = 40) {
    const screen = $("#title-screen");
    if (document.body.classList.contains("title-active") && screen?.classList.contains("show") && !screen.classList.contains("leaving")) return fn();
    if (tries > 0) setTimeout(() => whenTitle(fn, tries - 1), 150);
  }

  // ---------- rematch: same mode, scenario and both squads ----------
  function teamId(rec, s) {
    const side = rec.sides[s], d = D();
    if (!side.faction.startsWith("custom") && d.teams?.[side.faction]) return side.faction;
    const id = side.player === "claude" ? "custom-claude" : `custom-rm-${s}`;
    const t = C().clean({ name: side.name || "Squad", units: side.units, deck: side.deck, icon: "" });
    if (side.pool) t.pool = side.pool;
    d.customTeams = { ...(d.customTeams || {}), [id]: t };
    d.teams[id] = { name: t.name, short: t.name, color: "#d9b76a", icon: unitCard(t.units[0])?.icon || C().DEFAULT_ICON, phaseTwoTacticDraw: 3 };
    d.tacticDecks[id] = [...t.deck];
    return id;
  }
  function rematch(rec) {
    if (!rec?.sides?.fed?.faction) return;
    dialog.close?.();
    if (rec.mode === "cc" && globalThis.GA_CLAUDE?.challengerCup) { // new scenario + fresh 3/9 pick from the pools
      track("rematch", rec.id || "last", { mode: rec.mode });
      return globalThis.GA_CLAUDE.challengerCup(true);
    }
    const claude = rec.mode === "claude" || rec.mode === "cc";
    if (claude) { globalThis.GA_CLAUDE.memory = null; api("/api/claude/newgame", {}).then(r => { if (r?.memory) globalThis.GA_CLAUDE.memory = r.memory; }).catch(() => {}); }
    const ids = { fed: teamId(rec, "fed"), zeon: teamId(rec, "zeon") };
    B().setClaudeMatch(claude);
    B().setCcClock(rec.mode === "cc", rec.ccEnforce);
    track("rematch", rec.id || "last", { mode: rec.mode });
    $(rec.mode === "hotseat" ? "#title-two-player" : "#title-one-player")?.click();
    if (rec.mode === "ai") $(`[data-ai-mode="${rec.aiMode === "hard" ? "hard" : "normal"}"]`)?.click();
    B().chooseFaction(ids.fed);
    B().chooseFaction(ids.zeon);
    ($(`[data-scenario="${CSS.escape(String(rec.scenario || ""))}"]`) || $("[data-scenario]"))?.click(); // unknown/old record: first scenario
  }

  // ---------- copy a squad into MY CUSTOM TEAMS ----------
  function copySquad(side, slot, msg) {
    const team = { name: String(side.name || "Squad").replace(/[<>&"'`]/g, "").slice(0, 30) || "Squad", units: (side.pool || side).units, deck: (side.pool || side).deck, icon: "" }; // the whole 4/12 pool when known
    const issue = C().validate(team);
    if (issue) { msg.textContent = `คัดลอกไม่ได้: ${issue}`; return; }
    const save = () => {
      try { C().saveSlot(slot, C().clean(team), undefined, C().loadSlot(slot)); globalThis.GA_CUSTOM_UI?.refresh({ lockedSlot: null }); msg.textContent = `บันทึกลง SLOT 0${slot + 1} แล้ว (${team.units.length} ยูนิต / ${team.deck.length} การ์ด)`; track("copy_squad", team.name, { slot }); }
      catch (e) { msg.textContent = `บันทึกไม่ได้: ${e.message}`; }
    };
    const old = C().loadSlot(slot);
    if (old) globalThis.GA_CUSTOM_UI.confirm(`เขียนทับ SLOT 0${slot + 1} (${old.name})?`, save); else save();
  }

  // ---------- HISTORY dialog ----------
  const dialog = document.createElement("dialog");
  dialog.className = "mh-dialog";
  dialog.dataset.noLocalize = "";
  const MODES = { claude: "VS AI", cc: "CHALLENGER CUP", ai: "1P vs BOT", hotseat: "2 PLAYER", online: "ONLINE" };
  // g: the game, so a human side in someone else's game shows their name, not "คุณ"
  const who = (p, g) => p === "human" && g && !g.mine ? (g.playerName || "ผู้เล่น") : ({ human: "คุณ", claude: "AI", bot: "BOT", friend: "เพื่อน" }[p] || "");

  // Everyone's games: player name, "only me" filter, search by player name, copy the human side's team.
  // AI usage of one game (record.usage from the server: total tokens, USD cost; 0 cost = provider gave none)
  const fmtTok = n => n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n);
  const usageText = (tokens, cost) => tokens ? `${fmtTok(tokens)} tokens${cost ? ` · $${cost < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}` : ""}` : "";
  const filter = { mine: false, q: "", kind: "all" };  // user 2026-12-24: every game by default, TRAINING included
  let lastList = [];
  const humanSides = g => SIDES.filter(s => g.sides[s].player === "human");
  const slotOptions = () => [0, 1, 2, 3, 4].map(i => `<option value="${i}">SLOT 0${i + 1} · ${esc(C().loadSlot(i)?.name || "ว่าง")}</option>`).join("");
  async function openHistory(id) {
    track("history_open", id || "list");
    if (!dialog.open) dialog.showModal();
    if (id) return showGame(id);
    dialog.innerHTML = `<header><h2>ประวัติการเล่น</h2><button type="button" data-mh="close" aria-label="ปิด">×</button></header>
      <div class="mh-filter"><input type="search" placeholder="ค้นชื่อผู้เล่น หรือวางรหัสเกม" aria-label="ค้นชื่อผู้เล่น หรือวางรหัสเกม" value="${esc(filter.q)}"><label><input type="checkbox" ${filter.mine ? "checked" : ""}> เฉพาะฉัน</label><select aria-label="ประเภทเกม" data-kind><option value="all"${filter.kind === "all" ? " selected" : ""}>ทุกเกม</option><option value="match"${filter.kind === "match" ? " selected" : ""}>เกมจริง</option><option value="training"${filter.kind === "training" ? " selected" : ""}>TRAINING</option></select></div><div class="mh-actions"><button type="button" data-mh="time">⏱ เวลาคิด + ซ้อมอ่านกระดาน</button></div><p class="mh-loading">กำลังโหลด…</p>`;
    bindClose();
    dialog.querySelector('[data-mh="time"]').onclick = () => { dialog.close(); track("time_open"); globalThis.GA_PRACTICE?.open(); };
    if (isOwner()) dialog.querySelector(".mh-filter").before(requestsBox());
    const list = await api("/api/history");
    if (Array.isArray(list)) lastList = list;
    if (!Array.isArray(list)) { dialog.querySelector(".mh-loading").textContent = "โหลดประวัติไม่ได้"; return; }
    const box = document.createElement("div");
    dialog.querySelector(".mh-loading").replaceWith(box);
    const render = () => {
      const q = filter.q.trim().toLowerCase();
      const shown = list.filter(g => (!filter.mine || g.mine) && (!q || String(g.playerName || "").toLowerCase().includes(q) || String(g.id).toLowerCase().includes(q.replace(/[^\da-f-]/g, "") || "\0") || String(g.saved).includes(q.replace(/[^\d:\- ]/g, "").trim() || "\0"))
        && (filter.kind === "all" || (filter.kind === "training") === !!g.training));
      box.innerHTML = shown.length ? `<ul class="mh-list">${shown.map(g => { const by = g.mine ? "คุณ" : g.playerName || "ไม่ทราบชื่อ", h = humanSides(g);
      const noScore = g.recovered && (g.vp?.fed == null || g.vp?.zeon == null);
      const score = s => noScore ? "—" : `<b>${g.vp[s] ?? "?"}</b>`;
      return `<li><button type="button" data-game="${esc(g.id)}">
      <small>${esc(g.saved)} · <b class="mh-by">${esc(by)}</b> · ${esc(MODES[g.mode] || g.mode)}${g.training ? " · <b class=mh-train>TRAINING</b>" : ""}${g.recovered ? " · <b class=mh-train>กู้คืน</b>" : ""}${g.model ? ` · ${esc(g.model)}` : ""} · ${esc(g.scenarioName || "")}${ANALYSIS_BADGE[g.analysis] ? ` · ${ANALYSIS_BADGE[g.analysis]}` : ""}${g.tokens ? ` · <b class="mh-cost">${esc(usageText(g.tokens, g.cost))}</b>` : ""}</small>
      <span class="${g.winner === "fed" ? "mh-win" : ""}">${esc(g.sides.fed.name)} <i>${who(g.sides.fed.player, g)}</i> ${score("fed")}</span>
      <span class="${g.winner === "zeon" ? "mh-win" : ""}">${score("zeon")} ${esc(g.sides.zeon.name)} <i>${who(g.sides.zeon.player, g)}</i></span></button>${copyIdBtn(g.id)}
      ${h.length && !g.legacy ? `<div class="mh-copy"><select aria-label="ช่องทีม">${slotOptions()}</select>${h.map(s => `<button type="button" data-copy-game="${esc(g.id)}" data-side="${s}">คัดลอกทีม ${esc(g.sides[s].name)}</button>`).join("")}<small class="mh-msg" aria-live="polite"></small></div>` : ""}</li>`; }).join("")}</ul>`
        : `<p>${list.length ? "ไม่พบเกมที่ตรงกับตัวกรอง" : "ยังไม่มีเกมที่จบ"}</p>`;
      box.querySelectorAll("[data-game]").forEach(b => b.onclick = () => showGame(b.dataset.game));
      box.querySelectorAll("[data-copy-game]").forEach(b => b.onclick = async () => {
        const row = b.closest(".mh-copy"), msg = row.querySelector(".mh-msg");
        msg.textContent = "กำลังโหลด…";
        const g = await api(`/api/history/${encodeURIComponent(b.dataset.copyGame)}`);
        if (!g?.sides?.[b.dataset.side]?.units) { msg.textContent = "โหลดทีมไม่ได้"; return; }
        copySquad(g.sides[b.dataset.side], Number(row.querySelector("select").value), msg);
      });
    };
    const [search, mine] = dialog.querySelectorAll(".mh-filter input");
    const kind = dialog.querySelector(".mh-filter [data-kind]");
    kind.value = filter.kind;
    search.oninput = () => { filter.q = search.value; render(); };
    mine.onchange = () => { filter.mine = mine.checked; render(); };
    kind.onchange = () => { filter.kind = kind.value; render(); };
    render();
  }
  function bindClose() { dialog.querySelector('[data-mh="close"]').onclick = () => dialog.close(); }

  // Claude's decision lines are "kind: {json}" (cut at 1200 chars, so the JSON may be broken): show them as plain sentences.
  const KINDS = { gameplan: "game plan ของทีม", turn: "ทั้ง activation", choice: "ตัวเลือกระหว่างเล่น", move: "เดิน", action: "แอคชัน", response: "Response", squad: "จัดทีม", pool: "สร้าง pool 4/12", pick: "เลือก 3/9" };
  const LABELS = { goal: "เป้าหมาย", jobs: "หน้าที่", burst: "คอมโบหลัก", mustDo: "ต้องทำ", enemyPlan: "แผนฝั่งตรงข้าม", backup: "แผนสำรอง", offPlan: "ออกนอกแผนเพราะ", gameplan: "ปรับ game plan", route: "เส้นทาง", do: "คำสั่ง", then: "ขั้นถัดไป", pick: "เลือก", review: "ทบทวนแผน", move: "ไปที่", tactic: "ใช้การ์ด", use: "ใช้การ์ด", command: "Command", primary: "แอคชันหลัก", squad: "ทีม", pool: "Pool", note: "แผนตอนนี้", plan: "แผนต่อไป" };
  const cardName = id => unitCard(id)?.name || tacticCard(id)?.name || id;
  function decisionValue(k, v) {
    if (v === null || v === undefined || v === "") return k === "move" ? "อยู่กับที่" : "ไม่ใช้";
    if (k === "do" && Array.isArray(v)) return v.join(", ");
    if (k === "then" && Array.isArray(v)) return v.map(b => `ถ้า ${b?.if}: ${[].concat(b?.do || []).join(", ")}${b?.then?.length ? ` (${decisionValue(k, b.then)})` : ""}`).join(" / ");
    if (k === "move" && Array.isArray(v)) return `ช่อง (${v.join(", ")})`;
    if ((k === "tactic" || k === "use") && typeof v === "string") return cardName(v);
    if (v && typeof v === "object" && (v.units || v.deck)) return `${v.name ? v.name + ": " : ""}${(v.units || []).map(cardName).join(", ")}${v.deck?.length ? " | " + v.deck.map(cardName).join(", ") : ""}`;
    return typeof v === "string" ? v : JSON.stringify(v);
  }
  function decisionHtml(line) {
    let text = String(line), kind = "";
    const m = /^(\w+):\s*([\s\S]*)$/.exec(text);
    if (m) { kind = m[1]; text = m[2]; } // no "kind:" prefix: the JSON itself is the decision
    let ans;
    try { ans = JSON.parse(text); } catch {
      ans = {}; // truncated JSON: keep the string fields that survived
      for (const [, k, v] of text.matchAll(/"(\w+)":\s*"((?:[^"\\]|\\.)*)/g)) { try { ans[k] = JSON.parse(`"${v}"`); } catch { ans[k] = v; } }
      if (!Object.keys(ans).length) return `<b>${esc(KINDS[kind] || kind || "AI")}</b> ${esc(text)}`;
    }
    if (!ans || typeof ans !== "object" || Array.isArray(ans)) return `<b>${esc(KINDS[kind] || kind || "AI")}</b> ${esc(text)}`;
    const rows = Object.entries(ans).filter(([k]) => k !== "note" && k !== "plan").map(([k, v]) => `${esc(LABELS[k] || k)}: <b>${esc(decisionValue(k, v))}</b>`);
    return `<b>${esc(KINDS[kind] || kind || "AI")}</b>${rows.length ? " · " + rows.join(" · ") : ""}${ans.note ? `<div class="mh-why">💭 ${esc(ans.note)}</div>` : ""}${ans.plan ? `<div class="mh-plan">${esc(LABELS.plan)}: ${esc(typeof ans.plan === "string" ? ans.plan : JSON.stringify(ans.plan))}</div>` : ""}`;
  }

  const cardImg = (c, used) => c ? `<figure class="${used ? "mh-used" : ""}" data-zoom="${esc(c.id)}"><img loading="lazy" src="${esc(globalThis.GA_I18N?.cardPath(c.card) || c.card)}" alt="${esc(c.name)}"><figcaption>${esc(c.name)}${used ? " · ใช้แล้ว" : ""}</figcaption></figure>` : "";

  // ---------- match analysis (user 2026-12-24): auto after a VS Opus game, else asked for and approved by the owner ----------
  const ANALYSIS_BADGE = { done: "📝 บทวิเคราะห์", running: "⏳ กำลังวิเคราะห์", requested: "⏳ รออนุมัติ" };
  const isOwner = () => document.body.classList.contains("ga-owner");
  const richText = t => esc(t).replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  function analysisHtml(a) {
    const st = a?.status || "", owner = isOwner();
    const ask = label => `<button type="button" class="action-btn" data-analysis="request">📝 ${label}</button>`;
    if (st === "done") return `<details open><summary>บทวิเคราะห์เกมนี้${a.model ? ` <small>(${esc(a.model)})</small>` : ""}</summary><div class="mh-analysis">${richText(a.text)}</div><div class="mh-actions"><button type="button" class="action-btn" data-analysis-copy>📋 คัดลอกบทวิเคราะห์</button>${owner ? ask("เขียนใหม่") : ""}</div></details>`;
    if (st === "running") return `<p class="mh-analysis-note">⏳ AI กำลังเขียนบทวิเคราะห์เกมนี้ อาจใช้เวลาหลายนาที เสร็จแล้วจะมีแจ้งเตือนบนจอ</p>`;
    if (st === "requested") return `<p class="mh-analysis-note">⏳ ขอบทวิเคราะห์แล้ว${a.byName ? ` (โดย ${esc(a.byName)})` : ""} รอผู้ดูแลอนุมัติ</p>${owner ? `<div class="mh-actions"><button type="button" class="action-btn" data-analysis="approve">อนุมัติ</button><button type="button" class="action-btn" data-analysis="reject">ไม่อนุมัติ</button></div>` : ""}`;
    if (st === "rejected") return `<p class="mh-analysis-note">ผู้ดูแลไม่อนุมัติคำขอบทวิเคราะห์ของเกมนี้</p>${owner ? ask("สร้างบทวิเคราะห์") : ""}`;
    if (st === "failed") return `<p class="mh-analysis-note">เขียนบทวิเคราะห์ไม่สำเร็จ</p>${ask(owner ? "ลองใหม่" : "ขอใหม่")}`;
    return ask(owner ? "สร้างบทวิเคราะห์" : "ขอบทวิเคราะห์ (ฟรีวันละ 3 ครั้ง เกินนั้นรอผู้ดูแลอนุมัติ)");
  }
  function bindAnalysis(id) {
    const box = dialog.querySelector(".mh-analysis-box");
    if (!box) return;
    box.onclick = async e => {
      const copy = e.target.closest("[data-analysis-copy]");
      if (copy) {
        const text = box.querySelector(".mh-analysis")?.innerText || "";
        try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
        copy.textContent = "คัดลอกแล้ว ✓"; return;
      }
      const b = e.target.closest("[data-analysis]");
      if (!b) return;
      b.disabled = true;
      const a = await api("/api/analysis", { id, action: b.dataset.analysis });
      track("analysis_" + b.dataset.analysis, id);
      if (!a || a.error) { b.disabled = false; b.textContent = a?.error === "already running or no such game" ? "กำลังเขียนอยู่แล้ว" : "ทำไม่ได้ ลองใหม่"; return; }
      box.innerHTML = analysisHtml(a);
      pollAnalysis.soon();
    };
  }
  // Owner: players' analysis requests on top of the HISTORY list (user 2026-12-24: manage them here, not in SETTING).
  function requestsBox() {
    const box = document.createElement("details");
    box.className = "mh-requests";
    const load = async () => {
      const list = await api("/api/analysis/pending");
      const n = Array.isArray(list) ? list.length : 0;
      box.open = n > 0;
      box.innerHTML = `<summary>คำขอบทวิเคราะห์ (${n})</summary>${n ? `<ul>${list.map(a => `<li>${esc(a.byName || "ผู้เล่น")} <small>เกม ${esc(a.saved)} · ${esc(a.scenarioName)}${a.playerName ? " · ผู้เล่น " + esc(a.playerName) : ""}</small><span class="mh-actions"><button type="button" data-open="${esc(a.id)}">ดูเกม</button><button type="button" data-act="approve" data-id="${esc(a.id)}">อนุมัติ</button><button type="button" data-act="reject" data-id="${esc(a.id)}">ไม่อนุมัติ</button></span></li>`).join("")}</ul>` : "<p><small>ยังไม่มีคำขอ เมื่อผู้เล่นกดขอบทวิเคราะห์ จะขึ้นที่นี่</small></p>"}`;
    };
    box.onclick = async e => {
      const b = e.target.closest("button");
      if (b?.dataset.open) return showGame(b.dataset.open);
      if (!b?.dataset.act) return;
      b.disabled = true;
      await api("/api/analysis", { id: b.dataset.id, action: b.dataset.act });
      track("analysis_" + b.dataset.act, b.dataset.id);
      load(); pollAnalysis.soon();
    };
    load();
    return box;
  }
  // A small toast for each analysis that finished, and for the owner each new request; polled while the tab is open.
  function toast(text, label, fn) {
    let host = $("#mh-toasts");
    if (!host) { host = document.createElement("div"); host.id = "mh-toasts"; host.setAttribute("aria-live", "polite"); document.body.appendChild(host); }
    const t = document.createElement("div");
    t.className = "mh-toast";
    t.innerHTML = `<span>${esc(text)}</span>${label ? `<button type="button">${esc(label)}</button>` : ""}<button type="button" aria-label="ปิด">×</button>`;
    const [go, x] = t.querySelectorAll("button").length > 1 ? t.querySelectorAll("button") : [null, t.querySelector("button")];
    if (go) go.onclick = () => { t.remove(); fn(); };
    x.onclick = () => t.remove();
    host.appendChild(t);
    setTimeout(() => t.remove(), 20000);
  }
  const pollAnalysis = (() => {
    const KEY = "ga-analysis-since";
    let pending = null, timer = 0;
    const shown = new Set(); // "now" lags 2 s so nothing written mid-poll is lost: repeats are skipped here
    const run = async () => {
      clearTimeout(timer);
      timer = setTimeout(run, 30000);
      timer?.unref?.(); // node tests load this file: a browser timer has no unref
      if (document.hidden) return;
      const ls = globalThis.localStorage, since = ls?.getItem(KEY);
      const r = await api(`/api/analysis/updates?since=${encodeURIComponent(since || "0")}`);
      if (!r?.now) return;
      ls?.setItem(KEY, String(r.now));
      if (since) for (const a of r.done || []) {
        const key = `${a.id}:${a.status}:${a.updated}`;
        if (shown.has(key)) continue;
        shown.add(key);
        const name = `${a.saved || ""}${a.scenarioName ? " · " + a.scenarioName : ""}`;
        if (a.status === "done") toast(`📝 บทวิเคราะห์เกม ${name} เสร็จแล้ว`, "เปิดอ่าน", () => openHistory(a.id));
        else if (a.status === "failed") toast(`เขียนบทวิเคราะห์เกม ${name} ไม่สำเร็จ`, "ดู", () => openHistory(a.id));
        else if (a.status === "rejected") toast(`คำขอบทวิเคราะห์เกม ${name} ไม่ได้รับอนุมัติ`);
      }
      if (typeof r.pending === "number") {
        if (pending !== null && r.pending > pending) toast(`มีคำขอบทวิเคราะห์รออนุมัติ ${r.pending} รายการ`, "ดู", () => openHistory());
        pending = r.pending;
        const btn = $(".mh-title-btn");
        if (btn) btn.textContent = `HISTORY ประวัติ${pending ? ` · คำขอ ${pending}` : ""}`;
      }
    };
    run.soon = () => { clearTimeout(timer); timer = setTimeout(run, 5000); };
    return run;
  })();

  async function showGame(id) {
    dialog.innerHTML = `<p>กำลังโหลด…</p>`;
    const g = await api(`/api/history/${encodeURIComponent(id)}`);
    if (!g || g.error) { dialog.innerHTML = `<p>โหลดเกมนี้ไม่ได้</p><button type="button" data-mh="back">‹ กลับ</button>`; dialog.querySelector('[data-mh="back"]').onclick = () => openHistory(); return; }
    const full = !g.legacy && g.sides;
    const meta = lastList.find(x => x.id === g.id) || { mine: true };  // name/mine come from the list (the record has no pid)
    // Remaining hands at each Phase end (user 2026-12-20); old records fall back to the final hand.
    const hands = (s, used) => {
      const rows = [];
      if (g.phaseHands) for (const p of [1, 2]) if ((g.phaseHands[p]?.[s] || []).length) rows.push([`มือที่เหลือ จบ Phase ${p}`, g.phaseHands[p][s]]);
      else if ((g.sides[s].handAtEnd || []).length) rows.push(["มือที่เหลือ จบเกม", g.sides[s].handAtEnd]);
      return rows.map(([label, ids]) => `<div class="mh-cards mh-tactics"><small class="mh-hand-label">${esc(label)}</small>${ids.map(t => cardImg(tacticCard(t), used.has(t))).join("")}</div>`).join("");
    };
    const side = s => {
      const x = g.sides[s], used = new Set(x.used || []);
      return `<section class="mh-side ${g.winner === s ? "mh-win" : ""}"><h3>${esc(x.name)} <small>${who(x.player, meta)} · ${g.vp?.[s] ?? "?"} VP</small></h3>
        <div class="mh-cards">${(x.final || x.units.map(id => ({ id }))).map(u => cardImg(unitCard(u.id)) .replace("</figcaption>", u.zone ? ` · HP ${u.hp}/${u.maxHp}${u.zone === "board" ? "" : " · " + esc(u.zone)}</figcaption>` : "</figcaption>")).join("")}</div>
        <div class="mh-cards mh-tactics">${x.deck.map(t => cardImg(tacticCard(t), used.has(t))).join("")}</div>
        ${hands(s, used)}
        <div class="mh-copy"><select aria-label="ช่องทีม">${slotOptions()}</select><button type="button" class="action-btn" data-copy="${s}">คัดลอกทีมนี้</button><small class="mh-msg" aria-live="polite"></small></div></section>`;
    };
    const legacy = g.result || {};
    dialog.innerHTML = `<header><button type="button" data-mh="back">‹ ประวัติ</button><h2>${esc(g.saved)} · ${esc(MODES[g.mode] || g.mode)}${g.training ? " · TRAINING" : ""} · ${esc(g.scenarioName || legacy.map || "")}</h2><span class="mh-head-actions">${g.replay ? `<button type="button" class="action-btn" data-replay>▶ REPLAY</button>` : (g.log||[]).length ? `<button type="button" class="action-btn" data-replay>▶ LOG REPLAY</button>` : ""}</span><button type="button" data-mh="close" aria-label="ปิด">×</button></header>
      ${g.usage?.total ? `<p class="mh-usage">AI: ${esc(g.model || "")} · ${esc(usageText(g.usage.total, g.usage.cost))} · ${g.usage.calls || 0} calls (input ${fmtTok(g.usage.input || 0)}, cache ${fmtTok((g.usage.cacheRead || 0) + (g.usage.cacheWrite || 0))}, output ${fmtTok(g.usage.output || 0)})</p>` : ""}
      <section class="mh-analysis-box">${analysisHtml(g.analysis)}</section><section class="mh-time"></section>
      ${full ? `<div class="mh-actions"><button type="button" class="primary-btn" data-mh="rematch">${g.mode === "cc" ? "REMATCH สู้ซ้ำ (เลือกด่าน + ทีมจาก pool ใหม่)" : "REMATCH สู้ซ้ำ (ทีมเดิม แผนที่เดิม)"}</button><a class="action-btn" href="/api/history/${esc(g.id)}" target="_blank" rel="noopener">JSON</a>${copyIdBtn(g.id)}</div>
        <div class="mh-sides">${side("fed")}${side("zeon")}</div>`
        : `<p>เกมเก่า (เก็บก่อนมีระบบนี้): คุณ ${esc(legacy.humanSquad)} ${legacy.humanVP} VP · AI ${esc(legacy.claudeSquad)} ${legacy.claudeVP} VP</p>`}
      <details open><summary>Battle report (${(g.log || []).length})</summary><ol class="mh-log">${(g.log || []).map(l => `<li>${esc(l)}</li>`).join("")}</ol></details>
      ${(g.decisions || []).length ? `<details><summary>เหตุผลของ AI (${g.decisions.length})</summary><ol class="mh-log mh-decisions">${g.decisions.map(l => `<li>${decisionHtml(l)}</li>`).join("")}</ol></details>` : ""}`;
    bindClose();
    dialog.querySelector('[data-mh="back"]').onclick = () => openHistory();
    dialog.querySelector("[data-replay]")?.addEventListener("click", () => { dialog.close(); globalThis.GA_REPLAY_OPEN?.(g.replay, g.log); });
    dialog.querySelector('[data-mh="rematch"]')?.addEventListener("click", () => rematch(g));
    bindAnalysis(g.id);
    if (meta.mine && !g.training && g.replay) globalThis.GA_PRACTICE?.gameSection(g.id, dialog.querySelector(".mh-time"));
    dialog.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => copySquad(g.sides[b.dataset.copy], Number(b.previousElementSibling.value), b.nextElementSibling));
    // tap a card to enlarge it (user 2026-12-24); swipe walks the cards of that row
    dialog.querySelectorAll(".mh-cards").forEach(row => row.onclick = e => {
      const f = e.target.closest("[data-zoom]"); if (!f) return;
      const pool = [...row.querySelectorAll("[data-zoom]")].map(x => unitCard(x.dataset.zoom) || tacticCard(x.dataset.zoom));
      const c = unitCard(f.dataset.zoom) || tacticCard(f.dataset.zoom);
      globalThis.GA_CUSTOM_UI?.preview(c, !unitCard(f.dataset.zoom), pool);
    });
    track("history_game", g.id);
  }

  const style = document.createElement("style");
  style.textContent = `
    .mh-result{display:flex;gap:8px;justify-content:center;margin-top:8px;flex-wrap:wrap}
    .mh-head-actions{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}.mh-id{font-size:.75rem;padding:2px 8px;white-space:nowrap}.mh-list li>.mh-id{margin:2px 0}
    .mh-dialog{width:min(980px,96vw);max-height:92dvh;background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:8px;padding:12px}
    .mh-dialog header{display:flex;align-items:center;gap:8px;position:sticky;top:-12px;background:#0d1a26;padding:4px 0;z-index:1}
    .mh-dialog header h2{flex:1;margin:0;font-size:1rem}
    .mh-dialog button{background:#13283a;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:4px;padding:4px 10px;cursor:pointer}
    .mh-list{list-style:none;padding:0;margin:0;display:grid;gap:4px}
    .mh-filter{display:flex;gap:10px;align-items:center;margin:6px 0}.mh-filter input[type=search]{flex:1;background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:4px;padding:4px 8px}
    .mh-list li>.mh-copy{margin:2px 0 6px}.mh-by{color:#d9b76a;font-weight:600}.mh-cost{color:#9fd4ff;font-weight:500}.mh-usage{font-size:.8rem;color:#9fd4ff;margin:4px 0}
    .mh-list button[data-game]{width:100%;display:grid;grid-template-columns:1fr 1fr;text-align:left;gap:2px 10px}
    .mh-list small{grid-column:1/-1;color:#8fa9bf}.mh-list i{color:#8fa9bf;font-style:normal;font-size:.8em}
    .mh-win{color:#ffd76a}.mh-list span:last-child{text-align:right}
    .mh-actions{display:flex;gap:8px;margin:8px 0}
    .mh-sides{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media (max-width:700px){.mh-sides{grid-template-columns:1fr}}
    .mh-side h3{margin:4px 0;font-size:.95rem}.mh-side h3 small{color:#8fa9bf;font-weight:400}
    .mh-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0}.mh-tactics{grid-template-columns:repeat(auto-fill,minmax(80px,1fr))}
    .mh-cards figure{margin:0;cursor:zoom-in}.mh-cards img{width:100%;border-radius:4px;display:block}.mh-cards figcaption{font-size:.7rem;color:#c8d8e6}
    .mh-used img{outline:2px solid #ffd76a}.mh-used figcaption{color:#ffd76a}
    .mh-copy{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.mh-copy select{background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;padding:4px}
    .mh-msg{color:#ffd76a}.mh-log{font-size:.8rem;max-height:40dvh;overflow:auto;padding-left:2.4em}
    .mh-dialog summary{cursor:pointer;margin:8px 0 4px;color:#d9b76a}
    .mh-decisions li{margin:0 0 8px}.mh-why{color:#e6f2ff;margin-top:2px}.mh-plan{color:#8fa9bf;white-space:pre-line;margin-top:2px}.mh-hand-label{display:block;font-size:.72rem;color:#8fa9bf;margin:4px 0 2px}.mh-decisions b{overflow-wrap:anywhere}
    .mh-requests{margin:4px 0 6px;border:1px solid #24506e;border-radius:6px;padding:2px 8px}.mh-requests ul{list-style:none;padding:0;margin:4px 0}.mh-requests li{padding:3px 0}.mh-requests small{color:#8fa9bf}.mh-requests .mh-actions{margin:3px 0 0;flex-wrap:wrap;gap:6px}
    .mh-analysis-box{margin:6px 0}.mh-analysis{white-space:pre-line;font-size:.9rem;line-height:1.5;background:#0a1520;border:1px solid #24506e;border-radius:6px;padding:8px 10px;margin:4px 0 6px}.mh-analysis-note{margin:4px 0;color:#9fd4ff}
    #mh-toasts{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:10002;display:grid;gap:6px;width:min(420px,92vw)}
    .mh-toast{display:flex;align-items:center;gap:8px;background:#13283a;color:#e6f2ff;border:1px solid #d9b76a;border-radius:8px;padding:8px 10px;font:13px system-ui;box-shadow:0 4px 16px #0008}
    .mh-toast span{flex:1}.mh-toast button{background:#0d1a26;color:#ffd76a;border:1px solid #d9b76a;border-radius:4px;padding:3px 8px;cursor:pointer}`;

  (async () => {
    if (!Array.isArray(await api("/api/history"))) return; // static host: no server, no history
    online = true;
    pollAnalysis();
    document.head.appendChild(style);
    document.body.appendChild(dialog);
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "action-btn mh-title-btn"; btn.textContent = "HISTORY ประวัติ";
    btn.onclick = () => openHistory();
    $(".title-menu-tools")?.appendChild(btn);
  })();
  globalThis.GA_HISTORY = { openHistory, rematch, buildRecord, decisionHtml };
})();
