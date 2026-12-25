// Bot-vs-bot league: every squad meets every other squad with the built-in bot (hard) on both sides.
//   node tools/bot-league.js [--workers N] [--laps N] [--out DIR] [--extra squads.json]   run / resume (Ctrl-C is safe)
//   node tools/bot-league.js --report [--out DIR]                                       print the report of the latest run
//   node tools/bot-league.js --teams                                                   list the squads
// One lap = every pairing once, in random order, so a half-finished lap is already a fair sample.
// Laps 1-4 cover both seats on both maps; later laps repeat with new dice.
// Results go to DIR/<hash of game code + squads>/: a game update starts a new folder and never mixes versions.
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm"), os = require("os"), crypto = require("crypto");
const { fork } = require("child_process");
const ROOT = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(ROOT, f), "utf8");
const GAME_FILES = ["ai-sim-host.js", "data.js", "engine.js", "ai.js", "custom-teams.js", "card-text.js", "game.js"];
const MAPS = ["sleeping-leviathan", "azure-fang"];
const CHUNK = 20;

// ---------- squads ----------
const C = require("../custom-teams.js");
const TRAIT_DECK = {
  "Earth Federation": ["federation-fire", "formation-defense", "dx-federation-shield", "formative-strength", "federation-advance", "saylas-encouragement"],
  "Zeon": ["zeon-fortification", "zaku-ambush-tactics", "through-the-debris", "zeonic-devotion", "colony-suppression", "clean-shot"],
  "Asticassia": ["linked-strike", "bit-shield", "dismantle", "drone-assault", "interference-pattern"],
  "Londo Bell": ["special-ops", "on-site-integration", "salvage-systems", "target-reacquisition"],
};
const UNIVERSAL = ["quick-block", "limiter-release", "breaking-blow", "counter-attack", "systematic-elimination", "focus", "field-engineers", "neutralize", "thrust-boosters"];
const RUSH_UNIVERSAL = ["limiter-release", "thrust-boosters", "ghost-step", "breaking-blow", "quick-block", "counter-attack", "dx-shoulder-bash", "strikethrough", "focus"];
const RX_TRIO = ["RX-78-2", "RX-77-2", "RX-75"];
const has = (id, t) => C.traits(id).includes(t);
function deckFor(units, style) {
  const own = C.tactics.filter(c => !C.isDemo(c) && C.requirement(c).kind === "signature" && C.eligible(c, units)).map(c => c.id);
  const shared = [];
  // A trait card is worth its slot when at least two units carry the trait.
  const traits = Object.keys(TRAIT_DECK).map(t => [t, units.filter(u => has(u, t)).length]).filter(x => x[1] > 1).sort((a, b) => b[1] - a[1]);
  if (new Set(units.map(u => C.U.get(u).model).filter(m => RX_TRIO.includes(m))).size > 1) shared.push("three-man-team");
  for (let i = 0; i < 6; i++) for (const [t] of traits) if (TRAIT_DECK[t][i]) shared.push(TRAIT_DECK[t][i]);
  const uni = style === "rush" ? RUSH_UNIVERSAL : UNIVERSAL;
  return [...new Set([...own, ...shared.slice(0, 5), ...uni, ...UNIVERSAL])].slice(0, 9);
}
function buildSquads(extra = []) {
  const out = new Map(), key = u => [...u].sort().join("+");
  const add = (style, units, deck, name) => {
    const id = name ? `${style}:${name}` : key(units);
    if (out.has(id) || C.unitIssue(units)) return;
    const d = deck || deckFor(units, style), bad = C.deckIssue(units, d);
    if (bad) throw Error(`${id}: ${bad}`);
    out.set(id, { id, style, units: [...units].sort(), deck: d });
  };
  const ids = C.units.filter(u => !/\/classic\//.test(u.card)).map(u => u.id); // starter-box units appear only in presets
  const trios = (pool, dup) => { const r = []; pool.forEach((a, i) => pool.slice(dup ? i : i + 1).forEach((b, j) => pool.slice((dup ? i : i + 1) + j + (dup ? 0 : 1)).forEach(c => r.push([a, b, c])))); return r; };
  require("../ai-teams.js");
  for (const s of globalThis.GA_AI_TEAMS.squads) add("preset", s.units, s.deck, s.id);
  for (const s of extra) add("player", s.units, s.deck, s.name);
  // Three fast units that start early and hit up close: rush one side together.
  for (const t of trios(["red-comet-zaku", "gundam-vidar", "barbatos-lupus-rex", "hero-gundam", "aerial", "pa-gundam", "dx-gm", "dx-zaku-i", "wing-zero-ew"])) add("rush", t);
  // All three share a faction.
  for (const t of Object.keys(TRAIT_DECK)) for (const u of trios(ids.filter(i => has(i, t)), true)) add("synergy", u);
  // Three units that can each win a lane alone.
  const solo = ["wing-zero-ew", "gundam-vidar", "barbatos-lupus-rex", "hero-gundam", "red-comet-zaku", "gundam-epyon", "aerial", "pharact", "darilbalde", "unicorn-gundam", "pa-gundam", "dx-gundam", "dx-zeong"];
  for (const t of trios(solo)) add("solo", t);
  // A faction pair plus one independent unit.
  for (const t of Object.keys(TRAIT_DECK)) { const f = ids.filter(i => has(i, t)); f.forEach((a, i) => f.slice(i + 1).forEach(b => solo.filter(s => !has(s, t)).forEach(s => add("2:1", [a, b, s])))); }
  return [...out.values()];
}

// ---------- one headless game ----------
function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function makeTable() {
  let g = read("game.js"), queue = [], clock = 0, seq = 0, rnd = rng(1);
  const swap = (a, b) => { if (!g.includes(a)) throw Error("game.js changed, update bot-league.js: " + a); g = g.replace(a, () => b); };
  swap("const HEADLESS = !!globalThis.GA_HEADLESS;", "const HEADLESS=false;");
  swap('function isAiTeam(team) { return matchMode === "ai" && team === aiTeam; }', "function isAiTeam(team){return true;}");
  swap("  else initTitle();", `  { const none=()=>{},now=(...a)=>{a.find(f=>typeof f==="function")?.();};
 renderAll=renderBoard=renderActions=renderHeader=closeModal=playDamageFeedback=playCombatFeedback=playResolvedAttackFeedback=queueUnitStateFx=queueObjectiveCaptureFx=playPickupFeedback=focusCameraOnUnit=checkpoint=showResult=none;
 showDiceRoll=appendDiceRoll=showAiTacticCard=vortexNotice=showDeckLists=now;playAttackTargetingFx=({onComplete})=>onComplete?.();
 ensureModal=()=>{throw new Error("the bot opened a dialog");};
 globalThis.T={start(map){selectedScenarioId=map;D.map=D.maps[map];matchFactions={fed:"custom-1",zeon:"custom-2"};matchMode="ai";matchAiMode="hard";aiTeam="zeon";humanTeam="fed";claudeMatch=false;resetGame();state.initialInitiativeShown=true;},get state(){return state;}}; }`);
  const ctx = vm.createContext({ console: { log() {}, warn() {}, error() {}, info() {} }, structuredClone, performance, TextEncoder, TextDecoder, URL, URLSearchParams, location: { search: "", hash: "", pathname: "/", origin: "http://x", hostname: "x", protocol: "file:", href: "http://x/" }, navigator: { userAgent: "node", language: "th" }, history: { replaceState() {} } });
  ctx.self = ctx;
  const run = (src, f) => vm.runInContext(src, ctx, { filename: f });
  run(read("ai-sim-host.js"), "ai-sim-host.js");
  ctx.setTimeout = (f, d = 0) => { queue.push({ t: clock + (+d || 0), i: ++seq, f }); return seq; };
  ctx.clearTimeout = i => { queue = queue.filter(x => x.i !== i); };
  ctx.requestAnimationFrame = f => ctx.setTimeout(f, 0);
  ctx.__rnd = () => rnd(); run("Math.random=__rnd", "rng");
  for (const f of ["data.js", "engine.js", "ai.js", "custom-teams.js", "card-text.js"]) run(read(f), f);
  const setup = ctx.GA_ENGINE.setupGame;
  ctx.GA_ENGINE.setupGame = (...a) => { const s = setup(...a); s.initialInitiativeShown = true; return s; };
  run(g, "game.js"); ctx.GA_SIM_TIMERS.clear();
  return async (fed, zeon, map, seed) => {
    rnd = rng(seed); queue = [];
    ctx.GA_CUSTOM.register([fed, zeon].map((t, i) => ({ name: "S" + i, units: t.units, deck: t.deck, icon: "" })).concat([null, null, null]));
    ctx.T.start(map);
    for (let step = 0; ctx.T.state.status === "playing" && step < 60000; step++) {
      for (let j = 0; j < 3 && !queue.length; j++) await new Promise(r => setImmediate(r));
      if (!queue.length) break;
      let m = 0; for (let i = 1; i < queue.length; i++) if (queue[i].t < queue[m].t || queue[i].t === queue[m].t && queue[i].i < queue[m].i) m = i;
      const next = queue.splice(m, 1)[0]; clock = Math.max(clock, next.t); next.f();
    }
    const s = ctx.T.state;
    if (s.status === "playing") throw Error(`stalled P${s.phase} R${s.round} ${s.activeUnitId || ""}`);
    return [s.vp.fed, s.vp.zeon];
  };
}

// ---------- schedule: game number k -> pairing, seats, map ----------
function schedule(n) {
  const pairs = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push(i * n + j);
  let lap = -1, order;
  return k => {
    const l = Math.floor(k / pairs.length);
    if (l !== lap) { lap = l; order = Uint32Array.from(pairs); const r = rng(l + 7); for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } }
    const p = order[k % pairs.length]; let a = Math.floor(p / n), b = p % n;
    if ((a + b + l) & 1) [a, b] = [b, a];
    return { k, a, b, map: ((a ^ b) + (l >> 1)) & 1, seed: Math.imul(k + 1, 0x9E3779B1) };
  };
}

// ---------- report ----------
function tally(file, onRow) {
  if (!fs.existsSync(file)) return;
  const fd = fs.openSync(file, "r"), buf = Buffer.alloc(1 << 20); let rest = "", n;
  while ((n = fs.readSync(fd, buf))) { const lines = (rest + buf.toString("latin1", 0, n)).split("\n"); rest = lines.pop(); for (const l of lines) { const r = l.split("\t"); if (r.length === 5) onRow(r[0] | 0, r[1] | 0, r[2] | 0, r[3], r[4]); } }
  fs.closeSync(fd);
}
function report(dir) {
  const squads = JSON.parse(fs.readFileSync(path.join(dir, "squads.json"))), n = squads.length;
  const mk = () => ({ g: 0, w: 0, d: 0 }), put = (x, p, d) => { x.g++; x.w += p; x.d += d; };
  const S = squads.map(mk), U = {}, P = {}, ST = {}, VS = {}, CARD = {}, HG = new Uint16Array(n * n), HW = new Float32Array(n * n); let games = 0, failed = 0, first = 0;
  const side = (i, j, p, d) => {
    const s = squads[i], o = squads[j]; put(S[i], p, d); put(ST[s.style] ??= mk(), p, d); put(VS[`${s.style} vs ${o.style}`] ??= mk(), p, d); HG[i * n + j]++; HW[i * n + j] += p;
    for (const u of new Set(s.units)) put(U[u] ??= mk(), p, d);
    for (const q of new Set([[0, 1], [0, 2], [1, 2]].map(([x, y]) => `${s.units[x]} + ${s.units[y]}`))) put(P[q] ??= mk(), p, d);
    for (const c of s.deck) put(CARD[c] ??= mk(), p, d);
  };
  tally(path.join(dir, "games.tsv"), (k, a, b, x, y) => {
    if (x === "x") return failed++;
    const d = x - y, p = d > 0 ? 1 : d < 0 ? 0 : .5; games++; first += p; side(a, b, p, d); side(b, a, 1 - p, -d);
  });
  const rank = o => Object.entries(o).map(([name, x]) => ({ name, games: x.g, win: +(100 * x.w / x.g).toFixed(1), vp: +(x.d / x.g).toFixed(1) })).sort((a, b) => b.win - a.win || b.vp - a.vp);
  const table = S.map((x, i) => ({ i, id: squads[i].id, style: squads[i].style, units: squads[i].units, deck: squads[i].deck, games: x.g, win: x.g ? +(100 * x.w / x.g).toFixed(1) : null, vp: x.g ? +(x.d / x.g).toFixed(1) : null })).filter(x => x.games).sort((a, b) => b.win - a.win || b.vp - a.vp);
  const top = table.slice(0, 20);
  const heads = top.map(t => top.map(o => { const h = t.i * n + o.i; return HG[h] ? +(100 * HW[h] / HG[h]).toFixed(0) : null; }));
  const res = { updated: new Date().toISOString(), squadCount: n, games, failed, laps: +(games / (n * (n - 1) / 2)).toFixed(2), firstSeatWin: +(100 * first / games).toFixed(1), styles: rank(ST), styleVs: rank(VS), units: rank(U), pairs: rank(P), cards: rank(CARD), squads: table, top20HeadToHead: heads };
  fs.writeFileSync(path.join(dir, "report.json.tmp"), JSON.stringify(res)); fs.renameSync(path.join(dir, "report.json.tmp"), path.join(dir, "report.json"));
  return res;
}
function print(r) {
  const show = (t, rows) => { console.log(`\n${t}`); for (const x of rows) console.log(`${String(x.win).padStart(5)}%  ${String(x.vp).padStart(6)} VP  ${String(x.games).padStart(7)} games  ${x.style ? `[${x.style}] ` : ""}${x.name || x.id}`); };
  console.log(`${r.games} games, ${r.squadCount} squads, ${r.laps} laps, ${r.failed} failed, first seat wins ${r.firstSeatWin}%`);
  show("Styles", r.styles); show("Top 20 squads", r.squads.slice(0, 20)); show("Presets and player squads", r.squads.filter(s => /preset|player/.test(s.style))); show("Units", r.units); show("Best pairs", r.pairs.slice(0, 15));
}

// ---------- processes ----------
async function worker() {
  const play = makeTable(); let squads;
  process.on("disconnect", () => process.exit());
  process.on("message", async m => {
    if (m.squads) squads = m.squads;
    const rows = [];
    for (const g of m.games) try { const [x, y] = await play(squads[g.a], squads[g.b], MAPS[g.map], g.seed); rows.push([g.k, g.a, g.b, x, y].join("\t")); } catch (e) { rows.push([g.k, g.a, g.b, "x", String(e.message).replace(/\s+/g, " ").slice(0, 120)].join("\t")); }
    process.send(rows);
  });
  process.send("ready");
}
function main() {
  const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i < 0 ? d : process.argv[i + 1]; }, flag = k => process.argv.includes("--" + k);
  const out = path.resolve(arg("out", path.join(os.homedir(), "ga-bot-league")));
  if (flag("report")) { const d = fs.readFileSync(path.join(out, "latest"), "utf8"); return print(report(path.join(out, d))); }
  const extra = arg("extra") ? JSON.parse(fs.readFileSync(arg("extra"))) : [], squads = buildSquads(extra);
  if (flag("teams")) { for (const s of squads) console.log(s.style, s.id, s.deck.join(",")); return console.log(squads.length); }
  const hash = crypto.createHash("sha256").update(JSON.stringify(squads) + GAME_FILES.map(read).join("")).digest("hex").slice(0, 10), dir = path.join(out, hash);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(out, "latest"), hash); fs.writeFileSync(path.join(dir, "squads.json"), JSON.stringify(squads));
  const file = path.join(dir, "games.tsv"), total = squads.length * (squads.length - 1) / 2 * +arg("laps", 1000), done = new Set(), at = schedule(squads.length);
  let next = 0, played = 0, stop = false; const t0 = Date.now();
  if (fs.existsSync(file)) { const s = fs.readFileSync(file); if (s.length && s[s.length - 1] !== 10) fs.truncateSync(file, s.lastIndexOf(10) + 1); } // half-written last line
  tally(file, k => { done.add(k); while (done.delete(next)) next++; });
  console.log(`${squads.length} squads, ${squads.length * (squads.length - 1) / 2} games per lap, resuming at ${next + done.size}, results in ${dir}`);
  const say = () => { if (!played) return; const r = report(dir); console.log(`${new Date().toLocaleString()}  ${r.games} games (${r.laps} laps), ${(played / (Date.now() - t0) * 1000).toFixed(1)}/s, ${r.failed} failed, best ${r.squads[0].id} ${r.squads[0].win}%`); };
  const timer = setInterval(say, 10 * 60e3), workers = +arg("workers", Math.max(1, os.cpus().length - 2)); let live = workers;
  const chunk = () => { const g = []; while (g.length < CHUNK && next < total) { if (!done.delete(next)) g.push(at(next)); next++; } return g; };
  const spawn = () => {
    let batches = 0, mine = []; const w = fork(__filename, ["--worker"]); try { os.setPriority(w.pid, 15); } catch { /* best effort */ }
    w.on("message", m => {
      if (m !== "ready") { fs.appendFileSync(file, m.join("\n") + "\n"); played += m.length; }
      mine = stop || batches >= 100 ? [] : chunk(); // a fresh process every 2,000 games keeps memory flat
      if (mine.length) w.send(batches++ ? { games: mine } : { squads, games: mine }); else w.disconnect();
    });
    w.on("exit", () => {
      if (!stop && next < total && batches >= 100) return spawn();
      if (!stop && mine.length) return console.error("worker died"), process.exit(1); // resume replays its games
      if (!--live) { clearInterval(timer); say(); }
    });
  };
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { stop = true; });
  for (let i = 0; i < workers; i++) spawn();
}
if (process.argv.includes("--worker")) worker(); else if (require.main === module) main();
module.exports = { buildSquads, schedule, makeTable, report };
