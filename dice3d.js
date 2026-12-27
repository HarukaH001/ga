// 3D DICE option: settings (PLAY and the 🎲 button in a game) and the loader. The physics and drawing in assets/dice3d
// (about 2.7 MB) load only when the option is on. With it on, a roll is what the dice show when they come to rest
// (game.js throwDice asks for the faces here); online the thrower's faces are sent to the other screen.
(() => {
  "use strict";
  const KEY = "ga-dice3d-v2";
  const OPTIONS = [
    ["power", "ความแรง · Throw", ["เบา", "กลาง", "แรง"]],
    ["tray", "ถาด · Tray", ["ถาดเรียบมุมพับ", "สักหลาดพับมุม"]],
    ["edge", "ขอบเต๋า · Edges", ["คม", "ปกติ", "มนมาก"]],
    ["gloss", "ผิวเต๋า · Finish", ["ด้าน ฝืด", "ปกติ", "มันเงา ลื่น"]],
  ];
  const set = { on: false, power: 1, tray: 1, edge: 2, gloss: 2 };
  try {
    // v1 had other defaults: keep only whether it was on.
    const saved = JSON.parse(localStorage.getItem(KEY)) || { on: JSON.parse(localStorage.getItem("ga-dice3d-v1"))?.on };
    set.on = saved.on === true;
    for (const [name, , list] of OPTIONS) if (list[saved[name]]) set[name] = Number(saved[name]);
  } catch { /* defaults */ }
  let view = null, loading = null;
  const load = () => loading ||= import("./assets/dice3d/view.js?v=3").then(v => {
    view = v;
    v.canvas.addEventListener("webglcontextlost", () => { view = null; });  // flat dice until the page is reloaded
  });
  if (set.on) load().catch(() => {});
  function save() { try { localStorage.setItem(KEY, JSON.stringify(set)); } catch { /* private mode */ } }

  const dialog = document.createElement("dialog");
  dialog.className = "home-dialog dice3d-dialog"; dialog.dataset.noLocalize = ""; dialog.setAttribute("aria-label", "3D dice");
  document.body.appendChild(dialog);
  let changed = null;
  function render() {
    dialog.innerHTML = `<header><h2>ลูกเต๋า 3D · 3D DICE</h2><button type="button" data-close aria-label="Close">×</button></header>
      <label class="home-check"><input type="checkbox" data-on ${set.on ? "checked" : ""}> ใช้เต๋า 3D ตอนทอย</label>
      ${set.on ? `<div class="dice3d-host"></div><p class="home-msg" aria-live="polite"></p><button type="button" class="primary-btn" data-try>ลองทอย</button>
      ${OPTIONS.map(([name, title, list]) => `<h3>${title}</h3><div class="home-tiles" data-pick="${name}">${list.map((t, i) => `<button type="button" class="home-tile" data-v="${i}" aria-pressed="${set[name] === i}">${t}</button>`).join("")}</div>`).join("")}` : ""}`;
  }
  async function sample() {
    const msg = dialog.querySelector(".home-msg");
    if (!view) msg.textContent = "กำลังโหลดเต๋า 3D…";
    try { await load(); } catch { /* reported below */ }
    const host = dialog.querySelector(".dice3d-host"), now = dialog.querySelector(".home-msg");
    if (!host || !dialog.open) return;
    now.textContent = view ? "" : "เครื่องนี้เปิดเต๋า 3D ไม่ได้ เกมจะใช้เต๋าแบบเดิม";
    if (view) view.play(host, view.roll(5, set));
  }
  dialog.addEventListener("click", e => {
    if (e.target.closest("[data-close]")) return dialog.close();
    if (e.target.closest("[data-try]")) return sample();
    const tile = e.target.closest(".home-tile");
    if (!tile) return;
    set[tile.parentNode.dataset.pick] = Number(tile.dataset.v); save();
    for (const t of tile.parentNode.children) t.setAttribute("aria-pressed", t === tile);
    sample();
  });
  dialog.addEventListener("change", e => { if (e.target.matches("[data-on]")) { turn(e.target.checked); render(); if (set.on) sample(); } });
  dialog.addEventListener("close", () => changed?.());
  function turn(on) { set.on = on; save(); if (on) load().catch(() => {}); }

  let thrown = null;  // the throw whose result the game has taken and is about to show
  const ready = () => set.on && !!view && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  globalThis.GA_DICE3D = {
    ready,
    // Throws n dice and returns the faces they land on (undefined: no 3D here). `faces`: the other player's result, to be shown.
    roll(n, faces) {
      thrown = null;
      if (!ready()) return undefined;
      try { thrown = view.roll(n, set, faces); return thrown.faces; }
      catch (e) { console.warn("3D dice", e); view = null; return undefined; }
    },
    on: () => set.on,
    turn,
    open(done) { changed = done; render(); dialog.showModal(); if (set.on) sample(); },
    // Shows the throw behind `faces` (after a reroll: only the dice thrown again) in the dice overlay; returns its length in ms,
    // or undefined for the flat dice.
    play(overlay, faces) {
      const mine = thrown?.faces.every(f => faces.includes(f)) ? thrown : null; thrown = null;
      overlay.classList.remove("dice-3d");
      if (!set.on || !view || !faces.length) return undefined;
      // Last in the card (CSS moves it up): online play sends a click as child positions, which must not depend on this option.
      let host = overlay.querySelector(".dice3d-host");
      if (!host) { host = document.createElement("div"); host.className = "dice3d-host"; overlay.querySelector(".dice-roll-card").append(host); }
      try { const ms = view.play(host, mine || view.roll(faces.length, set, faces)); overlay.classList.add("dice-3d"); return ms; }
      catch (e) { console.warn("3D dice", e); view = null; host.remove(); return undefined; }
    },
  };
  document.querySelector("#dice-btn")?.addEventListener("click", () => globalThis.GA_DICE3D.open());
})();
