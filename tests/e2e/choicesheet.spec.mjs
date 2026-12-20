/* ROLLED BACK client (34306be): the deck-lists modal is the ORIGINAL blocking one at the
   first activation, and every in-match modal closes. These pin the rolled-back behavior —
   the second test is the generic modal-close smoke that tonight's unclosable-modal bug
   would have failed immediately. */
import { test, expect } from "@playwright/test";
import { startMatch, reachMenu } from "./match-helper.mjs";

test(`the deck-lists modal opens at the first activation and CONTINUE closes it`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startMatch(page);
  // answer the stack-order picks first; the blocking deck modal comes after the initiative roll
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
  // the initiative roll (if any) then the BLOCKING deck-lists modal
  for (let i = 0; i < 12; i++) {
    const deckUp = await page.evaluate(() => !!document.querySelector(".deck-list-modal")?.offsetParent);
    if (deckUp) break;
    await page.evaluate(() => [...document.querySelectorAll(".modal-card")].find(m => m.offsetParent)?.querySelector(".primary-btn")?.click());
    await page.waitForTimeout(900);
  }
  await page.waitForSelector(".deck-list-modal", { state: "visible", timeout: 20_000 });
  await page.evaluate(() => document.querySelector("#deck-list-continue")?.click());
  await page.waitForTimeout(800);
  expect(await page.locator("#game-modal.show").count(), "the blocking deck modal must close (hidden leftovers in the DOM are the original behavior)").toBe(0);
  const st = await page.evaluate(() => globalThis.GA_BRIDGE?.state?.()?.status);
  expect(st).toBe("playing");
});

test(`an in-match modal opens and closes (generic close smoke)`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startMatch(page);
  const reached = await reachMenu(page);
  expect(reached.items, `the command menu must open (answered: ${reached.trace?.join(" → ")})`).toBeGreaterThan(0);
  // open a modal from the menu (Unit Card INFO uses the shared overlay)…
  await page.evaluate(() => [...document.querySelectorAll("#command-menu .command-item")].find(b => /Unit Card/i.test(b.textContent))?.click());
  await page.waitForTimeout(900);
  expect(await page.locator("#game-modal.show .modal-card").count(), "the info modal must open").toBeGreaterThan(0);
  // …and close it
  await page.evaluate(() => document.querySelector("#game-modal.show .modal-close")?.click());
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({
    open: !!document.querySelector("#game-modal.show"),
    cls: document.querySelector("#game-modal")?.className,
  }));
  expect(after.open, "the modal must close").toBe(false);
  expect(after.cls, "the overlay must be left clean").toBe("overlay");
});
