// Two recorded online matches, played again on two screens. The clicks are made as real DOM clicks on the
// screen whose turn it is (so they go through the same record/send path as a player's finger), the other
// screen replays them, and after every click both screens must show the same game and the same popup.
// Run it before merging any change to game.js or online.js (about 20 minutes, so it is off unless asked for):
//   ONLINE_REPLAY=1 npx playwright test online-replay --project=desktop
//   ONLINE_DICE=physical: the same clicks in a real-dice room, every roll typed in with made-up counts. The game drifts
//   away from the recording, so many clicks no longer fit; both screens must still agree after each one.
//   ONLINE_3D=1 (or fed / zeon: only that side): 3D dice, a different tray and strength on each screen, at full animation length.
//   Their throws are the result, so the game drifts away from the recording like with real dice (use ONLINE_LIMIT=75).
// ONLINE_GAMES=4025 one game · ONLINE_LIMIT=60 first 60 clicks · ONLINE_CHAOS=0 no reloads.
import { test, expect, devices } from "@playwright/test";
import { readFileSync } from "node:fs";
import { ownerSession } from "./helpers.mjs";

const GAMES = (process.env.ONLINE_GAMES || "4025,7887").split(",");
const CHAOS = Number(process.env.ONLINE_CHAOS ?? 40);   // reload one screen every N clicks (0 = never)
const PHYSICAL = process.env.ONLINE_DICE === "physical";
const DICE3D = { 1: ["fed", "zeon"], fed: ["fed"], zeon: ["zeon"] }[process.env.ONLINE_3D];
const LIMIT = Number(process.env.ONLINE_LIMIT || 1e9);
const load = code => JSON.parse(readFileSync(new URL(`../online-games/${code}.json`, import.meta.url)));

// The room server (rooms.go), in memory.
function fakeRoom(game) {
  const room = { inputs: [], snap: null };
  room.serve = async route => {
    const url = new URL(route.request().url()), q = url.searchParams;
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
    const json = (value, status = 200) => route.fulfill({ status, json: value });
    if (url.pathname === "/api/room/snap") { room.snap = { n: body.n, hash: body.hash, rng: body.rng, body: body.body }; return json({ ok: true }); }
    if (url.pathname === "/api/room/input") {
      // The first 3D throw is lost with the thrower's page: after the reload it must be thrown again, and the other screen waits.
      if (room.lost && JSON.parse(body.data).dice) { const reload = room.lost; room.lost = null; await route.abort(); reload(body.seat); return; }
      if (body.n !== room.inputs.length + 1) return json({ error: "out of sync" }, 409);
      room.inputs.push(body.data); return json({ ok: true });
    }
    const after = Number(q.get("after")), have = Number(q.get("snap"));
    return json({ seed: game.seed, created: game.created, scenario: game.scenario, fed: game.fed_setup, zeon: game.zeon_setup, peerAge: 0,
      inputs: room.inputs.map((d, i) => ({ n: i + 1, d })).slice(after), ...(room.snap && room.snap.n > have ? { snap: room.snap } : {}) });
  };
  return room;
}

// What both screens must agree on: the game itself and the popup that is up.
const look = page => page.evaluate(() => {
  const state = GA_BRIDGE.state(), modal = document.querySelector("#game-modal.show:not([data-local])");
  return {
    state: JSON.stringify(state, (k, v) => ["clock", "log", "history"].includes(k) ? undefined : v instanceof Set ? [...v].sort() : v),
    popup: modal ? modal.textContent.replace(/\s+/g, " ").trim() : "",
    dice: !!document.querySelector("#dice-roll-overlay.show"),
    faces: document.querySelector("#dice-tray").textContent,
    turn: GA_ONLINE_GAME.owner(),
  };
});
const idle = (page, n) => page.evaluate(n => GA_ONLINE_GAME.ready() && GA_ONLINE.applied() === n && !GA_ONLINE_GAME.busy(), n).catch(() => false);

// The click a player would make for a recorded input; false when that screen has nothing to click.
const click = (page, input) => page.evaluate(at => {
  let el;
  if (at.card) el = document.querySelector(`#tactic-hand [data-card="${CSS.escape(at.card)}"]`);
  else if (at.hex) el = document.querySelector(`#board [data-q="${at.hex[0]}"][data-r="${at.hex[1]}"]`);
  else {
    el = document.getElementById(at.a);
    if (el && at.s) el = el.querySelectorAll(at.s)[at.i];
    for (const i of at.p || []) el = el?.children[i];
    const overlay = el?.closest(".overlay");
    if (!el || el.disabled || (overlay && !overlay.classList.contains("show"))) return false;
  }
  if (!el) return false;
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  return true;
}, input);

test.skip(!process.env.ONLINE_REPLAY, "long: set ONLINE_REPLAY=1");

for (const code of GAMES) {
  test(`online match ${code}: both screens stay the same`, async ({ browser, baseURL }, info) => {
    test.setTimeout(30 * 60_000);
    const game = load(code);
    if (PHYSICAL) game.fed_setup.dice = "physical";
    const room = fakeRoom(game), errors = [], pages = {};
    for (const seat of ["fed", "zeon"]) {
      const context = await browser.newContext({ ...devices["Pixel 7"], baseURL, reducedMotion: DICE3D ? "no-preference" : "reduce" });
      const page = await context.newPage();
      await page.route("**/api/room**", room.serve);
      page.on("pageerror", e => errors.push(`${seat}: ${e.message}`));
      page.on("console", m => { if (/skipped input/.test(m.text())) errors.push(`${seat}: ${m.text()}`); });
      await ownerSession(page);
      await page.addInitScript(([code, seat]) => localStorage.setItem("ga-online-v1", JSON.stringify({ code, seat })), [code, seat]);
      if (DICE3D?.includes(seat)) await page.addInitScript(set => localStorage.setItem("ga-dice3d-v2", JSON.stringify(set)), { on: true, power: seat === "fed" ? 2 : 0, tray: seat === "fed" ? 0 : 1 });
      await page.goto(`/?rejoin=${code}`);
      pages[seat] = page;
    }
    if (DICE3D) room.lost = seat => { console.log(`${code}: ${seat} reloads in the middle of a throw`); pages[seat].goto(`/?rejoin=${code}`).catch(() => {}); };
    const both = async () => {
      const [a, b] = await Promise.all([look(pages.fed), look(pages.zeon)]);
      if (!/^\d/.test(a.faces) || !/^\d/.test(b.faces)) a.faces = b.faces = "";  // a reloaded screen has no last roll to show
      return [a, b];
    };
    // A 3D roll is one more input, sent some time after the click that led to it: count afresh each time.
    const settle = () => expect.poll(async () => { const n = room.inputs.length; return await idle(pages.fed, n) && await idle(pages.zeon, n) && n === room.inputs.length; }, { timeout: 20_000, intervals: [100] }).toBe(true);
    await settle();

    let used = 0, rolls = 0;
    const tap = async (actor, selector) => {
      const sent = room.inputs.length;
      await actor.evaluate(s => document.querySelector(`#game-modal.show ${s}`)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })), selector);
      await expect.poll(() => room.inputs.length, { timeout: 3000 }).toBeGreaterThan(sent);
    };
    const pick = (k, r) => `[data-die-kind="${k}"]:not(:disabled):nth-child(${2 + r % 2})`;
    // Real dice: the attacker types a result for each roll on the way, and the roll must come out exactly like that.
    const typeDice = async () => {
      for (let guard = 0; guard < 10; guard++) {
        await settle();
        const actor = pages[(await look(pages.fed)).turn], at = await actor.evaluate(() => { const m = document.querySelector("#game-modal.show .dice-entry"); return m && { text: m.textContent, kinds: m.querySelectorAll(".dice-entry-row").length }; });
        if (!at) return;
        if (!rolls) await info.attach("dice-entry", { body: await actor.screenshot(), contentType: "image/png" });
        rolls++;
        for (let k = 0; k < at.kinds; k++) if ((rolls + k) % 2) if (await actor.evaluate(s => !!document.querySelector(s), pick(k, rolls))) await tap(actor, pick(k, rolls));
        const want = await actor.evaluate(() => [...document.querySelectorAll('.dice-entry [aria-pressed="true"]')].reduce((a, b) => a + Number(b.textContent), 0));
        await tap(actor, "[data-die-confirm]");
        console.log(`${code} roll ${rolls}: ${at.text.slice(0, 160)} -> ${want}: ${await actor.evaluate(() => GA_BRIDGE.state().log.slice(0, 3).join(" | "))}`);
      }
    };
    // Every roll of the match: a 3D picture on both screens, and the same faces under it.
    const seen = { fed: 0, zeon: 0 }, shots = {};
    const watch = DICE3D && setInterval(() => { for (const [seat, page] of Object.entries(pages)) page.evaluate(() => { const o = document.querySelector("#dice-roll-overlay.show"); const host = o?.querySelector(".dice3d-host"); return o?.querySelector(".rolling-d10.revealed") ? { three: o.classList.contains("dice-3d"), last: !host || host === host.parentNode.lastElementChild } : null; }).then(async r => { if (!r) return; seen[seat]++; if (r.three !== DICE3D.includes(seat)) errors.push(`${seat}: wrong kind of dice`); if (!r.last) errors.push(`${seat}: the 3D view shifts the buttons, so clicks miss on a screen without it`); if ((shots[seat] ||= 0) < 3) await info.attach(`${seat}-${++shots[seat]}`, { body: await page.screenshot(), contentType: "image/png" }); }).catch(() => {}); }, 400);
    const unplayable = [];
    for (const [index, raw] of game.inputs.slice(0, LIMIT).entries()) {
      const input = JSON.parse(raw);
      // A recording made by older code can hold a click this code no longer offers: count it, don't fail on it.
      let played = false, actor;
      if (PHYSICAL) { if (input.a === "dice-roll-overlay") continue; await typeDice(); }
      actor = pages[(await look(pages.fed)).turn];
      const sent = room.inputs.length;
      for (let attempt = 0; attempt < (PHYSICAL || DICE3D ? 3 : 10) && !played; attempt++) {
        if (await click(actor, input)) {
          try { await expect.poll(() => room.inputs.length, { timeout: 1000 }).toBeGreaterThan(sent); played = true; } catch { /* blocked: busy */ }
        } else await actor.waitForTimeout(300);
      }
      // Recordings predate the confirm step: a hex pick or a one-tap action now waits for "ยืนยัน", so confirm it.
      if (played && await actor.evaluate(() => { const el = document.querySelector('#confirm-pick,#push-confirm,#command-menu [data-menu-action="confirm-ability"],#command-menu [data-menu-action="confirm-ability2"],#command-menu [data-menu-action="confirm-rescue"],#command-menu [data-menu-action="confirm-fusion-charges"],#command-menu [data-menu-action="confirm-end"]'); el?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); return !!el; })) {
        await expect.poll(() => room.inputs.length, { timeout: 3000 }).toBeGreaterThan(sent + 1);
      }
      if (!played) { unplayable.push(index + 1); if (unplayable.length > (PHYSICAL || DICE3D ? 400 : 30)) break; continue; }
      used++;
      if (CHAOS && used % CHAOS === 0) {  // a player reloads: the screen rebuilds from the host's snapshot
        const seat = used % (CHAOS * 2) ? "zeon" : "fed";
        await settle();
        await pages[seat].goto(`/?rejoin=${code}`);
      }
      const n = room.inputs.length;
      let a, b;
      try {
        await settle();
        await expect.poll(async () => { [a, b] = await both(); return JSON.stringify(a) === JSON.stringify(b); }, { timeout: 8000 }).toBe(true);
      } catch (e) {
        [a, b] = await both();
        for (const [seat, page] of Object.entries(pages)) await info.attach(seat, { body: await page.screenshot(), contentType: "image/png" });
        const diff = Object.keys(a).filter(k => a[k] !== b[k]).map(k => {
          let i = 0; while (String(a[k])[i] === String(b[k])[i] && i < String(a[k]).length) i++;
          return `${k}: PLAYER 1 …${String(a[k]).slice(Math.max(0, i - 60), i + 120)}…\n   PLAYER 2 …${String(b[k]).slice(Math.max(0, i - 60), i + 120)}…`;
        });
        throw new Error(`screens differ after click ${index + 1} ${raw}\n${diff.join("\n") || e.message}\n${errors.join("\n")}\nunplayable: ${unplayable}`);
      }
    }
    console.log(`${code}: ${used}/${game.inputs.length} recorded clicks played, ${unplayable.length} unplayable ${unplayable.slice(0, 20)}${PHYSICAL ? `, ${rolls} rolls typed` : ""}`);
    clearInterval(watch);
    if (DICE3D) {
      expect(Math.min(seen.fed, seen.zeon)).toBeGreaterThan(0);
      const thrown = room.inputs.filter(d => JSON.parse(d).dice).length;
      console.log(`${code}: ${thrown} 3D throws`);
      expect(thrown).toBeGreaterThan(0);
      expect(room.lost).toBe(null);
    }
    expect(errors).toEqual([]);
    if (PHYSICAL) expect(rolls).toBeGreaterThan(3);
    else if (!DICE3D) expect(used).toBeGreaterThan(Math.min(LIMIT, game.inputs.length) * 0.5);
  });
}
