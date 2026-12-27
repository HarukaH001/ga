// Online match (PLAYER vs PLAYER): room code or invite link. Both browsers run the same game from the same
// seed; whoever's decision it is clicks, the click goes to the server, the other browser replays it. The host's
// snapshot at each activation start repairs a browser that drifted and lets either one rejoin.
(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const KEY = "ga-online-v1";
  const G = () => globalThis.GA_ONLINE_GAME;
  if (!/^https?:$/.test(location.protocol)) return;

  let room = null;          // {code, seat}
  let started = false, applying = false;
  let count = 0;            // inputs executed here; input n is the n-th click of the match
  let queue = new Map();    // n -> input still to replay
  let mark = { n: -1, i: 0 };  // the last checkpoint: after how many clicks, and which one of those (the Timeline can move on with no click)
  let hashes = {}, hostSnap = null, resynced = -1, snapSeen = -1, waitSince = 0, pollTimer = 0, sending = Promise.resolve();

  let diceWanted = null;    // a 3D roll waiting for the faces the other browser sends

  async function api(path, body) {
    // Without a time limit one request lost by a network change hangs for good, and the match with it.
    const signal = AbortSignal.timeout?.(15000);
    const r = await fetch(path, body ? { signal, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { signal, cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || "ต่อเซิร์ฟเวอร์ไม่ได้"), { status: r.status });
    return j;
  }
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
  const remember = () => { try { room ? localStorage.setItem(KEY, JSON.stringify(room)) : localStorage.removeItem(KEY); } catch { /* private mode */ } };
  const remembered = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };

  // ---------- teams ----------
  // Whatever the team screen returned (built-in, saved slot, 3/9 from a pool) as data the other browser can rebuild.
  const teamData = t => ({ name: t.name, units: [...t.units], deck: [...t.deck], icon: t.icon || "", ...(t.pool ? { pool: { units: [...t.pool.units], deck: [...t.pool.deck] } } : {}) });
  function mySetup(id) {
    const custom = globalThis.GA_DATA.customTeams?.[id];
    return custom ? { faction: "custom", custom: teamData(custom) } : { faction: id };
  }
  // A side's team as a faction id both browsers agree on. The other player's squad is validated: its name lands in HTML.
  function faction(seat, setup) {
    const D = globalThis.GA_DATA;
    if (!setup.custom) { if (!D.teams[setup.faction]) throw new Error("ไม่รู้จักทีมของอีกฝั่ง"); return setup.faction; }
    const t = setup.custom, bad = globalThis.GA_CUSTOM.validate(t);
    if (bad) throw new Error(bad);
    const id = `online-${seat}`;
    (D.customTeams ||= {})[id] = teamData(t);
    D.teams[id] = { name: t.name, short: t.name, color: "#d9b76a", icon: t.icon || globalThis.GA_CUSTOM.DEFAULT_ICON, phaseTwoTacticDraw: 3 };
    D.tacticDecks[id] = [...t.deck];
    return id;
  }
  const mapName = id => document.querySelector(`#scenario-select [data-scenario="${CSS.escape(id || "")}"] strong`)?.textContent || "";

  // ---------- lobby (PLAY settings come from home-menu.js; team and map screens from game.js) ----------
  const dialog = document.createElement("dialog");
  dialog.className = "cc-dialog online-dialog";
  dialog.dataset.noLocalize = "";
  document.body.appendChild(dialog);
  const msg = text => { const m = dialog.querySelector(".online-msg"); if (m) m.textContent = text || ""; else if (text) notice(text); };
  function notice(title, extra = "") {
    dialog.innerHTML = `<h2></h2>${extra}<p class="online-msg" aria-live="polite"></p><button type="button" class="action-btn" id="online-close">ปิด</button>`;
    dialog.querySelector("h2").textContent = title;
    dialog.querySelector("#online-close").onclick = () => dialog.close();
    if (!dialog.open) dialog.showModal();
  }
  const attempt = async fn => { try { await fn(); } catch (e) { notice(e.message); } };

  function planned(scenario) {  // the team screen's "which map" line
    const banner = $("#planned-map");
    if (banner) { banner.hidden = !scenario; banner.textContent = scenario ? `ด่าน: ${mapName(scenario)}` : ""; }
  }
  async function open({ code, mode, timing, map, slot, pool, physical }) {
    stop(false);
    if (!code) {  // host
      const cc = mode === "cc", before = timing === "before";
      planned(before ? map : "");
      const team = cc ? null : await G().pickTeam();
      if (!cc && !team) return;
      // Blind timings leave the scenario open: the host picks it once the friend is in.
      const made = await api("/api/room/create", { scenario: before ? map : "", setup: { mode, timing, ...(physical ? { dice: "physical" } : {}), ...(cc ? { pool: teamData(pool), slot } : mySetup(team)) } });
      return enter(made.code, "fed");
    }
    const info = await api(`/api/room/info?code=${code}`);
    if (info.seat) return enter(code, info.seat);  // this player already sits here (left, or another device): straight back in
    if (info.full) throw new Error("ห้องเต็มแล้ว");
    let setup;
    if (info.mode === "cc") {
      if (!pool) throw new Error("ห้องนี้เป็น Challenger Cup: สร้างทีม 4/12 ใน TEAM ก่อน");
      setup = { pool: teamData(pool), slot };
    } else {
      planned(info.scenario);
      const team = await G().pickTeam(info.faction);
      if (!team) return;
      setup = mySetup(team);
    }
    await api("/api/room/join", { code, setup });
    return enter(code, "zeon");
  }

  async function inviteLink() {
    const me = await api("/api/me");
    // The owner's link also lets in a friend who has no account yet (a one-use invite, 7 days).
    if (me.role === "owner") return (await api("/api/access/invite", {})).url + "?room=" + room.code;
    return location.origin + "/?room=" + room.code;
  }
  function waiting() {
    notice("รอเพื่อนเข้าห้อง", '<p class="online-code"></p><button type="button" class="primary-btn" id="online-copy">คัดลอกลิงก์เชิญ</button>');
    dialog.querySelector(".online-code").textContent = room.code;
    dialog.querySelector("#online-copy").onclick = async () => {
      try {
        const url = await inviteLink();
        if (navigator.share) await navigator.share({ url }).catch(() => {});
        else await navigator.clipboard?.writeText(url).catch(() => {});
        msg(url);
      } catch (e) { msg(e.message); }
    };
  }
  // Closing the lobby leaves the room; screens that replace it (team, map, 3/9) close it with `quiet`.
  let quiet = false;
  dialog.addEventListener("close", () => { if (quiet) { quiet = false; return; } if (room && !started) stop(true); });
  const hide = () => { if (dialog.open) { quiet = true; dialog.close(); } };

  async function enter(code, seat) {
    stop(false);
    room = { code, seat };
    await poll();
  }

  // Both are in: finish whatever is still open (secret 3/9, late scenario), then start.
  let preparing = false, shown = "";
  async function prepare(state) {
    if (preparing) return;
    if (!state.zeon) { if (shown !== "wait") { shown = "wait"; waiting(); } return; }
    const { mode, timing } = state.fed, mine = state[room.seat], cur = room;
    const send = extra => api("/api/room/setup", { code: cur.code, seat: cur.seat, ...extra });
    const needMap = !state.scenario, needPick = mode === "cc" && !mine.custom;
    const picksDone = mode !== "cc" || (state.fed.custom && state.zeon.custom);
    preparing = true;
    try {
      if (needMap && (timing === "pool" || picksDone)) {
        if (cur.seat !== "fed") { if (shown !== "map") { shown = "map"; notice("รอเจ้าของห้องเลือกด่าน…"); } return; }
        hide();
        const scenario = await G().pickScenario();
        if (cur !== room) return;
        if (!scenario) return stop(true);
        await send({ scenario, setup: mine });
      } else if (needPick) {
        hide();
        const other = state[cur.seat === "fed" ? "zeon" : "fed"].pool;
        const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
        const bad = globalThis.GA_CUSTOM.validate(other);
        if (bad) throw new Error(bad);
        const pick = await globalThis.GA_CUSTOM_UI.pick(mine.pool, { key: `cc-${mine.slot}`, map: mapName(state.scenario), intro: `<small>${esc(mapName(state.scenario) || "ด่าน: เลือกหลังล็อกทีม")} · ทีมอีกฝั่ง: ${esc(other.units.map(id => globalThis.GA_CUSTOM.U.get(id)?.name || id).join(", "))}</small>` });
        if (cur !== room) return;
        if (!pick) return stop(true);
        await send({ setup: { ...mine, faction: "custom", custom: teamData({ ...mine.pool, ...pick, pool: mine.pool }) } });
      } else if (!picksDone) {
        if (shown !== "pick") { shown = "pick"; notice("รออีกฝั่งจัดทีม 3/9…"); }
      } else begin(state);
    } finally { preparing = false; }
  }

  // ---------- match ----------
  function stop(forget) {
    clearTimeout(pollTimer);
    room = null; started = false; diceWanted = null; preparing = false; shown = ""; count = 0; queue = new Map(); hashes = {}; mark = { n: -1, i: 0 }; hostSnap = null; resynced = -1; snapSeen = -1;
    delete document.body.dataset.onlineSeat;
    bar.hidden = true;
    if (forget) remember();
  }
  const bar = document.createElement("div");
  bar.id = "online-bar"; bar.hidden = true; bar.dataset.noLocalize = "";
  document.body.appendChild(bar);

  function begin(state) {
    const factions = { fed: faction("fed", state.fed), zeon: faction("zeon", state.zeon) };
    const snap = state.snap;
    if (snap) { count = snap.n; snapSeen = snap.n; hostSnap = snap; resynced = snap.hash; queue = new Map(); rewind(snap); }
    started = true;
    remember();
    hide();
    document.body.dataset.onlineSeat = room.seat;
    G().start({ seat: room.seat, seed: state.seed, startedAt: state.created * 1000, factions, scenario: state.scenario, clock: state.fed.mode === "cc", physical: state.fed.dice === "physical", restore: snap ? { body: snap.body, rng: snap.rng } : null });
  }

  async function poll() {
    clearTimeout(pollTimer);
    const mine = room;
    if (!mine) return;
    try {
      const state = await api(`/api/room?code=${mine.code}&seat=${mine.seat}&after=${count}&snap=${snapSeen}`);
      if (mine !== room) return;
      if (!started) {
        prepare(state).then(() => { if (started && state.snap) poll(); }).catch(e => { if (mine === room) notice(e.message); });  // then the clicks after the snapshot
      } else if (state.snap) { hostSnap = state.snap; snapSeen = state.snap.n; compare(); }
      if (started) {
        for (const i of state.inputs) if (i.n > count) queue.set(i.n, JSON.parse(i.d));
        status(state.peerAge > 12);
      }
    } catch (e) {
      if (mine !== room) return;
      if (e.status === 404) { stop(true); return msg(e.message); }
      if (started) { bar.hidden = false; bar.className = "wait"; bar.textContent = `ห้อง ${mine.code} · การเชื่อมต่อหลุด กำลังต่อใหม่…`; }
      else msg(e.message);
    }
    pollTimer = setTimeout(poll, document.hidden ? 3000 : 800);
  }

  let idleAt = -1, idleSince = 0;
  function status(peerGone) {
    bar.hidden = !G().ready();
    if (bar.hidden) return;
    const mine = G().owner() === room.seat, now = Date.now();
    if (mine || idleAt !== count) { idleAt = count; idleSince = now; }
    // A friend thinking for a while looks like a frozen screen, so say whose move it is and for how long.
    const s = Math.floor((now - idleSince) / 1000), other = room.seat === "fed" ? "PLAYER 2" : "PLAYER 1";
    const turn = mine ? "ตาคุณ" : `รอ ${other} เล่น…${s >= 5 ? ` ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : ""}`;
    bar.className = mine ? "" : "wait";
    bar.textContent = `ห้อง ${room.code} · คุณคือ ${room.seat === "fed" ? "PLAYER 1" : "PLAYER 2"} · ${turn}${peerGone ? " · เพื่อนหลุดการเชื่อมต่อ" : ""}`;
  }

  // Which checkpoint after click n: "i-position:rng". Restoring a snapshot runs its checkpoint again, under the same i.
  const rewind = snap => { mark = { n: snap.n, i: parseInt(snap.hash, 10) - 1 }; };

  // The guest follows the host whenever their positions at the same checkpoint differ.
  function compare() {
    if (!hostSnap || room?.seat !== "zeon" || hostSnap.hash === resynced) return;
    const here = hashes[hostSnap.n]?.[parseInt(hostSnap.hash, 10)];
    if (!here || here === hostSnap.hash) return;
    resynced = hostSnap.hash; diceWanted = null; count = hostSnap.n; hashes = {}; queue = new Map(); rewind(hostSnap);
    G().resync(hostSnap.body, hostSnap.rng);
  }

  globalThis.GA_ONLINE = {
    checkpoint(position, body, rng) {
      if (!room) return;
      mark = { n: count, i: mark.n === count ? mark.i + 1 : 0 };
      const h = `${mark.i}-${hash(position)}:${rng}`;
      (hashes[count] ||= [])[mark.i] = h;
      if (room.seat === "fed") {
        const snap = { code: room.code, seat: "fed", n: count, hash: h, rng, body };
        sending = sending.then(() => api("/api/room/snap", snap)).catch(() => { /* the next activation sends another */ });
      } else queueMicrotask(compare);  // never restore from inside the activation start that called us
    },
    // A 3D roll of `team`: run(faces, thrown here). It is an input of its own, right after the click that led to it. The thrower
    // throws unless the faces are already known (a rejoin); run(null) = the room's seed rolls, when that input is something else.
    dice(team, n, roll, run) {
      diceWanted = () => {
        const next = queue.get(count + 1);
        if (!next) return;
        diceWanted = null;
        const ok = Array.isArray(next.dice) && next.dice.length === n && next.dice.every(f => Number.isInteger(f) && f >= 1 && f <= 10);
        if (ok) queue.delete(++count);
        run(ok ? next.dice : null, false);
      };
      diceWanted();
      if (!diceWanted || team !== room.seat) return;
      diceWanted = null;
      const faces = roll();
      send(++count, { dice: faces });
      run(faces, true);
    },
    left() { if (started) stop(G().over()); },
    // For tests/e2e/online-replay.spec.mjs: how many clicks this browser has sent or replayed.
    applied: () => (started && !queue.size ? count : -1),
  };

  function send(n, input) {
    const body = { code: room.code, seat: room.seat, n, data: JSON.stringify(input) };
    const mine = room;
    sending = sending.then(async () => {
      while (mine === room) {
        try { await api("/api/room/input", body); return; }
        catch (e) {
          if (e.status === 409) { const r = { ...mine }; stop(false); location.replace(`/?rejoin=${r.code}`); return; }
          if (e.status && e.status < 500) return msg(e.message);
          await new Promise(done => setTimeout(done, 1500));  // offline: keep the order, try again
        }
      }
    });
  }

  // ---------- clicks: record mine, replay theirs ----------
  const LOCAL = "#sound-btn,#dice-btn,#exit-btn,#log-toggle,#peek-toggle,#peek-view,#zone-piles";
  const DATA = el => [...el.attributes].filter(a => a.name.startsWith("data-")).map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join("");
  function locate(target) {
    const el = target.closest("button,a,input,summary,label,[role=button],[data-deck-item],[data-timeline-unit-id]") || target;
    const anchor = el.closest("[id]");
    if (!anchor) return null;
    if (el === anchor) return { a: anchor.id };
    const data = DATA(el);
    if (data) { const s = el.tagName.toLowerCase() + data; return { a: anchor.id, s, i: [...anchor.querySelectorAll(s)].indexOf(el) }; }
    const path = [];
    for (let n = el; n !== anchor; n = n.parentElement) path.unshift([...n.parentElement.children].indexOf(n));
    return { a: anchor.id, p: path };
  }
  function find(at) {
    let el = document.getElementById(at.a);
    if (el && at.s) el = el.querySelectorAll(at.s)[at.i];
    for (const i of at.p || []) el = el?.children[i];
    const overlay = el?.closest(".overlay");
    return el && !el.disabled && (!overlay || overlay.classList.contains("show")) ? el : null;
  }

  function peekCard(id) {
    const src = G().cardImage(id);
    if (!src) return;
    const d = document.createElement("dialog");
    d.className = "cc-dialog online-card";
    const img = document.createElement("img"); img.src = src; img.alt = "";
    d.append(img);
    d.onclick = () => d.close();
    d.onclose = () => d.remove();
    document.body.appendChild(d); d.showModal();
  }

  document.addEventListener("click", event => {
    if (!started || applying) return;
    const target = event.target;
    if (!target.closest?.(".game-shell,#game-modal,#dice-roll-overlay") || target.closest(LOCAL)) return;
    if (target.closest("#game-modal[data-local]") || document.body.classList.contains("peek-board")) return;
    const block = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    const card = target.closest("#tactic-hand [data-card]")?.dataset.card;
    if (G().owner() !== room.seat) { block(); if (card) peekCard(card); return; }
    if (G().busy() || queue.size) return block();  // mid-animation or still catching up: the other browser couldn't repeat it
    const hex = target.closest("#board [data-q]");
    const input = card ? { card } : hex ? { hex: [Number(hex.dataset.q), Number(hex.dataset.r)] } : locate(target);
    if (!input) return;
    if (globalThis.GA_DICE3D?.ready()) input.t = 1;
    G().dice3d(!!input.t);
    send(++count, input);
  }, true);
  window.addEventListener("keydown", e => { if (started && e.key === "Escape") e.stopImmediatePropagation(); }, true);

  setInterval(() => {
    if (diceWanted) return diceWanted();
    const next = started && queue.get(count + 1);
    if (!next || !G().ready() || G().busy() || $("#game-modal.show[data-local]")) { waitSince = 0; return; }
    let el = next.a ? find(next) : null;
    if (!el && (next.a === "command-menu" || next.a === "unit-status")) { G().showMenu(next.s); el = find(next); }
    if ((next.a || next.dice) && !el) {
      waitSince ||= Date.now();
      if (Date.now() - waitSince < 10000) return;
      console.warn("online: skipped input", count + 1, next);  // the host's next snapshot repairs it
    }
    waitSince = 0;
    queue.delete(++count);
    applying = true;
    try {
      if (!next.dice) G().dice3d(!!next.t);
      if (next.card) G().card(next.card);
      else if (next.hex) G().hex(next.hex[0], next.hex[1]);
      else el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    } finally { applying = false; }
  }, 150);

  Object.assign(globalThis.GA_ONLINE, {
    open: settings => attempt(() => open(settings)),
    last: () => remembered()?.code || "",
    rejoin: () => { const last = remembered(); if (last) attempt(() => enter(last.code, last.seat)); },
  });
  const params = new URLSearchParams(location.search);
  const invited = params.get("room"), again = params.get("rejoin");
  if (invited || again) {
    history.replaceState(null, "", location.pathname);
    if (again && remembered()?.code === again) globalThis.GA_ONLINE.rejoin();
    else if (/^\d{4}$/.test(invited || "")) globalThis.GA_HOME_ONLINE?.(invited);
  }
})();
