// Friends-only access (see access.py): owner gets "Invite friend" (short one-use link to copy),
// guests get VS CLAUDE locked to Haiku medium (model/effort/token controls hidden).
(() => {
  const $ = s => document.querySelector(s);
  const api = (url, body) => fetch(url, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" }).then(r => r.json()).catch(() => null);
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

  function inviteDialog() {
    const d = document.createElement("dialog");
    d.className = "claude-token-dialog ga-invite-dialog";
    d.innerHTML = `<form method="dialog"><h2>Invite friend</h2>
      <p>ลิงก์ใช้ได้ครั้งเดียว ภายใน 7 วัน เพื่อนเปิดแล้วใส่ชื่อ จากนั้นเข้าเล่นได้ตลอด (VS CLAUDE ใช้ Haiku medium)</p>
      <div class="ga-invite-row"><input readonly placeholder="กด สร้างลิงก์"><button type="button" class="action-btn" data-copy disabled>Copy</button></div>
      <h3>Players</h3><ul class="ga-users"></ul>
      <menu><button value="close">Close</button><button type="button" class="primary-btn" data-new>สร้างลิงก์</button></menu></form>`;
    const input = d.querySelector("input"), copy = d.querySelector("[data-copy]");
    const users = async () => {
      const r = await api("/api/access");
      d.querySelector(".ga-users").innerHTML = (r?.users || []).map(u => `<li>${esc(u.name)} <small>${esc(u.role)} · ${esc(u.created)}</small>${u.role === "guest" ? ` <button type="button" class="action-btn" data-rm="${esc(u.id)}">Remove</button>` : ""}</li>`).join("") + (r?.pendingInvites ? `<li><small>${r.pendingInvites} link(s) not used yet</small></li>` : "");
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
      const id = e.target.dataset?.rm;
      if (id && confirm("Remove this player? Their browser is logged out.")) { await api("/api/access/revoke", { id }); users(); }
    });
    d.addEventListener("close", () => d.remove());
    document.body.appendChild(d);
    d.showModal();
    users();
  }

  api("/api/me").then(me => {
    if (!me?.role) return; // not served by remote_server.py
    document.body.classList.add(me.role === "owner" ? "ga-owner" : "ga-guest");
    if (me.role !== "owner") return;
    let tries = 0;
    const t = setInterval(() => { // claude-ai.js adds the title buttons after its own status call
      const box = $(".claude-title-buttons");
      if (box || ++tries > 40) clearInterval(t);
      if (!box) return;
      const b = document.createElement("button");
      b.type = "button"; b.className = "action-btn"; b.textContent = "Invite friend";
      b.addEventListener("click", inviteDialog);
      box.appendChild(b);
    }, 250);
  });

  const style = document.createElement("style");
  style.textContent = `
    body.ga-guest #title-claude-provider,body.ga-guest #title-claude-model,body.ga-guest #title-claude-effort,body.ga-guest #title-claude-token{display:none}
    .ga-invite-row{display:flex;gap:6px}.ga-invite-row input{flex:1;margin:0}
    .ga-users{list-style:none;padding:0;margin:4px 0;max-height:30dvh;overflow:auto}.ga-users li{padding:3px 0}.ga-users small{color:#8fa9bf}
    .ga-invite-dialog h3{margin:10px 0 2px;font-size:.9rem;color:#d9b76a}`;
  document.head.appendChild(style);
})();
