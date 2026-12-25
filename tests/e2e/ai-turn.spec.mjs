// VS AI with a stubbed model: the page asks its invisible copy for the route list, reads ids back, carries them out step by
// step and halts when it must. The human side clicks whatever legal button comes up.
import { test, expect } from "@playwright/test";
import { watchErrors } from "./helpers.mjs";
import { startMatch } from "./match-helper.mjs";

const TURNS = Number(process.env.GA_AI_TURNS || 4), MINUTES = Number(process.env.GA_AI_MINUTES || 4);

test("an AI model plays whole activations from ids", async ({ page }) => {
  test.setTimeout(MINUTES * 60_000 + 60_000);
  const errors = watchErrors(page), notes = [];
  page.on("console", m => { if (/^AI/.test(m.text())) notes.push(m.text().slice(0, 300)); });
  // Animations and AI pauses run 10 times faster; long timeouts (the simulator's own limit) stay as they are.
  await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms = 0, ...a) => real(f, ms < 5000 ? ms / 10 : ms, ...a); });
  await page.goto("/");
  await page.evaluate(() => {
    const asks = globalThis.__asks = [];
    globalThis.__bad = 0;
    globalThis.GA_CLAUDE.ask = async (kind, p) => {
      const entry = { kind, unit: p.unit, halted: p.halted?.reason, problem: p.problem, size: JSON.stringify(p).length, routes: p.routes?.length };
      asks.push(entry);
      if (kind === "gameplan") { entry.facts = [p.goals?.length, p.bursts?.length]; return { goal: "stub goal", jobs: { x: "stub job" }, note: "ignored" }; }
      entry.goal = GA_BRIDGE.state().aiMind?.gameplan?.goal;
      if (kind === "choice") return { pick: p.options[0].split(" | ")[0] };
      if (kind !== "turn") return { use: null };
      const routes = p.routes.map(t => t.split(/\]\s/)[1].split(" | ")[0].split(" ; ")), attack = routes.findIndex(r => r.some(c => c.startsWith("atk:")));
      const turn = asks.filter(a => a.kind === "turn").length, follow = p.routes.join("\n").match(/still free: .*?(mv:\d+,\d+|cmd:[^ ]+|card:[^ ]+)/)?.[1];
      let ans = { route: `R${(attack < 0 ? turn % routes.length : attack) + 1}`, then: [{ if: "killed", do: follow ? [follow] : ["end"] }, { if: "hp<=2", do: ["halt"] }, { if: "else", do: ["end"] }], note: "stub", plan: "stub" };
      if (turn === 1) ans = { route: "R1" };                                     // plainest answer
      if (turn === 2 && !p.problem) ans = { do: ["mv:99,99"] };                     // unplayable: asked again with the reason
      if (turn === 3 && p.problem) ans = { do: [...routes[0], "mv:99,99"] };     // unplayable again: its legal first steps are kept
      if (turn === 2) entry.sent = "bad";
      if (turn > 3 && turn % 5 === 4 && routes[0]) ans = { do: routes[0], then: [{ if: "else", do: ["halt"] }] };
      entry.ans = JSON.stringify(ans);
      return ans;
    };
    globalThis.GA_BRIDGE.setClaudeMatch(true);
  });
  const goto = page.goto; page.goto = async () => {};
  await startMatch(page).finally(() => { page.goto = goto; });
  // the human: random legal clicks
  await page.evaluate(() => {
    const B = globalThis.GA_BRIDGE, pick = l => l[Math.floor(Math.random() * l.length)], show = e => e.offsetParent !== null && !e.disabled;
    let last = "", same = 0;
    setInterval(() => {
      const st = B.state(); if (st?.status !== "playing") return;
      const pass = document.querySelector("#pass-overlay button"); if (pass && show(pass)) return pass.click();
      const dice = [...document.querySelectorAll("#dice-roll-overlay.show button")].find(show); if (dice) return dice.click();
      const modal = [...document.querySelectorAll(".modal-card")].find(m => m.offsetParent);
      if (modal) { const b = [...modal.querySelectorAll("button")].filter(show), main = b.find(x => x.classList.contains("primary-btn")); return (main && Math.random() < .7 ? main : pick(b))?.click(); }
      const u = B.activeUnit?.(); if (!u || u.team === B.aiTeam()) return;
      const hexes = [...document.querySelectorAll(".hex.reachable,.hex.targetable,.hex.attackable,.hex.valid-target")], menu = [...document.querySelectorAll("#command-menu .command-item")].filter(show);
      const key = `${menu.length}${hexes.length}${st.currentTick}`; same = key === last ? same + 1 : 0; last = key;
      const act = n => menu.find(b => b.dataset.menuAction === n), go = menu.find(b => b.id === "confirm-pick" || b.id === "push-confirm" || /^confirm-/.test(b.dataset.menuAction || ""));
      if (go) return go.click();
      if (hexes.length && same < 12) return pick(hexes).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      if (!menu.length && same % 10 !== 5) return; // a tap opens the menu, two quick ones do something else
      if (!menu.length) return document.querySelector(`.unit-node[data-unit-id="${u.id}"]`)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      (!st.activation.advanced && act("advance") || !st.activation.actionUsed && (Math.random() < .5 && act("attack-menu") || act("energize")) || act("end") || act("end-turn") || pick(menu)).click();
    }, 90);
  });
  const read = () => page.evaluate(() => ({ asks: globalThis.__asks, status: globalThis.GA_BRIDGE.state()?.status, tick: globalThis.GA_BRIDGE.state()?.currentTick, phase: globalThis.GA_BRIDGE.state()?.phase, vp: globalThis.GA_BRIDGE.state()?.vp, log: (globalThis.GA_BRIDGE.state()?.history || []).map(l => typeof l === "string" ? l : l.message || l.text || JSON.stringify(l)) }));
  let r; const t0 = Date.now();
  do { await page.waitForTimeout(1000); r = await read(); } while (r.status === "playing" && r.asks.filter(a => a.kind === "turn" && !a.problem && !a.halted).length < TURNS && Date.now() - t0 < MINUTES * 60_000);
  if (process.env.GA_AI_DUMP) { const fs = await import("fs"); fs.writeFileSync(process.env.GA_AI_DUMP, JSON.stringify({ ...r, notes, errors }, null, 1)); }
  const turns = r.asks.filter(a => a.kind === "turn");
  expect(turns.filter(a => !a.problem && !a.halted).length, JSON.stringify(r.asks.slice(-5))).toBeGreaterThanOrEqual(r.status === "playing" ? TURNS : 1);
  expect(turns.some(a => /mv:99,99/.test(a.problem || "")), "an unplayable id is asked again with the reason").toBe(true);
  expect(r.log.some(l => /เล่นเฉพาะส่วนที่ถูกกติกา/.test(l)), "a second unplayable answer keeps its legal steps").toBe(true);
  const plan = r.asks[0];
  expect(plan.kind, "the team game plan is written before the first activation").toBe("gameplan");
  expect(plan.facts[0] > 3 && plan.facts[1] > 3, "with the engine's facts").toBe(true);
  expect(turns.every(a => a.goal === "stub goal"), "and stays with the match").toBe(true);
  expect(r.log.filter(l => /บอทในตัวเกมเล่นต่อให้/.test(l)), "the built-in bot never has to step in").toEqual([]);
  expect(errors, "no page JS exceptions").toEqual([]);
});

test("TRAINING: UNDO while the AI thinks drops its question and gives the turn back", async ({ page }) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page), info = () => page.evaluate(() => { const B = GA_BRIDGE; return { ai: B.activeUnit()?.team === B.aiTeam(), unit: B.state().activeUnitId, tick: B.state().currentTick, thinking: document.body.classList.contains("claude-thinking"), undo: !document.querySelector("#undo-btn").disabled, snap: !document.querySelector("#snap-btn").disabled, held: globalThis.__held.length }; });
  await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms = 0, ...a) => real(f, ms < 5000 ? ms / 10 : ms, ...a); });
  await page.goto("/");
  await page.evaluate(() => {
    globalThis.__held = []; globalThis.__hold = false;
    globalThis.GA_CLAUDE.ask = kind => kind !== "turn" ? Promise.resolve(null) : __hold ? new Promise(ok => __held.push(ok)) : Promise.resolve({ route: "R1" });
    GA_BRIDGE.setClaudeMatch(true); GA_BRIDGE.setTraining(true);
  });
  const goto = page.goto; page.goto = async () => {};
  await startMatch(page).finally(() => { page.goto = goto; });
  const toAi = async () => { // the human Advances, Energizes and ends turns until the AI is asked
    await expect.poll(async () => {
      await page.evaluate(() => {
        const B = GA_BRIDGE, st = B.state(), show = e => e && e.offsetParent !== null && !e.disabled, u = B.activeUnit();
        const modal = [...document.querySelectorAll(".modal-card")].find(m => m.offsetParent);
        if (modal) return [...modal.querySelectorAll("button")].filter(show).sort((a, b) => b.classList.contains("primary-btn") - a.classList.contains("primary-btn"))[0]?.click();
        if (!u || u.team === B.aiTeam()) return;
        const act = n => [...document.querySelectorAll("#command-menu .command-item")].filter(show).find(b => b.dataset.menuAction === n);
        const b = act("confirm-advance") || act("confirm-energize") || !st.activation.advanced && act("advance") || !st.activation.actionUsed && act("energize") || act("end") || act("end-turn");
        const hex = !b && document.querySelector(".hex.reachable"); // a unit on its Base has to Advance first
        if (hex) hex.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        else if (b) b.click(); else document.querySelector(`.unit-node[data-unit-id="${u.id}"]`)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      return (await info()).held;
    }, { timeout: 30_000, intervals: [250] }).toBeGreaterThan(0);
  };
  await expect.poll(async () => { await page.evaluate(() => { const b = document.querySelector(".modal-card .primary-btn"); if (b?.offsetParent) b.click(); }); return (await info()).snap; }, { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(300); // the first own position is kept
  await page.evaluate(() => { globalThis.__hold = true; });
  await toAi();
  const thinking = await info();
  expect(thinking, "UNDO is open while the AI thinks, SNAP is not").toMatchObject({ ai: true, thinking: true, undo: true, snap: false });
  await page.locator("#undo-btn").click();
  const back = await info();
  expect(back, "the human's own turn again").toMatchObject({ ai: false, thinking: false });
  await page.evaluate(() => __held.shift()({ route: "R1" })); // the dropped question is answered late
  await page.waitForTimeout(1000);
  expect(await info(), "a late answer plays nothing").toMatchObject({ ai: false, unit: back.unit, tick: back.tick, thinking: false });
  await toAi();
  expect(await info(), "the AI is asked again").toMatchObject({ ai: true, thinking: true, held: 1 });
  expect(errors, "no page JS exceptions").toEqual([]);
});
