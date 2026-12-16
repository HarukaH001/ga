// API version of this page. remote_server.py reads the number from this file, so page and server always agree.
// Bump it only for a breaking API change (see .github/ROLLOUT.md): the old server pod keeps serving pages that
// still carry the old number until they close; after that, an old page gets HTTP 426 and reloads here.
globalThis.GA_API_VERSION = 1;
(() => {
  "use strict";
  const send = globalThis.fetch;
  if (!send || !/^https?:$/.test(location.protocol)) return;
  let told = false;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return send(input, init);
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    headers.set("X-GA-API", String(globalThis.GA_API_VERSION));
    const res = await send(input, { ...init, headers });
    if (res.status === 426 && !told) {
      told = true;
      const d = document.createElement("dialog");
      d.className = "cc-dialog";
      d.innerHTML = `<h2>มีเวอร์ชันใหม่ · New version</h2><p>เซิร์ฟเวอร์อัปเดตแล้ว หน้านี้ต้องโหลดใหม่ก่อนเล่นต่อ<br>The game was updated. Reload to continue.</p><form method="dialog"><button class="primary-btn">รับทราบ · Reload</button></form>`;
      d.addEventListener("close", () => location.reload());
      document.body.appendChild(d);
      d.showModal();
    }
    return res;
  };
})();
