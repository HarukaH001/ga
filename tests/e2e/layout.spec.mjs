// Layout regression, measured not eyeballed (user 2026-12-20: จอมือถือทับกันมั่ว ตัดคำน่าเกลียด).
// Every screen the spec opens must have ZERO viewport-overflow and ZERO clipped-text elements.
// helpers.layoutIssues() returns the offenders with tag/class/text so a failure reads as a TODO.
import { test, expect } from "@playwright/test";
import { layoutIssues, fmtIssues, watchErrors, ownerSession } from "./helpers.mjs";


async function assertClean(page, screen) {
  const issues = await layoutIssues(page);
  expect(issues, `${screen}: overflow/clip\n${fmtIssues(issues)}`).toEqual([]);
}

test.describe("layout @ mobile + desktop", () => {
  for (const width of [undefined, 390]) {
    const tag = width ? "390px" : "default";

    test(`title screen clean (${tag})`, async ({ page }) => {
      if (width) await page.setViewportSize({ width, height: 844 });
      const errors = watchErrors(page);
      await page.goto("/");
      await expect(page.locator("#title-play")).toBeVisible();
      await assertClean(page, `title (${tag})`);
      // version label: the user's format "v2.0-<6hex> Fork <fork>" (visitors see no remix)
      await expect(page.locator(".title-version")).toHaveText(/^(v2\.0-[0-9a-f]{6} )?Fork /);
      expect(errors, "no page JS exceptions on the title screen").toEqual([]);
    });

    test(`PLAY dialog clean, visitor (${tag})`, async ({ page }) => {
      if (width) await page.setViewportSize({ width, height: 844 });
      await page.goto("/");
      await page.locator("#title-play").click();
      await expect(page.locator("#play-dialog")).toBeVisible();
      // visitor: VS AI is off (needs the server), VS BOT on by default
      const vsAi = page.locator(`#play-dialog button[data-v="ai"]`);
      await expect(vsAi).toBeDisabled();
      await assertClean(page, `PLAY dialog visitor (${tag})`);
    });

    test(`PLAY dialog clean, owner: VS AI on + agent rows (${tag})`, async ({ page }) => {
      if (width) await page.setViewportSize({ width, height: 844 });
  await ownerSession(page);
      await page.goto("/");
      await expect(page.locator(".title-version")).toHaveText(/v2\.0-[0-9a-f]{6} Fork /, { timeout: 15_000 }); // the session landed
      await page.locator("#title-play").click();
      await expect(page.locator("#play-dialog")).toBeVisible(); // the renderPlay crash regression (2026-12-20)
      const vsAi = page.locator(`#play-dialog button[data-v="ai"]`);
      await expect(vsAi).toBeEnabled();
      await vsAi.click();
      // agent brand + model rows render from the status models (the line-100 fix)
      await expect(page.locator("#play-dialog .home-msg", { hasText: "ยังไม่มีโมเดลให้เลือก" })).toHaveCount(0);
      await assertClean(page, `PLAY dialog owner+AI (${tag})`);
    });

    test(`SETTING dialog clean, owner (${tag})`, async ({ page }) => {
      if (width) await page.setViewportSize({ width, height: 844 });
  await ownerSession(page);
      await page.goto("/");
      await expect(page.locator(".title-version")).toHaveText(/v2\.0-[0-9a-f]{6} Fork /, { timeout: 15_000 }); // the session landed
      await page.locator("#title-settings").click();
      await expect(page.locator("#settings-dialog")).toBeVisible();
      await assertClean(page, `SETTING (${tag})`);
    });

    test(`HISTORY + game detail clean, owner (${tag})`, async ({ page }) => {
      if (width) await page.setViewportSize({ width, height: 844 });
  await ownerSession(page);
      await page.goto("/");
      await expect(page.locator(".title-version")).toHaveText(/v2\.0-[0-9a-f]{6} Fork /, { timeout: 15_000 }); // the session landed
      // the button renders once /api/history answers with the list (match-history's loader)
      const probe = await page.evaluate(async () => {
        const r = await fetch("/api/history", { cache: "no-store" });
        return { code: r.status, head: (await r.text()).slice(0, 90) };
      });
      await expect(page.locator("button", { hasText: "HISTORY" }).first()).toBeVisible({ timeout: 15_000, message: `api/history probe: ${JSON.stringify(probe)}` });
      await page.locator("button", { hasText: "HISTORY" }).first().click();
      await expect(page.locator(".mh-list")).toBeVisible({ timeout: 15_000 });
      await assertClean(page, `HISTORY list (${tag})`);
      await page.locator(".mh-list button[data-game]").first().click();
      await expect(page.locator("dialog [data-replay]")).toBeVisible({ timeout: 15_000 });
      await assertClean(page, `HISTORY detail (${tag})`);
    });
  }
});
