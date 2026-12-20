// Drive v4: ANONYMOUS device on production — what does the user's (possibly logged-out)
// phone actually experience? PLAY modes, VS AI, history, continue.
import { chromium } from "@playwright/test";
import fs from "node:fs";

const BASE = "https://hangar.gildedwisdom.com";
const shot = (page, name) => page.screenshot({ path: `/tmp/anon-${name}.png` }).catch(() => {});

const run = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", e => errs.push("EXC: " + String(e).slice(0, 220)));

  await page.goto(BASE + "/", { timeout: 25000, waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);
  await shot(page, "1-title");
  const title = await page.evaluate(() => ({
    continueBtn: [...document.querySelectorAll("button")].some(b => /CONTINUE/.test(b.textContent) && b.offsetParent),
    offlinePill: document.body.textContent.includes("ออฟไลน์"),
    syncNote: document.body.textContent.match(/ซิงก์[^·]*·[^"]{0,30}/)?.[0] ?? null,
    meFetch: null,
  }));
  // what does /api/me look like from the page's own fetch layer?
  title.meFetch = await page.evaluate(async () => {
    const r = await fetch("/api/me", { redirect: "follow" });
    return { code: r.status, body: (await r.text()).slice(0, 80) };
  });
  console.log("TITLE:", JSON.stringify(title));

  // PLAY → VS AI (the server-backed mode)
  await page.evaluate(() => document.querySelector("#title-play")?.click());
  await page.waitForTimeout(1000);
  const modes = await page.evaluate(() => [...document.querySelectorAll("dialog button, button")].filter(b => b.offsetParent).map(b => b.textContent.trim().replace(/\s+/g, " ").slice(0, 24)));
  console.log("MODES:", JSON.stringify(modes.slice(0, 10)));
  await page.evaluate(() => [...document.querySelectorAll("button")].filter(b => b.offsetParent).find(b => /VS AI/.test(b.textContent))?.click());
  await page.waitForTimeout(1200);
  await shot(page, "2-vs-ai-clicked");
  // is VS AI disabled? what does the button state say
  const aiState = await page.evaluate(() => [...document.querySelectorAll("button")].filter(b => b.offsetParent).map(b => ({ t: b.textContent.trim().replace(/\s+/g, " ").slice(0, 20), disabled: b.disabled }))?.filter(x => /VS|AI|PLAYER|BOT/.test(x.t)));
  console.log("AI-MODE STATE:", JSON.stringify(aiState));

  // try VS BOT anyway (offline mode should still work)
  await page.evaluate(() => [...document.querySelectorAll("button")].filter(b => b.offsetParent).find(b => /VS BOT/.test(b.textContent))?.click());
  await page.waitForTimeout(1200);
  await shot(page, "3-vs-bot-after");
  console.log("ERRORS:", errs.length ? errs.slice(0, 8) : "none");
  fs.writeFileSync("/tmp/anon-report.json", JSON.stringify({ title, aiState, errs }, null, 1));
  await browser.close();
};
run().then(() => process.exit(0)).catch(e => { console.error("FATAL", String(e).slice(0, 300)); process.exit(1); });
