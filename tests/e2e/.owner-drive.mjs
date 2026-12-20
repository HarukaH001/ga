// Drive v3: precise steps with DOM dumps + screenshots, as the owner on PRODUCTION.
// Focus: HISTORY list, opening a recovered game, CONTINUE (the saved match), and any rematch.
import { chromium } from "@playwright/test";
import fs from "node:fs";

const BASE = "https://hangar.gildedwisdom.com";
const shot = (page, name) => page.screenshot({ path: `/tmp/od3-${name}.png` }).catch(() => {});
const dump = (page, sel) => page.evaluate(s => [...document.querySelectorAll(s)].map(e => ({
  tag: e.tagName, cls: String(e.className).slice(0, 40), txt: e.textContent.replace(/\s+/g, " ").trim().slice(0, 70),
})), sel);

const run = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addCookies([{ name: "ga_session", value: process.env.GA_TOKEN, domain: new URL(BASE).hostname, path: "/", httpOnly: true, secure: true, sameSite: "Lax" }]);
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", e => errs.push("EXC: " + String(e).slice(0, 220)));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load/.test(m.text())) errs.push("CON: " + m.text().slice(0, 150)); });

  await page.goto(BASE + "/", { timeout: 25000, waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);

  // HISTORY: the title hotspot/label — find it by its exact text
  console.log("TITLE buttons:", JSON.stringify(await dump(page, ".title-hotspot, .home-menu button")).slice(0, 600));
  await page.evaluate(() => [...document.querySelectorAll("button")].filter(b => b.offsetParent).find(b => (b.textContent || "").includes("HISTORY") || (b.getAttribute("aria-label") || "").includes("ประวัติ"))?.click());
  await page.waitForTimeout(2600);
  await shot(page, "1-history");
  console.log("HISTORY page:", JSON.stringify(await dump(page, ".mh-card, .mh-row, [class*=history] button, [class*=history] a")).slice(0, 900));

  // open the first game row (recovered g3 should be near the top)
  const opened = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("button, a, [role=button]")].filter(b => b.offsetParent && /2026|Round|VP|กู้คืน/.test(b.textContent));
    if (!rows.length) return null;
    rows[0].click();
    return rows[0].textContent.replace(/\s+/g, " ").trim().slice(0, 80);
  });
  console.log("OPENED:", opened);
  await page.waitForTimeout(2600);
  await shot(page, "2-game-view");
  console.log("GAME VIEW:", JSON.stringify(await dump(page, "button, .modal-card")).slice(0, 700));

  // back to title: try CONTINUE (the restored save)
  await page.evaluate(() => [...document.querySelectorAll("button")].filter(b => b.offsetParent).find(b => (b.textContent || "").includes("×") || /Close|ปิด/.test(b.getAttribute("aria-label") || ""))?.click());
  await page.waitForTimeout(900);
  await page.evaluate(() => [...document.querySelectorAll("button")].filter(b => b.offsetParent).find(b => /CONTINUE|เล่นต่อ/.test(b.textContent))?.click());
  await page.waitForTimeout(3500);
  await shot(page, "3-continue");
  const cont = await page.evaluate(() => {
    const st = globalThis.GA_BRIDGE?.state?.();
    return { status: st?.status ?? "none", units: st?.units?.length ?? 0, phase: st?.phase, round: st?.round, vp: st?.vp };
  });
  console.log("CONTINUE:", JSON.stringify(cont));
  console.log("ERRORS:", errs.length ? errs.slice(0, 10) : "none");
  fs.writeFileSync("/tmp/od3-report.json", JSON.stringify(errs, null, 1));
  await browser.close();
};
run().then(() => process.exit(0)).catch(e => { console.error("FATAL", String(e).slice(0, 300)); process.exit(1); });
