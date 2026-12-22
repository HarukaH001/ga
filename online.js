// Online match (PLAYER vs PLAYER): room code or invite link. Both browsers run the same game from the same
// seed; whoever's decision it is clicks, the click goes to the server, the other browser replays it. The host's
// snapshot at each activation start repairs a browser that drifted and lets either one rejoin.
(() => {
  "use strict";
  const $ = s => document.querySelector(s);
  const KEY = "ga-online-v1";
  const G = () => globalThis.GA_ONLINE_GAME;
  if (!$("#title-menu") || !/^https?:$/.test(location.protocol)) return;

  let room = null;          // {code, seat}
  let started = false, applying = false;
  let count = 0;            // inputs executed here; input n is the n-th click of the match
  let queue = new Map();    // n -> input still to replay
  let hashes = {}, hostSnap = null, resynced = -1, snapSeen = -1, waitSince = 0, pollTimer = 0, sending = Promise.resolve();

  async function api(path, body) {
    const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || "ต่อเซิร์ฟเวอร์ไม่ได้"), { status: r.status });
    return j;
  }
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
  const remember = () => { try { room ? localStorage.setItem(KEY, JSON.stringify(room)) : localStorage.removeItem(KEY); } catch { /* private mode */ } };
  const remembered = () => { try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; } };

  // ---------- teams ----------
  function teamChoices() {
    const builtIn = [...document.querySelectorAll("#faction-select [data-faction]")].map(b => [b.dataset.faction, b.querySelector("strong")?.textContent || b.dataset.faction]);
    const mine = (globalThis.GA_CUSTOM_UI?.slots() || []).map((t, i) => [t, i])
      .filter(([t]) => t && !globalThis.GA_CUSTOM.validate(t) && t.units.length === 3).map(([t, i]) => [`slot:${i}`, t.name]);
    return [...mine, ...builtIn];
  }
  function mySetup(value) {
    const slot = value.startsWith("slot:") && globalThis.GA_CUSTOM_UI.slots()[Number(value.slice(5))];
    return slot ? { faction: "custom", custom: { name: slot.name, units: slot.units, deck: slot.deck, icon: slot.icon || "" } } : { faction: value };
  }
  // A side's team as a faction id both browsers agree on. The other player's squad is validated: its name lands in HTML.
  function faction(seat, setup) {
    const D = globalThis.GA_DATA;
    if (!setup.custom) { if (!D.teams[setup.faction]) throw new Error("ไม่รู้จักทีมของอีกฝั่ง"); return setup.faction; }
    const t = setup.custom, bad = globalThis.GA_CUSTOM.validate(t);
    if (bad) throw new Error(bad);
    const id = `online-${seat}`;
    (D.customTeams ||= {})[id] = { name: t.name, units: [...t.units], deck: [...t.deck], icon: t.icon || "" };
    D.teams[id] = { name: t.name, short: t.name, color: "#d9b76a", icon: t.icon || globalThis.GA_CUSTOM.DEFAULT_ICON, phaseTwoTacticDraw: 3 };
    D.tacticDecks[id] = [...t.deck];
    return id;
  }

  // ---------- lobby ----------
  const dialog = document.createElement("dialog");
  dialog.className = "cc-dialog online-dialog";
  dialog.dataset.noLocalize = "";
  document.body.appendChild(dialog);
  const openBtn = document.createElement("button");
  openBtn.type = "button"; openBtn.id = "title-online"; openBtn.className = "action-btn";
  openBtn.textContent = "⚔ ONLINE · เล่นกับเพื่อน";
  $("#title-play").after(openBtn);

  const msg = text => { const m = dialog.querySelector(".online-msg"); if (m) m.textContent = text || ""; };
  const option = ([v, label]) => { const o = document.createElement("option"); o.value = v; o.textContent = label; return o; };

  function lobby(code = "") {
    const scenarios = [...document.querySelectorAll("#scenario-select [data-scenario]")].map(b => [b.dataset.scenario, b.querySelector("strong")?.textContent || b.dataset.scenario]);
    const last = remembered();
    dialog.innerHTML = `<h2>ONLINE · เล่นกับเพื่อน</h2>
      <label>ทีมของคุณ <select id="online-team"></select></label>
      <label>ด่าน (คนสร้างห้องเลือก) <select id="online-map"></select></label>
      <button type="button" class="primary-btn" id="online-create">สร้างห้อง</button>
      <label>หรือใส่รหัสห้อง 4 ตัว <input id="online-code" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="0000"></label>
      <button type="button" class="primary-btn" id="online-join">เข้าห้อง</button>
      ${last ? '<button type="button" class="action-btn" id="online-rejoin"></button>' : ""}
      <p class="online-msg" aria-live="polite"></p><button type="button" class="action-btn" id="online-close">ปิด</button>`;
    dialog.querySelector("#online-team").append(...teamChoices().map(option));
    dialog.querySelector("#online-map").append(...scenarios.map(option));
    dialog.querySelector("#online-code").value = code;
    if (last) {
      const b = dialog.querySelector("#online-rejoin");
      b.textContent = `กลับเข้าห้อง ${last.code}`;
      b.onclick = () => enter(last.code, last.seat);
    }
    const team = () => mySetup(dialog.querySelector("#online-team").value);
    dialog.querySelector("#online-close").onclick = () => dialog.close();
    dialog.querySelector("#online-create").onclick = () => attempt(async () => {
      const made = await api("/api/room/create", { scenario: dialog.querySelector("#online-map").value, setup: team() });
      await enter(made.code, "fed");
    });
    dialog.querySelector("#online-join").onclick = () => attempt(async () => {
      const c = dialog.querySelector("#online-code").value.trim();
      if (!/^\d{4}$/.test(c)) return msg("รหัสห้องคือเลข 4 ตัว");
      await api("/api/room/join", { code: c, setup: team() });
      await enter(c, "zeon");
    });
    if (!dialog.open) dialog.showModal();
  }
  const attempt = async fn => { try { msg("…"); await fn(); } catch (e) { msg(e.message); } };

  async function inviteLink() {
    const me = await api("/api/me");
    // The owner's link also lets in a friend who has no account yet (a one-use invite, 7 days).
    if (me.role === "owner") return (await api("/api/access/invite", {})).url + "?room=" + room.code;
    return location.origin + "/?room=" + room.code;
  }
  function waiting() {
    dialog.innerHTML = `<h2>รอเพื่อนเข้าห้อง</h2><p class="online-code"></p>
      <button type="button" class="primary-btn" id="online-copy">คัดลอกลิงก์เชิญ</button>
      <p class="online-msg" aria-live="polite"></p><button type="button" class="action-btn" id="online-close">ยกเลิก</button>`;
    dialog.querySelector(".online-code").textContent = room.code;
    dialog.querySelector("#online-copy").onclick = () => attempt(async () => {
      const url = await inviteLink();
      if (navigator.share) { await navigator.share({ url }).catch(() => {}); msg(url); }
      else { await navigator.clipboard?.writeText(url).catch(() => {}); msg("คัดลอกแล้ว: " + url); }
    });
    dialog.querySelector("#online-close").onclick = () => dialog.close();
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener("close", () => { if (room && !started) stop(true); });

  async function enter(code, seat) {
    stop(false);
    room = { code, seat };
    await poll();
    if (room && !started) waiting();
  }

  // ---------- match ----------
  function stop(forget) {
    clearTimeout(pollTimer);
    room = null; started = false; count = 0; queue = new Map(); hashes = {}; hostSnap = null; resynced = -1; snapSeen = -1;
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
    if (snap) { count = snap.n; snapSeen = snap.n; hostSnap = snap; resynced = snap.n; queue = new Map(); }
    started = true;
    remember();
    if (dialog.open) dialog.close();
    document.body.dataset.onlineSeat = room.seat;
    G().start({ seat: room.seat, seed: state.seed, startedAt: state.created * 1000, factions, scenario: state.scenario, restore: snap ? { body: snap.body, rng: snap.rng } : null });
  }

  async function poll() {
    clearTimeout(pollTimer);
    const mine = room;
    if (!mine) return;
    try {
      const state = await api(`/api/room?code=${mine.code}&seat=${mine.seat}&after=${count}&snap=${snapSeen}`);
      if (mine !== room) return;
      if (!started && state.zeon) {
        begin(state);
        if (state.snap) { pollTimer = setTimeout(poll, 100); return; }  // fetch the clicks after the snapshot
      } else if (state.snap) { hostSnap = state.snap; snapSeen = state.snap.n; compare(); }
      if (started) {
        for (const i of state.inputs) if (i.n > count) queue.set(i.n, JSON.parse(i.d));
        status(state.peerAge > 12);
      }
    } catch (e) {
      if (mine !== room) return;
      if (e.status === 404) { stop(true); return msg(e.message); }
      msg(e.message);
    }
    pollTimer = setTimeout(poll, document.hidden ? 3000 : 800);
  }

  function status(peerGone) {
    bar.hidden = !G().ready();
    const turn = G().owner() === room.seat ? "ตาคุณ" : "รอเพื่อน…";
    bar.textContent = `ห้อง ${room.code} · คุณคือ ${room.seat === "fed" ? "PLAYER 1" : "PLAYER 2"} · ${turn}${peerGone ? " · เพื่อนหลุดการเชื่อมต่อ" : ""}`;
  }

  // The guest follows the host whenever their positions at the same click differ.
  function compare() {
    if (!hostSnap || room?.seat !== "zeon" || hostSnap.n === resynced) return;
    const here = hashes[hostSnap.n];
    if (!here || here === hostSnap.hash) return;
    resynced = count = hostSnap.n; hashes = {}; queue = new Map();
    G().resync(hostSnap.body, hostSnap.rng);
  }

  globalThis.GA_ONLINE = {
    checkpoint(position, body, rng) {
      if (!room) return;
      const h = `${hash(position)}:${rng}`;
      hashes[count] = h;
      if (room.seat === "fed") {
        const snap = { code: room.code, seat: "fed", n: count, hash: h, rng, body };
        sending = sending.then(() => api("/api/room/snap", snap)).catch(() => { /* the next activation sends another */ });
      } else compare();
    },
    left() { if (started) stop(true); },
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
  const LOCAL = "#sound-btn,#exit-btn,#log-toggle,#peek-toggle,#peek-view";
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
    if (input) send(++count, input);
  }, true);
  window.addEventListener("keydown", e => { if (started && e.key === "Escape") e.stopImmediatePropagation(); }, true);

  setInterval(() => {
    const next = started && queue.get(count + 1);
    if (!next || !G().ready() || G().busy() || $("#game-modal.show[data-local]")) { waitSince = 0; return; }
    const el = next.a ? find(next) : null;
    if (next.a && !el) {
      waitSince ||= Date.now();
      if (Date.now() - waitSince < 10000) return;
      console.warn("online: skipped input", count + 1, next);  // the host's next snapshot repairs it
    }
    waitSince = 0;
    queue.delete(++count);
    applying = true;
    try {
      if (next.card) G().card(next.card);
      else if (next.hex) G().hex(next.hex[0], next.hex[1]);
      else el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    } finally { applying = false; }
  }, 150);

  openBtn.onclick = () => lobby();
  const params = new URLSearchParams(location.search);
  const invited = params.get("room"), again = params.get("rejoin");
  if (invited || again) {
    history.replaceState(null, "", location.pathname);
    const last = remembered();
    if (again && last?.code === again) { lobby(); attempt(() => enter(last.code, last.seat)); }
    else lobby(/^\d{4}$/.test(invited || "") ? invited : "");
  }
})();
