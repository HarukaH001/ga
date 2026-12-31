// TRAINING: Wait on the last activation ends the game; UNDO must still take it back (user 2026-12-31: it was locked and the game was lost).
import { test, expect } from "@playwright/test";
import { layoutIssues, fmtIssues, watchErrors } from "./helpers.mjs";
import { startMatch, reachMenu } from "./match-helper.mjs";

test("TRAINING: UNDO on the result screen goes back into the final turn", async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page);
  await page.addInitScript(() => { const real = window.setTimeout; window.setTimeout = (f, ms = 0, ...a) => real(f, ms < 5000 ? ms / 5 : ms, ...a); });
  await page.goto("/");
  await page.evaluate(() => GA_BRIDGE.setTraining(true));
  const goto = page.goto; page.goto = async () => {};
  await startMatch(page).finally(() => { page.goto = goto; });
  await reachMenu(page);
  // the last activation of the game: Phase 2, last space of the Timeline, every other unit is done
  const start = await page.evaluate(() => {
    const st = GA_BRIDGE.state(), u = GA_BRIDGE.activeUnit();
    st.phase = 2; st.round = 10; st.currentTick = 20; st.activation.actionUsed = true;
    st.tacticCycles = { fed: 2, zeon: 2 };
    for (const x of st.units) if (x !== u) { x.zone = "destroyed"; x.nextAt = 99; }
    const hex = [...document.querySelectorAll(".hex[data-q]")].map(h => ({ q: +h.dataset.q, r: +h.dataset.r })).find(h => Math.abs(h.q - u.q) === 3);
    Object.assign(u, hex); // off the Base, or Wait is not legal
    GA_BRIDGE.render();
    return { unit: u.id, vp: { ...st.vp } };
  });
  const now = () => page.evaluate(() => { const s = GA_BRIDGE.state(); return { status: s.status, unit: s.activeUnitId, vp: { ...s.vp } }; });
  const wait = async () => {
    await expect.poll(async () => {
      await page.evaluate(() => {
        const act = n => [...document.querySelectorAll("#command-menu .command-item")].find(b => b.dataset.menuAction === n && !b.disabled), b = act("confirm-end") || act("end");
        if (b) b.click(); else document.querySelector(`.unit-node[data-unit-id="${GA_BRIDGE.state().activeUnitId}"]`)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      return (await now()).status;
    }, { timeout: 30_000 }).toBe("finished");
    await expect(page.locator("#result-undo")).toBeVisible();
  };
  await page.waitForTimeout(800); // this position becomes an UNDO point
  await wait();
  expect(fmtIssues((await layoutIssues(page)).filter(i => /UNDO|Title/.test(i.text)))).toBe("");
  await page.screenshot({ path: info.outputPath("result.png") });
  await page.locator("#result-undo").click();
  expect(await now(), "back in the final turn with the score of that moment").toEqual({ status: "playing", ...start });
  await expect(page.locator("#game-modal.show")).toHaveCount(0);
  expect(await page.evaluate(() => GA_BRIDGE.replayLog().some(x => x.final)), "no end frame in the middle of the replay").toBe(false);
  expect(await page.evaluate(() => ["", ":1", ":2"].some(k => localStorage.getItem("ga-save-v1" + k)?.includes(String(GA_BRIDGE.state().startedAt)))), "saved again for CONTINUE").toBe(true);
  await wait(); // and the game can end again
  expect(errors, "no page JS exceptions").toEqual([]);
});
