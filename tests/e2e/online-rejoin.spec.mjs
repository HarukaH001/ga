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
  const { code } = await post(host, "/api/room/create", { scenario: "sleeping-leviathan", setup: { mode: "std", timing: "before", faction: "fed" } });
  expect((await post(friend, "/api/room/join", { code, setup: { faction: "zeon" } })).code).toBe(code);
  for (const [page, seat] of [[host, "fed"], [friend, "zeon"]]) {
    await page.evaluate(v => localStorage.setItem("ga-online-v1", v), JSON.stringify({ code, seat }));
    await page.goto(`/?rejoin=${code}`);
  }
  await playing(host, code, 1); await playing(friend, code, 2);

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
