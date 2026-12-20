/* Dock render check: in a real match, once the human's first activation is on screen the
   command menu must have items and — on phones — the dock must sit BELOW the board as an
   opaque panel, never floating over the hexes (user 2026-12-20, again 2026-12-21). */
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { startMatch, reachMenu } from "./match-helper.mjs";

for (const width of [undefined, 390]) {
  test(`dock sits below the board with a live menu (${width ? "390px" : "default"})`, async ({ page }) => {
    test.setTimeout(120_000);
    if (width) await page.setViewportSize({ width, height: 844 });
    const st = await startMatch(page);
    expect(st.units).toBeGreaterThan(0);

    const reached = await reachMenu(page);
    const probe = await page.evaluate(async () => {
      const css = await Promise.race([fetch("/styles.css?v=check").then(r => r.text()), new Promise(res => setTimeout(() => res(""), 6000))]);
      const dock = document.querySelector("#command-dock");
      if (!dock) return { missing: true, cssHasMobileFix: css.includes("Beta15.7.21") };
      const cs = getComputedStyle(dock);
      const rect = dock.getBoundingClientRect();
      const board = document.querySelector("#board")?.getBoundingClientRect();
      const menu = dock.querySelector("#command-menu");
      return {
        cssHasMobileFix: css.includes("Beta15.7.21"),
        mediaMatch: matchMedia("(max-width:720px)").matches,
        position: cs.position, bg: cs.backgroundColor,
        dockTop: Math.round(rect.top), dockH: Math.round(rect.height), dockW: Math.round(rect.width),
        boardBottom: Math.round(board?.bottom || 0),
        belowBoard: rect.top >= (board?.bottom || 0) - 2,
        menuItems: menu ? menu.querySelectorAll(".command-item").length : 0,
      };
    });

    fs.writeFileSync(`/tmp/dock-${width ? "390" : "def"}-${Date.now()}.png`, await page.screenshot().catch(() => ""));
    console.log("dock probe:", JSON.stringify({ reached: reached.trace?.slice(-3), ...probe }));
    expect(probe.missing, "the dock must exist in a running match").toBeFalsy();
    expect(probe.menuItems, `the command menu must show items (answered: ${reached.trace?.join(" → ")})`).toBeGreaterThan(0);
    if (width) {
      expect(probe.cssHasMobileFix, "the mobile dock fix must be served").toBe(true);
      expect(probe.position, "the dock must not float over the board").toBe("static");
      expect(probe.bg, "the dock must be opaque so the board does not show through").toBe("rgb(6, 17, 29)");
      expect(probe.belowBoard, `the dock must sit below the board (probe: ${JSON.stringify(probe)})`).toBe(true);
    }
  });
}
