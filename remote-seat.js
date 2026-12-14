// Remote seat: lets a player outside the browser (Claude, through the LAN
// server remote_server.py) control one side of a 2 Player (hot-seat) game.
// Start it with the VS CLAUDE title button (Claude is Player 2), or with
// ?remote=fed / ?remote=zeon. The page posts what that side can click to
// /api/state and clicks whatever /api/action names.
(function () {
  "use strict";
  const urlTeam = new URLSearchParams(location.search).get("remote");
  let team = ["fed", "zeon"].includes(urlTeam) ? urlTeam : null;
  const B = () => globalThis.GA_BRIDGE;
  const C = () => globalThis.GA_CUSTOM;
  const $ = s => document.querySelector(s);
  let seq = 0, lastSig = "", options = [], busy = false, squadError = "", diceSince = 0;

  const visible = el => el && el.offsetParent !== null && !el.disabled && !el.closest("[hidden]");
  const text = el => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();

  // Team pick: Player 1 (fed) picks on step 1, Player 2 (zeon) on step 2.
  const teamStep = () => { const f = $("#faction-select.show"); return !!f && f.classList.contains("opponent-step") === (team === "zeon"); };

  function owner() {
    if (teamStep()) return team;
    const st = B()?.state();
    if (!st || st.status !== "playing" || document.body.classList.contains("title-active")) return null;
    const modal = $("#game-modal.show");
    if (modal && !$("#dice-roll-overlay.show")) return modal.dataset.owner || B().activeUnit()?.team || null;
    return B().activeUnit()?.team || null;
  }

  function collectOptions() {
    const list = [];
    const add = (el, kind, label) => list.push({ el, kind, label });
    if (teamStep()) {
      document.querySelectorAll("#faction-select [data-faction]").forEach(b => visible(b) && add(b, "team", `Choose preset team: ${text(b).replace(/ SELECT$/, "")}`));
      return list;
    }
    const modal = $("#game-modal.show");
    const pass = $("#pass-overlay.show");
    const scope = modal || pass;
    if (scope) {
      scope.querySelectorAll("button").forEach(b => visible(b) && add(b, "button", text(b) || b.getAttribute("aria-label") || b.id));
      return list;
    }
    $("#command-menu")?.querySelectorAll("button").forEach(b => visible(b) && add(b, "button", text(b) || b.getAttribute("aria-label") || b.id));
    $("#tactic-hand")?.querySelectorAll("[data-card]").forEach(c => {
      const card = B().getTactic(c.dataset.card);
      add(c, "tactic", `Play tactic ${card?.name || c.dataset.card}`);
    });
    $("#board")?.querySelectorAll("g.hex.targetable, g.hex.reachable").forEach(h => {
      const kind = h.classList.contains("targetable") ? "target" : "move";
      add(h, "hex", `${kind} hex ${h.dataset.q},${h.dataset.r}`);
    });
    // A unit on the board opens its command menu when clicked.
    const active = B().activeUnit();
    if (active?.zone === "board" && !list.some(o => o.kind !== "tactic")) {
      const node = $(`#board .unit-node[data-unit-id="${active.id}"]`) || $(`#board g.hex[data-q="${active.q}"][data-r="${active.r}"]`);
      if (node) add(node, "unit", `Open command menu of ${active.name}`);
    }
    return list;
  }

  const weaponText = w => `${w.name} TL${w.timeline} R${w.range ?? (w.aoe ? "AoE" : "-")} S${w.strength}${w.critical ? " crit:" + w.critical : ""}${w.effect ? " eff:" + w.effect : ""}`;
  const abilityText = u => [u.command && `Command ${u.command.name} (${u.command.energy ?? 0} Energy): ${u.command.textEn || u.command.text || ""}`,
    u.ongoing && `Ongoing ${u.ongoing.name}: ${u.ongoing.textEn || u.ongoing.text || ""}`].filter(Boolean);

  function unitView(u, st) {
    return {
      id: u.id, name: u.name, team: u.team, zone: u.zone, q: u.q, r: u.r,
      hp: u.hp, maxHp: u.maxHp, vp: u.vp, nextAt: u.nextAt,
      energy: u.energy, upgrades: u.upgrades,
      statuses: Object.keys(u.statuses || {}).filter(k => u.statuses[k]),
      weapons: (u.weapons || []).map(weaponText), abilities: abilityText(u),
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

  function snapshot() {
    if (teamStep()) {
      const first = B().firstFaction?.();
      return {
        you: team, step: "squad",
        rules: "Build the strongest legal squad: exactly 3 units (no duplicate unit ids unless it has the Mass Produced trait) and exactly 9 different Tactics cards; a signature card needs its unit, a trait card needs a unit with that trait. Tournament play: build a Custom squad from the catalog (real printed cards only). The preset team options are only a fallback.",
        opponent: first ? rosterOf(first) : "not chosen yet (you pick first)",
        scenario: "chosen after both squads (Sleeping Leviathan or Azure Fang)",
        lastSquadError: squadError || undefined,
        catalog: catalog(),
      };
    }
    const st = B().state();
    const modal = $("#game-modal.show");
    return {
      you: team, phase: st.phase, round: st.round, vp: st.score || st.vp,
      activeUnit: B().activeUnit()?.name,
      units: st.units.map(u => unitView(u, st)),
      garrisons: (st.garrisons || []).map(g => ({ id: g.id, team: g.team, q: g.q, r: g.r, hp: g.hp })),
      rws: (st.rws || []).filter(r => r.zone === "board").map(r => ({ id: r.id, name: r.name, team: r.team, q: r.q, r: r.r })),
      energyTokens: (st.energy || []).map(x => [x.q, x.r]),
      upgradeTokens: (st.upgrades || []).map(x => [x.q, x.r]),
      objectives: (st.objectives || []).map(o => ({ id: o.id, q: o.q, r: o.r, owner: o.owner ?? o.team ?? null, carrierId: o.carrierId || undefined })),
      yourHand: (st.hands?.[team] || []).map(id => { const c = B().getTactic(id); return `${id}: ${c?.name} [${c?.timing || ""}] ${(c?.textEn || c?.text || "").slice(0, 200)}`; }),
      log: (st.log || []).slice(0, 8),
      map: mapView(),
      screen: modal ? text(modal).slice(0, 1200) : text($("#command-menu")).slice(0, 600),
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

  async function tick() {
    if (busy || !B() || !team) return;
    const who = owner();
    // Hand-off screen for our own activation: nothing to decide, just continue.
    if (who === team && $("#pass-overlay.show")) { $("#ready-btn")?.click(); return; }
    // Our dice results: leave them up a moment so the person can read them, then close.
    const dice = $("#dice-roll-overlay.show");
    if (dice) {
      diceSince = diceSince || Date.now();
      if (who === team && Date.now() - diceSince > 3000) dice.querySelector(".dice-roll-ok:not(:disabled),.dice-roll-close:not(:disabled)")?.click();
      return;
    }
    diceSince = 0;
    document.body.classList.toggle("remote-seat-turn", who === team);
    statusPill.textContent = teamStep() ? "Claude is building its squad…" : "Claude is thinking…";
    if (who !== team) {
      if (lastSig !== "wait") { lastSig = "wait"; seq++; options = []; await post("/api/state", { seq, yourTurn: false }); }
      return;
    }
    const opts = collectOptions();
    const sig = opts.map(o => o.label).join("|") + "#" + text($("#game-modal.show")).slice(0, 200) + squadError;
    if (sig !== lastSig) {
      lastSig = sig; seq++; options = opts;
      await post("/api/state", { seq, yourTurn: true, kind: teamStep() ? "squad" : "play", options: opts.map((o, i) => `${i}: ${o.label}`), state: snapshot() });
      return;
    }
    busy = true;
    try {
      const res = await fetch(`/api/action?seq=${seq}`);
      const action = res.ok ? await res.json() : null;
      if (action?.seq !== seq) return;
      if (action.squad) { if (!playSquad(action.squad)) lastSig = ""; return; }
      // The UI re-renders often, so click the fresh element with the same label.
      const want = options[action.choice]?.label, fresh = collectOptions();
      const pick = fresh[action.choice]?.label === want ? fresh[action.choice] : fresh.find(o => o.label === want);
      lastSig = "";
      if (pick) pick.el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    } catch { /* server not reachable: try again next tick */ }
    finally { busy = false; }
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
    const start = () => { team = "zeon"; seq = Date.now(); lastSig = ""; squadError = ""; $("#title-two-player")?.click(); };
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
    ["#title-one-player", "#title-two-player"].forEach(sel => $(sel)?.addEventListener("click", e => { if (e.isTrusted && !urlTeam) team = null; }));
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
    const g = team && !document.body.classList.contains("title-active") ? (await status())?.game : null;
    usageBadge.hidden = !g?.calls;
    if (g?.calls) usageBadge.textContent = `${g.model || "Claude"}: ${g.calls} calls · ${(g.total / 1e6).toFixed(2)}M tokens (in ${((g.input + g.cacheWrite) / 1e6).toFixed(2)}M, cached ${(g.cacheRead / 1e6).toFixed(2)}M, out ${(g.output / 1e3).toFixed(1)}k)`;
  }, 5000);
  const style = document.createElement("style");
  style.textContent = `body.remote-seat-turn #tactic-hand{filter:blur(14px);pointer-events:none}
    .claude-title-buttons{position:absolute;left:50%;bottom:4%;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;width:min(92%,440px);gap:8px;z-index:5}
    .claude-title-buttons select{background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:4px;padding:0 6px}
    body:not(.title-active) .claude-title-buttons,#title-screen:has(.show) .claude-title-buttons{display:none}
    .remote-seat-status{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:9999;padding:6px 14px;border-radius:14px;background:#d9b76a;color:#111;font:600 13px system-ui;display:none}
    body.remote-seat-turn .remote-seat-status{display:block}
    .remote-seat-usage{position:fixed;right:10px;bottom:8px;z-index:9999;padding:3px 10px;border-radius:10px;background:rgba(0,0,0,.65);color:#d9b76a;font:12px system-ui}
    .claude-token-dialog{max-width:440px;background:#0d1a26;color:#e6f2ff;border:1px solid #3aa0d8;border-radius:8px}
    .claude-token-dialog input{width:100%;box-sizing:border-box;padding:8px;margin:6px 0}
    .claude-token-dialog menu{display:flex;gap:8px;justify-content:flex-end;padding:0}`;
  document.head.appendChild(style);
  // Test hook: lets a test driver play the local side the same way.
  globalThis.GA_REMOTE_SEAT = { owner: () => owner(), options: () => collectOptions().map(o => o.label), click: i => collectOptions()[i]?.el.dispatchEvent(new MouseEvent("click", { bubbles: true })), setTeam: t => { team = t; } };
  initTitleButtons();
  setInterval(tick, 600);
})();
