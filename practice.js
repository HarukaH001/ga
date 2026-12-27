// Thinking-time dashboard and timed "read the board" drills (user 2026-12-27: loses on the clock when the board changes).
// - Times come from finished games: every replay frame already carries both clocks (server: ai/turns.go, /api/turns).
// - A drill shows the board of one of the player's own turns for 30 s, takes a plan (hex, weapon, target...), then puts it next
//   to what was really played and to plans the game's own rules code worked out (ai-routes.js drill/answer). Nothing is played.
(function () {
  "use strict";
  const LIMIT = 30, CLOCK = 30 * 60000, SLOW = 60000, KEY = "ga-drill-v1";
  const B = () => globalThis.GA_BRIDGE, D = () => globalThis.GA_DATA;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
  const clock = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  const sec = ms => `${Math.round(ms / 1000)} วิ`;
  const median = a => a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : 0;
  const mean = a => a.length ? a.reduce((n, x) => n + x, 0) / a.length : 0;
  const pct = p => p > 0 && p < .005 ? "<1%" : p < 1 && p > .995 ? ">99%" : `${Math.round(p * 100)}%`;
  const CAUSE = { lost: "เสียยูนิต", hit: "โดนยิง", flag: "ธงเปลี่ยนมือ" };

  // ---------- numbers ----------
  const sideOf = g => g.mode === "hotseat" ? null : ["fed", "zeon"].find(s => g.sides[s].player === "human") || null;
  const mineOf = g => { const s = sideOf(g); return s && g.turns[s]?.ms > 0 ? { ...g, side: s, my: g.turns[s] } : null; };
  const turnsOf = games => games.flatMap(g => g.my.turns.map(t => ({ ...t, g })));
  // Turns worth drilling: the first deployments say little, the rest weigh by how long they took. Recent drills are left out.
  function pool(games, done = []) {
    const recent = new Set(done.slice(-20).map(d => `${d.id}/${d.i}`));
    const all = turnsOf(games).filter(t => t.p > 1 || t.r > 2), slow = all.filter(t => t.ms >= 45000 || t.changed.length);
    const fresh = (slow.length ? slow : all).filter(t => !recent.has(`${t.g.id}/${t.i}`));
    return fresh.length ? fresh : all;
  }
  function draw(list, rnd = Math.random) {
    let x = rnd() * list.reduce((n, t) => n + Math.min(t.ms, 180000), 0);
    return list.find(t => (x -= Math.min(t.ms, 180000)) < 0) || list.at(-1);
  }
  const drills = () => { try { const l = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };

  // ---------- dashboard ----------
  let games = null, dialog = null;
  async function load() {
    const list = await fetch("/api/turns", { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null);
    return Array.isArray(list) ? list.map(mineOf).filter(Boolean) : null;
  }
  const bars = (rows, max, cls = "") => `<ul class="pr-bars ${cls}">${rows.map(r => `<li title="${esc(r.tip || "")}"><span>${r.label}</span><i><b style="width:${Math.max(1, r.v / max * 100)}%"></b></i><em>${r.text}</em></li>`).join("")}</ul>`;
  const tile = (label, value, note) => `<div class="pr-tile"><small>${label}</small><strong>${value}</strong><small>${note}</small></div>`;
  const changedText = t => t.changed.map(c => CAUSE[c]).join(" + ") || "กระดานฝั่งเราไม่เปลี่ยน";
  const turnRow = t => `<li><span><b>${clock(t.ms)}</b> · P${t.p} R${t.r} · ${esc(t.unit || "?")}<small>${esc(changedText(t))} · ${esc(t.g.saved.slice(5, 16))} ${esc(t.g.scenarioName)}</small></span><button type="button" data-drill="${esc(t.g.id)}/${t.i}">ซ้อมตานี้</button></li>`;

  // One game's clock as stacked Phase bars against the 30:00 of a Challenger Cup clock.
  function gameBars(list) {
    const max = Math.max(CLOCK, ...list.map(g => g.my.ms));
    return `<div class="pr-legend"><span><i class="pr-p1"></i>Phase 1</span><span><i class="pr-p2"></i>Phase 2</span><span><i class="pr-lim"></i>30:00</span></div>
      <ul class="pr-games" style="--lim:${CLOCK / max}">${list.map(g => { const a = g.my.p1, b = Math.max(0, g.my.ms - a); return `<li title="Phase 1 ${clock(a)} · Phase 2 ${clock(b)}"><button type="button" data-open="${esc(g.id)}">${esc(g.saved.slice(5, 16))}<small>${esc(g.scenarioName)} · ${g.winner === g.side ? "ชนะ" : "แพ้"} ${g.vp[g.side] ?? "?"}-${g.vp[g.side === "fed" ? "zeon" : "fed"] ?? "?"}</small></button><div><b class="pr-p1" style="width:${a / max * 100}%"></b><b class="pr-p2" style="width:${b / max * 100}%"></b></div><em>${clock(g.my.ms)}</em></li>`; }).join("")}</ul>`;
  }
  function dashboardHtml(list, done) {
    if (!list.length) return "<p>ยังไม่มีเกมที่มีข้อมูลเวลา (ต้องเป็นเกมจบแล้วที่ดู REPLAY ได้ ไม่นับ TRAINING)</p>";
    const all = turnsOf(list), ms = all.map(t => t.ms), still = all.filter(t => !t.changed.length).map(t => t.ms), moved = all.filter(t => t.changed.length).map(t => t.ms), slow = ms.filter(x => x >= SLOW), sum = a => a.reduce((n, x) => n + x, 0);
    const group = (key, label) => { const m = new Map(); all.forEach(t => [].concat(key(t)).forEach(k => m.set(k, [...(m.get(k) || []), t.ms]))); return [...m].map(([k, v]) => ({ k, label: label(k), v: mean(v), text: `${sec(mean(v))}<small> · ${v.length} ตา</small>`, n: v.length })); };
    const cause = group(t => t.changed.length ? t.changed : "none", k => CAUSE[k] || "ไม่เปลี่ยน").sort((a, b) => b.v - a.v);
    const units = group(t => t.unit || "?", esc).filter(x => x.n >= 3).sort((a, b) => b.v - a.v).slice(0, 8);
    const rounds = group(t => t.p * 100 + t.r, k => `P${Math.floor(k / 100)} R${k % 100}`).sort((a, b) => a.k - b.k), top = rows => Math.max(1, ...rows.map(r => r.v));
    const inTime = done.filter(d => d.ok);
    return `<div class="pr-go"><button type="button" class="primary-btn" data-drill="any">▶ ซ้อมอ่านกระดาน ${LIMIT} วิ</button><small>${done.length ? `ซ้อมแล้ว ${done.length} ข้อ · ตอบทัน ${pct(inTime.length / done.length)}${inTime.length ? ` · ใช้เฉลี่ย ${sec(mean(inTime.map(d => d.ms)))}` : ""}` : "สุ่มจากตาที่คุณคิดนาน หรือตาที่กระดานเพิ่งเปลี่ยน"}</small></div>
      <div class="pr-tiles">${tile("เวลาคิดต่อเกม (เฉลี่ย)", clock(mean(list.map(g => g.my.ms))), `จาก 30:00 · ${list.length} เกม`)}
        ${tile("ตาที่กระดานเราไม่เปลี่ยน", sec(median(still)), `ค่ากลาง · ${still.length} ตา`)}
        ${tile("ตาที่กระดานเราเปลี่ยน", sec(median(moved)), `ค่ากลาง · ${moved.length} ตา`)}
        ${tile("ตาที่เกิน 1 นาที", pct(slow.length / Math.max(1, ms.length)), `กินเวลา ${pct(sum(slow) / Math.max(1, sum(ms)))} ของทั้งหมด`)}</div>
      <h3>เวลาแต่ละเกม</h3>${gameBars(list.slice(0, 12))}
      <h3>ช้าเพราะอะไร <small>เวลาเฉลี่ยต่อตา แยกตามสิ่งที่เกิดกับฝั่งเราหลังตาก่อนหน้า</small></h3>${bars(cause, top(cause))}
      <h3>ช้าช่วงไหน <small>เวลาเฉลี่ยต่อตา</small></h3>${bars(rounds, top(rounds), "pr-tight")}
      ${units.length ? `<h3>ช้ากับยูนิตไหน <small>เวลาเฉลี่ยต่อตา</small></h3>${bars(units, top(units))}` : ""}
      <h3>ตาที่คิดนานที่สุด</h3><ol class="pr-slow">${[...all].sort((a, b) => b.ms - a.ms).slice(0, 10).map(turnRow).join("")}</ol>
      <p class="pr-note">เวลานับจากนาฬิกาในเกม เดินตลอดตาของเรา จึงรวมอนิเมชันและช่วงรออีกฝั่งตอบ Response ด้วย</p>`;
  }
  async function open() {
    if (!dialog) {
      dialog = document.createElement("dialog"); dialog.className = "mh-dialog pr-dialog"; dialog.dataset.noLocalize = "";
      dialog.addEventListener("click", e => {
        if (e.target.closest("[data-close]")) return dialog.close();
        const go = e.target.closest("[data-open]")?.dataset.open, d = e.target.closest("[data-drill]")?.dataset.drill;
        if (go) { dialog.close(); globalThis.GA_HISTORY?.openHistory(go); }
        if (d) begin(d);
      });
      document.body.appendChild(dialog);
    }
    const head = `<header><h2>เวลาคิดของฉัน</h2><button type="button" data-close aria-label="ปิด">×</button></header>`;
    dialog.innerHTML = `${head}<p>กำลังโหลด… (ครั้งแรกอาจใช้เวลาสักครู่)</p>`;
    if (!dialog.open) dialog.showModal();
    const got = await load(); if (got) games = got;
    dialog.innerHTML = head + (got ? dashboardHtml(got, drills()) : "<p>โหลดข้อมูลเวลาไม่ได้ ลองใหม่อีกครั้ง</p>");
  }
  // The clock of one game inside its HISTORY page.
  async function gameSection(id, box) {
    games ||= await load();
    const g = games?.find(x => x.id === id); if (!g || !box?.isConnected) return;
    const max = Math.max(...g.my.turns.map(t => t.ms), 1), foe = g.turns[g.side === "fed" ? "zeon" : "fed"];
    box.innerHTML = `<details><summary>เวลาคิดของฉัน ${clock(g.my.ms)}${g.mode === "online" && foe ? ` · อีกฝั่ง ${clock(foe.ms)}` : ""}</summary>${bars(g.my.turns.map(t => ({ label: `P${t.p} R${t.r}<small> ${esc(t.unit)}</small>`, v: t.ms, tip: changedText(t), text: `${clock(t.ms)} <button type="button" data-drill="${esc(id)}/${t.i}" aria-label="ซ้อม P${t.p} R${t.r}">ซ้อม</button>` })), max)}</details>`;
    box.onclick = e => { const d = e.target.closest("[data-drill]")?.dataset.drill; if (d) begin(d); };
  }

  // ---------- drill ----------
  let run = null;
  const hud = () => $("#drill-hud");
  const unitName = (s, id) => [...s.units, ...(s.rws || [])].find(u => u.id === id)?.name || (/-g\d+$/.test(id) ? "Garrison" : id);
  const cardName = id => D().tactics.find(t => t.id === id)?.name || id;
  function cmdText(s, cmd) {
    const [head, ...plus] = cmd.split("+"), [verb, rest = ""] = head.split(/:(.*)/s), [a, ...more] = rest.split("/"), u = s.units.find(x => x.id === s.activeUnitId);
    const extra = plus.length ? ` + ${plus.map(p => cardName(p.split(":")[0])).join(" + ")}` : "";
    const ability = [u?.command, u?.command2].find(x => x?.id === a)?.name || a, on = more.filter(Boolean).map(k => s.units.some(x => x.id === k) || /-g\d+$/.test(k) ? unitName(s, k) : k).join(" ");
    const text = { mv: a === "unslow" ? "ล้าง Slow" : `เดินไป ${a}`, dash: `Dash ไป ${a}`, atk: `${u?.weapons.find(w => w.id === a)?.name || a} → ${/^r\d$/.test(more[0]) ? "ยิงเป็นพื้นที่" : unitName(s, more[0] || "")}`, cmd: `Command ${ability} ${on}`, card: `การ์ด ${cardName(a)} ${on}`, energize: "Energize", rescue: "Rescue", end: "จบตา" }[verb] || head;
    return text.trim() + extra;
  }
  function planHtml(s, x) {
    const lines = x.hits.map(h => `${esc(h.name)} (HP ${h.hp}): ตาย ${pct(h.dies)} · ดาเมจเฉลี่ย ${h.avg.toFixed(1)}`);
    if (x.vp.length) lines.push(x.vp.map(([v, p]) => `${v > 0 ? "+" : ""}${v} VP ${pct(p)}`).join(", "));
    if (x.end) lines.push(`จบที่ ${x.end.join(",")}${x.flags.length ? ` · ชิงธง ${x.flags.join(", ")}` : ""} · ${x.worst ? `เสี่ยงตาย ${pct(x.die)} (หนักสุด ${esc(x.worst.name)} ${esc(x.worst.weapon)} ~${x.worst.dmg.toFixed(1)})` : "ศัตรูยิงไม่ถึง"} · ใช้ TL ${x.tl}`);
    if (x.selfDies > .005) lines.push(`ยูนิตเราตายเอง ${pct(x.selfDies)}`);
    return `<b>${x.cmds.map(c => esc(cmdText(s, c))).join(" → ") || "อยู่เฉย ๆ"}</b><ul>${lines.map(l => `<li>${l}</li>`).join("")}</ul>`;
  }
  const same = (a, b) => String(a.end) === String(b.end) && String(a.hits.map(h => h.id).sort()) === String(b.hits.map(h => h.id).sort());

  async function begin(which) {
    if (run?.busy) return;
    games ||= await load();
    const all = turnsOf(games || []), t = which === "any" ? draw(pool(games || [], drills())) : all.find(x => `${x.g.id}/${x.i}` === which);
    if (!t) return;
    const first = !run;
    stop(); run = { t, busy: true, steps: [], tool: null, first };
    const mine = run;
    document.querySelectorAll("dialog[open]").forEach(d => d.close());
    panel(`<p>กำลังจัดกระดาน…</p>`);
    try {
      const r = await fetch(`/api/turns/${encodeURIComponent(t.g.id)}/${t.i}`); if (!r.ok) throw new Error(r.status);
      const { body, log } = await r.json();
      mine.log = log; mine.body = await B().drill.start(body, t.g.side);
      if (run !== mine) return;
      B().drill.show(mine.body, first);
      // Worked out while the player reads; the simulator may need up to 12 s.
      mine.plans = B().drill.plans(mine.body, t.g.side).catch(() => []);
      document.body.classList.add("drill-on", "drill-hide");
      for (let i = 0; i < 100 && !$("#board .unit-node.active"); i++) await new Promise(f => setTimeout(f, 100)); // the title screen fades out first
      mine.shown = true; mine.busy = false;
      panel(`<p>P${t.p} R${t.r} · ${esc(t.g.scenarioName)} · ถึงตา <b>${esc(t.unit)}</b><br><small>อ่านกระดานแล้ววางแผนทั้งตาใน ${LIMIT} วิ: แตะช่องที่จะเดิน เลือกอาวุธแล้วแตะเป้า</small></p><div class="pr-row"><button type="button" class="pr-main" data-d="start">เริ่มจับเวลา</button><button type="button" data-d="exit">ออก</button></div>`);
    } catch (e) {
      console.error("drill:", e); if (run !== mine) return;
      mine.busy = false;
      panel(`<p>เปิดกระดานนี้ไม่ได้</p><div class="pr-row"><button type="button" class="pr-main" data-d="next">ข้ออื่น</button><button type="button" data-d="exit">ออก</button></div>`);
    }
  }
  function panel(html) {
    let el = hud();
    if (!el) { el = document.createElement("section"); el.id = "drill-hud"; el.dataset.noLocalize = ""; el.setAttribute("aria-label", "ซ้อมอ่านกระดาน"); el.addEventListener("click", onHud); document.body.appendChild(el); }
    el.innerHTML = html; el.scrollTop = 0;
  }
  const st = () => B().state(), me = () => st().units.find(u => u.id === st().activeUnitId);
  const PRIMARY = s => ["atk", "dash", "energize", "rescue"].includes(s.do);
  function stepText(s) {
    if (s.do === "mv") return `เดิน ${s.q},${s.r}`; if (s.do === "dash") return `Dash ${s.q},${s.r}`;
    if (s.do === "atk") { const u = st().units.find(x => x.zone === "board" && x.q === s.q && x.r === s.r); return `${me().weapons.find(w => w.id === s.weapon)?.name} → ${u?.name || `${s.q},${s.r}`}`; }
    return cmdText(st(), s.do);
  }
  function drawRun() {
    const u = me(), hand = (st().hands?.[run.t.g.side] || []).map(id => D().tactics.find(t => t.id === id)).filter(c => c?.timing === "COMMAND"), on = v => JSON.stringify(run.tool) === JSON.stringify(v) ? ' class="pr-on"' : "";
    const btn = (label, tool) => `<button type="button" data-tool='${esc(JSON.stringify(tool))}'${on(tool)}>${esc(label)}</button>`;
    panel(`<div class="pr-row"><strong id="drill-left" role="timer"></strong><span class="pr-plan">${run.steps.map((s, i) => `<button type="button" data-drop="${i}" title="แตะเพื่อลบ">${i + 1}. ${esc(stepText(s))} ×</button>`).join("") || (run.tool ? "แตะเป้าหมายบนกระดาน" : "แตะช่องที่จะเดิน หรือเลือกอาวุธ")}</span><button type="button" class="pr-main" data-d="send">ส่ง</button></div>
      <div class="pr-row">${u.weapons.map(w => btn(`${w.name} TL${w.timeline}`, { do: "atk", weapon: w.id })).join("")}${btn("Dash", { do: "dash" })}${btn("Energize", { do: "energize" })}${btn("Rescue", { do: "rescue" })}${[u.command, u.command2].filter(Boolean).map(c => btn(c.name, { do: `cmd:${c.id}` })).join("")}${hand.map(c => btn(`การ์ด ${c.name}`, { do: `card:${c.id}` })).join("")}</div>`);
    tick(); mark();
  }
  function mark() {
    document.querySelectorAll("#board .drill-move,#board .drill-target").forEach(h => h.classList.remove("drill-move", "drill-target"));
    for (const s of run?.steps || []) if (s.q !== undefined) $(`#board .hex[data-q="${s.q}"][data-r="${s.r}"]`)?.classList.add(s.do === "atk" ? "drill-target" : "drill-move");
  }
  function put(step) {
    // One Advance and one Primary Action per activation: a new one takes the old one's place.
    const i = run.steps.findIndex(s => s.do === step.do || PRIMARY(s) && PRIMARY(step));
    if (i >= 0) run.steps[i] = step; else run.steps.push(step);
    run.tool = null; drawRun();
  }
  function tick() {
    if (!run?.t0) return;
    const left = LIMIT - (performance.now() - run.t0) / 1000, el = $("#drill-left");
    if (el) { el.textContent = Math.max(0, Math.ceil(left)); el.classList.toggle("pr-late", left <= 10); }
    if (left <= 0) finish(false);
  }
  async function finish(ok) {
    const mine = run, ms = Math.min(LIMIT * 1000, performance.now() - mine.t0), s = st(), t = mine.t;
    clearInterval(mine.timer); mine.t0 = 0;
    panel(`<p>${ok ? `ส่งใน ${sec(ms)}` : "หมดเวลา"} · กำลังคำนวณแผนของคุณ…</p>`);
    const [plans, own] = await Promise.all([mine.plans, mine.steps.length ? B().drill.answer(mine.body, t.g.side, mine.steps).catch(() => ({ error: -2 })) : null]);
    if (run !== mine) return;
    const legal = own && own.error === undefined, hit = legal ? plans.findIndex(p => same(p, own)) : -1;
    try { localStorage.setItem(KEY, JSON.stringify([...drills(), { at: Date.now(), id: t.g.id, i: t.i, ms: Math.round(ms), ok, legal: !!legal }].slice(-200))); } catch { /* full or private mode */ }
    const why = !own ? "ยังไม่ได้วางแผน" : own.error === -1 ? "ยูนิตยังอยู่บน Base ต้องเดินออกมาก่อนจบตา" : own.error === -2 ? "คำนวณแผนนี้ไม่ได้" : own.error >= 0 ? `ทำไม่ได้ตรง "${esc(stepText(mine.steps[own.error]))}" (ไม่ถึง มองไม่เห็นเป้า หรือใช้ไม่ได้ตอนนี้)` : "";
    const real = mine.log.map(l => l.replace(/^P\d R\d+: /, "")).filter(l => !/ — .*(เริ่ม Activation|Deploy บน Base)$|วางตำแหน่ง|^Timeline /.test(l)).slice(0, 14);
    panel(`<div class="pr-row"><strong>${ok ? `ทันเวลา ${sec(ms)}` : "หมดเวลา"}</strong><button type="button" class="pr-main" data-d="next">ข้อต่อไป</button><button type="button" data-d="again">ทำซ้ำ</button><button type="button" data-d="exit">ออก</button></div>
      <h4>แผนของคุณ${hit >= 0 ? ` <small>ตรงกับแผนที่ ${hit + 1} ด้านล่าง</small>` : ""}</h4>${legal ? planHtml(s, own) : `<p>${why}</p>`}
      <h4>วันนั้นคุณเล่น <small>ใช้ ${clock(t.ms)} · ก่อนตานี้: ${esc(changedText(t))}</small></h4><ul>${real.map(l => `<li>${esc(l)}</li>`).join("") || "<li>จบตาโดยไม่ทำอะไร</li>"}</ul>
      <h4>แผนอื่นที่เล่นได้ <small>ตัวเลขมาจากกติกาในเกม ใช้เทียบ ไม่ใช่เฉลย</small></h4><ol>${plans.map(p => `<li>${planHtml(s, p)}</li>`).join("") || "<li>คำนวณไม่ได้</li>"}</ol>`);
  }
  function onHud(e) {
    const b = e.target.closest("button"); if (!b || !run) return;
    if (b.dataset.drop) { run.steps.splice(+b.dataset.drop, 1); return drawRun(); }
    if (b.dataset.tool) { const tool = JSON.parse(b.dataset.tool); if (!["atk", "dash"].includes(tool.do)) return put(tool); run.tool = JSON.stringify(run.tool) === b.dataset.tool ? null : tool; return drawRun(); }
    const act = b.dataset.d;
    if (act === "start") { document.body.classList.remove("drill-hide"); $("#board-wrap")?.scrollIntoView({ block: "start" }); run.t0 = performance.now(); run.timer = setInterval(tick, 200); drawRun(); }
    else if (act === "send") finish(true);
    else if (act === "next") begin("any");
    else if (act === "again") begin(`${run.t.g.id}/${run.t.i}`);
    else if (act === "exit") { const shown = run.shown || !run.first; stop(); run = null; hud()?.remove(); if (shown) B().drill.exit(); open(); }
  }
  function stop() { if (run) clearInterval(run.timer); document.body.classList.remove("drill-on", "drill-hide"); if (run) { run.steps = []; mark(); } }
  document.addEventListener("click", e => {
    if (!run?.t0) return;
    const h = e.target.closest?.("#board [data-q]"); if (!h) return;
    put({ ...(run.tool || { do: "mv" }), q: +h.dataset.q, r: +h.dataset.r });
  }, true);
  // Leaving by the game's own EXIT button ends the drill too.
  new MutationObserver(() => { if (run?.shown && document.body.classList.contains("title-active") && !run.busy) { stop(); run = null; hud()?.remove(); } }).observe(document.body, { attributes: true, attributeFilter: ["class"] });

  const style = document.createElement("style");
  style.textContent = `
    .pr-dialog h3{margin:16px 0 6px;font-size:.95rem}.pr-dialog h3 small{font-weight:400;color:#8fa9bf}
    .pr-go{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:6px 0 10px}.pr-go small,.pr-note{color:#8fa9bf;font-size:.8rem}
    .pr-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}.pr-tile{background:#0a1520;border:1px solid #24506e;border-radius:6px;padding:8px 10px;display:grid}.pr-tile strong{font-size:1.5rem}.pr-tile small{color:#8fa9bf}
    .pr-bars,.pr-games,.pr-slow{list-style:none;margin:0;padding:0;display:grid;gap:6px}.pr-tight{gap:2px}
    .pr-bars li{display:grid;grid-template-columns:minmax(80px,30%) 1fr minmax(96px,auto);gap:8px;align-items:center;font-size:.85rem}.pr-bars li>i{height:12px;display:block}.pr-bars li>i b{display:block;height:100%;background:#3987e5;border-radius:0 4px 4px 0}.pr-bars em,.pr-games em{font-style:normal;text-align:right;font-variant-numeric:tabular-nums}.pr-bars small{color:#8fa9bf}.pr-bars button{padding:2px 8px!important;font-size:.75rem}
    .pr-bars li:hover>i b,.pr-games li:hover b{filter:brightness(1.2)}
    .pr-legend{display:flex;gap:14px;font-size:.8rem;margin:0 0 6px}.pr-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px}.pr-p1{background:#3987e5}.pr-p2{background:#d95926}.pr-legend .pr-lim{width:0;border-left:2px dashed #c8d8e6;border-radius:0}
    .pr-games li{display:grid;grid-template-columns:minmax(120px,30%) 1fr 48px;gap:8px;align-items:center;font-size:.85rem}.pr-games li button{text-align:left;padding:3px 6px!important;border-color:#24506e!important}.pr-games small,.pr-slow small{display:block;color:#8fa9bf;font-size:.75rem}
    .pr-games div{position:relative;height:14px;display:flex;gap:2px}.pr-games div::after{content:"";position:absolute;left:calc(var(--lim)*100%);top:-4px;bottom:-4px;border-left:2px dashed #c8d8e6}.pr-games div b:last-child{border-radius:0 4px 4px 0}
    .pr-slow li{display:flex;justify-content:space-between;align-items:center;gap:8px;border-bottom:1px solid #1b3448;padding:4px 0;font-size:.85rem}.pr-slow button{white-space:nowrap}
    #drill-hud{position:fixed;left:50%;bottom:8px;transform:translateX(-50%);z-index:181;box-sizing:border-box;width:min(760px,98vw);max-height:44dvh;overflow:auto;padding:8px 10px;background:rgba(6,17,29,.97);color:#e6f2ff;border:1px solid #3e9ed2;border-radius:10px;box-shadow:0 8px 28px #000c;font-size:.85rem}
    #drill-hud p{margin:0 0 6px}#drill-hud h4{margin:10px 0 2px;color:#d9b76a;font-size:.9rem}#drill-hud small{color:#8fa9bf;font-weight:400}#drill-hud ul,#drill-hud ol{margin:2px 0;padding-left:1.4em}
    #drill-hud button{font:inherit;font-weight:600;padding:7px 10px;border-radius:8px;border:1px solid #2f5f86;background:#0d1a26;color:#e6f2ff;cursor:pointer}#drill-hud .pr-main{background:#d9b76a;color:#10202e;border-color:#d9b76a}#drill-hud .pr-on{border-color:#ffd76a;color:#ffd76a}
    .pr-row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 6px}.pr-row>strong:not(#drill-left){flex:1}.pr-plan{flex:1;min-width:140px;display:flex;flex-wrap:wrap;gap:4px}#drill-left{font-size:1.9rem;line-height:1;min-width:2ch;font-variant-numeric:tabular-nums}#drill-left.pr-late{color:#ff7a6b}
    body.drill-on #command-dock,body.drill-on #restart-btn{display:none!important}body.drill-on{padding-bottom:44dvh}body.drill-hide #board,body.drill-hide #tactics-panel{filter:blur(14px)}
    #board .hex.drill-move>polygon:first-of-type{stroke:#ffd76a!important;stroke-width:4!important}#board .hex.drill-target>polygon:first-of-type{stroke:#ff7a6b!important;stroke-width:4!important}`;
  document.head.appendChild(style);
  globalThis.GA_PRACTICE = { open, gameSection, begin, _test: { mineOf, turnsOf, pool, draw, dashboardHtml, cmdText, planHtml } };
})();
