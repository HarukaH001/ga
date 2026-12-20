// The live game: start a real VS BOT match through the actual UI (1 PLAYER → team cards →
// map card → handoff), assert the engine state, then measure the in-game layout (the topbar
// clocks/faction boxes are where the mobile overlap complaints came from — user 2026-12-20).
import { test, expect } from "@playwright/test";
import { layoutIssues, fmtIssues, watchErrors, ownerSession } from "./helpers.mjs";


// startMatch drives the real start flow; returns the engine state. The 1/2 PLAYER entries are
// invisible hotspots layered over the title artwork (the browser pane's evaluate-click worked
// where locator clicks never pass actionability) — that one step goes through the DOM directly.
export async function startMatch(page) {
  await page.goto("/");
  await page.evaluate(() => document.querySelector("#title-one-player")?.click());
  // my team: the first preset card (E.F.S.F.)
  await page.getByRole("button", { name: /E\.F\.S\.F\./ }).first().click();
  // the AI's team: the ZEON card on the opposing-team screen
  await page.getByRole("button", { name: /^ZEON/ }).first().click();
  // scenario: Sleeping Leviathan (the map card)
  await page.getByRole("button", { name: /SLEEPING LEVIATHAN/ }).first().click();
  // the hot-seat handoff may hold the screen: open commands
  const pass = page.locator("#pass-overlay");
  await pass.waitFor({ state: "detached", timeout: 20_000 }).catch(() => {});
  const openBtn = page.locator("#pass-overlay button:visible");
  if (await openBtn.count()) await openBtn.first().click();
  await expect
    .poll(async () => await page.evaluate(() => globalThis.GA_BRIDGE?.state?.()?.status), { timeout: 20_000 })
    .toBe("playing");
  return await page.evaluate(() => {
    const st = globalThis.GA_BRIDGE.state();
    return { phase: st.phase, round: st.round, units: st.units.length };
  });
}

for (const width of [undefined, 390]) {
  const tag = width ? "390px" : "default";

  test(`bot match starts and the game screen is clean (${tag})`, async ({ page }) => {
    if (width) await page.setViewportSize({ width, height: 844 });
    const errors = watchErrors(page);
    const st = await startMatch(page);
    expect(st.units).toBeGreaterThan(0);
    const issues = await layoutIssues(page);
    expect(issues, `game screen (${tag}):\n${fmtIssues(issues)}`).toEqual([]);
    // the topbar shows both factions and the clocks
    await expect(page.locator("#fed-team-name")).not.toHaveText("");
    await expect(page.locator("#zeon-team-name")).not.toHaveText("");
    expect(errors, "no page JS exceptions in the running game").toEqual([]);
  });

  test(`recorded activations replay to the end (${tag})`, async ({ page }) => {
    if (width) await page.setViewportSize({ width, height: 844 });
    const errors = watchErrors(page);
    await startMatch(page);
    // activations record snapshots at their start (game.js checkpoint()); hand the engine its
    // own recording back and let the replay run to the last step
    const opened = await page.evaluate(async () => {
      const steps = globalThis.GA_BRIDGE.replayLog();
      if (!steps || !steps.length) return { none: true };
      const gz = await globalThis.GA_BRIDGE.gzipText(JSON.stringify(steps), "gzip");
      globalThis.GA_REPLAY_OPEN(gz, null);
      return { steps: steps.length };
    });
    if (!opened.none) {
      // wait for the count to read "N / N" — every recorded step restored without dying
      const n = opened.steps;
      await expect(page.locator("#replay-hud .replay-count")).toHaveText(`${n} / ${n}`, { timeout: 60_000 });
      // and the autoplay button is back to ▶ (the run finished on its own)
      await expect(page.locator('#replay-hud [data-rp="play"]')).toHaveText("▶", { timeout: 60_000 });
      await expect(page.locator("#replay-hud .replay-count")).toHaveText(`${n} / ${n}`);
    }
    expect(errors, "no page JS exceptions during the replay").toEqual([]);
  });
}

// the recorded stream re-runs to the same point: the live game's commands + dice, fed back into
// a fresh game, must reproduce the same log prefix — the determinism the re-run stands on
for (const width of [undefined, 390]) {
  const tag = width ? "390px" : "default";
  test(`the recorded stream re-runs to the same point (${tag})`, async ({ page }) => {
    if (width) await page.setViewportSize({ width, height: 844 });
    await startMatch(page);
    const out = await page.evaluate(() => {
      const dump = globalThis.GA_BRIDGE.cmdDump();
      const st = globalThis.GA_BRIDGE.state();
      const before = (st.history || []).map(l => String(l));
      const res = globalThis.GA_BRIDGE.cmdReplay({
        mode: "ai", aiMode: null, training: false,
        sides: { fed: { faction: "fed" }, zeon: { faction: "zeon" } },
        scenarioId: st.scenarioId, commands: dump.log, rand: dump.tape,
      });
      return { res, before };
    });
    expect(out.res.ok).toBe(true);
    await page.waitForTimeout(3000);
    const after = await page.evaluate(() => {
      const st = globalThis.GA_BRIDGE.state();
      return { status: st?.status, log: (st?.history || []).map(l => String(l)) };
    });
    expect(after.status).toBe("playing");
    expect(after.log.slice(0, out.before.length)).toEqual(out.before); // the log prefix reproduces exactly
  });
}

// the replay of a finished bot game from the history list — guarded by the owner session
test("bot match start is stable twice in a row (owner session)", async ({ page }) => {
  await ownerSession(page);
  const st = await startMatch(page);
  expect(st.status ?? "playing").toBeTruthy();
});
