// VS CLAUDE: Claude plays the AI side of a 1 Player game, through the LAN
// server remote_server.py. The game engine asks GA_CLAUDE.ask(kind, payload)
// at each decision (squad, advance, action, response) and carries out the
// answer itself; Claude never clicks the UI, and its hand stays hidden.
(function () {
  "use strict";
  const B = () => globalThis.GA_BRIDGE;
  const C = () => globalThis.GA_CUSTOM;
  const $ = s => document.querySelector(s);
  let squadError = "", squadBusy = false;
  const playing = () => !!B()?.claudeMatch() && !document.body.classList.contains("title-active");

  const weaponText = w => `${w.name} TL${w.timeline} R${w.range ?? (w.aoe ? "AoE" : "-")} S${w.strength}${w.critical ? " crit:" + w.critical : ""}${w.effect ? " eff:" + w.effect : ""}`;
  const abilityText = u => [u.command && `Command 1 ${u.command.name} (${u.command.energy ?? 0} Energy): ${u.command.textEn || u.command.text || ""}`,
    u.command2 && `Command 2 ${u.command2.name} (${u.command2.energy ?? 0} Energy): ${u.command2.textEn || u.command2.text || ""}`,
    u.ongoing && `Ongoing ${u.ongoing.name}: ${u.ongoing.textEn || u.ongoing.text || ""}`].filter(Boolean);

  function unitView(u, st) {
    return {
      id: u.id, name: u.name, team: u.team, zone: u.zone, q: u.q, r: u.r,
      hp: u.hp, maxHp: u.maxHp, vp: u.vp, nextAt: u.nextAt,
      energy: u.energy, upgrades: u.upgrades,
      statuses: Object.keys(u.statuses || {}).filter(k => u.statuses[k]),
      active: u.id === st.activeUnitId || undefined,
    };
  }

  // Static map. Hex grid is odd-q (odd columns shifted down half a hex).
  function mapView() {
    const m = globalThis.GA_DATA?.map || {};
    return { id: m.id, name: m.name, cols: m.cols, rows: m.rows, layout: "odd-q columns, odd q shifted down half a hex", bases: m.featureCoordinates?.bases, elevation1: m.elevation1, elevation2: m.elevation2, water: m.water };
  }

  function rosterOf(faction) {
    const D = globalThis.GA_DATA;
    const custom = D.customTeams?.[faction];
    const units = custom ? custom.units.map(id => D.units.find(u => u.id === id)) : D.units.filter(u => u.team === faction);
    return { team: D.teams?.[faction]?.name || faction, units: units.map(u => `${u.name} (HP ${u.hp}, VP ${u.vp}, TL ${u.tl})`) };
  }

  // Real printed cards only (Classic DEMO cards are not tournament legal).
  function catalog() {
    const c = C();
    return {
      units: c.units.filter(u => !c.isDemo(u)).map(u => ({ id: u.id, name: u.name, hp: u.hp, vp: u.vp, startTL: u.tl, traits: c.traits(u.id), weapons: (u.weapons || []).map(weaponText), abilities: abilityText(u) })),
      tactics: c.tactics.filter(t => !c.isDemo(t)).map(t => { const r = c.requirement(t); return `${t.id}: ${t.name} [${t.timing}] needs ${r.kind === "universal" ? "nothing" : r.kind + " " + r.label} - ${(t.textEn || t.text || "").slice(0, 220)}`; }),
    };
  }

  function squadPayload() {
    const first = B().firstFaction?.();
    return {
      step: "squad",
      rules: "Build the strongest legal squad: exactly 3 units (no duplicate unit ids unless it has the Mass Produced trait) and exactly 9 different Tactics cards; a signature card needs its unit, a trait card needs a unit with that trait. Real printed cards only.",
      opponent: first ? rosterOf(first) : "unknown",
      scenario: "chosen after both squads (Sleeping Leviathan or Azure Fang)",
      lastSquadError: squadError || undefined,
      catalog: catalog(),
    };
  }

  // What Claude may know: the board, both squads, its own hand only.
  function gameState() {
    const st = B().state(), me = B().aiTeam(), foe = me === "fed" ? "zeon" : "fed";
    return {
      you: me, phase: st.phase, round: st.round, vp: st.score || st.vp, timelineMarker: st.timeline ?? st.marker,
      activeUnit: B().activeUnit()?.name,
      units: st.units.map(u => unitView(u, st)),
      garrisons: (st.garrisons || []).map(g => ({ id: g.id, team: g.team, q: g.q, r: g.r, hp: g.hp })),
      rws: (st.rws || []).filter(r => r.zone === "board").map(r => ({ id: r.id, name: r.name, team: r.team, q: r.q, r: r.r })),
      energyTokens: (st.energy || []).map(x => [x.q, x.r]),
      upgradeTokens: (st.upgrades || []).map(x => [x.q, x.r, x.type].filter(v => v !== undefined)),
      objectives: (st.objectives || []).map(o => ({ id: o.id, q: o.q, r: o.r, owner: o.owner ?? o.team ?? null, carrierId: o.carrierId || undefined })),
      yourHand: (st.hands?.[me] || []).map(id => { const c = B().getTactic(id, me); return `${id}: ${c?.name} [${c?.timing || ""}]`; }),
      // Who acts next: lowest Timeline first (ties alternate, last actor goes last).
      activationOrder: st.units.filter(u => u.zone !== "out").sort((a, b) => a.nextAt - b.nextAt).map(u => `${u.name} (${u.team === me ? "yours" : "enemy"}) TL${u.nextAt}`),
            opponentHandSize: (st.hands?.[foe] || []).length,
      log: (st.log || []).slice(0, 8),
      // Same for the whole game: the server puts it in the cached system prompt.
      fixed: { map: mapView(), unitCards: Object.fromEntries(st.units.map(u => [u.id, { weapons: (u.weapons || []).map(weaponText), abilities: abilityText(u) }])) },
    };
  }

  function playSquad(squad) {
    const c = C(), D = globalThis.GA_DATA;
    const t = { name: String(squad?.name || "Claude").replace(/[<>&"'`]/g, "").slice(0, 30) || "Claude", units: squad?.units, deck: squad?.deck, icon: "" };
    const demo = [...(t.units || []).map(id => c.U.get(id)), ...(t.deck || []).map(id => c.T.get(id))].some(x => x && c.isDemo(x));
    const issue = c.validate(t) || (demo ? "Use real printed cards only (no Classic DEMO cards)." : "");
    if (issue) { squadError = issue; return false; }
    squadError = "";
    D.customTeams = { ...(D.customTeams || {}), "custom-claude": c.clean(t) };
    D.teams["custom-claude"] = { name: t.name, short: t.name, color: "#d9b76a", icon: D.units.find(u => u.id === t.units[0])?.icon || c.DEFAULT_ICON, phaseTwoTacticDraw: 3 };
    D.tacticDecks["custom-claude"] = [...t.deck];
    B().chooseFaction("custom-claude");
    return true;
  }

  async function post(path, body) {
    try { return await (await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json(); }
    catch { return null; }
  }

  async function ask(kind, payload) {
    statusPill.textContent = kind === "squad" ? "Claude is building its squad…" : "Claude is thinking…";
    const res = await post("/api/claude/ask", { kind, payload, state: kind === "squad" ? undefined : gameState() });
    if (res?.error) console.warn("Claude:", res.error);
    return res && !res.error ? res : null;
  }
  globalThis.GA_CLAUDE = { ask };

  // After a VS CLAUDE game, send the whole game log (both sides) so the server can
  // update Claude's playbook, the knowledge it carries from game to game.
  let lastStatus = "";
  setInterval(() => {
    const st = B()?.state(), status = st?.status || "";
    if (status === "finished" && lastStatus === "playing" && B().claudeMatch()) {
      const me = B().aiTeam(), foe = me === "fed" ? "zeon" : "fed";
      const squad = team => st.units.filter(u => u.team === team).map(u => u.name).join(", ");
      post("/api/claude/review", { result: { claudeVP: st.vp[me], humanVP: st.vp[foe], map: globalThis.GA_DATA?.map?.name, claudeSquad: squad(me), humanSquad: squad(foe), claudeTactics: globalThis.GA_DATA?.tacticDecks?.["custom-claude"] }, log: st.history || [] });
    }
    lastStatus = status;
  }, 2000);

  // Claude picks its squad on the second team step of a 1 Player game.
  async function squadTick() {
    if (squadBusy || !B()?.claudeMatch() || !$("#faction-select.show.opponent-step")) return;
    squadBusy = true;
    document.body.classList.add("claude-thinking");
    try {
      for (let i = 0; i < 3; i++) {
        const ans = await ask("squad", squadPayload());
        if (!$("#faction-select.show.opponent-step")) return;
        if (ans?.squad && playSquad(ans.squad)) return;
      }
      $("#faction-select [data-faction]:not(:disabled)")?.click(); // fallback: a preset team
    } finally { squadBusy = false; document.body.classList.remove("claude-thinking"); }
  }

  // --- VS CLAUDE title button and token setup (only when served by remote_server.py) ---
  async function status() { try { const r = await fetch("/api/claude/status", { cache: "no-store" }); return r.ok ? r.json() : null; } catch { return null; } }

  function tokenDialog(onSaved) {
    const d = document.createElement("dialog");
    d.className = "claude-token-dialog";
    d.innerHTML = `<form method="dialog"><h2>Claude token</h2>
      <p>On any computer with Claude Code, run <code>claude setup-token</code> and paste the token here. It is saved on the game server only.</p>
      <input name="token" type="password" autocomplete="off" placeholder="sk-ant-oat01-..." required>
      <p class="claude-token-msg" aria-live="polite"></p>
      <menu><button value="cancel" formnovalidate>Cancel</button><button value="save" class="primary-btn">Save</button></menu></form>`;
    document.body.appendChild(d);
    d.querySelector("form").addEventListener("submit", async e => {
      if (e.submitter?.value !== "save") return;
      e.preventDefault();
      const msg = d.querySelector(".claude-token-msg");
      msg.textContent = "Checking...";
      const res = await post("/api/claude/token", { token: d.querySelector("input").value.trim() });
      if (res?.ok) { d.close(); onSaved?.(); } else msg.textContent = res?.error || "Could not save the token.";
    });
    d.addEventListener("close", () => d.remove());
    d.showModal();
  }

  async function initTitleButtons() {
    const s = await status();
    if (!s) return;
    const screen = $("#title-screen");
    const box = document.createElement("div");
    box.className = "claude-title-buttons";
    box.innerHTML = `<button type="button" class="primary-btn" id="title-vs-claude">VS CLAUDE</button><button type="button" class="action-btn" id="title-claude-token">Claude token</button>
      <select id="title-claude-model" aria-label="Claude model"><option value="sonnet">Sonnet</option><option value="opus">Opus</option><option value="haiku">Haiku</option></select>
      <select id="title-claude-effort" aria-label="Claude effort"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>`;
    screen?.appendChild(box);
    const start = () => { squadError = ""; B().setClaudeMatch(true); $("#title-one-player")?.click(); };
    $("#title-vs-claude").addEventListener("click", async () => {
      const now = await status();
      if (now?.hasToken) start(); else tokenDialog(start);
    });
    $("#title-claude-token").addEventListener("click", () => tokenDialog());
    const model = $("#title-claude-model"), effort = $("#title-claude-effort");
    model.value = s.model; effort.value = s.effort;
    const save = () => post("/api/claude/settings", { model: model.value, effort: effort.value });
    model.addEventListener("change", save); effort.addEventListener("change", save);
    // A person choosing 1 Player / 2 Player themselves ends Claude's seat.
    ["#title-one-player", "#title-two-player"].forEach(sel => $(sel)?.addEventListener("click", e => { if (e.isTrusted) B().setClaudeMatch(false); }));
  }

  const statusPill = document.createElement("div");
  statusPill.className = "remote-seat-status";
  statusPill.setAttribute("aria-live", "polite");
  document.body.appendChild(statusPill);
  // Token use of this game, from the server (it counts every claude -p call).
  const usageBadge = document.createElement("div");
  usageBadge.className = "remote-seat-usage";
  usageBadge.hidden = true;
  document.body.appendChild(usageBadge);
  setInterval(async () => {
    const g = playing() ? (await status())?.game : null;
    usageBadge.hidden = !g?.calls;
    if (g?.calls) usageBadge.textContent = `${g.model || "Claude"}: ${g.calls} calls · ${(g.total / 1e6).toFixed(2)}M tokens (in ${((g.input + g.cacheWrite) / 1e6).toFixed(2)}M, cached ${(g.cacheRead / 1e6).toFixed(2)}M, out ${(g.output / 1e3).toFixed(1)}k)`;
  }, 5000);
  const style = document.createElement("style");
  style.textContent = `
    .claude-title-buttons{position:absolute;left:50%;bottom:4%;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;width:min(92%,440px);gap:8px;z-index:5}
    .claude-title-buttons select{background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:4px;padding:0 6px}
    body:not(.title-active) .claude-title-buttons,#title-screen:has(.show) .claude-title-buttons{display:none}
    .remote-seat-status{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9999;padding:6px 14px;border-radius:14px;background:#d9b76a;color:#111;font:600 13px system-ui;display:none}
    body.claude-thinking .remote-seat-status{display:block}
    .remote-seat-usage{position:fixed;right:10px;bottom:8px;z-index:9999;padding:3px 10px;border-radius:10px;background:rgba(0,0,0,.65);color:#d9b76a;font:12px system-ui}
    .claude-token-dialog{max-width:440px;background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:8px}
    .claude-token-dialog input{width:100%;box-sizing:border-box;padding:8px;margin:6px 0}
    .claude-token-dialog menu{display:flex;gap:8px;justify-content:flex-end;padding:0}`;
  document.head.appendChild(style);
  initTitleButtons();
  setInterval(squadTick, 600);
})();
