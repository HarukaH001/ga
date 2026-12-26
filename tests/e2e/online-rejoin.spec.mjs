// A player who leaves a running online match with the exit button gets the same seat back,
// with the "back to the room" button and by typing the room code (user 2026-12-26: "room is full").
import { test, expect } from "@playwright/test";

const player = async (browser, baseURL, token) => {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([{ name: "ga_session", value: token, url: baseURL }]);
  return context.newPage();
};
const playing = (page, code, n) => expect(page.locator("#online-bar")).toContainText(`ห้อง ${code} · คุณคือ PLAYER ${n}`, { timeout: 20_000 });
const leave = async page => {
  await page.evaluate(() => document.querySelector("#exit-btn").click());
  await page.getByRole("button", { name: "ยืนยัน", exact: true }).click();
  await expect(page.locator("body")).toHaveClass(/title-active/);
};

test("leaving an online match keeps the seat", async ({ browser, baseURL }) => {
  const host = await player(browser, baseURL, "e2e-owner-token"), friend = await player(browser, baseURL, "e2e-friend-token");
  await host.goto("/"); await friend.goto("/");
  const post = (page, path, data) => page.evaluate(async ([p, d]) => (await fetch(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(d) })).json(), [path, data]);
  const { code } = await post(host, "/api/room/create", { scenario: "sleeping-leviathan", setup: { mode: "std", timing: "before", faction: "unicorn" } });
  expect((await post(friend, "/api/room/join", { code, setup: { faction: "unicorn" } })).code).toBe(code);
  for (const [page, seat] of [[host, "fed"], [friend, "zeon"]]) {
    await page.evaluate(v => localStorage.setItem("ga-online-v1", v), JSON.stringify({ code, seat }));
    await page.goto(`/?rejoin=${code}`);
  }
  await playing(host, code, 1); await playing(friend, code, 2);

  // Both screens roll the same initiative from the room's seed, and neither shows an error box at the start.
  const roll = page => page.evaluate(() => JSON.stringify(GA_BRIDGE.state().initialInitiative ?? null));
  for (const page of [host, friend]) expect(await page.locator("dialog[open]").count()).toBe(0);
  for (let i = 0; i < 4 && await roll(host) === "null"; i++) {
    await host.locator("#game-modal.show button").last().click({ timeout: 5000 }).catch(() => {});
    await friend.locator("#game-modal.show button").last().click({ timeout: 1000 }).catch(() => {});
    await host.waitForTimeout(1200);
  }
  expect(await roll(host)).not.toBe("null");
  await expect.poll(() => roll(friend)).toBe(await roll(host));

  // A lost connection is shown on the bar and heals by itself.
  await host.route("**/api/room?**", r => r.abort());
  await expect(host.locator("#online-bar")).toContainText("การเชื่อมต่อหลุด");
  await host.unroute("**/api/room?**");
  await playing(host, code, 1);

  await leave(host);
  expect(await host.evaluate(() => GA_ONLINE.last())).toBe(code);
  await host.evaluate(() => GA_ONLINE.rejoin());
  await playing(host, code, 1);

  for (const [page, n] of [[host, 1], [friend, 2]]) {  // another device or a cleared browser: only the code
    await leave(page);
    await page.evaluate(code => { localStorage.removeItem("ga-online-v1"); GA_ONLINE.open({ code }); }, code);
    await playing(page, code, n);
  }
});
