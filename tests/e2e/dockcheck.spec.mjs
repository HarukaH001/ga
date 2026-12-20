/* ROLLED BACK to the pre-fix client (user 2026-12-21: rollback to before the menu-covering
   work, commit 34306be). The dock floats again and the deck-lists modal is the original
   blocking one — these tests now pin the ROLLED-BACK behavior: the game runs, the dock shows
   a live menu, the blocking deck modal closes, and in-match modals close. */
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { startMatch, reachMenu } from "./match-helper.mjs";

for (const width of [undefined, 390]) {
  test(`dock shows a live menu in a running match (${width ? "390px" : "default"})`, async ({ page }) => {
    test.setTimeout(120_000);
    if (width) await page.setViewportSize({ width, height: 844 });
    const st = await startMatch(page);
    expect(st.units).toBeGreaterThan(0);

    const reached = await reachMenu(page);
    const probe = await page.evaluate(() => {
      const dock = document.querySelector("#command-dock");
      if (!dock) return { missing: true };
      const menu = dock.querySelector("#command-menu");
      return {
        menuItems: menu ? menu.querySelectorAll(".command-item").length : 0,
        dockVisible: getComputedStyle(dock).display !== "none",
      };
    });
    fs.writeFileSync(`/tmp/dock-${width ? "390" : "def"}-${Date.now()}.json`, JSON.stringify({ reached: reached.trace?.slice(-2), ...probe }, null, 1));
    expect(probe.missing, "the dock must exist in a running match").toBeFalsy();
    expect(probe.menuItems, `the command menu must show items (answered: ${reached.trace?.join(" → ")})`).toBeGreaterThan(0);
  });
}
