// Old games replay by LOG (the log-replay feature exists to view every pre-snapshot game —
// user 2026-12-20: it must run to the end for ALL of them). Each fixture game's recorded log is
// walked line by line through the replay HUD; the count must read "N / N" with no JS exception.
import { test, expect } from "@playwright/test";
import { watchErrors } from "./helpers.mjs";

const OWNER_TOKEN = "e2e-owner-token";

test("every old game's log replay runs to the end", async ({ page }) => {
  test.setTimeout(300_000);
  await page.context().addCookies([{ name: "ga_session", value: OWNER_TOKEN, url: "http://127.0.0.1:8111" }]);
  const errors = watchErrors(page);
  await page.goto("/");

  const games = await page.evaluate(async () => {
    const r = await fetch("/api/history", { cache: "no-store" });
    const list = await r.json();
    return (list.games ?? list).slice(0, 40).map(g => ({ id: g.id, log: (g.log ?? []).length }));
  });
  expect(games.length, "the fixture DB seeds games").toBeGreaterThan(5);

  const walked = [];
  for (const g of games) {
    const n = await page.evaluate(async id => {
      const rec = await fetch(`/api/history/${id}`, { cache: "no-store" }).then(r => r.json());
      const lines = rec.log ?? []; // the log lives on the record, not the listing summary
      if (!lines.length) return null;
      globalThis.GA_REPLAY_OPEN(null, lines); // log-only replay: walk the recorded event lines
      const fwd = document.querySelector('#replay-hud [data-rp="fwd"]');
      for (let i = 1; i < lines.length; i++) fwd.click(); // instant walk, no timers
      const count = document.querySelector("#replay-hud .replay-count").textContent;
      document.querySelector('#replay-hud [data-rp="exit"]')?.click();
      return count;
    }, g.id);
    if (n !== null) walked.push({ id: g.id, count: n });
  }
  expect(walked.length, "games with a log were replayed").toBeGreaterThan(5);
  for (const w of walked) {
    expect(w.count, `replay of ${w.id} must reach the last line`).toMatch(/^\d+ \/ \d+$/);
    const [a, b] = w.count.split(" / ").map(Number);
    expect(a, `${w.id} walked to the end`).toBe(b);
  }
  expect(errors, "no page JS exceptions while walking every old game").toEqual([]);
});
