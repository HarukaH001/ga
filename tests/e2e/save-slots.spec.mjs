/* 3 games in progress (user 2026-12-26): CONTINUE lists them; the save from before slots is slot 1. */
import { test, expect } from "@playwright/test";
import { startMatch, reachMenu } from "./match-helper.mjs";
import { layoutIssues, fmtIssues, ownerSession, watchErrors } from "./helpers.mjs";

const KEYS = ["ga-save-v1", "ga-save-v1:1", "ga-save-v1:2"];
const ids = page => page.evaluate(keys => keys.map(k => { const s = JSON.parse(localStorage.getItem(k) || "null"); return s && JSON.parse(s.body).state.startedAt; }), KEYS);
const slot = i => `.slot-dialog [data-slot="${i}"]`;
const empty = page => page.evaluate(async () => { for (const k of Object.keys(localStorage)) if (/^ga-(save|train|replay)-v1/.test(k)) localStorage.removeItem(k); await new Promise(r => setTimeout(r, 1500)); });

test("three matches in progress, a fourth asks which one to replace", async ({ page }, info) => {
  await ownerSession(page);
  const errors = watchErrors(page);
  await page.goto("/");
  await page.waitForTimeout(1000);
  await empty(page); // both projects share the seeded account
  await startMatch(page);
  await reachMenu(page);
  await expect.poll(async () => (await ids(page))[0]).toBeTruthy();
  const [first] = await ids(page);
  // two more games: copies of this save under other ids (starting them by hand only repeats the menu)
  await page.waitForTimeout(1500);
  await page.evaluate(id => { for (const i of [1, 2]) {
    const s = JSON.parse(localStorage.getItem("ga-save-v1")), g = JSON.parse(s.body);
    g.state.startedAt = id + i; g.state.vp.fed = i * 10;
    localStorage.setItem(`ga-save-v1:${i}`, JSON.stringify({ ...s, body: JSON.stringify(g) }));
  } }, first);
  await expect.poll(() => page.evaluate(() => GA_SYNC.state().dirty), { timeout: 15000 }).toBe(0); // the server takes the new keys
  await page.goto("/");
  await expect(page.locator("#title-continue")).toContainText("(3/3)");
  await page.waitForTimeout(1200);
  expect(fmtIssues((await layoutIssues(page)).filter(i => /CONTINUE|PLAY|TEAM|SETTING/.test(i.text)))).toBe("");
  await page.screenshot({ path: info.outputPath("title.png") });

  // slot 2 goes on in slot 2 and leaves the others alone
  const before = await page.evaluate(k => k.map(x => localStorage.getItem(x)), KEYS);
  await page.locator("#title-continue").click();
  await expect(page.locator(".slot-dialog .action-btn")).toHaveCount(3);
  expect(fmtIssues((await layoutIssues(page)).filter(i => /P1 R/.test(i.text)))).toBe("");
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("list.png") });
  await page.locator(slot(1)).click();
  await expect.poll(() => page.evaluate(() => GA_BRIDGE.state()?.vp.fed), { timeout: 15000 }).toBe(10);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("ga-save-v1:1"))).not.toBe(before[1]);
  const after = await page.evaluate(k => k.map(x => localStorage.getItem(x)), KEYS);
  expect([after[0], after[2]]).toEqual([before[0], before[2]]);
  expect(await ids(page)).toEqual([first, first + 1, first + 2]);
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem("ga-replay-v1:1"))).toBe(true);

  // a fourth game: closing the dialog keeps all three, picking slot 3 replaces only that one
  await page.goto("/");
  await page.evaluate(() => document.querySelector("#title-one-player").click());
  await page.getByRole("button", { name: /E\.F\.S\.F\./ }).first().click();
  await page.getByRole("button", { name: /^ZEON/ }).first().click();
  const map = page.getByRole("button", { name: /SLEEPING LEVIATHAN/ }).first();
  await map.click();
  await expect(page.locator(".slot-dialog .action-btn")).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("full.png") });
  await page.locator(".slot-dialog [data-close]").click();
  expect(await ids(page)).toEqual([first, first + 1, first + 2]);
  await map.click();
  await page.locator(slot(2)).click();
  await expect.poll(() => page.evaluate(() => GA_BRIDGE.state()?.status), { timeout: 15000 }).toBe("playing");
  await reachMenu(page);
  await expect.poll(async () => (await ids(page))[2] > first + 2, { timeout: 15000 }).toBe(true);
  expect((await ids(page)).slice(0, 2)).toEqual([first, first + 1]);
  expect(errors).toEqual([]);
  await empty(page);
});
