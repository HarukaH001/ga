// The snapshot replay only SHOWS recorded boards: stepping it must not run the game (no new log
// lines, no AI turn, no second match-history save).
import { test, expect } from "@playwright/test";
import { watchErrors, ownerSession } from "./helpers.mjs";
import { startMatch, reachMenu } from "./match-helper.mjs";

test("stepping the replay shows each snapshot without playing it", async ({ page }) => {
  await ownerSession(page);
  const errors = watchErrors(page);
  const posts = [];
  page.on("request", r => { if (r.method() === "POST" && /\/api\/(claude|history)/.test(r.url())) posts.push(r.url()); });
  await startMatch(page);
  await reachMenu(page);
  const snaps = await page.evaluate(async () => {
    const list = GA_BRIDGE.replayLog().slice();
    GA_REPLAY_OPEN(await GA_BRIDGE.gzipText(JSON.stringify(list), "gzip"));
    return list.map(s => ({ history: JSON.parse(s.body).state.history.length }));
  });
  await expect(page.locator("#replay-hud")).toBeVisible();
  posts.length = 0;
  for (let i = 0; i < snaps.length; i++) {
    if (i) await page.locator('#replay-hud [data-rp="fwd"]').click();
    await page.waitForTimeout(2500); // long enough for a turn to start by itself
    expect(await page.evaluate(() => [GA_BRIDGE.state().history?.length ?? 0, GA_BRIDGE.state().activeUnitId || null]))
      .toEqual([snaps[i].history, null]);
  }
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});

// Through the real buttons (user 2026-12-22: "HISTORY → REPLAY does nothing"): the report's
// button must open a HUD that is visible and clickable, for snapshot and log-only records.
for (const kind of ["snapshot", "log-only"]) {
  test(`HISTORY → REPLAY opens the ${kind} replay`, async ({ page }) => {
    await ownerSession(page);
    const errors = watchErrors(page);
    const side = { player: "human", name: "E.F.S.F.", units: [], deck: [] };
    const rec = { id: "g1", saved: "2026-12-22", mode: "ai", sides: { fed: side, zeon: { ...side, player: "bot" } }, vp: {}, log: ["one", "two"] };
    if (kind === "snapshot") {
      await startMatch(page);
      await reachMenu(page);
      rec.replay = await page.evaluate(() => GA_BRIDGE.gzipText(JSON.stringify(GA_BRIDGE.replayLog()), "gzip"));
    }
    await page.route("**/api/history", r => r.request().method() === "GET" ? r.fulfill({ json: [{ ...rec, mine: true }] }) : r.continue());
    await page.route("**/api/history/g1", r => r.fulfill({ json: rec }));
    await page.goto("/");
    await page.getByRole("button", { name: /HISTORY/ }).first().click();
    await page.locator('.mh-dialog [data-game="g1"]').click();
    await page.locator(".mh-dialog [data-replay]").click();
    const fwd = page.locator('#replay-hud [data-rp="fwd"]');
    await fwd.click(); // fails if anything covers the HUD
    await expect(page.locator("#replay-hud .replay-count")).toHaveText(/^2 \/ \d+$/);
    await page.locator('#replay-hud [data-rp="exit"]').click();
    await expect(page.locator("#replay-hud")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
