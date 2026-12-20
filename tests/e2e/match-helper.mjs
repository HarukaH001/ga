// Shared match helper (NOT a spec file: importing a *.spec.mjs from another spec makes
// Playwright register the imported file's tests into the importer's run).
// startMatch drives the real start flow; returns the engine state. The 1/2 PLAYER entries are
// invisible hotspots layered over the title artwork (the browser pane's evaluate-click worked
// where locator clicks never pass actionability) — that one step goes through the DOM directly.
import { expect } from "@playwright/test";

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

// reachMenu answers whatever the opening flow asks (stack order, response prompts, deck
// sheet) until the command menu has items — i.e. the human's first activation is on screen.
// Returns a short trace of what it answered.
export async function reachMenu(page, maxMs = 45_000) {
  const trace = [];
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    const step = await page.evaluate(() => {
      const menu = document.querySelector("#command-menu");
      const items = menu ? menu.querySelectorAll(".command-item").length : 0;
      if (items > 0) return { done: "menu-open", items };
      // fold the modeless deck sheet if it is up
      document.querySelector(".deck-list-sheet .modal-close, .deck-list-sheet #deck-list-continue")?.click();
      // answer the visible in-match modal (stack order, responses, …)
      const modal = [...document.querySelectorAll(".modal-card")].find(m => !m.classList.contains("deck-list-modal") && m.offsetParent);
      if (modal) {
        const btn = modal.querySelector(".primary-btn") || [...modal.querySelectorAll("button")].find(b => !b.classList.contains("modal-close"));
        const label = btn?.textContent.trim().slice(0, 24) ?? null;
        btn?.click();
        return { clicked: label };
      }
      // no menu yet: tap the active unit on the board (the menu does not auto-open)
      const st = globalThis.GA_BRIDGE?.state?.();
      const node = st?.activeUnitId
        ? document.querySelector(`.unit-node[data-unit-id="${st.activeUnitId}"]`) || document.querySelector(`.hex[data-q="${st.units?.find(u => u.id === st.activeUnitId)?.q}"][data-r="${st.units?.find(u => u.id === st.activeUnitId)?.r}"]`)
        : null;
      if (node) {
        node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        return { tapped: st.activeUnitId };
      }
      return null;
    });
    if (step?.done) return { trace, items: step.items };
    if (step?.clicked) trace.push(step.clicked);
    await page.waitForTimeout(700);
  }
  return { trace, items: 0, timedOut: true };
}
