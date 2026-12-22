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
