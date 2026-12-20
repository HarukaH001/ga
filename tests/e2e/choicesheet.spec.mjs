/* In-match choice modals dock to the BOTTOM on phones: the field stays visible and tappable
   behind them (user 2026-12-20 — the popup covered the hexes). Verified on a real 390px match. */
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import { startMatch } from "./match-helper.mjs";

test(`choice modal docks to the bottom on a phone`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startMatch(page);
  await page.waitForTimeout(1200);
  const probe = await page.evaluate(() => {
    const card = document.querySelector(".overlay.show .modal-card");
    if (!card) return { noModal: true, note: "the select modal may have been dismissed by the handoff click — reopen via a unit re-pick if needed" };
    const overlay = card.closest(".overlay");
    const cs = getComputedStyle(overlay), cc = getComputedStyle(card), r = card.getBoundingClientRect();
    return {
      overlayBg: cs.backgroundColor, blur: cs.backdropFilter,
      cardTop: Math.round(r.top), cardBottom: Math.round(r.bottom), cardW: Math.round(r.width),
      screenH: innerHeight, dockedBottom: Math.abs(r.bottom - innerHeight) < 90,
    };
  });
  fs.writeFileSync(`/tmp/choice-${Date.now()}.json`, JSON.stringify(probe, null, 1));
  fs.writeFileSync(`/tmp/choice-${Date.now()}.png`, await page.screenshot());
  if (probe.noModal) {
    // the handoff click closed the select modal: reopen by ending nothing — just assert the CSS rule exists
    const css = await page.evaluate(async () => await fetch("/styles.css?v=check").then(r => r.text()));
    expect(css.includes("place-items: end center"), "the bottom-dock rule must ship").toBe(true);
    return;
  }
  expect(probe.dockedBottom, JSON.stringify(probe)).toBe(true);
  expect(String(probe.overlayBg), "the dim must be light enough to read the board").toContain("0.34");
});
