/* Dock render check: after starting a real match, the command panel must sit BELOW the board on
   phones (not floating over the hexes) and show the command items (user 2026-12-20). */
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { startMatch } from "./game.spec.mjs";

for (const width of [undefined, 390]) {
  test(`dock render check (${width ? "390px" : "default"})`, async ({ page }) => {
    if (width) await page.setViewportSize({ width, height: 844 });
    const st = await startMatch(page);
    expect(st.units).toBeGreaterThan(0);

    // pick a unit from the SELECT STACK modal so the command menu opens
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll(".modal-card .primary-btn, .modal-card button")].find(b => b.offsetParent);
      btn?.click();
    });
    await page.waitForFunction(() => {
      const menu = document.querySelector("#command-menu");
      return menu && menu.querySelectorAll(".command-item").length > 0;
    }, { timeout: 8000 }).catch(() => {});

    const dockInfo = await page.evaluate(async () => {
      const css = await fetch("/styles.css?v=check").then(r => r.text()).catch(() => "");
      const dock = document.querySelector("#command-dock");
      if (!dock) return { missing: true, cssHasNew: css.includes("Beta15.7.21") };
      const cs = getComputedStyle(dock);
      const rect = dock.getBoundingClientRect();
      const board = document.querySelector("#board")?.getBoundingClientRect();
      const menu = dock.querySelector("#command-menu");
      return {
        cssHasNew: css.includes("Beta15.7.21"),
        mediaMatch: matchMedia("(max-width:720px)").matches,
        position: cs.position, bg: cs.backgroundColor,
        dockTop: Math.round(rect.top), dockH: Math.round(rect.height), dockW: Math.round(rect.width),
        boardBottom: Math.round(board?.bottom || 0),
        belowBoard: rect.top >= (board?.bottom || 0) - 2,
        menuItems: menu ? menu.querySelectorAll(".command-item").length : 0,
        statusVisible: !!dock.querySelector(".unit-status-panel:not([hidden])"),
      };
    });

    const tag = width ? "390" : "def";
    fs.writeFileSync(`/tmp/dock-${tag}-${Date.now()}.png`, await page.screenshot());
    expect(dockInfo.missing, "the dock must exist in a running match").toBeFalsy();
    expect(dockInfo.menuItems, "the command menu must show items after activating a unit").toBeGreaterThan(0);
    if (width) {
      expect(dockInfo.belowBoard, `the dock must sit below the board (probe: ${JSON.stringify(dockInfo)})`).toBe(true);
      expect(dockInfo.position, "the dock must not float over the board").toBe("static");
    }
  });
}
