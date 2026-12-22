// API version of this page; remote_server.py reads both lines below, so page and server always agree.
// Breaking change of /api/* (see .github/ROLLOUT.md): bump GA_API_VERSION and put the old number in
// GA_API_DEPRECATED, keeping the server code for it. A deploy sends every call to the new server at once;
// pages of a deprecated version are still served and offered a reload at a quiet moment (not mid-game).
// Once no page has used it for a while (/healthz deprecatedLastUsed), delete it here and its server code:
// a page still on it then gets HTTP 426, shows "new version" and reloads after the player taps OK.
globalThis.GA_API_VERSION = 2;
globalThis.GA_API_DEPRECATED = [1];
(() => {
  "use strict";
  const send = globalThis.fetch;
  if (!send || !/^https?:$/.test(location.protocol)) return;
  let shown = false, pending = false;
  function notice(text) {
    if (shown) return;
    shown = true;
    const d = document.createElement("dialog");
    d.className = "cc-dialog";
    d.innerHTML = `<h2>มีเวอร์ชันใหม่ · New version</h2><p>${text}</p><form method="dialog"><button class="primary-btn">รับทราบ · Reload</button></form>`;
    d.addEventListener("close", () => location.reload());
    document.body.appendChild(d);
    d.showModal();
  }
  // Deprecated: wait until no game is running (title screen, or the game has ended), then offer the reload.
  setInterval(() => {
    const st = globalThis.GA_BRIDGE?.state?.();
    if (pending && (document.body.classList.contains("title-active") || !st || st.status !== "playing"))
      notice("เกมอัปเดตแล้ว โหลดหน้าใหม่เพื่อใช้เวอร์ชันล่าสุด<br>The game was updated. Reload to get the new version.");
  }, 3000);
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return send(input, init);
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    headers.set("X-GA-API", String(globalThis.GA_API_VERSION));
    const res = await send(input, { ...init, headers });
    if (res.headers.get("X-GA-API-Deprecated")) pending = true;
    // Session gone (logged out here or on another tab, or removed by the owner): the server 303s a GET to
    // /login; without this the title screen stays up with every button silently failing.
    if (res.redirected && new URL(res.url).pathname === "/login") location.replace("/login");
    if (res.status === 426) notice("เซิร์ฟเวอร์อัปเดตแล้ว หน้านี้ต้องโหลดใหม่ก่อนเล่นต่อ<br>The game was updated. Reload to continue.");
    return res;
  };
})();
