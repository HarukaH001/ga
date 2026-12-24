// Friends-only access (see access.py): owner gets "Invite friend" (short one-use link to copy),
// everyone gets "Add device" (10-minute link that logs another device in as the same player),
// guests play VS AI on the owner's guest default or another model from the owner's allow list (SETTING > Agent setup).
(() => {
  const $ = s => document.querySelector(s);
  const api = (url, body) => fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" }).then(r => r.json()).catch(() => null);
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

  // Auth loss anywhere (cookie expired, revoked, logged out on another device): when Google
  // sign-in is configured the server answers anonymous /api/* with 401 + x-ga-login. Bounce the
  // whole page to /login from one place, so no screen stays silently broken.
  if (typeof globalThis.fetch === "function") {
    const nativeFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (input, init) => {
      const r = await nativeFetch(input, init);
      let path = "";
      try { path = new URL(typeof input === "string" ? input : input?.url || "", location.href).pathname; } catch {}
      let toLogin = "";
      if (path.startsWith("/api/")) {
        if (r.status === 401) toLogin = r.headers.get("x-ga-login") || "/login";
        else if (r.redirected) { try { if (new URL(r.url).pathname === "/login") toLogin = "/login"; } catch {} }
      }
      if (toLogin) location.replace(toLogin);
      return r;
    };
  }

  function inviteDialog() {
    const d = document.createElement("dialog");
    d.className = "claude-token-dialog ga-invite-dialog";
    d.innerHTML = `<form method="dialog"><h2>Invite friend · คำขอบทวิเคราะห์</h2>
      <p>ลิงก์ใช้ได้ครั้งเดียว ภายใน 7 วัน เพื่อนเปิดแล้วใส่ชื่อ จากนั้นเข้าเล่นได้ตลอด</p>
      <div class="ga-invite-models"><b>VS AI</b> <small>current enabled models</small><ul></ul></div>
      <div class="ga-invite-row"><input readonly placeholder="กด สร้างลิงก์"><button type="button" class="action-btn" data-copy disabled>Copy</button></div>
      <h3>คำขอบทวิเคราะห์</h3><ul class="ga-analysis-req"></ul>
      <h3>Players</h3><ul class="ga-users"></ul>
      <menu><button value="close">Close</button><button type="button" class="primary-btn" data-new>สร้างลิงก์</button></menu></form>`;
    const input = d.querySelector("input"), copy = d.querySelector("[data-copy]");
    const users = async () => {
      const r = await api("/api/access");
      d.querySelector(".ga-users").innerHTML = (r?.users || []).map(u => `<li>${esc(u.name)} <small>${esc(u.role)}${u.email ? " · " + esc(u.email) : ""} · ${u.devices} device(s) · ${esc(u.created)}</small> <button type="button" class="action-btn" data-dev="${esc(u.id)}">Device link</button>${u.role === "guest" ? ` <button type="button" class="action-btn" data-rm="${esc(u.id)}">Remove</button>` : ""}</li>`).join("") + (r?.pendingInvites ? `<li><small>${r.pendingInvites} link(s) not used yet</small></li>` : "");
    };
    d.querySelector("[data-new]").addEventListener("click", async () => {
      const r = await api("/api/access/invite", {});
      if (!r?.url) { input.value = r?.error || "error"; return; }
      input.value = r.url.startsWith("http") ? r.url : location.origin + r.url;
      copy.disabled = false;
      users();
    });
    copy.addEventListener("click", async () => {
      input.select();
      try { await navigator.clipboard.writeText(input.value); } catch { document.execCommand("copy"); }
      copy.textContent = "Copied";
    });
    d.querySelector(".ga-users").addEventListener("click", async e => {
      if (e.target.dataset?.dev) return linkDialog("Device link", e.target.dataset.dev);
      const id = e.target.dataset?.rm;
      if (id && confirm("Remove this player? Their browser is logged out.")) { await api("/api/access/revoke", { id }); users(); }
    });
    // Match-analysis requests from players (match-history.js): approve runs the AI in the background.
    const reqBox = d.querySelector(".ga-analysis-req");
    const requests = async () => {
      const list = await api("/api/analysis/pending");
      reqBox.innerHTML = Array.isArray(list) && list.length ? list.map(a => `<li>${esc(a.byName || "ผู้เล่น")} <small>เกม ${esc(a.saved)} · ${esc(a.scenarioName)}${a.playerName ? " · ผู้เล่น " + esc(a.playerName) : ""}</small> <span class="ga-req-btns"><button type="button" class="action-btn" data-open="${esc(a.id)}">ดูเกม</button><button type="button" class="action-btn" data-act="approve" data-id="${esc(a.id)}">อนุมัติ</button><button type="button" class="action-btn" data-act="reject" data-id="${esc(a.id)}">ไม่อนุมัติ</button></span></li>`).join("") : "<li><small>ไม่มีคำขอ</small></li>";
    };
    reqBox.addEventListener("click", async e => {
      const b = e.target.closest("button");
      if (b?.dataset.open) { d.close(); return globalThis.GA_HISTORY?.openHistory(b.dataset.open); }
      if (!b?.dataset.act) return;
      b.disabled = true;
      await api("/api/analysis", { id: b.dataset.id, action: b.dataset.act });
      requests();
    });
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
    users();
    requests();
    // Same list guests pick from (guest default first, from SETTING > Agent setup).
    api("/api/claude/status").then(st => {
      const P = globalThis.GA_CLAUDE?.PROVIDERS || {}, g = st?.guestDefault || {};
      d.querySelector(".ga-invite-models ul").innerHTML = (st?.guestAllow || []).map(e => {
        const p = Array.isArray(e) ? e[0] : e.provider, mdl = Array.isArray(e) ? e[1] : e.model;
        return `<li>${esc(P[p]?.label || p)} · ${esc(mdl)}${p === g.provider && mdl === g.model ? ` <small>(default${g.effort ? " · " + esc(g.effort) : ""})</small>` : ""}</li>`;
      }).join("") || "<li><small>none</small></li>";
    });
  }

  // A one-use link that signs another device in as this player (or, for the owner, as player id).
  async function linkDialog(title, id) {
    const r = await api("/api/access/device", id ? { id } : {});
    const url = r?.url ? (r.url.startsWith("http") ? r.url : location.origin + r.url) : (r?.error || "error");
    const d = document.createElement("dialog");
    d.className = "claude-token-dialog ga-invite-dialog";
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>
      <p>เปิดลิงก์นี้ในเครื่องใหม่ภายใน 10 นาที (ใช้ได้ครั้งเดียว) แล้วกดเข้าเล่น เครื่องนั้นจะเข้าเป็นผู้เล่นคนเดิม</p>
      <div class="ga-invite-row"><input readonly value="${esc(url)}"><button type="button" class="action-btn" data-copy>Copy</button></div>
      <menu><button value="close">Close</button></menu></form>`;
    const input = d.querySelector("input");
    d.querySelector("[data-copy]").addEventListener("click", async e => {
      input.select();
      try { await navigator.clipboard.writeText(input.value); } catch { document.execCommand("copy"); }
      e.target.textContent = "Copied";
    });
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
  }

  // Link this player to a Google account once; then /login signs them in on any device.
  function googleDialog(clientId, onLinked) {
    const d = document.createElement("dialog");
    d.className = "claude-token-dialog ga-invite-dialog";
    d.innerHTML = `<form method="dialog"><h2>Link Google</h2>
      <p>ผูกบัญชี Google ไว้ครั้งเดียว ต่อไปเข้าเครื่องไหนก็ได้ที่ <b>${esc(location.origin)}/login</b></p>
      <div class="ga-gbtn"></div><p class="ga-gmsg" aria-live="polite"></p><menu><button value="close">Close</button></menu></form>`;
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
    const msg = d.querySelector(".ga-gmsg");
    let gsiReady = false;
    const render = () => {
      if (!window.google?.accounts?.id || gsiReady) return;
      gsiReady = true;
      google.accounts.id.initialize({
        client_id: clientId,
        ux_mode: "popup",
        callback: async r => {
          const res = await api("/auth/google", { credential: r.credential });
          msg.textContent = res?.ok ? "ผูกแล้ว / Linked" : (res?.error || "error");
          if (res?.ok) {
            $("#ga-link-google")?.remove();
            onLinked?.();
          }
        }
      });
      google.accounts.id.renderButton(d.querySelector(".ga-gbtn"), { type: "standard", text: "continue_with" });
    };
    if (window.google?.accounts?.id) return render();
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener("load", render, { once: true });
      existing.addEventListener("error", () => { msg.textContent = "Could not load Google sign-in."; }, { once: true });
      return;
    }
    const sc = document.createElement("script");
    sc.src = "https://accounts.google.com/gsi/client";
    sc.async = true;
    sc.defer = true;
    sc.onload = render;
    sc.onerror = () => { msg.textContent = "Could not load Google sign-in."; };
    document.head.appendChild(sc);
  }

  // Version labels: "<our build> Fork <upstream version in index.html>" (user 2026-12-20:
  // our build first, like "v2.0-abc123 Fork Beta15.7.20").
  const version = remix => document.querySelectorAll(".title-version,.build-version").forEach(el => {
    el.dataset.fork ??= el.textContent.trim();
    el.textContent = `${remix ? `${remix} ` : ""}Fork ${el.dataset.fork}`;
  });
  // Deploy self-heal (user 2026-12-20): a tab left open across a deploy keeps running the old JS, so
  // new buttons (the mid-game model switch, the fallback picker) never appear in a continued game.
  // When the tab comes back into view, compare the server's build with ours: auto-reload from the
  // title screen where nothing is in flight, otherwise offer a one-tap reload banner.
  let bootRemix = null, bootClient = null;
  const staleBanner = () => {
    if (document.getElementById("ga-stale")) return;
    const b = document.createElement("button");
    b.id = "ga-stale";
    b.type = "button";
    b.textContent = "เกมอัปเดตเวอร์ชันใหม่ — แตะเพื่อรีโหลด (เซฟเดิมกลับมาได้)";
    b.onclick = () => location.reload();
    document.body.appendChild(b);
  };
  // user 2026-12-21: a device whose session the server no longer knows gets 404 on EVERY /api
  // call — VS AI disables, CONTINUE/history/sync vanish — and until now the page said nothing,
  // which read as "everything is broken". Say what happened and offer the way back in.
  const sessionBanner = why => {
    if (document.getElementById("ga-session-out")) return;
    const b = document.createElement("button");
    b.id = "ga-session-out";
    b.type = "button";
    b.textContent = why === "offline"
      ? "☁ เชื่อมเซิร์ฟเวอร์ไม่ได้ — โหมดออนไลน์ (VS AI · ประวัติ · เซฟอัตโนมัติ) ปิดอยู่ชั่วคราว"
      : "เซสชันหมดอายุ — โหมดออนไลน์ (VS AI · ประวัติ · เซฟอัตโนมัติ) ปิดอยู่ · แตะเพื่อล็อกอินใหม่";
    b.onclick = () => location.replace("/login");
    document.body.appendChild(b);
  };
  const sessionCheck = async () => {
    if (!document.body.classList.contains("title-active")) return; // in-match: the offline pill already tells the player
    let r = null;
    try { r = await fetch("/api/me", { cache: "no-store" }); } catch { return sessionBanner("offline"); }
    if (r && r.status === 401) { location.replace(r.headers.get("x-ga-login") || "/login"); return; }
    if (r && (r.status === 404 || r.status === 403)) sessionBanner("loggedout");
  };

  document.addEventListener("visibilitychange", async () => {
    if (document.hidden || !bootRemix) return;
    const me = await api("/api/me").catch(() => null);
    if (!me?.remix || (me.remix === bootRemix && me.client === bootClient)) { if (!me?.remix) sessionCheck(); return; }
    if (document.body.classList.contains("title-active") || !globalThis.GA_BRIDGE?.state?.()) location.reload();
    else staleBanner();
  });
  version();
  api("/api/me").then(me => {
    bootRemix = me?.remix || null;
    bootClient = me?.client || null;
    version(me?.remix);
    if (!me?.role) { sessionCheck(); return; } // not served by remote_server.py / session gone: explain instead of silence
    document.body.classList.add(me.role === "owner" ? "ga-owner" : "ga-guest");
    const box = $(".title-menu-account"); // SETTING > Account (index.html)
    if (!box) return;
    let isGoogleLinked = !!me.google;
    const add = (text, fn, id) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "action-btn"; b.textContent = text;
      if (id) b.id = id;
      b.addEventListener("click", fn);
      box.appendChild(b);
    };
    if (me.role === "owner") add("Invite friend · คำขอ", inviteDialog, "ga-admin-btn"); // match-history.js adds the pending-request count
    add("Add device", () => linkDialog("Add device"));
    if (me.googleClientId && !isGoogleLinked) {
      add("Link Google", () => googleDialog(me.googleClientId, () => { isGoogleLinked = true; }), "ga-link-google");
    }
    // Log out = forget this device only; without a linked Google account the way back is a new invite or device link.
    add("Log out", () => globalThis.GA_CUSTOM_UI.confirm(
      isGoogleLinked ? "ออกจากระบบเครื่องนี้? (เข้าใหม่ด้วย Google ได้)" : "ออกจากระบบเครื่องนี้? ยังไม่ได้ผูก Google: ต้องใช้ลิงก์เชิญหรือ Add device จากเครื่องอื่นเพื่อเข้าใหม่",
      () => api("/api/logout", {}).then(() => location.replace("/login"))
    ));
  });

  const style = document.createElement("style");
  style.textContent = `
    .ga-invite-row{display:flex;gap:6px}.ga-invite-row input{flex:1;margin:0}
    .ga-users{list-style:none;padding:0;margin:4px 0;max-height:30dvh;overflow:auto}.ga-users li{padding:3px 0}.ga-users small{color:#8fa9bf}
    .ga-analysis-req{list-style:none;padding:0;margin:4px 0;max-height:30dvh;overflow:auto}.ga-analysis-req li{padding:3px 0}.ga-analysis-req small{color:#8fa9bf}.ga-req-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:3px}
    .ga-invite-dialog h3{margin:10px 0 2px;font-size:.9rem;color:#d9b76a}`;
  document.head.appendChild(style);
  globalThis.GA_ACCESS = { admin: inviteDialog };
  const staleStyle = document.createElement("style");
  staleStyle.textContent = `#ga-stale{position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:10001;padding:8px 14px;border-radius:12px;background:#e0b030;color:#111;font:700 13px system-ui;border:0;cursor:pointer}`;
  document.head.appendChild(staleStyle);
})();