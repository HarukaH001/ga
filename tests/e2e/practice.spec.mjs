// HISTORY → thinking time → timed drill: the board of a recorded turn is shown, a plan is taken and judged,
// nothing is played or saved, and leaving goes back to the dashboard.
import { test, expect } from "@playwright/test";
import { watchErrors, ownerSession, layoutIssues, fmtIssues } from "./helpers.mjs";
import { startMatch, reachMenu } from "./match-helper.mjs";

test("time dashboard and a drill, through the real buttons", async ({ page }) => {
  await ownerSession(page);
  const errors = watchErrors(page);
  await startMatch(page);
  await reachMenu(page);
  const { body, side } = await page.evaluate(() => { const s = GA_BRIDGE.state(); return { body: GA_BRIDGE.replayLog().at(-1).body, side: s.units.find(u => u.id === s.activeUnitId).team }; });
  const turn = { i: 0, p: 2, r: 1, unit: "Gundam", ms: 95000, changed: ["hit"] };
  const game = { id: "g1", saved: "2026-12-27 10:00:00", mode: "ai", scenarioName: "Sleeping Leviathan", winner: "fed", mine: true, vp: { fed: 9, zeon: 3 },
    sides: { fed: { name: "A", player: side === "fed" ? "human" : "bot" }, zeon: { name: "B", player: side === "zeon" ? "human" : "bot" } }, turns: { fed: { ms: 0, p1: 0, turns: [] }, zeon: { ms: 0, p1: 0, turns: [] }, [side]: { ms: 95000, p1: 0, turns: [turn] } } };
  await page.route("**/api/turns", r => r.fulfill({ json: [game] }));
  await page.route("**/api/turns/g1/0", r => r.fulfill({ json: { body, log: ["P2 R1: A — Gundam เริ่ม Activation", "P2 R1: Gundam ยืนยัน Advance ที่ Hex 1,1"] } }));
  await page.goto("/");
  const saved = await page.evaluate(() => localStorage.getItem("ga-save-v1"));
  const posts = [];
  page.on("request", r => { if (r.method() === "POST" && /\/api\/(claude|history)/.test(r.url())) posts.push(r.url()); });
  await page.getByRole("button", { name: /HISTORY/ }).first().click();
  await page.locator('[data-mh="time"]').click();
  await expect(page.locator(".pr-tiles")).toContainText("1:35");
  const issues = (await layoutIssues(page)).filter(i => /^pr-|mh-/.test(i.cls || ""));
  expect(issues, fmtIssues(issues)).toEqual([]);
  await page.locator('.pr-go [data-drill="any"]').click();
  await page.locator('[data-d="start"]').click({ timeout: 30_000 });
  const hex = await page.evaluate(() => { const s = GA_BRIDGE.state(), u = s.units.find(x => x.id === s.activeUnitId); return [...GA_ENGINE.reachable(s, u, 3).keys()][0].split(","); });
  await page.evaluate(([q, r]) => document.querySelector(`#board .hex[data-q="${q}"][data-r="${r}"] polygon`).dispatchEvent(new MouseEvent("click", { bubbles: true })), hex);
  await expect(page.locator("#board .drill-move")).toHaveCount(1);
  const serial = () => page.evaluate(() => JSON.stringify([GA_BRIDGE.state().activation, GA_BRIDGE.state().history.length]));
  const before = await serial();
  await page.locator('#drill-hud [data-tool*="energize"]').click();
  await page.locator('[data-d="send"]').click();
  await expect(page.locator("#drill-hud h4").first()).toBeVisible({ timeout: 40_000 });
  await expect(page.locator("#drill-hud")).toContainText(`เดินไป ${hex.join(",")} → Energize`);
  await expect(page.locator("#drill-hud ol > li")).not.toHaveCount(0);
  expect(await serial()).toBe(before);
  await page.locator('[data-d="exit"]').click();
  await expect(page.locator(".pr-go")).toContainText("ซ้อมแล้ว 1 ข้อ");
  await expect(page.locator("#drill-hud")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("ga-save-v1"))).toBe(saved);
  expect(posts).toEqual([]);
  expect(errors).toEqual([]);
});
