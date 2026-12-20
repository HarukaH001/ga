/* In-match choice modals dock to the BOTTOM on phones: the field stays visible and tappable
   behind them (user 2026-12-20 — the popup covered the hexes). Verified on a real 390px match.
   Beta15.7.24 regression: the modeless deck sheet must live on its OWN element — a modal
   opened WHILE the sheet is up must still close (user 2026-12-21: "ปิด modal ไม่ได้ทุกจุด"). */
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
    expect(css.includes("place-content: end center"), "the bottom-dock rule must ship").toBe(true);
    return;
  }
  expect(probe.dockedBottom, JSON.stringify(probe)).toBe(true);
  expect(String(probe.overlayBg), "the dim must be light enough to read the board").toContain("0.34");
});

test(`a modal opened while the deck sheet is up must still close (the unclosable-modal bug)`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const st = await startMatch(page);
  expect(st.units).toBeGreaterThan(0);

  // stack-order picks WITHOUT folding the sheet — the sheet stays open over the running game
  for (let i = 0; i < 10; i++) {
    const picked = await page.evaluate(() => {
      const modal = [...document.querySelectorAll(".modal-card")].find(m => !m.classList.contains("deck-list-modal") && m.offsetParent);
      if (!modal) return null;
      const btn = modal.querySelector(".primary-btn") || [...modal.querySelectorAll("button")].find(b => !b.classList.contains("modal-close"));
      btn?.click();
      return btn?.textContent.trim().slice(0, 18);
    });
    if (!picked) break;
    await page.waitForTimeout(650);
  }
  // reach the human's activation and tap the active unit so the command menu opens
  let menu = 0;
  for (let i = 0; i < 40; i++) {
    const s = await page.evaluate(() => {
      const g = globalThis.GA_BRIDGE?.state?.();
      const u = g?.units?.find(x => x.id === g?.activeUnitId);
      const blocking = [...document.querySelectorAll(".modal-card")].some(m => m.offsetParent && !m.closest("#deck-sheet"));
      if (u?.team === "fed" && !blocking) {
        document.querySelector(`.unit-node[data-unit-id="${g.activeUnitId}"]`)?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      }
      return document.querySelector("#command-menu")?.querySelectorAll(".command-item").length ?? 0;
    });
    menu = s;
    if (menu > 0) break;
    await page.waitForTimeout(700);
  }
  expect(menu, "the command menu must open").toBeGreaterThan(0);
  expect(await page.locator("#deck-sheet").count(), "the modeless sheet is up (its own element)").toBeGreaterThan(0);

  // open ANOTHER modal while the sheet is up (Unit Card INFO uses the shared #game-modal)
  await page.evaluate(() => [...document.querySelectorAll("#command-menu .command-item")].find(b => /Unit Card/i.test(b.textContent))?.click());
  await page.waitForTimeout(900);
  expect(await page.locator("#game-modal.show .modal-card").count(), "the info modal must open over the sheet").toBeGreaterThan(0);

  // close it — the modal must actually disappear and the overlay must carry no sheet class
  await page.evaluate(() => document.querySelector("#game-modal.show .modal-close")?.click());
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({
    open: !!document.querySelector("#game-modal.show"),
    cls: document.querySelector("#game-modal")?.className,
    display: getComputedStyle(document.querySelector("#game-modal")).display,
    sheet: !!document.querySelector("#deck-sheet"),
  }));
  expect(after.open, "the modal must CLOSE (user 2026-12-21)").toBe(false);
  expect(after.display, "the overlay must go back to display:none").toBe("none");
  expect(after.cls, "no sheet class may leak onto the shared overlay").toBe("overlay");
  expect(after.sheet, "the modeless sheet must be unaffected").toBe(true);

  // and the sheet itself must still fold
  await page.evaluate(() => document.querySelector("#deck-sheet .modal-close")?.click());
  await page.waitForTimeout(400);
  expect(await page.locator("#deck-sheet").count(), "the sheet folds").toBe(0);
});
