#!/usr/bin/env node
// Build ai-teams.js: curated, legal, synergistic preset squads/pools for the AI, with
// head-to-head scores from Monte Carlo skirmish simulations and opponent archetypes from
// the saved match history. Re-run after changing presets or seeding a new history export:
//   node tools/build-ai-teams.js [--history history_teams.json] [--trials 400]
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const HISTORY_FILE = arg("history", "");
const TRIALS = Math.max(40, Number(arg("trials", 240)) || 240);

// Load the game catalog exactly as the browser does.
const ctx = { console, Math, Date, JSON };
ctx.globalThis = ctx; ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "data.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "custom-teams.js"), "utf8"), ctx);
const C = ctx.GA_CUSTOM, D = ctx.GA_DATA;
if (!C || !D) throw new Error("could not load game data");

const SQUADS = [
  { id: "comet-blitz", name: "Red Comet Blitz", style: "fast melee dive + slow/exploit",
    synergy: "Red Comet dashes in with Crimson Execution and Char Kick while Epyon slows the target, then exploits the status with War Edge; Char's Zaku adds a third fast body and Through the Debris bypasses cover. Cards: crimson-execution, war-edge, through-the-debris, zeonic-devotion, zaku-ambush-tactics, colony-suppression, limiter-release, breaking-blow, quick-block.",
    units: ["red-comet-zaku", "chars-zaku", "gundam-epyon"],
    deck: ["crimson-execution", "war-edge", "through-the-debris", "zeonic-devotion", "zaku-ambush-tactics", "colony-suppression", "limiter-release", "breaking-blow", "quick-block"] },
  { id: "pa-bastion", name: "Federation Elite Bastion", style: "combined-arms bunker",
    synergy: "The PA trio shares Earth Federation cards: All-In gives Guncannon a free cannon shot, Protective Shot punishes enemy movement near Gundam, Bulwark Siege fractures a cluster, and Three Man Team buys an extra activation; formation/shield responses keep the line alive.",
    units: ["pa-gundam", "pa-guncannon", "pa-guntank"],
    deck: ["protective-shot", "all-in", "bulwark-siege", "three-man-team", "federation-advance", "formation-defense", "federation-fire", "formative-strength", "quick-block"] },
  { id: "astic-assault", name: "Asticassia Drone Web", style: "RWS control + challenge",
    synergy: "Aerial's BIT Stave, Pharact's Corax and Darilbalde's Isvara stack Asticassia cards: Linked Strike and BIT Shield scale with deployed RWS, Dismantle strips upgrades next to a drone, Drone Assault chips, and Interference Pattern disarms.",
    units: ["aerial", "pharact", "darilbalde"],
    deck: ["bit-assault", "cold-silence", "isvara-assault", "dismantle", "drone-assault", "interference-pattern", "bit-shield", "linked-strike", "quick-block"] },
  { id: "londo-spear", name: "Londo Bell Spear", style: "upgrade snowball + objective steal",
    synergy: "Unicorn farms upgrades then converts them with Psycho-Frame Overload; Delta Plus steals tokens with Swift Appropriation and Aerial challenges for it; Londo Bell cards give moves, repairs and rerolls to the whole squad.",
    units: ["unicorn-gundam", "delta-plus", "aerial"],
    deck: ["psycho-frame-overload", "swift-appropriation", "bit-assault", "full-system-burn", "on-site-integration", "salvage-systems", "special-ops", "target-reacquisition", "quick-block"] },
  { id: "classic-trio", name: "White Base Trio", style: "classic combined arms",
    synergy: "Gundam, Guncannon and Guntank turn Three Man Team, White Base Support and the old trio commands into extra activations and rescues, while the Federation response shell covers their low HP.",
    units: ["gundam", "guncannon", "guntank"],
    deck: ["three-man-team", "federation-advance", "white-base-support", "federation-fire", "formation-defense", "last-shot-counts", "forward-artillery", "entrenched-position", "quick-block"] },
  { id: "vidar-hunters", name: "Vidar Hunter Trio", style: "high-HP midrange hunters",
    synergy: "Vidar's Burst Saber and Hero's Epic Shot give two hard-hitting midrange threats; Epyon slows or finishes; Federation strength/reroll cards and Limiter/Breaking Blow push kill windows.",
    units: ["gundam-vidar", "hero-gundam", "gundam-epyon"],
    deck: ["claiming-vengeance", "epic-shot", "war-edge", "federation-fire", "formative-strength", "breaking-blow", "limiter-release", "quick-block", "thrust-boosters"] },
  { id: "zero-air", name: "Zero-Aerial Strike", style: "ranged pressure + objective contest",
    synergy: "Wing Zero's Twin Buster and Aerial's BIT Stave cover lanes while Unicorn threatens Beam Magnum; Aerial feeds Linked Strike/Bit Shield and the EF shell gives the squad strong responses.",
    units: ["wing-zero-ew", "aerial", "unicorn-gundam"],
    deck: ["sacrificial-overload", "bit-assault", "psycho-frame-overload", "linked-strike", "formation-defense", "federation-fire", "breaking-blow", "limiter-release", "quick-block"] },
  { id: "heavy-vanguard", name: "Heavy Vanguard", style: "high-HP melee attrition",
    synergy: "Barbatos, Epyon and Hero form a 47-HP wall of melee pressure; Iron-Blooded Tenacity keeps Barbatos fighting, War Edge/Epic Shot convert slow kills, and counter/quick-block punish the crack-back.",
    units: ["barbatos-lupus-rex", "gundam-epyon", "hero-gundam"],
    deck: ["iron-blooded-tenacity", "epic-shot", "war-edge", "federation-fire", "formation-defense", "limiter-release", "breaking-blow", "quick-block", "counter-attack"] },
  { id: "dx-triad", name: "DX01 Combined Fire", style: "toolbox firing line",
    synergy: "DX Gundam, Guncannon and Guntank layer Federation actions and signature ambushes: Last Shooting punishes a kill attempt, Cowardly Reflex repositions, Dig In steals a flag, and Three Man Team adds a free volley.",
    units: ["dx-gundam", "dx-guncannon", "dx-guntank"],
    deck: ["last-shooting", "cowardly-reflex", "dig-in", "three-man-team", "federation-advance", "federation-fire", "dx-federation-shield", "formation-defense", "quick-block"] },
  { id: "zeon-gunline", name: "Zeon Fortress Line", style: "Zeon gunline + non-combat damage",
    synergy: "Zaku II and Enforcer anchor a Zeon firing line while Zeong adds Dominion chip damage; Zeon Fortification/Zaku Ambush/Guerrilla Tactics punish approaches and Zeonic Devotion spreads damage.",
    units: ["zaku-line", "zaku-enforcer", "dx-zeong"],
    deck: ["dominion-of-zeong", "guerrilla-tactics", "zeon-fortification", "zeonic-devotion", "clean-shot", "zaku-ambush-tactics", "through-the-debris", "colony-suppression", "quick-block"] },
  { id: "mass-production", name: "Mass Production Wall", style: "cheap bodies + rescue engine",
    synergy: "GM, Ball and Torohachi cost few VP each and flood objectives; Critical Rescue/White Base Support turn rescues into tempo, Ball Reinforcements adds a body, and Bold Stand/Federation shield protect the line.",
    units: ["dx-gm", "dx-ball", "torohachi"],
    deck: ["critical-rescue", "bold-stand", "ball-reinforcements", "white-base-support", "federation-advance", "formation-defense", "federation-fire", "field-engineers", "quick-block"] },
  { id: "gjallarhorn-dom", name: "Gjallarhorn Dominion", style: "Zeon/MS hover flank",
    synergy: "Vidar and Epyon bring responsive midrange, Rick Dom hovers across cover and triggers Tri-Star Assault; Zeon control cards and universal responses make a durable flanking squad.",
    units: ["gundam-vidar", "gundam-epyon", "dx-rick-dom"],
    deck: ["claiming-vengeance", "war-edge", "three-pronged-assault", "through-the-debris", "zeonic-devotion", "zeon-fortification", "limiter-release", "breaking-blow", "quick-block"] },
  { id: "rx78-trio", name: "Triple RX-78-2 Response Wall", style: "low-TL zone control + Response shell",
    synergy: "Three RX-78-2 cards (PA, Hero, DX) share the Earth Federation trait, so all eight Federation Response cards fit. DX Gundam is the key man: Federation Icon moves an ally 2 hexes into position for free, Hyper Bazooka gets Strength +3 against 9+ VP targets, and Last Shooting fires Strength 5 (Critical Damage +5) back when it is defeated. Low Timeline weapons keep the whole squad acting often. Unicorn's Newtype Destroyer is its hard counter: no Response works against it.",
    units: ["pa-gundam", "hero-gundam", "dx-gundam"],
    deck: ["return-fire", "shield-recovery", "federation-shield", "saylas-encouragement", "formative-strength", "federation-fire", "dx-federation-shield", "formation-defense", "last-shooting"] },
];

const POOLS = [
  { id: "pool-fed-elite", name: "Federation Elite Armory", style: "bunker + fire support",
    synergy: "PA core plus DX Guntank: the pool holds the PA Bastion squad and adds Dig In/Long Range tools for a flexible 3/9 pick.",
    units: ["pa-gundam", "pa-guncannon", "pa-guntank", "dx-guntank"],
    deck: ["protective-shot", "all-in", "bulwark-siege", "dig-in", "three-man-team", "federation-advance", "formation-defense", "federation-fire", "formative-strength", "dx-federation-shield", "quick-block", "field-engineers"] },
  { id: "pool-zeon-comet", name: "Zeon Comet Wing", style: "fast melee + Epyon",
    synergy: "Red Comet, Char's Zaku, Epyon and Hero Gundam: holds the Red Comet Blitz squad and swaps in Hero for Epic Shot when range is needed.",
    units: ["red-comet-zaku", "chars-zaku", "gundam-epyon", "hero-gundam"],
    deck: ["crimson-execution", "war-edge", "epic-shot", "through-the-debris", "zeonic-devotion", "zaku-ambush-tactics", "colony-suppression", "zeon-fortification", "limiter-release", "breaking-blow", "quick-block", "ghost-step"] },
  { id: "pool-asticassia", name: "Asticassia Drone Bay", style: "RWS control + Unicorn endgame",
    synergy: "Aerial, Pharact, Darilbalde and Unicorn: the Asticassia toolbox plus Psycho-Frame Overload/Londo Bell tools.",
    units: ["aerial", "pharact", "darilbalde", "unicorn-gundam"],
    deck: ["bit-assault", "cold-silence", "isvara-assault", "dismantle", "drone-assault", "interference-pattern", "bit-shield", "linked-strike", "psycho-frame-overload", "full-system-burn", "on-site-integration", "quick-block"] },
  { id: "pool-londo", name: "Londo Bell Task Force", style: "elite combined arms",
    synergy: "Unicorn, Delta Plus, Aerial and Gundam: upgrade theft, challenge swaps, BIT control and the Federation shell.",
    units: ["unicorn-gundam", "delta-plus", "aerial", "gundam"],
    deck: ["psycho-frame-overload", "swift-appropriation", "bit-assault", "full-system-burn", "on-site-integration", "salvage-systems", "special-ops", "target-reacquisition", "three-man-team", "federation-fire", "formation-defense", "quick-block"] }
];

// Validate every preset against the same rules the game uses before simulating.
for (const t of SQUADS) {
  const issue = C.validate({ name: t.name, units: t.units, deck: t.deck, icon: "" });
  if (issue) throw new Error(`invalid squad ${t.id}: ${issue}`);
  if (t.units.length !== 3 || t.deck.length !== 9) throw new Error(`bad sizes ${t.id}`);
}
for (const p of POOLS) {
  const issue = C.validate({ name: p.name, units: p.units, deck: p.deck, icon: "" });
  if (issue) throw new Error(`invalid pool ${p.id}: ${issue}`);
  if (!C.isPool({ units: p.units })) throw new Error(`pool ${p.id} must have 4 units`);
}

// ---------- deterministic RNG ----------
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rngFor(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------- abstract skirmish simulation ----------
// Uses printed unit stats, weapon strength/range/TL, the real hit/crit dice rules and
// card text-derived tactics. 3 units per side, 2 phases on a 13-hex lane with two
// 5-VP objectives; units activate on a Timeline, advance, shoot and score flags.
const LANE_MAX = 12, OBJ_POS = [4, 8];
const OFF_RE = /strength\s*\+|damage\s*\+|additional\s+.*attack|reroll|critical|accuracy\s*\+|deal\s*damage|deals\s*damage|attack\s+again|extra\s+attack/i;
const DEF_RE = /damage\s*-|shield|repair|reinforce|challenge|interception|return\s+fire|counter\s*attack|reduce.*damage|prevent|survive|defeated/i;
const MOB_RE = /move|dash|speed|hover|push|pull|ghost/i;
const cardProfile = card => {
  const text = String(card.textEn || card.text || "");
  let off = OFF_RE.test(text) ? 1 : 0, def = DEF_RE.test(text) ? 1 : 0, mob = MOB_RE.test(text) ? 1 : 0;
  if (card.timing === "ATTACK") off += 1;
  if (/destroy|fracture|slow|disarm/i.test(text)) off += 0.35;
  if (/rescue|objective|capture/i.test(text)) mob += 0.5;
  return { off, def, mob };
};
const unitAbilityProfile = u => {
  let off = 0, def = 0, mob = 0;
  for (const k of ["command", "command2", "response", "response2", "response3", "ongoing", "ongoing2"]) {
    const a = u[k]; if (!a) continue;
    const text = String(a.textEn || a.text || "");
    if (OFF_RE.test(text) || /command/i.test(k) && /strength|damage|attack/i.test(text)) off += 0.5;
    if (DEF_RE.test(text) || /response/i.test(k) && /block|challenge|shield|reduce|survive|repair/i.test(text)) def += 0.5;
    if (MOB_RE.test(text)) mob += 0.5;
  }
  return { off: Math.min(1.5, off), def: Math.min(1.5, def), mob: Math.min(1.5, mob) };
};
const makeTeam = (teamDef) => {
  const units = teamDef.units.map(id => {
    const u = D.units.find(x => x.id === id);
    const ap = unitAbilityProfile(u);
    const weapons = (u.weapons || []).map(w => {
      const range = Number.isFinite(w.range) ? w.range : (w.aoe ? 3 : 1);
      return { name: w.name, tl: Number(w.timeline) || 2, range, strength: Number(w.strength) || 1, crit: w.critical || "" };
    });
    return { id: u.id, name: u.name, hp: u.hp, maxHp: u.hp, vp: u.vp, tl: Math.max(1, Math.min(4, u.tl || 2)), weapons, ap };
  });
  const cards = (teamDef.deck || []).map(id => C.T.get(id)).filter(Boolean);
  const n = Math.max(1, cards.length);
  const cp = cards.reduce((a, c) => { const p = cardProfile(c); a.off += p.off; a.def += p.def; a.mob += p.mob; return a; }, { off: 0, def: 0, mob: 0 });
  return { id: teamDef.id || teamDef.name, name: teamDef.name, units, off: cp.off / n, def: cp.def / n, mob: cp.mob / n };
};
const TEAM_CACHE = new Map();
const teamOf = def => {
  const key = def.id || def.units.join("+") + "|" + (def.deck || []).join(",");
  if (!TEAM_CACHE.has(key)) TEAM_CACHE.set(key, makeTeam(def));
  return TEAM_CACHE.get(key);
};
function rollWeapon(unit, target, weapon, rng, boost, defProfile) {
  let dice = Math.max(1, weapon.strength);
  if (rng() < Math.min(0.45, 0.08 + boost.off * 0.18)) dice += 1;
  let dmg = 0;
  const critFloor = unit.id === "wing-zero-ew" ? 7 : 9;
  for (let i = 0; i < dice; i++) {
    const d = Math.floor(rng() * 10) + 1;
    if (d === 1) continue;
    if (d >= 9 || d >= critFloor) dmg += 1 + (/damage1|damage2|Crit/i.test(weapon.crit) ? 0.35 : 0.15);
    else if (d >= 4) dmg += 1;
  }
  // defensive response cards blunt a hit
  if (dmg > 0 && rng() < Math.min(0.4, 0.05 + defProfile.def * 0.14)) dmg = Math.max(0, dmg - 1 - (rng() < 0.15 ? 1 : 0));
  return { dmg: Math.max(0, Math.round(dmg * 10) / 10), hits: dmg };
}
function generateMatchups(teamA, teamB, trials, seedStr) {
  const rng = rngFor(hashStr(seedStr));
  let wins = 0, draws = 0;
  for (let trial = 0; trial < trials; trial++) {
    const mk = (team, side) => team.units.map((u, i) => ({
      ...u, hp: u.hp, maxHp: u.maxHp, side, pos: side === "A" ? 1 + (i % 2) : 10 - (i % 2), nextAt: u.tl + (i === 0 ? 0 : i),
      alive: true, upgraded: 0
    }));
    const A = mk(teamA, "A"), B = mk(teamB, "B");
    const vp = { A: 0, B: 0 };
    const objectives = OBJ_POS.map(pos => ({ pos, owner: null }));
    const speed = team => 2 + (team.mob > 0.5 ? 1 : 0);
    const phaseEnd = t => (t < 10 ? 10 : 20);
    let tick = 1, actions = 0;
    while (tick <= 20 && actions < 200) {
      const aliveA = A.filter(u => u.alive), aliveB = B.filter(u => u.alive);
      if (!aliveA.length || !aliveB.length) break;
      const all = [...aliveA, ...aliveB].filter(u => u.nextAt <= phaseEnd(tick));
      if (!all.length) {
        // phase scoring / next phase
        for (const o of objectives) {
          const ca = aliveA.filter(u => Math.abs(u.pos - o.pos) <= 1).length;
          const cb = aliveB.filter(u => Math.abs(u.pos - o.pos) <= 1).length;
          if (ca > cb) o.owner = "A"; else if (cb > ca) o.owner = "B";
        }
        if (tick >= 10 && tick <= 20) {
          for (const o of objectives) if (o.owner) vp[o.owner] += 5;
        }
        tick = tick < 10 ? 11 : 21;
        continue;
      }
      all.sort((x, y) => x.nextAt - y.nextAt || x.side.localeCompare(y.side) || x.id.localeCompare(y.id));
      const u = all[0];
      const foes = (u.side === "A" ? aliveB : aliveA).slice();
      const ownTeam = u.side === "A" ? teamA : teamB;
      const foeTeam = u.side === "A" ? teamB : teamA;
      const move = (u.nextAt > 20 ? 2 : 2) + (ownTeam.mob > 0.6 ? 1 : 0);
      // pick best target after moving toward it up to `move` (attack uses 1 action, no extra dash)
      const bestAttack = () => {
        let best = null;
        for (const target of foes) {
          for (const w of u.weapons) {
            const gap = Math.max(0, Math.abs(u.pos - target.pos) - w.range);
            const moveCost = gap <= move ? 1 : 0; // can close up to move hexes and still attack
            if (!moveCost && gap > 0) continue;
            if (gap > move) continue;
            // approximate expected value: damage + kill VP
            const exp = Math.min(target.hp, w.strength * 0.42) * (u.hp > 0 ? 1 : 0);
            const kill = exp >= target.hp ? target.vp * 0.55 : 0;
            const val = exp + kill - w.tl * 0.38 - (gap > 0 ? 0.25 : 0);
            if (!best || val > best.val) best = { target, weapon: w, gap, val };
          }
        }
        return best;
      };
      let atk = bestAttack();
      if (atk) {
        const target = atk.target;
        if (atk.gap > 0) u.pos += Math.sign(target.pos - u.pos) * Math.min(atk.gap, move);
        const res = rollWeapon(u, target, atk.weapon, rng, ownTeam, foeTeam);
        target.hp = Math.max(0, target.hp - res.dmg);
        if (target.hp <= 0) { target.alive = false; vp[u.side] += target.vp; }
        // critical utility: slow/push not modeled; timeline cost of weapon
        u.nextAt += atk.weapon.tl;
        u.upgraded = Math.min(3, u.upgraded + (rng() < 0.12 ? 1 : 0));
      } else {
        // move toward nearest enemy or an unowned/enemy objective
        const nearestFoe = foes.slice().sort((a, b) => Math.abs(u.pos - a.pos) - Math.abs(u.pos - b.pos))[0];
        const targetPos = nearestFoe ? nearestFoe.pos : (u.side === "A" ? 6 : 6);
        u.pos += Math.sign(targetPos - u.pos) * Math.min(move, Math.abs(targetPos - u.pos));
        // if standing on objective and no enemy in reach, energize/camp: small chance to strengthen
        if (rng() < 0.2) u.upgraded = Math.min(3, u.upgraded + 1);
        u.nextAt += 2;
      }
      const pe = phaseEnd(tick);
      if (u.nextAt > pe && tick < 10 && u.nextAt > 10) { /* will act next phase */ }
      if (u.nextAt > 20) u.nextAt = 99;
      actions++;
    }
    if (vp.A > vp.B) wins++; else if (vp.A === vp.B) draws++;
  }
  return { winRate: wins / trials, drawRate: draws / trials };
}

// ---------- history seed ----------
const historyTeams = [];
if (HISTORY_FILE) {
  const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
  for (const t of raw) {
    if (!Array.isArray(t.units) || t.units.length !== 3) continue;
    if (t.units.some(id => !C.U.has(id))) continue;
    let deck = Array.isArray(t.deck) ? t.deck.filter(id => C.T.has(id) && C.eligible(C.T.get(id), t.units)) : [];
    deck = [...new Set(deck)].slice(0, 9);
    if (deck.length < 9) {
      // deterministic legal filler from the actual eligible pool
      const extra = [...C.T.values()].filter(c => C.eligible(c, t.units) && !C.isDemo(c) && !deck.includes(c.id)).map(c => c.id).sort();
      deck = [...deck, ...extra].slice(0, 9);
    }
    if (deck.length !== 9 || C.validate({ name: "history", units: t.units, deck, icon: "" })) continue;
    historyTeams.push({ units: t.units, deck, games: Number(t.games) || 1, humanWins: Number(t.humanWins) || 0, aiWins: Number(t.aiWins) || 0 });
  }
}
const oppKey = units => [...new Set(units)].sort().join("+");

// ---------- simulation matrix ----------
const simTeams = SQUADS.map(teamOf);
const presetMatrix = {};
for (const s of SQUADS) presetMatrix[s.id] = {};
for (let i = 0; i < SQUADS.length; i++) {
  for (let j = i + 1; j < SQUADS.length; j++) {
    const a = SQUADS[i], b = SQUADS[j];
    const r = generateMatchups(simTeams[i], simTeams[j], TRIALS, `preset:${a.id}:${b.id}`);
    presetMatrix[a.id][b.id] = r.winRate;
    presetMatrix[b.id][a.id] = 1 - r.winRate - r.drawRate;
  }
}
const presetRecord = {};
for (const s of SQUADS) {
  const beats = [], losesTo = [];
  for (const other of SQUADS) if (other.id !== s.id) {
    const wr = presetMatrix[s.id][other.id];
    if (wr > 0.5) beats.push(other.id); else losesTo.push(other.id);
  }
  const avg = SQUADS.length > 1 ? SQUADS.filter(x => x.id !== s.id).reduce((sum, x) => sum + presetMatrix[s.id][x.id], 0) / (SQUADS.length - 1) : 0.5;
  presetRecord[s.id] = { wins: beats.length, losses: losesTo.length, beats, losesTo, avgWinRate: Math.round(avg * 1000) / 1000 };
}

const opponents = [];
const simHistory = {};
for (const s of SQUADS) simHistory[s.id] = { games: 0, wins: 0, losses: 0, byOpponent: {} };
for (const h of historyTeams) {
  const key = oppKey(h.units);
  const team = teamOf({ id: "hist:" + key, name: key, units: h.units, deck: h.deck });
  const row = { key, units: h.units, deck: h.deck, games: h.games, humanWins: h.humanWins, aiWins: h.aiWins, counters: [] };
  const ratings = [];
  for (const s of SQUADS) {
    const st = teamOf(s);
    const r = generateMatchups(st, team, Math.max(80, Math.round(TRIALS * 0.7)), `hist:${s.id}:${key}`);
    const wr = Math.round(r.winRate * 1000) / 1000;
    ratings.push({ id: s.id, winRate: wr });
    simHistory[s.id].games += h.games;
    simHistory[s.id].wins += wr * h.games;
    simHistory[s.id].losses += (1 - wr) * h.games;
    simHistory[s.id].byOpponent[key] = wr;
  }
  ratings.sort((a, b) => b.winRate - a.winRate || a.id.localeCompare(b.id));
  row.counters = ratings.slice(0, 4);
  row.presetRates = Object.fromEntries(ratings.map(x => [x.id, x.winRate]));
  opponents.push(row);
}
const sortedOpponents = opponents.sort((a, b) => b.games - a.games || a.key.localeCompare(b.key));

const squadsOut = SQUADS.map(s => {
  const hist = simHistory[s.id];
  const vsHistory = { games: hist.games, winRate: hist.games ? Math.round((hist.wins / hist.games) * 1000) / 1000 : null,
    strongAgainst: Object.entries(hist.byOpponent).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, wr]) => ({ opponent: key, winRate: wr })),
    weakAgainst: Object.entries(hist.byOpponent).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([key, wr]) => ({ opponent: key, winRate: wr })) };
  const score = Math.round((presetRecord[s.id].avgWinRate * 0.6 + (vsHistory.winRate ?? 0.5) * 0.4) * 1000) / 1000;
  return { ...s, score, record: presetRecord[s.id], vsHistory };
});

// ---------- generated 4/12 pools ----------
// The 4 curated pools alone made the AI replay the same pool in Challenger Cup (user, 2026-12-25). For every preset 3/9
// the search tries each real unit as the 4th: swap it in for one preset unit, keep the preset cards it can still use plus
// at most 3 new ones (the 12-card cap), and simulate that 3/9 against every preset. The best 2 4th units each give a pool,
// with the swapped 3/9 as an extra legal pick ("alt").
const SEARCH_TRIALS = Math.max(20, Math.round(TRIALS / 6));
const cardRank = c => { const p = cardProfile(c), r = C.requirement(c).kind; return (r === "signature" ? 3 : r === "trait" ? 2 : 1) + p.off + p.def + p.mob; };
const realUnits = C.units.filter(u => !C.isDemo(u)).map(u => u.id);
const vsPresets = (def, seed, trials) => SQUADS.reduce((sum, o) => sum + generateMatchups(teamOf(def), teamOf(o), trials, `${seed}:${o.id}`).winRate, 0) / SQUADS.length;
function swapSquad(base, add, out) {
  const units = base.units.map(u => (u === out ? add : u));
  const kept = base.deck.filter(id => C.eligible(C.T.get(id), units));
  const fresh = [...C.T.values()].filter(c => !C.isDemo(c) && !kept.includes(c.id) && C.eligible(c, units)).sort((a, b) => cardRank(b) - cardRank(a) || a.id.localeCompare(b.id)).map(c => c.id);
  const need = 9 - kept.length;
  if (need > 3 || fresh.length < need) return null;
  const deck = [...kept, ...fresh.slice(0, need)];
  return C.validate({ name: "alt", units, deck, icon: "" }) ? null : { units, deck };
}
const nameOfUnit = id => C.U.get(id)?.name || id;
const generated = [];
for (const base of squadsOut.filter(s => s.score >= 0.4)) {
  const tried = [];
  for (const add of realUnits) {
    if (base.units.includes(add)) continue;
    let best = null;
    for (const out of base.units) {
      const alt = swapSquad(base, add, out);
      if (!alt) continue;
      const wr = vsPresets({ id: `alt:${base.id}:${add}:${out}`, ...alt }, `alt:${base.id}:${add}:${out}`, SEARCH_TRIALS);
      if (!best || wr > best.wr) best = { ...alt, out, wr };
    }
    if (best) tried.push({ add, ...best });
  }
  tried.sort((a, b) => b.wr - a.wr || a.add.localeCompare(b.add));
  for (const t of tried.slice(0, 2)) {
    const extra = t.deck.filter(id => !base.deck.includes(id));
    const filler = [...C.T.values()].filter(c => !C.isDemo(c) && !base.deck.includes(c.id) && !extra.includes(c.id) && C.eligible(c, [...base.units, t.add])).sort((a, b) => cardRank(b) - cardRank(a) || a.id.localeCompare(b.id)).map(c => c.id);
    const deck = [...base.deck, ...extra, ...filler].slice(0, 12);
    const units = [...base.units, t.add];
    if (C.validate({ name: "gen", units, deck, icon: "" }) || !t.deck.every(id => deck.includes(id))) continue;
    const altId = `alt-${base.id}-${t.add}`;
    // Same score formula as the presets: 60% head-to-head, 40% against the history archetypes (games-weighted).
    const def = { id: altId, units: t.units, deck: t.deck }, histGames = historyTeams.reduce((n, h) => n + h.games, 0);
    const vsHist = histGames ? historyTeams.reduce((sum, h) => sum + h.games * generateMatchups(teamOf(def), teamOf({ id: "hist:" + oppKey(h.units), units: h.units, deck: h.deck }), Math.max(80, Math.round(TRIALS * 0.7)), `hist:${altId}:${oppKey(h.units)}`).winRate, 0) / histGames : 0.5;
    const altScore = Math.round((vsPresets(def, altId, TRIALS) * 0.6 + vsHist * 0.4) * 1000) / 1000;
    generated.push({ id: `gen-${base.id}-${t.add}`, name: `${base.name.slice(0, 18)} + ${nameOfUnit(t.add).split(" [")[0].slice(0, 10)}`.slice(0, 30), style: base.style,
      synergy: `${base.name} plus ${nameOfUnit(t.add)}. Alt pick: ${nameOfUnit(t.add)} in for ${nameOfUnit(t.out)} (simulated ${Math.round(altScore * 100)}% vs the presets).`,
      units, deck, alts: [{ id: altId, name: `${base.name.slice(0, 20)} alt`, units: t.units, deck: t.deck, score: altScore }] });
  }
}
const seenPools = new Set();
const poolsOut = [...POOLS, ...generated].filter(p => { const k = oppKey(p.units); if (seenPools.has(k)) return false; seenPools.add(k); return true; }).map(p => {
  const picks = SQUADS.filter(s => s.units.every(u => p.units.includes(u)) && s.deck.every(id => p.deck.includes(id))).map(s => s.id);
  const scores = [...picks.map(id => squadsOut.find(s => s.id === id)?.score || 0), ...(p.alts || []).map(a => a.score)];
  return { ...p, picks, score: scores.length ? Math.round(Math.max(...scores) * 1000) / 1000 : 0.5 };
});

// Expose only unit/deck ids and aggregate counts — no player names or personal data.
const payload = {
  version: 1,
  updated: new Date().toISOString().slice(0, 10),
  simulation: { model: "monte-carlo lane skirmish (printed stats, dice, timeline, two 5-VP objectives, deck tactics)", trialsPerPair: TRIALS, historyTeams: historyTeams.length },
  squads: squadsOut,
  pools: poolsOut,
  opponents: sortedOpponents
};

const js = `// Generated by tools/build-ai-teams.js — do not hand-edit generated numbers.
// Curated legal AI presets, simulated matchup records and anonymous history archetypes.
(function (root) {
  "use strict";
  const DATA = ${JSON.stringify(payload)};
  const keyOf = units => [...new Set((units || []).map(String))].sort().join("+");
  const byId = Object.fromEntries(DATA.squads.map(s => [s.id, s]));
  const poolById = Object.fromEntries(DATA.pools.map(p => [p.id, p]));
  const opponentByKey = Object.fromEntries(DATA.opponents.map(o => [o.key, o]));
  function legalForPool(pool) {
    if (!pool) return [];
    return DATA.squads.filter(s => s.units.every(u => pool.units.includes(u)) && s.deck.every(id => pool.deck.includes(id)));
  }
  function forSquad(opponentIds) {
    const key = keyOf(opponentIds);
    const opp = opponentByKey[key] || null;
    const counters = opp ? opp.counters.map(c => c.id) : [];
    const list = DATA.squads.map(s => {
      const vsOpponent = opp ? (opp.presetRates[s.id] ?? null) : null;
      const recommended = (vsOpponent ?? 0) + s.score * 0.4;
      return {
        id: s.id, name: s.name, style: s.style, synergy: s.synergy, units: s.units, deck: s.deck,
        score: s.score, record: s.record, vsHistory: { winRate: s.vsHistory.winRate, strongAgainst: s.vsHistory.strongAgainst, weakAgainst: s.vsHistory.weakAgainst },
        vsOpponent, recommended: Math.round(recommended * 1000) / 1000
      };
    });
    list.sort((a, b) => (b.vsOpponent ?? -1) - (a.vsOpponent ?? -1) || b.score - a.score || a.id.localeCompare(b.id));
    return { opponentKey: key, opponentGames: opp ? opp.games : 0, counters, squads: list };
  }
  const alts = DATA.pools.flatMap(p => p.alts || []);
  function forPool(pool) {
    const legal = s => s.units.every(u => pool.units.includes(u)) && s.deck.every(id => pool.deck.includes(id));
    return [...legalForPool(pool).map(s => ({ id: s.id, name: s.name, units: s.units, deck: s.deck, score: s.score, record: s.record })),
      ...(pool ? alts.filter(legal).map(a => ({ id: a.id, name: a.name, units: a.units, deck: a.deck, score: a.score })) : [])];
  }
  root.GA_AI_TEAMS = { ...DATA, keyOf, byId, poolById, opponentByKey, forSquad, forPool, legalForPool };
})(typeof window !== "undefined" ? window : globalThis);
`;
fs.writeFileSync(path.join(ROOT, "ai-teams.js"), js);
console.log(`wrote ai-teams.js: ${SQUADS.length} squads, ${poolsOut.length} pools (${generated.length} generated), ${sortedOpponents.length} history opponents, ${TRIALS} trials/pair`);
for (const s of squadsOut) console.log(` ${s.id.padEnd(18)} score ${s.score.toFixed(3)}  H2H ${s.record.wins}W-${s.record.losses}L  vsHistory ${s.vsHistory.winRate ?? "n/a"}`);
