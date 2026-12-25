// BATTLE LOG scrolls back through the whole game, not only the last 14 lines (user 2026-12-25).
import { test, expect } from "@playwright/test";
import { startMatch } from "./match-helper.mjs";

test("battle log keeps every line of the game", async ({ page }) => {
  await startMatch(page);
  const before = await page.evaluate(() => globalThis.GA_BRIDGE.state().history.length);
  await page.evaluate(() => { const s = globalThis.GA_BRIDGE.state(); for (let i = 0; i < 30; i++) s.history.push(`P${s.phase} R${s.round}: line ${i}`); });
  await page.evaluate(() => globalThis.GA_BRIDGE.render());
  await expect(page.locator("#battle-log li")).toHaveCount(before + 30);
  await expect(page.locator("#battle-log li").first()).toContainText("line 29");
  await expect(page.locator("#battle-log li .log-when").first()).toHaveText(/P\d+ R\d+/);
});
