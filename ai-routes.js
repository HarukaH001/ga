// The list of whole activations offered to the AI. Runs only in the invisible copy of the game (ai-sim-host.js), after game.js.
// Every line is played out there with the real rules code, dice included, so a route on the list is always legal and its numbers
// are the game's own. A route = command ids in order (see "AI commands" in game.js), e.g. mv:10,8  cmd:checkmate/...  atk:beam-rifle/<unit>.
//   search : positions first (stand still, every Advance hex), then up to 3 Commands / cards around them, then the best attacks
//   choose : per attack keep the best odds, the safest hex, the hex that contests an Objective, and standing still; add the
//            routes that never attack (Objective, token, Rescue, safest Energize)
//   play   : each chosen route is played for every dice result; free things left after the attack are listed as follow-ups
// `worth` only orders the search and the list. The AI is shown the facts, never this score.
(function () {
  "use strict";
  const S = globalThis.GA_BRIDGE?.sim;
  if (!S) return;
  const { E, D } = S, pct = p => p > 0 && p < .005 ? "<1%" : p < 1 && p > .995 ? ">99%" : `${Math.round(p * 100)}%`;
  const unitOf = (s, id) => s.units.find(u => u.id === id), me = s => unitOf(s, s.activeUnitId), alive = u => !!u && u.zone === "board";
  const foes = s => s.units.filter(u => u.team !== S.team && u.zone === "board" && u.weapons);
  const join = (cmd, key) => `${cmd}${cmd.includes(":") ? "/" : ":"}${key}`;
  const attempt = f => { try { return f(); } catch (e) { if (e.kind) return null; throw e; } };

  // Every way to complete a command id that still has choices to name: "cmd:hunters-edge" -> one entry per Push path.
  function complete(s, cmd, options = {}, room = { n: 60 }, depth = 0) {
    if (room.n-- <= 0) return [];
    try { return [{ cmd, res: S.command(s, cmd, options) }]; }
    catch (e) {
      if (e.kind !== "need" || depth > 4) { if (!e.kind) throw e; return []; }
      return (options.pick ? options.pick(e.need.keys) : e.need.keys).flatMap(k => complete(s, join(cmd, k), options, room, depth + 1));
    }
  }
  // Commands and cards playable now, each with its choices filled in, only those that really change something.
  function extras(s) {
    const ids = S.at(s, u => alive(u) && s.activeUnitId === u.id ? [...S.commands(u).map(id => `cmd:${id}`), ...S.cards(u).map(id => `card:${id}`)] : []);
    return ids.flatMap(id => complete(s, id, { cover: .9 })).filter(x => x.res.leaves.some(l => useful(s, l.state)));
  }
  const body = u => [u.zone, u.q, u.r, u.hp, u.upgrades, u.statuses, u.tempStrength, u.tempDamage, u.tempAccuracy, u.movementBonus, u.critFloorOverride, u.temporaryHover];
  const useful = (a, b) => JSON.stringify([a.vp, a.units.map(body), a.rws, a.garrisons.length, a.objectives, a.dxMines, a.fusionCharges]) !== JSON.stringify([b.vp, b.units.map(body), b.rws, b.garrisons.length, b.objectives, b.dxMines, b.fusionCharges]);
  function moves(s) {
    const u = me(s);
    if (!alive(u) || s.activation.advanced) return [];
    if (u.statuses.slow) return [];
    return complete(s, "mv", { cover: .9 });
  }
  const facts = (s, q, r) => S.at(s, u => S.facts(u, q ?? u.q, r ?? u.r, S.reach(u)));
  const likely = res => res.leaves.find(l => alive(me(l.state))) || res.leaves[0];

  // Fast look at the attacks from a position (the game's own odds, before the optional cards), to pick what is worth playing out.
  function attacks(s) {
    if (s.activation.actionUsed) return [];
    return S.at(s, u => alive(u) ? S.attacks(u).map(a => {
      const goal = a.weapon.aoe ? `r${a.rotation}` : a.target.id, hit = (a.aoeTargets || [a.target.id]).map(id => s.units.find(x => x.id === id && x.team !== u.team)).filter(Boolean);
      return { cmd: a.tactic ? `card:${a.tactic.id}/${goal}` : `atk:${a.weapon.id}/${goal}`, on: a.aoeTargets ? [...a.aoeTargets].sort().join("+") : a.target.id,
        weapon: a.tactic?.id || a.weapon.id, tl: a.weapon.timeline, kill: a.killChance || 0, dmg: +a.expectedDamage || 0,
        worth: hit.reduce((n, t) => { const own = a.perTarget?.[t.id], k = own ? own.kill : a.killChance || 0, d = Math.min(own ? own.dmg : +a.expectedDamage || 0, t.hp); return n + k * ((t.vp || 0) + 4) + d / t.maxHp * (t.vp || 0) * .7; }, 0)
          + (hit.length ? 0 : (a.killChance || 0) * 2) - a.weapon.timeline * .3 };
    }) : []);
  }

  // One route for all dice results: [{p, state, cmds left unplayed}] plus the optional extras and mid-attack choices met on the way.
  function play(s, cmds, options = {}) {
    let now = [{ p: 1, state: s, crit: false, stop: null }];
    const offers = new Map(), asks = new Map(), enemyMay = new Set();
    let covered = 1, need = null;
    cmds.forEach((cmd, i) => {
      const merged = new Map(), inner = now.length > 1;
      let seen = 0;
      for (const at of now) {
        if (at.stop || !alive(me(at.state)) || inner && seen > .97) { merged.set(merged.size, { ...at, stop: at.stop || { i, why: "over" } }); seen += at.p; continue; }
        seen += at.p;
        let res;
        try { res = S.command(at.state, cmd, { ...options, cover: options.cover || (inner ? .95 : .985) }); }
        catch (e) { if (!e.kind) throw e; if (!i || !inner) throw e; if (e.kind === "need") need = e; merged.set(merged.size, { ...at, stop: { i, why: e.message } }); continue; }
        res.offers.forEach(o => offers.set(o.name, { ...o, at: i }));
        res.asks.forEach(o => { const a = asks.get(o.name); if (a) a.p += o.p * at.p; else asks.set(o.name, { ...o, at: i, p: o.p * at.p }); });
        res.enemyMay.forEach(n => enemyMay.add(n));
        const known = res.leaves.reduce((n, l) => n + l.p, 0);
        for (const l of res.leaves) merged.set(merged.size, { p: at.p * l.p / known, state: l.state, crit: l.crit || at.crit, stop: null, asks: l.asks });
        covered = Math.min(covered, res.covered);
      }
      now = [...merged.values()].sort((a, b) => b.p - a.p);
    });
    if (need && now.every(l => l.stop)) throw need;
    return { cmds, leaves: now, offers: [...offers.values()], asks: [...asks.values()], enemyMay: [...enemyMay], covered };
  }
  // Order only: VP and HP swings, flags, tokens, Timeline spent, and the risk where the unit ends.
  function worth(s, run, risk) {
    const side = u => u.team === S.team ? -1 : 1, mine = me(s);
    return run.leaves.reduce((sum, l) => {
      let n = (l.state.vp[S.team] - s.vp[S.team]) - (l.state.vp[mine.team === "fed" ? "zeon" : "fed"] - s.vp[mine.team === "fed" ? "zeon" : "fed"]);
      for (const u of s.units) { const v = unitOf(l.state, u.id); if (!alive(u) || !v) continue; const lost = u.hp - (alive(v) ? v.hp : 0); n += side(u) * (lost / u.maxHp * (u.vp || 0) * .7 + (alive(v) ? 0 : 3)); n += side(u) * .5 * (count(v.statuses) - count(u.statuses)); }
      const a = me(l.state) || mine;
      n += (total(a.upgrades) - total(mine.upgrades)) * 1.2 + (a.energy - mine.energy) * .4 - Math.max(0, a.nextAt - mine.nextAt) * .8; // a winning squad makes about 1 VP per tick a unit spends
      return sum + l.p * n;
    }, 0) + (risk ? risk.flags.length * 2.5 - risk.kill * ((mine.vp || 0) + 3) - risk.dmg / mine.maxHp * 2 : 0);
  }
  const total = o => Object.values(o || {}).reduce((n, v) => n + (+v || 0), 0), count = o => Object.values(o || {}).filter(Boolean).length;

  function routes({ team, max = 30, ms = 12000 } = {}) {
    const s = S.base(), t0 = Date.now(), late = share => Date.now() - t0 > ms * share;
    S.team = team || me(s).team;
    const unit = me(s), must = S.at(s, u => S.onBase(u));
    // Asked again after the Primary Action: only the free things are left.
    if (s.activation.actionUsed) {
      const left = after({ state: s }); if (!left.some(o => o.do === "end")) left.unshift({ do: "end", why: "stay", text: at(facts(s)) });
      return { unit: unit.id, ms: Date.now() - t0, searched: left.length, routes: left.map((o, i) => ({ id: `R${i + 1}`, cmds: [o.do], text: `R${i + 1} [${o.why}] ${o.do} | ${o.text}`, no: [] })), stakes: { routes: left.length, lead: 0, die: 0 } };
    }
    if (unit.statuses.slow && !s.activation.advanced) { const un = attempt(() => S.command(s, "mv:unslow")); if (un) return finish(s, unit, search(un.leaves[0].state, ["mv:unslow"], false), max, late, t0); }
    return finish(s, unit, search(s, [], must), max, late, t0);

    function search(from, first, leave) {
      const risks = new Map(), risk = st => { const u = me(st), k = JSON.stringify(st.units.map(x => [x.q, x.r, x.hp, x.zone, x.upgrades.shield, x.nextAt])); if (!risks.has(k)) risks.set(k, alive(u) ? facts(st) : { note: "", flags: [], engages: [], kill: 1, dmg: 0 }); return risks.get(k); };
      const node = (state, cmds, dice = false) => ({ state, cmds, dice, moved: cmds.some(c => c.startsWith("mv:")), atk: attacks(state) });
      const start = node(from, first), places = moves(from).map(m => node(likely(m.res).state, [...first, m.cmd], m.res.leaves.length > 1));
      let all = [start, ...places];
      const best = n => (n.gain || 0) + Math.max(0, ...n.atk.map(a => a.worth)), rank = n => best(n) + (n.risk ? n.risk.flags.length * 2.5 - n.risk.kill * ((unit.vp || 0) + 3) : 0);
      for (const n of all) n.risk = risk(n.state);
      // Commands and cards: before the Advance (they may lengthen it) and at the best places after it; then a second and a third.
      let front = [start, ...[...places].sort((a, b) => rank(b) - rank(a)).slice(0, 7)];
      for (const deep of [.35, .5, .6]) {
        const next = [];
        for (const n of front) {
          if (late(deep)) break;
          for (const x of extras(n.state)) {
            const leaf = likely(x.res), made = node(leaf.state, [...n.cmds, x.cmd], n.dice || x.res.leaves.length > 1);
            made.gain = (n.gain || 0) + worth(n.state, x.res); made.risk = risk(made.state); next.push(made);
            if (made.moved || late(deep)) continue;
            // Only when the card changed where the unit can go or what it can hit is it worth walking every hex again.
            const again = moves(made.state).map(m => node(likely(m.res).state, [...made.cmds, m.cmd], made.dice || m.res.leaves.length > 1)).filter(m => m.atk.length || !places.some(p => p.cmds.at(-1) === m.cmds.at(-1)));
            again.sort((a, b) => best(b) - best(a)).slice(0, 10).forEach(m => { m.gain = made.gain; m.risk = risk(m.state); next.push(m); });
          }
        }
        const same = new Set();
        const kept = next.sort((a, b) => rank(b) - rank(a) || a.cmds.length - b.cmds.length).filter(n => { const k = JSON.stringify([n.state.units.map(body), n.state.activation.tacticUsed, n.state.activation.commandUsed]); return !same.has(k) && same.add(k); });
        all.push(...kept.slice(0, 40)); front = kept.slice(0, 6);
        if (!front.length) break;
      }
      return { from, first, leave, all, start, places, risk };
    }
  }

  function finish(s, unit, found, max, late, t0) {
    const { all, start, places, risk, leave, first } = found, legal = n => !leave || n.moved;
    const picks = new Map(), add = (cmds, why, after) => { const k = cmds.join(" "); const p = picks.get(k); if (p) { if (!p.why.includes(why)) p.why.push(why); } else picks.set(k, { cmds, why: [why], after }); };
    // Attacks, one group per weapon + target(s).
    const groups = new Map();
    for (const n of all) for (const a of n.atk) { if (a.kill <= 0 && a.dmg < .5) continue; const k = `${a.weapon}|${a.on}`; (groups.get(k) || groups.set(k, []).get(k)).push({ n, a, bare: n.cmds.every(c => c.startsWith("mv:")) }); }
    const value = x => x.a.worth + (x.n.gain || 0), net = x => value(x) - x.n.risk.kill * ((unit.vp || 0) + 3) - x.n.risk.dmg / unit.maxHp * 2 + x.n.risk.flags.length * 2.5;
    const top = (list, by) => list.reduce((b, x) => !b || by(x) > by(b) + 1e-9 ? x : b, null);
    const ordered = [...groups.values()].map(g => ({ g, v: Math.max(...g.map(net)) })).sort((a, b) => b.v - a.v).slice(0, 14);
    for (const { g } of ordered) {
      const bare = g.filter(x => x.bare), ok = bare.filter(x => legal(x.n)), only = g[0].a.on.split("+").every(id => /-g\d+$/.test(id)), put = (x, why) => x && add([...x.n.cmds, x.a.cmd], only ? "only a Garrison" : why);
      const odds = top(ok, x => value(x) - x.n.risk.kill * .01);
      put(odds, "best odds");
      const close = odds ? ok.filter(x => value(x) >= value(odds) * .6) : [];
      const safe = top(close, x => -x.n.risk.kill * 100 - x.n.risk.dmg);
      if (safe && odds && safe.n.risk.kill < odds.n.risk.kill - .04) put(safe, "safest hex for this attack");
      const flag = top(close.filter(x => x.n.risk.flags.length), net); if (flag && !odds?.n.risk.flags.length) put(flag, "attack while contesting an Objective");
      const stay = bare.find(x => !x.n.moved);
      if (stay) { const c = [...stay.n.cmds, stay.a.cmd]; if (!leave) add(c, only ? "only a Garrison" : "attack first, Advance still free after it"); }
      const combo = top(g.filter(x => !x.bare && legal(x.n)), net);
      if (combo && (!odds || value(combo) > value(odds) * 1.08 + .2 || net(combo) > net(odds) + .5)) put(combo, "combo");
    }
    // Enemies no line above is likely to defeat: a card that moves the unit first may (Crimson Execution, then the Bazooka). From the hexes
    // nearest to that enemy, naming only it and the hexes beside it: every choice of such a card is far too many for the search.
    const beaten = new Set([...groups.values()].flat().filter(x => x.a.kill >= .5).flatMap(x => x.a.on.split("+")));
    for (const t of foes(s).filter(t => !beaten.has(t.id))) {
      const gap = h => E.distance(h, t), hex = k => { const m = /^(\d+),(\d+)$/.exec(k); return m && { q: +m[1], r: +m[2] }; };
      const pick = keys => { const named = keys.filter(k => k === t.id), at = keys.filter(hex); return named.length ? named : at.length ? at.sort((a, b) => gap(hex(a)) - gap(hex(b))).slice(0, 3) : keys; };
      const far = [];
      for (const n of [start, ...places].filter(n => legal(n) && alive(me(n.state)) && gap(me(n.state)) <= 5).sort((a, b) => gap(me(a.state)) - gap(me(b.state))).slice(0, 4)) {
        const ready = [n, ...S.at(n.state, u => S.commands(u)).flatMap(id => { const res = attempt(() => S.command(n.state, `cmd:${id}`, { cover: .9 })); return res ? [{ state: likely(res).state, cmds: [...n.cmds, `cmd:${id}`] }] : []; })].filter(r => alive(me(r.state))); // a Command may cost its own user the last HP (Alaya-Vijnana, Exertion)
        for (const r of ready) for (const id of S.at(r.state, u => S.cards(u))) {
          if (late(.6)) break;
          for (const x of complete(r.state, `card:${id}`, { cover: .9, pick })) {
            const st = likely(x.res).state, v = unitOf(st, t.id), u = me(st), u0 = me(r.state); if (!alive(u) || u.q === u0.q && u.r === u0.r) continue;
            const a = alive(v) && top(attacks(st).filter(a => a.on === t.id), a => a.worth), v2 = worth(s, x.res) + (a ? a.worth : 0);
            if (a || !alive(v) || v.hp < t.hp) far.push({ v: v2, cmds: [...r.cmds, x.cmd, ...(a ? [a.cmd] : [])] });
          }
        }
      }
      const tried = far.sort((a, b) => b.v - a.v).slice(0, 4).map(f => ({ f, run: late(.7) ? null : attempt(() => play(s, f.cmds, { cover: .9 })) })), go = top(tried.filter(x => x.run), x => worth(s, x.run))?.f || far[0];
      if (go) add(go.cmds, `a card that moves you to ${t.id}`);
    }
    // Routes that do not attack, each with its own reason.
    const quiet = [start, ...places].filter(legal), end = [...first], calm = n => -n.risk.kill * 100 - n.risk.dmg;
    const token = n => { const u = me(n.state); return total(u.upgrades) - total(unit.upgrades) + (u.energy - unit.energy) + ((u.fusionCharges || 0) - (unit.fusionCharges || 0)); };
    const energize = (n, why) => n && add([...n.cmds, "energize"], why);
    energize(top(quiet, calm), "safest hex");
    if (!leave) energize(start, "stand still");
    // Energize and a Command that hurts in one activation (how people play Vidar's Hunter's Edge nearly every turn):
    // Energize first, so a Command that was too dear counts too (one that only moves is listed for that alone), and the free Advance last to leave.
    const funded = [], hurts = st => st.vp[S.team] > s.vp[S.team] || foes(st).length < foes(s).length || foes(st).some(u => u.hp < unitOf(s, u.id).hp);
    const fund = (id, cmds, res, dear) => { const st = likely(res).state; if (alive(me(st)) && (dear || hurts(st))) funded.push({ id, cmds, st, res, why: hurts(st) ? "TL2 attack without a weapon: Energize + Command" : "Energize and a Command", bare: worth(s, res) }); };
    for (const n of all) {
      if (late(.7)) break;
      const paid = legal(n) && alive(me(n.state)) && attempt(() => S.command(n.state, "energize")); if (!paid) continue;
      const st = likely(paid).state, had = S.at(n.state, u => S.commands(u));
      for (const id of S.at(st, u => S.commands(u))) for (const x of complete(st, `cmd:${id}`, { cover: .9 })) if (x.res.leaves.some(l => useful(st, l.state))) fund(id, [...n.cmds, "energize", x.cmd], x.res, !had.includes(id));
    }
    const best2 = (list, by, n) => [...list].sort((a, b) => b[by] - a[by] || a.cmds.length - b.cmds.length).slice(0, n);
    for (const id of new Set(funded.map(f => f.id))) {
      const mine = funded.filter(f => f.id === id), exits = [], near = best2(mine, "bare", 8);
      near.forEach(f => { f.v = worth(s, f.res, risk(f.st)); });
      best2(near, "v", 2).forEach(f => add(f.cmds, f.why));
      // Ways out of the best one: hexes on a flag and the ones farthest from the enemy; the danger of every hex costs seconds.
      const free = best2(mine.filter(f => !f.st.activation.advanced), "bare", 1)[0];
      if (free) {
        const far = m => { const u = me(likely(m.res).state); return Math.min(...foes(free.st).map(e => E.distance(u, e)), 99); }, onFlag = m => { const u = me(likely(m.res).state); return s.objectives.some(o => !o.carrierId && E.distance(u, o) <= (E.supplyScenario(s) ? 0 : 1)); };
        const out = moves(free.st).sort((a, b) => far(b) - far(a));
        for (const m of new Set([...out.filter(onFlag).slice(0, 6), ...out.slice(0, 6)])) exits.push({ why: free.why, cmds: [...free.cmds, m.cmd], v: worth(s, m.res, risk(likely(m.res).state)) });
      }
      best2(exits, "v", 1).forEach(f => add(f.cmds, `${f.why}, then the free Advance`));
    }
    const flagsSeen = new Set();
    for (const n of [...quiet].sort((a, b) => calm(b) - calm(a))) for (const f of n.risk.flags) if (!flagsSeen.has(f)) { flagsSeen.add(f); energize(n, `contest ${f} from its safest hex`); }
    // Hexes that build the next activation: one that brings each other Objective into reach, and the best next shot at a unit.
    const calmest = [...quiet].sort((a, b) => calm(b) - calm(a)), brings = new Set();
    for (const n of calmest) { if (late(.5)) break; for (const f of nextFlags(n.state)) if (!flagsSeen.has(f) && !brings.has(f)) { brings.add(f); energize(n, `wait within reach of ${f}`); } }
    const eager = calmest.filter(n => n.risk.kill < .5).slice(0, 12).map(n => late(.6) ? { n, v: 0 } : { n, v: Math.max(0, ...nextHits(n.state).map(a => (a.killChance || 0) * ((a.target.vp || 0) + 4) + Math.min(+a.expectedDamage || 0, a.target.hp) / a.target.maxHp * (a.target.vp || 0) * .7)) - n.risk.kill * ((unit.vp || 0) + 3) });
    const setUp = top(eager, x => x.v); if (setUp?.v > 0) energize(setUp.n, "best hex for the next attack");
    const tokens = quiet.filter(n => token(n) > 0 && n.cmds.length > end.length).sort((a, b) => calm(b) - calm(a)); tokens.slice(0, 2).forEach(n => energize(n, "pick up a token"));
    for (const n of quiet) if (attempt(() => S.command(n.state, "rescue"))) n.rescue = true;
    const rescue = top(quiet.filter(n => n.rescue), n => calm(n) + n.risk.flags.length * 20); if (rescue) add([...rescue.cmds, "rescue"], "Rescue a Garrison");
    // A Dash is worth listing when it reaches a flag, a token or a much safer hex that the Advance cannot.
    const near = (h, list) => list.some(o => E.distance(h, o) <= (E.supplyScenario(s) ? 0 : 1));
    const can = new Set(quiet.map(n => { const u = me(n.state); return `${u.q},${u.r}`; })), dashes = [];
    for (const n of [...quiet].sort((a, b) => goalGap(a) - goalGap(b)).slice(0, 5)) for (const d of attempt(() => complete(n.state, "dash", { cover: .9 })) || []) { const u = me(likely(d.res).state); if (!alive(u) || can.has(`${u.q},${u.r}`)) continue; can.add(`${u.q},${u.r}`); dashes.push({ cmds: [...n.cmds, d.cmd], state: likely(d.res).state, moved: true, flag: near(u, s.objectives.filter(o => !o.carrierId)) }); }
    function goalGap(n) { const u = me(n.state); return Math.min(99, ...s.objectives.filter(o => !o.carrierId && o.owner !== S.team).map(o => E.distance(u, o))); }
    dashes.filter(d => d.flag || token(d) > 0).slice(0, 8).forEach(d => { d.risk = risk(d.state); });
    const run = top(dashes.filter(d => d.risk?.flags.length), calm); if (run) add(run.cmds, `Dash to contest ${run.risk.flags.join(", ")}`);
    const grab = top(dashes.filter(d => d.risk && token(d) > 0), calm); if (grab) add(grab.cmds, "Dash to a token");
    // Nothing in reach yet (just deployed, far side): still offer the way in, or the only quiet line left is standing on the Base.
    if (!flagsSeen.size && !brings.size && !run) {
      const goal = n => { const u = me(n.state), o = s.objectives.filter(o => !o.carrierId && o.owner !== S.team).sort((a, b) => E.distance(u, a) - E.distance(u, b))[0]; return o ? `${o.id} (${E.distance(u, o)} hexes left)` : ""; };
      const go = top(quiet.filter(n => n.moved), n => -goalGap(n) * 100 + calm(n)), far = top(dashes, d => -goalGap(d));
      if (go && goalGap(go) < goalGap(start)) energize(go, `Advance toward ${goal(go)}`);
      if (far && goalGap(far) < Math.min(goalGap(start), go ? goalGap(go) : 99)) add(far.cmds, `Advance + Dash toward ${goal(far)}`);
    }

    // Play the chosen ones out.
    const done = [];
    for (const p of [...picks.values()]) {
      if (done.length > 8 && late(.9)) break;
      let runs = attempt(() => [play(s, p.cmds)]) || complete2(s, p.cmds).sort((a, b) => worth(s, b) - worth(s, a)).slice(0, p.cmds.at(-1).includes("-g") ? 1 : 4);
      for (const r of runs) {
        done.push(entry(r, p.why));
        // Optional cards and abilities the attack can take: keep each one that clearly helps, together.
        const base = done.at(-1).worth, plus = [];
        for (const o of r.offers) for (const k of o.keys.slice(0, 3)) {
          if (late(.85)) break;
          const cmds = withPlus(r.cmds, o, k), t = attempt(() => play(s, cmds)); if (!t) continue;
          const e = entry(t, [...p.why, `with ${o.label.split("·")[0].trim()}`]); if (e.worth > base + .35) plus.push({ e, o, k });
        }
        plus.sort((a, b) => b.e.worth - a.e.worth);
        const names = new Set(), both = plus.filter(x => !names.has(x.o.name) && names.add(x.o.name));
        if (both.length) done.push(both[0].e);
        if (both.length > 1 && !late(.88)) { const t = attempt(() => play(s, both.slice(0, 3).reduce((c, x) => withPlus(c, x.o, x.k), r.cmds))); if (t) { const e = entry(t, [...p.why, `with ${both.slice(0, 3).map(x => x.o.label.split("·")[0].trim()).join(" + ")}`]); if (e.worth > both[0].e.worth + .3) done.push(e); } }
      }
    }
    function entry(r, why) { const l = r.leaves.find(x => alive(me(x.state))); return { ...r, why, risk: l ? risk(l.state) : null, worth: worth(s, r, l && risk(l.state)) }; }
    const seen = new Set(), ranked = done.sort((a, b) => b.worth - a.worth).filter(r => { const k = r.cmds.join(" "); return !seen.has(k) && seen.add(k); });
    // Garrison shots all read alike: the two best say it, or they crowd out every other plan.
    let shots = 0; const list = ranked.filter(r => !garrisonShot(r.cmds) || !r.cmds.slice(0, -1).every(c => c.startsWith("mv:")) || ++shots <= 2);
    // Keep the best of every reason first, then fill up by worth.
    const keep = [], reasons = new Set();
    for (const r of list) { const w = r.why.join(); if (!reasons.has(`${w}|${r.cmds.at(-1).split("+")[0]}`)) { reasons.add(`${w}|${r.cmds.at(-1).split("+")[0]}`); keep.push(r); } }
    const chosen = [...keep, ...list.filter(r => !keep.includes(r))].slice(0, max).sort((a, b) => b.worth - a.worth);
    return { unit: unit.id, ms: Date.now() - t0, searched: all.length, routes: chosen.map((r, i) => describe(s, r, `R${i + 1}`, !late(1), chosen)), stakes: stakes(chosen), hexes: hexes(places) };
  }
  // How hard the choice is, for AUTO effort only (the server picks how deep the model thinks; the model never sees this):
  // the number of routes, how far the best plan leads the best different one (another target or another end hex), and the chance the unit dies on it.
  function stakes(chosen) {
    const plan = r => r.cmds.find(c => c.startsWith("atk:"))?.split("/")[1].split("+")[0] || r.cmds.filter(c => /^(mv|dash):/.test(c)).at(-1), best = chosen[0], next = chosen.find(r => plan(r) !== plan(best));
    return { routes: chosen.length, lead: next ? +(best.worth - next.worth).toFixed(1) : 99, die: +(best?.risk?.kill || 0).toFixed(2) };
  }
  const withPlus = (cmds, o, k) => cmds.map((c, i) => i === o.at ? `${c}+${o.name === k || o.keys.length === 1 && !/^(card|response)/.test(o.name) ? o.name : o.keys.includes(k) && S.card(k) ? k : `${o.name}:${k}`}` : c);
  // A chosen attack may still have choices to name (Pull hexes): play every way.
  function complete2(s, cmds) {
    let at = s; for (const c of cmds.slice(0, -1)) { const r = attempt(() => S.command(at, c, { cover: .9 })); if (!r) return []; at = likely(r).state; }
    return complete(at, cmds.at(-1), { cover: .9 }).map(x => attempt(() => play(s, [...cmds.slice(0, -1), x.cmd]))).filter(Boolean);
  }

  // ---- words for the AI: only what was played out above ----
  const spread = (rows, max) => { const m = new Map(); rows.forEach(([v, p]) => m.set(v, (m.get(v) || 0) + p)); return [...m].sort((a, b) => b[1] - a[1]).slice(0, max); };
  function results(s, r) {
    const out = [];
    for (const u of s.units.filter(alive)) {
      const hp = spread(r.leaves.map(l => { const v = unitOf(l.state, u.id); return [alive(v) ? v.hp : 0, l.p]; }), 99).sort((a, b) => a[0] - b[0]);
      const dead = hp.find(x => x[0] === 0)?.[1] || 0, avg = hp.reduce((n, [h, p]) => n + (u.hp - h) * p, 0);
      const st = spread(r.leaves.flatMap(l => { const v = unitOf(l.state, u.id); return alive(v) ? Object.keys(v.statuses).filter(k => v.statuses[k] && !u.statuses[k]).map(k => [k, l.p]) : []; }), 4);
      const cured = Object.keys(u.statuses).filter(k => u.statuses[k] && r.leaves.every(l => !unitOf(l.state, u.id)?.statuses[k]));
      const up = spread(r.leaves.flatMap(l => { const v = unitOf(l.state, u.id); return alive(v) ? Object.keys(v.upgrades).filter(k => v.upgrades[k] !== u.upgrades[k]).map(k => [`${v.upgrades[k] > u.upgrades[k] ? "+" : "-"}${Math.abs(v.upgrades[k] - u.upgrades[k])} ${k}`, l.p]) : []; }), 4);
      const moved = u.id !== s.activeUnitId ? spread(r.leaves.flatMap(l => { const v = unitOf(l.state, u.id); return alive(v) && (v.q !== u.q || v.r !== u.r) ? [[`moved to ${v.q},${v.r}${S.E.terrainAt(l.state, v.q, v.r) === "water" ? " water" : ""}`, l.p]] : []; }), 2) : [];
      const say = [];
      if (avg > .005) { const left = hp.filter(x => x[0] > 0 && x[0] !== u.hp), bands = left.length > 4 ? band(left) : left.map(([h, p]) => `HP${h} ${pct(p)}`); say.push(`dies ${pct(dead)}, avg ${avg.toFixed(1)} dmg${bands.length ? ` (left: ${bands.join(", ")}${hp.at(-1)[0] === u.hp ? `, unhurt ${pct(hp.at(-1)[1])}` : ""})` : ""}`); }
      else if (avg < -.005) say.push(`repairs ${(-avg).toFixed(1)}`);
      [...st, ...up, ...moved].forEach(([k, p]) => say.push(p > .995 ? k : `${k} ${pct(p)}`));
      cured.forEach(k => say.push(`${k} cleared`));
      if (say.length) out.push(`${u.id === s.activeUnitId ? "you" : `${u.id} HP${u.hp}/VP${u.vp || 0}`}: ${say.join("; ")}`);
    }
    const vp = spread(r.leaves.map(l => [l.state.vp[S.team] - s.vp[S.team], l.p]), 3).filter(([v]) => v), en = spread(r.leaves.map(l => [me(l.state)?.energy - me(s).energy, l.p]), 2).filter(([v]) => v);
    if (vp.length) out.push(`VP ${vp.map(([v, p]) => `${v > 0 ? "+" : ""}${v} ${pct(p)}`).join(", ")}`);
    if (en.length) out.push(`Energy ${en.map(([v, p]) => `${v > 0 ? "+" : ""}${v}${p > .995 ? "" : ` ${pct(p)}`}`).join(", ")}`);
    for (const o of s.objectives) { const c = spread(r.leaves.flatMap(l => { const x = l.state.objectives.find(y => y.id === o.id); return x && (x.carrierId || null) !== (o.carrierId || null) ? [[x.carrierId ? `${o.id} picked up by ${x.carrierId}` : `${o.id} dropped`, l.p]] : x && x.owner !== o.owner ? [[`${o.id} now ${x.owner ? x.owner === S.team ? "yours" : "the enemy's" : "open"}`, l.p]] : []; }), 1)[0]; if (c) out.push(`${c[0]}${c[1] > .995 ? "" : ` ${pct(c[1])}`}`); }
    return out;
  }
  function band(left) { const cut = left.length / 3, out = []; for (let i = 0; i < 3; i++) { const g = left.slice(Math.round(i * cut), Math.round((i + 1) * cut)); if (g.length) out.push(`HP${g[0][0]}${g.length > 1 ? `-${g.at(-1)[0]}` : ""} ${pct(g.reduce((n, x) => n + x[1], 0))}`); } return out; }
  // Where the unit stands at the end, in one line.
  const at = f => [f.note, f.flags.length ? `contests ${f.flags.join(", ")}` : "", f.engages.length ? `engages ${f.engages.join(", ")}` : "",
    f.worst ? `die ${pct(f.kill)}, worst ${f.worst.id}@${f.worst.tick} ${f.worst.w} ${f.worst.dmg.toFixed(1)}` : "safe",
    f.push ? f.crate ? "Push/Pull there drops your crate" : "" : ""].filter(Boolean).join(", ");
  // Every Advance hex with what standing there means; hexes that read the same share a line.
  function hexes(places) {
    const by = new Map();
    for (const n of places) { const k = at(n.risk).replace(/^\d+,\d+[ ,]*/, ""), c = n.cmds.at(-1).slice(3); by.set(k, [...(by.get(k) || []), c]); }
    return [...by].map(([k, list]) => `${list.join(" ")}: ${k}`);
  }
  // Allies that act before the hurt enemy does, and how low its HP must be for each to finish it.
  function finishers(s, r) {
    const l = r.leaves.find(x => foes(x.state).some(u => { const b = unitOf(s, u.id); return b && u.hp < b.hp; })); if (!l) return [];
    return foes(l.state).filter(u => u.hp < unitOf(s, u.id).hp).flatMap(t => S.at(l.state, () => l.state.units.filter(a => a.team === S.team && a.id !== l.state.activeUnitId && alive(a) && a.weapons && a.nextAt <= t.nextAt).map(a => {
      const hp = t.hp; let hit, dist; t.hp = t.maxHp; // full HP while counting, or every damage above what is left reads as one number
      try { hit = S.reachAttacks(a).find(x => x.target.id === t.id); if (!hit) return null; Object.assign(a, { q: hit.from[0], r: hit.from[1] }); dist = S.A.attackOutcomeStats(l.state, a, t, hit.weapon, E).takenDist; } finally { t.hp = hp; Object.assign(a, { q: unitOf(s, a.id).q, r: unitOf(s, a.id).r }); }
      if (!dist) return null;
      const over = h => dist.reduce((n, p, d) => n + (d >= h ? p : 0), 0), good = [];
      for (let h = Math.min(t.maxHp, dist.length); h > 0; h--) { const p = over(h); if (p >= .5 && !good.some(g => g.p >= .5 && g.p < .75 && p < .75)) { good.push({ h, p }); if (p >= .75) break; } }
      return good.length ? `${a.id} acts tick ${a.nextAt}, before ${t.id} (tick ${t.nextAt}): ${hit.weapon.name} kills it at ${good.map(g => `HP<=${g.h} ${pct(g.p)}`).join(", ")}` : null;
    }).filter(Boolean)));
  }
  // What the unit may still do when the listed commands are over: the engine checked each on the likeliest result of that kind.
  function after(leaf) {
    const s = leaf.state, u = me(s), out = [];
    if (!alive(u) || s.activeUnitId !== u.id) return out;
    if (!s.activation.advanced && !u.statuses.slow) {
      const here = facts(s), list = moves(s).map(m => { const v = me(likely(m.res).state); return { cmd: m.cmd, f: facts(likely(m.res).state), v }; }), calm = x => -x.f.kill * 100 - x.f.dmg;
      const say = (x, why) => { if (x && !out.some(o => o.do === x.cmd)) out.push({ do: x.cmd, why, text: at(x.f) }); };
      out.push({ do: "end", why: "stay", text: at(here) });
      say([...list].sort((a, b) => calm(b) - calm(a))[0], "safest");
      say(list.filter(x => x.f.flags.length).sort((a, b) => b.f.flags.length - a.f.flags.length || calm(b) - calm(a))[0], "contest");
      say(list.filter(x => total(x.v.upgrades) + x.v.energy > total(u.upgrades) + u.energy).sort((a, b) => calm(b) - calm(a))[0], "token");
    }
    // Of each card / Command the two ways to use it that do the most, and only when they do something by themselves here.
    const f0 = facts(s), base = f0.flags.length * 2.5 - f0.kill * ((u.vp || 0) + 3) - f0.dmg / u.maxHp * 2, by = new Map();
    for (const x of extras(s)) { const l = likely(x.res), f = alive(me(l.state)) ? facts(l.state) : null, gain = worth(s, x.res, f) - base, id = x.cmd.split("/")[0]; if (f && gain > .2) (by.get(id) || by.set(id, []).get(id)).push({ x, f, gain }); }
    for (const list of by.values()) for (const { x, f } of list.sort((a, b) => b.gain - a.gain).slice(0, 2)) { const v = me(likely(x.res).state); out.push({ do: x.cmd, why: "card/Command", text: [...results(s, x.res), v.q !== u.q || v.r !== u.r ? `you end at ${at(f)}` : ""].filter(Boolean).join(" · ") }); }
    if (!s.activation.actionUsed) for (const a of attacks(s).filter(a => a.kill > 0 || a.dmg >= .5).slice(0, 2)) { const p = attempt(() => play(s, [a.cmd], { cover: .9 })); if (p) out.push({ do: a.cmd, why: "attack", text: results(s, p).join(" · ") }); }
    return out;
  }
  const goal = c => c.at(-1).split("+")[0].split("/")[1], garrisonShot = c => c.at(-1).startsWith("atk:") && /-g\d+$/.test(goal(c));
  // What the end of a line prepares, if nobody moves: units it can hit and Objectives it can contest with its next Advance.
  const nextHits = st => S.at(st, u => S.reachAttacks(u).filter(a => a.target.weapons));
  const nextFlags = st => S.at(st, u => { const hexes = [[u.q, u.r], ...[...E.reachable(st, u, 3 + (u.upgrades?.speed || 0) + (u.movementBonus || 0)).keys()].map(k => k.split(",").map(Number))], near = E.supplyScenario(st) ? 0 : 1;
    return st.objectives.filter(o => !o.carrierId && hexes.some(([q, r]) => E.distance({ q, r }, o) <= near)).map(o => `${o.id}(${E.objectiveVp(o)}VP,${o.owner ? o.owner === S.team ? "ours" : "enemy" : "open"})`); });
  // The gained Energy, named by what it can now pay for.
  function pays(st) { const u = me(st), had = me(S.base()).energy, names = u.energy > had ? Object.values(u).filter(x => x?.name && x.energy > had && x.energy <= u.energy).map(x => x.name) : []; return names.length ? `${u.energy} Energy pays for ${names.join(", ")}` : ""; }
  function prepares(st) {
    // A kill names what it pays, so a hit that sets one up reads as worth something and not as "dies 0%".
    const pays4 = t => { const o = st.objectives.find(o => o.carrierId === t.id); return [`+${t.vp || 0} VP`, o ? `${o.id} drops` : ""].filter(Boolean).join(", "); };
    const hits = nextHits(st).sort((a, b) => b.killChance - a.killChance || b.expectedDamage - a.expectedDamage).slice(0, 2).map(a => `${a.target.id} HP${a.target.hp} with ${a.weapon.name} ~${(+a.expectedDamage || 0).toFixed(1)} dmg, kill ${pct(a.killChance || 0)}${a.killChance >= .05 ? ` (${pays4(a.target)})` : ""}`), flags = nextFlags(st);
    return `prepares for the next activation (if nobody moves): ${[hits.length ? `can hit ${hits.join(" / ")}` : "no enemy unit in reach", flags.length ? `can contest ${flags.join(", ")}` : "no Objective in reach", pays(st)].filter(Boolean).join("; ")}`;
  }
  // What a Garrison shot costs: listed routes that take the same Garrison, or end on the same hex, and act again sooner.
  function cheaper(s, r, u, chosen) {
    if (!garrisonShot(r.cmds)) return "";
    const best = {};
    chosen.forEach((x, i) => {
      const v = x.leaves.map(l => me(l.state)).find(alive); if (!v || v.nextAt >= u.nextAt) return;
      const how = goal(x.cmds) === goal(r.cmds) ? "takes the same Garrison" : v.q === u.q && v.r === u.r ? "ends on the same hex" : "";
      if (how) best[how] ||= `R${i + 1} ${how} and acts again ${u.nextAt - v.nextAt} tick${u.nextAt - v.nextAt > 1 ? "s" : ""} sooner`;
    });
    return Object.values(best).join("; ");
  }
  function describe(s, r, id, more, chosen) {
    const live = r.leaves.filter(l => alive(me(l.state))), end = live[0], u = end && me(end.state), t = main(r, s);
    const line = [`${id} [${r.why.join("; ")}] ${r.cmds.join(" ; ")}`, ...results(s, r)];
    if (u) line.push(`you end at ${at(r.risk)}`, `costs TL${u.nextAt - me(s).nextAt}, next activation tick ${u.nextAt}`);
    const first = u ? end.state.units.filter(x => x.team !== S.team && x.nextAt <= u.nextAt).sort((a, b) => a.nextAt - b.nextAt) : []; if (first.length) line.push(`the enemy acts before that: ${first.map(x => `${x.id}@${x.nextAt}`).join(", ")}`);
    const save = u && cheaper(s, r, u, chosen); if (save) line.push(save);
    if (u && more) line.push(prepares(end.state));
    const dies = r.leaves.reduce((n, l) => n + (alive(me(l.state)) ? 0 : l.p), 0); if (dies > .005) line.push(`YOU DIE ${pct(dies)}`);
    const cut = r.leaves.filter(l => l.stop && l.stop.why !== "over"); if (cut.length) line.push(`${pct(cut.reduce((n, l) => n + l.p, 0))} of the time "${r.cmds[cut[0].stop.i]}" has no legal target left`);
    finishers(s, r).forEach(x => line.push(x));
    const swap = challenge(s, r); if (swap) line.push(swap);
    if (r.enemyMay.length) line.push(`enemy may answer with ${r.enemyMay.join(", ")}`);
    const spare = [...new Set(r.offers.flatMap(o => o.keys.map(k => withPlus(["x"], { ...o, at: 0 }, k).slice(1))))].filter(x => !r.cmds.some(c => c.includes(x)));
    if (spare.length) line.push(`the attack could also take ${spare.slice(0, 5).join(" ")}`);
    const out = { id, cmds: r.cmds, text: line.join(" | "), target: t, tick: u?.nextAt, no: declined(r.offers) };
    if (r.asks.length) out.picks = r.asks.filter(a => a.p > .005).map(a => picks(s, r, a, more)).filter(x => x.options.length);
    if (more) {
      const dead = l => t && !alive(unitOf(l.state, t)), killed = live.find(dead), hurt = live.find(l => !dead(l));
      const a = killed && after(killed), b = hurt && after(hurt);
      if (a?.length && t) out.ifKilled = a; if (b?.length) out[t ? "ifAlive" : "after"] = b;
    }
    return out;
  }
  // Who can take the attack instead of the target (Challenge), with the odds against that unit.
  function challenge(s, r) {
    const last = r.cmds.at(-1).split("+")[0], [verb, weapon, goal] = last.split(/[:/]/);
    if (verb !== "atk") return "";
    const from = attempt(() => r.cmds.slice(0, -1).reduce((at, c) => likely(S.command(at, c, { cover: .5 })).state, s));
    return !from ? "" : S.at(from, u => { const a = alive(u) && S.attacks(u).find(a => a.weapon.id === weapon && !a.tactic && (a.weapon.aoe ? `r${a.rotation}` === goal : a.target.id === goal)); return a ? S.challenge(u, a).replace(/^ · /, "") : ""; });
  }
  // Choices the dice hand out in the middle of an attack (Crit: free Dash, a new target...), with what each one leads to.
  function picks(s, r, a, more) {
    const l = r.leaves.find(x => alive(me(x.state)) && x.asks?.some(o => o.name === a.name)), out = { on: a.label, p: +a.p.toFixed(2), options: [] };
    if (!l) return out;
    const spots = a.keys.filter(k => /^\d+,\d+$/.test(k)).map(k => { const [q, r2] = k.split(",").map(Number); return { k, f: facts(l.state, q, r2) }; });
    if (!spots.length) { a.keys.forEach(k => out.options.push({ do: `pick:${k}`, text: "" })); return out; }
    spots.sort((x, y) => x.f.kill - y.f.kill || x.f.dmg - y.f.dmg);
    const show = [...new Set([...spots.slice(0, 2), ...spots.filter(x => x.f.flags.length).slice(0, 1), ...spots.filter(x => x.f.engages.length).slice(0, 2)])];
    for (const x of show) {
      out.options.push({ do: `pick:${x.k}`, text: at(x.f) });
      if (!more || !x.f.engages.length) continue;
      const known = new Set(r.asks.map(o => o.name)), then = attempt(() => play(s, r.cmds, { picks: [x.k], cover: .9 }));
      for (const o of then?.asks || []) if (!known.has(o.name)) for (const k of o.keys.filter(k => k !== "skip").slice(0, 2)) out.options.push({ do: `pick:${x.k} + pick:${k}`, text: `${o.label} on ${k}` });
    }
    if (a.keys.includes("stay")) out.options.push({ do: "pick:stay", text: "" });
    return out;
  }
  // The unit "killed" and "hp<=N" speak about: the target the last attack names, else the enemy it hurts most.
  function main(r, s) {
    const named = r.cmds.flatMap(c => c.split("+")[0].split(/[:/]/)).filter(k => unitOf(s, k)?.team !== S.team && unitOf(s, k)).at(-1); if (named) return named;
    const hurt = foes(s).map(u => [u.id, r.leaves.reduce((n, l) => { const v = unitOf(l.state, u.id); return n + l.p * (u.hp - (alive(v) ? v.hp : 0)); }, 0)]).sort((a, b) => b[1] - a[1])[0];
    return hurt && hurt[1] > 0 ? hurt[0] : null;
  }
  // Offers a plan did not take: the runner then skips them without asking. Cards are named one by one, so a new one still asks.
  const declined = offers => offers.flatMap(o => o.name === "card" ? o.keys : o.name);

  // ---- what the page calls (each message carries the whole match) ----
  function plan(body, team) { S.load(body, team); return routes({ team }); }
  // Play an answer {do, then:[{if, do, then}]} before it is used. A command that cannot be played in "do" is an error for the
  // model; one inside "then" only turns that branch into a halt, asked again if the dice ever get there.
  function check(body, team, tree) {
    S.load(body, team); S.team = team;
    const s = S.base(), no = new Set(), dropped = [], bad = why => Object.assign(new Error(why), { kind: "plan" });
    const run = (at, cmd, picks) => {
      let res;
      try { res = S.command(at, cmd, { cover: .9, max: 60, picks }); }
      catch (e) { if (!e.kind) throw e; const why = e.kind === "need" ? `"${cmd}" must also name ${e.message}: add /${e.need.keys.slice(0, 30).join(" or /")}` : e.message.startsWith(cmd) ? e.message : `"${cmd}": ${e.message}`; throw bad(/^(mv|dash):/.test(cmd) ? `${why}. ${me(at).q},${me(at).r} is where that step started. From the start of this activation: ${where(s.activation.advanced ? at : s)}` : why); }
      for (const k of picks) if (!res.asks.some(a => a.keys.includes(k))) throw bad(`"pick:${k}" is not offered during "${cmd}"${res.asks.length ? `; offered: ${res.asks.map(a => `${a.label}: ${a.keys.slice(0, 20).join(" ")}`).join("; ")}` : ""}`);
      declined(res.offers).forEach(n => no.add(n));
      return res;
    };
    // A refused move says where the unit stood and every hex it can really end on (terrain and elevation counted), so a second try is not a guess.
    const where = st => {
      const u = me(st), keys = (x, c) => { try { S.command(x, c); return []; } catch (e) { return e.need?.keys || []; } }, out = [`${u.name} stands at ${u.q},${u.r}`];
      if (st.activation.advanced) return [...out, `Dash from there can end on: ${keys(st, "dash").join(" ") || "none"}`].join("; ");
      const adv = keys(st, "mv"), ends = new Map();
      for (const m of moves(st)) for (const k of keys(likely(m.res).state, "dash")) if (!ends.has(k) && !adv.includes(k)) ends.set(k, m.cmd);
      return [...out, `Advance can end on: ${adv.join(" ") || "none"}`, `only Advance + Dash reaches: ${[...ends].slice(0, 40).map(([k, m]) => `${k} (${m} first)`).join(" ") || "none"}`].join("; ");
    };
    const last = steps => { const i = steps.findIndex(c => c === "end" || /^halt\b/.test(c)); return i < 0 ? steps : steps.slice(0, i + 1); };
    // from: {state, on}; parent: how the last command was played, so that a branch may begin with the picks made during it
    function walk(from, steps, then, depth, parent) {
      if (steps.length > 8) throw bad("at most 8 steps in one \"do\"");
      steps = last(steps);
      let at = from, prev = parent, i = 0;
      const lead = []; while (steps[i]?.startsWith("pick:")) lead.push(steps[i++].slice(5));
      if (lead.length) {
        if (!parent) throw bad(`"pick:${lead[0]}" must come right after the attack it belongs to`);
        const res = run(parent.at.state, parent.cmd, [...parent.picks, ...lead]), leaf = res.leaves.find(l => alive(me(l.state)) && l.asks?.some(a => a.keys.includes(lead[0])) && parent.fits(l)) || likely(res);
        at = { state: leaf.state, on: from.on }; prev = null;
      }
      while (i < steps.length) {
        const cmd = steps[i++], picks = [];
        if (cmd === "end" || /^halt\b/.test(cmd)) break;
        while (steps[i]?.startsWith("pick:")) picks.push(steps[i++].slice(5));
        if (!alive(me(at.state))) break; // it may die on the way: nothing left to check
        const res = run(at.state, cmd, picks), was = at, outcome = l => S.outcome(l.state, s.activeUnitId, { cmd, before: S.pieces(was.state), crit: l.crit, upgrades: me(s).upgrades, on: was.on }), leaf = likely(res);
        prev = { at: was, cmd, picks, res, outcome }; at = { state: leaf.state, on: outcome(leaf).on };
      }
      const over = steps.at(-1) === "end" || !then.length && !/^halt\b/.test(steps.at(-1) || "");
      if (over && alive(me(at.state)) && S.at(at.state, u => S.onBase(u))) throw bad("the unit is still on its Base: it must Advance onto the board");
      const branches = [], taken = [];
      for (const b of then.slice(0, 6)) {
        let fits;
        try { fits = prev ? prev.res.leaves.filter(l => { const o = prev.outcome(l); return !taken.some(t => S.condition(t, o)) && S.condition(b.if, o); }) : []; if (!prev) S.condition(b.if, S.outcome(at.state, s.activeUnitId, { before: S.pieces(at.state), on: at.on })); }
        catch (e) { dropped.push(e.message); continue; } // unknown condition: when nothing else fits the runner halts
        taken.push(b.if);
        const leaf = fits.find(l => alive(me(l.state))) || fits[0], steps = b.do.length ? b.do : ["end"];
        if (!leaf) { branches.push({ ...b, do: last(steps), then: depth < 3 ? b.then : [] }); continue; } // too rare to have been played out: the runner checks each command as it comes
        try { branches.push(walk({ state: leaf.state, on: prev.outcome(leaf).on }, steps, depth < 3 ? b.then : [], depth + 1, { ...prev, fits: l => fits.some(f => f.crit === l.crit) })); branches.at(-1).if = b.if; }
        catch (e) { if (!e.kind) throw e; dropped.push(`if ${b.if}: ${e.message}`); branches.push({ if: b.if, do: [`halt ${e.message}`], then: [] }); }
      }
      return { do: steps, then: branches };
    }
    try { const out = walk({ state: s, on: null }, tree.do, tree.then, 0, null); return { tree: out, no: [...no], dropped }; }
    catch (e) { if (!e.kind) throw e; return { error: e.message }; }
  }
  // ---- facts for the team game plan ----
  // In which of its next activations a unit can end on (or next to) each goal, walking the board as it is now: Advance, then Dash.
  function reach(s, goals, near) {
    return s.units.filter(u => u.weapons).map(u => {
      const base = E.teamBases(u.team)[0], from = u.zone === "board" ? u : base, at = (q, r) => ({ ...u, zone: "board", q, r });
      const adv = D.rules.advance.distance + (u.upgrades.speed || 0) + (u.movementBonus || 0), out = {};
      let here = new Set([`${from.q},${from.r}`]);
      const walk = (set, n) => { const to = new Set(set); for (const k of set) { const [q, r] = k.split(",").map(Number); for (const h of E.reachable(s, at(q, r), n).keys()) to.add(h); } return to; };
      for (let n = 1; n <= 3; n++) for (const [how, dist] of [["Advance", adv], ["Advance + Dash", D.rules.dash.distance]]) {
        here = walk(here, dist);
        for (const g of goals) if (!out[g.id] && [...here].some(k => { const [q, r] = k.split(",").map(Number); return E.distance({ q, r }, g) <= (g.touch ? near : 0); })) out[g.id] = n === 1 ? `1st (${how})` : n === 2 ? "2nd" : "3rd";
      }
      return { u, out };
    });
  }
  // What the squad can do at its best: every weapon on open ground with the allies next to it, 2 Energy each and the whole deck
  // at hand. The best Command, card and optional extras are searched against the toughest enemy, then played on all three.
  function bursts(s, deck, strength) {
    const lines = [], mine = s.units.filter(u => u.team === S.team && u.weapons), theirs = s.units.filter(u => u.team !== S.team && u.weapons), hard = [...theirs].sort((a, b) => b.maxHp - a.maxHp)[0];
    const spot = D.map.cols > 8 ? [7, 6] : [4, 6], side = [[1, 1], [-1, 1]];
    const setup = (a, w, t) => {
      const x = structuredClone({ ...s, board: null }); x.board = Object.fromEntries(Object.entries(s.board).map(([k, h]) => [k, { ...h, elevation: 0, terrain: "ground" }]));
      Object.assign(x, { garrisons: [], objectives: [], energy: [], upgrades: [], dxMines: [], activeUnitId: a.id, status: "playing", activation: { ...s.activation, advanced: true, actionUsed: false, commandUsed: {}, tacticUsed: { fed: false, zeon: false }, timelineSpent: 0 } });
      (x.rws || []).forEach(r => { r.zone = "supply"; }); x.hands[S.team] = [...deck];
      let i = 0;
      for (const u of x.units) {
        if (u.id === a.id) Object.assign(u, { zone: "board", q: spot[0], r: spot[1] });
        else if (u.id === t.id) Object.assign(u, { zone: "board", q: spot[0], r: spot[1] - (w.aoe ? 1 : Math.min(w.range, 4)) });
        else if (u.team === S.team && u.weapons) { const [q, r] = side[i++] || [0, 2]; Object.assign(u, { zone: "board", q: spot[0] + q, r: spot[1] + r }); }
        else u.zone = "reserve";
        if (u.zone === "board") Object.assign(u, { hp: u.maxHp, statuses: {}, nextAt: 1 });
        if (u.team === S.team && u.weapons) Object.assign(u, { energy: 2, upgrades: { ...u.upgrades, strength } });
      }
      return x;
    };
    const done = (r, id) => r.leaves.reduce((o, l) => { const v = unitOf(l.state, id), u = unitOf(l.state, id); return alive(v) ? { ...o, dmg: o.dmg + l.p * (u.maxHp - v.hp) } : { dmg: o.dmg + l.p * u.maxHp, kill: o.kill + l.p }; }, { dmg: 0, kill: 0 });
    const score = o => o.dmg + o.kill * 5;
    for (const a of mine) for (const w of a.weapons) {
      const at = setup(a, w, hard), goal = x => { const o = attempt(() => S.at(x, () => attacks(x))) || []; return o.find(c => c.cmd.startsWith(`atk:${w.id}/`) && c.on.split("+").includes(hard.id))?.cmd; };
      let shot = goal(at); if (!shot) continue;
      const run = cmds => attempt(() => play(at, cmds, { cover: .9, max: 80 })), plain = run([shot]) || run([shot += "/0"]); if (!plain) continue; // "/0" = no Pull
      let best = { cmds: [shot], r: plain, v: score(done(plain, hard.id)) };
      const take = cmds => { const r = run(cmds), v = r ? score(done(r, hard.id)) : 0; if (v > best.v + .3) { best = { cmds, r, v }; return true; } };
      // Things to play before the shot: one at a time while each still adds something.
      for (let n = 0; n < 2; n++) { const now = best, s1 = now.cmds.length > 1 ? attempt(() => likely(play(at, now.cmds.slice(0, -1))).state) : at; for (const x of s1 ? extras(s1).slice(0, 24) : []) if (!x.cmd.includes("/") || x.cmd.includes(hard.id) || x.cmd.includes(a.id)) take([...now.cmds.slice(0, -1), x.cmd, now.cmds.at(-1)]); if (best === now) break; }
      for (let n = 0; n < 3; n++) { const now = best; for (const o of now.r.offers) for (const k of o.keys.slice(0, 6)) take(withPlus(now.cmds, { ...o, at: now.cmds.length - 1 }, k)); if (best === now) break; }
      if (strength && best.cmds.length === 1 && !best.cmds[0].includes("+")) continue;
      const on = cmds => { // all three enemies, those with the same result together
        const same = new Map();
        for (const t of theirs) { const r = attempt(() => play(setup(a, w, t), cmds.map(c => c.split(hard.id).join(t.id)), { cover: .99, max: 300 })); if (!r) continue; const o = done(r, t.id), k = `avg ${o.dmg.toFixed(1)} dies ${pct(o.kill)}`; same.set(k, [...(same.get(k) || []), t.id]); }
        return [...same].map(([k, ids]) => `${ids.join(", ")} ${k}`).join("; ");
      };
      const added = best.cmds.map(c => c.replace(shot, "").replace(/^\+/, "").replace(/\/\d+,\d+/g, "").split(`/${hard.id}`).join("")).filter(Boolean).join(" and ");
      lines.push(`${a.id} ${w.name} TL${w.timeline}${strength ? "" : `: ${on([shot])}`}${added ? `${strength ? "" : " |"} with ${added}: ${on(best.cmds)}` : ""}`);
    }
    return lines;
  }
  function gameplan(body, team, deck) {
    S.load(body, team); S.team = team;
    const s = S.base(), supply = E.supplyScenario(s);
    const goals = [...s.objectives.filter(o => !o.carrierId).map(o => ({ ...o, touch: true, say: `${o.id} (Objective, ${E.objectiveVp(o)} VP)` })),
      ...(s.energy || []).map((t, i) => ({ id: `energy${i}`, q: t.q, r: t.r, say: "Energy token" })), ...(s.upgrades || []).map((t, i) => ({ id: `upgrade${i}`, q: t.q, r: t.r, say: "Mystery Upgrade" }))];
    const who = reach(s, goals, supply ? 0 : 1);
    const list = (g, ours) => who.filter(w => w.out[g.id] && (w.u.team === team) === ours).map(w => `${w.u.id} ${w.out[g.id]}`).join(", ") || "nobody in 3";
    return { goals: goals.map(g => `${g.say} at ${g.q},${g.r}: yours ${list(g, true)} | enemy ${list(g, false)}`),
      bursts: bursts(s, deck, 0), burstsWith2Strength: bursts(s, deck, 2) };
  }
  // ---- timed drills (practice.js): the same played-out facts as data, for a person ----
  function sum(s, r) {
    const l = r.leaves.find(x => alive(me(x.state))), u = l && me(l.state), f = l && facts(l.state), nameOf = id => unitOf(s, id)?.name || id;
    const chance = (ok) => r.leaves.reduce((n, x) => n + (ok(x.state) ? x.p : 0), 0);
    return { cmds: r.cmds, hits: foes(s).map(e => { const hp = x => { const v = unitOf(x, e.id); return alive(v) ? v.hp : 0; }; return { id: e.id, name: e.name, hp: e.hp, vp: e.vp || 0, dies: chance(x => !hp(x)), avg: r.leaves.reduce((n, x) => n + x.p * (e.hp - hp(x.state)), 0) }; }).filter(e => e.avg > .05),
      vp: spread(r.leaves.map(x => [x.state.vp[S.team] - s.vp[S.team], x.p]), 3).filter(([v]) => v), selfDies: chance(x => !alive(me(x))),
      end: u && [u.q, u.r], flags: f ? f.flags.map(x => String(x).split("(")[0].replace(/^obj-/, "")) : [], die: f?.kill || 0, worst: f?.worst ? { name: nameOf(f.worst.id), weapon: f.worst.w, dmg: f.worst.dmg } : null, tl: u ? u.nextAt - me(s).nextAt : null };
  }
  // The best few plans that differ in target or end hex, in the order the list has them.
  function drill(body, team) {
    const list = plan(body, team).routes, s = S.base(), out = [], seen = new Set();
    for (const r of list) {
      const run = attempt(() => play(s, r.cmds)); if (!run) continue;
      const x = sum(s, run), key = `${x.hits.map(h => h.id)}|${x.end}`; if (seen.has(key)) continue;
      seen.add(key); out.push(x); if (out.length === 4) break;
    }
    return out;
  }
  // A person's plan: steps in the order given, {do:"mv"|"dash",q,r} {do:"atk",weapon,q,r} {do:"cmd:<id>"|"card:<id>"|"energize"|"rescue"}.
  // A choice the person did not name (Push path, card target) is the most useful legal one. {error: index of the step that cannot be played}.
  function answer(body, team, steps) {
    S.load(body, team); S.team = team;
    const s = S.base(), cmds = []; let at = s;
    for (const [i, step] of steps.entries()) {
      let id = step.do === "mv" || step.do === "dash" ? `${step.do}:${step.q},${step.r}` : step.do;
      if (step.do === "atk") {
        const here = t => { const p = [...at.units, ...at.garrisons, ...(at.rws || [])].find(x => x.id === t); return p?.q === step.q && p.r === step.r; };
        const a = alive(me(at)) && !at.activation.actionUsed && S.at(at, u => S.attacks(u)).filter(a => !a.tactic && a.weapon.id === step.weapon && (a.aoeTargets || [a.target.id]).some(here)).sort((a, b) => b.killChance - a.killChance || b.expectedDamage - a.expectedDamage)[0];
        if (!a) return { error: i };
        id = `atk:${a.weapon.id}/${a.weapon.aoe ? `r${a.rotation}` : a.target.id}`;
      }
      const best = complete(at, id, { cover: .9 }).sort((a, b) => worth(at, b.res) - worth(at, a.res))[0];
      if (!best) return { error: i };
      cmds.push(best.cmd); at = likely(best.res).state;
    }
    if (alive(me(at)) && S.at(at, u => S.onBase(u))) return { error: -1 };
    return attempt(() => sum(s, play(s, cmds))) || { error: steps.length - 1 };
  }
  Object.assign(S, { routes, play, plan, check, gameplan, drill, answer });
})();
