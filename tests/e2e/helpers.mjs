// Layout-regression helpers: find every element that overflows the viewport horizontally or
// clips its own text, with a selector-ish hint and the offending text — the numeric version of
// "จอมือถือทับกัน / ตัดคำ" (user 2026-12-20). Specs assert the list stays empty.
export async function layoutIssues(page) {
  return await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const bad = [];
    for (const el of document.querySelectorAll("body *")) {
      if (!(el instanceof HTMLElement) || el.closest("svg")) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.position === "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      // 1) sticks out of the viewport
      if (r.right > vw + 1 || r.left < -1) {
        bad.push({ kind: "viewport-overflow", right: Math.round(r.right), vw, tag: el.tagName, cls: el.className && String(el.className).slice(0, 60), text: (el.textContent || "").trim().slice(0, 60) });
        continue;
      }
      // 2) own text clipped horizontally (the ugly mid-word cut) — only leaf-ish nodes
      const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
      if (hasText && el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== "visible") {
        bad.push({ kind: "text-clip", sw: el.scrollWidth, cw: el.clientWidth, tag: el.tagName, cls: el.className && String(el.className).slice(0, 60), text: (el.textContent || "").trim().slice(0, 60) });
      }
    }
    // dedupe: keep the outermost offender per kind+cls
    const seen = new Set();
    return bad.filter(b => { const k = b.kind + "|" + b.cls + "|" + b.text; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 40);
  });
}

export function fmtIssues(issues) {
  return issues.map(i => `${i.kind} ${i.tag}.${i.cls} "${i.text}"`).join("\n");
}

// Collect page JS exceptions (pageerror) — the "silent dead UI" detector. Visitor 404 resource
// logs are expected and filtered by the caller.
export function watchErrors(page) {
  const errors = [];
  page.on("pageerror", e => errors.push(String(e?.message || e)));
  return errors;
}

// The seeded owner session, set before any page script runs (a context cookie set mid-flight
// raced the first /api/me once and the signed-in UI never rendered).
export const OWNER_TOKEN = "e2e-owner-token";
export function ownerSession(page) {
  return page.addInitScript(token => {
    document.cookie = "ga_session=" + token + "; path=/; max-age=86400";
  }, OWNER_TOKEN);
}
