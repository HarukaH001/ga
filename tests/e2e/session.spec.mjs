/* A device the server no longer knows (expired/garbled session cookie) gets 404 on every
   /api call. Before 2026-12-21 the page stayed silent — VS AI disabled, no CONTINUE, empty
   history — which read as "everything is broken". The page must SAY it and offer /login. */
import { test, expect } from "@playwright/test";

test.describe("logged-out device", () => {
  test("the title screen explains the dead session instead of staying silent", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1600);
    const me = await page.evaluate(async () => ({ code: (await fetch("/api/me", { cache: "no-store" })).status }));
    expect(me.code, "anonymous /api/me must be rejected by the gate").toBe(404);
    await expect(page.locator("#ga-session-out"), "the session banner must appear").toBeVisible();
    const text = await page.locator("#ga-session-out").textContent();
    expect(text, "the banner must name the affected modes").toMatch(/VS AI/);
    expect(text).toMatch(/เซสชัน|ล็อกอิน/);
  });

  test("the PLAY dialog still offers the offline modes", async ({ page }) => {
    await page.goto("/");
    await page.waitForTimeout(1400);
    await page.evaluate(() => document.querySelector("#title-play")?.click());
    // poll: the modes dialog can lag behind the title intro on desktop
    let state = null;
    for (let i = 0; i < 16 && !state; i++) {
      await page.waitForTimeout(500);
      state = await page.evaluate(() => {
        const bot = [...document.querySelectorAll("button")].find(b => /VS BOT/.test(b.textContent) && b.offsetParent);
        if (!bot) return null;
        return {
          bot: !bot.disabled,
          ai: [...document.querySelectorAll("button")].find(b => /VS AI/.test(b.textContent) && b.offsetParent)?.disabled,
        };
      });
    }
    expect(state, "the modes dialog must open").toBeTruthy();
    expect(state.bot, "VS BOT must stay playable offline").toBe(true);
    expect(state.ai, "VS AI must stay disabled without a session").toBe(true);
  });

  test("the login page points to the invite link when Google is unconfigured", async ({ page }) => {
    await page.goto("/login");
    const body = await page.evaluate(() => document.body.textContent);
    expect(body).toMatch(/\/i\/|ลิงก์เชิญ|device link/i);
  });

  test("a 401 login-required answer bounces the page to /login", async ({ page }) => {
    await page.route("**/api/me", route => route.fulfill({
      status: 401,
      contentType: "application/json",
      headers: { "x-ga-login": "/login" },
      body: JSON.stringify({ error: "login required", login: "/login" }),
    }));
    await page.goto("/");
    await page.waitForURL("**/login", { timeout: 5000 });
    await expect(page.locator("body")).toContainText(/\/i\/|ลิงก์เชิญ|device link/i);
  });
});
