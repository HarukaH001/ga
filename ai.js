(function (root) {
  "use strict";

  const keyOf = (engine, item) => engine.key(item.q, item.r);
  const sumUpgrades = unit => Object.values(unit.upgrades || {}).reduce((sum, value) => sum + value, 0);
  const hardMode = state => state?.aiMode === "hard";

  // HARD only: use public board information, never the opponent's hand or future dice.
  function strategicContext(state, team, engine) {
    const opponent=team==="fed"?"zeon":"fed";
    const projected={fed:state.vp?.fed||0,zeon:state.vp?.zeon||0};
    for(const o of state.objectives||[]){
      if(o.owner&&(!engine.supplyScenario(state)||o.carrierId))projected[o.owner]+=engine.objectiveVp(o);
    }
    const margin=projected[team]-projected[opponent];
    const phase=state.phase||1, round=state.round||1;
    const remaining=Math.max(0,10-round);
    const urgency=Math.max(0,1-remaining/9)*(phase===2?1:0.75);
    const posture=margin>=5?"defend":margin<=-5?"attack":"balanced";
    const allies=state.units.filter(u=>u.team===team&&u.zone==="board");
    const enemies=state.units.filter(u=>u.team!==team&&u.zone==="board");
    const carriers=allies.filter(u=>engine.carriedObjective(state,u));
    const enemyCarriers=enemies.filter(u=>engine.carriedObjective(state,u));
    // A common target chosen from visible HP, value and allied proximity;
    // everyone uses the same target unless a different attack is substantially better.
    const focus=enemies.map(e=>{
      const distances=allies.map(a=>engine.distance(a,e));
      const nearest=Math.min(99,...distances);
      const nearby=distances.filter(d=>d<=4).length;
      const fraction=1-e.hp/Math.max(1,e.maxHp||e.hp);
      const carrier=engine.carriedObjective(state,e);
      const threatens=carriers.some(c=>engine.distance(c,e)<=4);
      const value=fraction*40+Math.max(0,10-e.hp)*3+(e.vp||0)*2+nearby*9-nearest*4+(carrier?(posture==="attack"?48:22)+urgency*20:0)+(threatens&&posture==="defend"?24:0);
      return {unit:e,value};
    }).sort((a,b)=>b.value-a.value||String(a.unit.id).localeCompare(String(b.unit.id)))[0]?.unit||null;
    return {projected,margin,posture,urgency,remaining,phase,allies,enemies,carriers,enemyCarriers,focus};
  }

  function weaponReach(weapon){return Number.isFinite(weapon.range)?weapon.range:weapon.aoe?3:0;}
  function exposureAt(state, unit, engine, strategy) {
    // Threat envelope, not a claim that an enemy can certainly reach every hex.
    const phaseEnd=strategy.phase*10;
    let risk=0;
    for(const enemy of strategy.enemies){
      if(Number.isFinite(enemy.nextAt)&&enemy.nextAt>phaseEnd&&strategy.phase===2)continue;
      const d=engine.distance(enemy,unit);
      const range=Math.max(0,...enemy.weapons.map(weaponReach));
      const strength=Math.max(1,...enemy.weapons.map(w=>w.strength||0))+(enemy.upgrades?.strength||0);
      const direct=enemy.weapons.some(w=>d<=weaponReach(w)&&(w.ignoreLos||(w.aoe?engine.hasTwinBusterLine(state,enemy,unit,w):engine.hasLineOfSight(state,enemy,unit))));
      const approach=Math.max(0,range+3+(enemy.upgrades?.speed||0)-d);
      risk+=(direct?9+strength*1.5:0)+Math.min(5,approach)*2;
    }
    return risk;
  }

  function escortAssignment(state,unit,engine,strategy){
    if(strategy.posture!=="defend"||engine.carriedObjective(state,unit))return null;
    // Assign at most one escort to each threatened carrier, rather than clumping the team.
    const available=strategy.allies.filter(a=>!engine.carriedObjective(state,a));
    const threatened=strategy.carriers.map(c=>({carrier:c,enemy:strategy.enemies.slice().sort((a,b)=>engine.distance(c,a)-engine.distance(c,b))[0]})).filter(x=>x.enemy&&engine.distance(x.carrier,x.enemy)<=6).sort((a,b)=>engine.distance(a.carrier,a.enemy)-engine.distance(b.carrier,b.enemy));
    for(const pair of threatened){
      available.sort((a,b)=>engine.distance(a,pair.carrier)-engine.distance(b,pair.carrier)||String(a.id).localeCompare(String(b.id)));
      const escort=available.shift();
      if(escort?.id===unit.id)return pair;
    }
    return null;
  }

  function hardPositionAdjustment(state,unit,probe,engine,strategy){
    const carrying=!!engine.carriedObjective(state,unit);
    const capturing=engine.supplyScenario(state)&&!carrying&&state.objectives.some(o=>!o.carrierId&&o.q===probe.q&&o.r===probe.r);
    const vulnerable=unit.hp<=unit.maxHp*.4;
    const risk=exposureAt(state,probe,engine,strategy);
    const protection=strategy.posture==="defend"?(carrying||capturing?2.7: vulnerable?1.9:1.15):strategy.posture==="attack"?(carrying?1.35:vulnerable?.85:.35):(carrying?1.8:vulnerable?1.1:.65);
    let score=-risk*protection*(1+strategy.urgency*.45);
    if(strategy.focus&&!carrying&&strategy.posture!=="defend")score-=engine.distance(probe,strategy.focus)*(strategy.posture==="attack"?6:2.5);
    const escort=escortAssignment(state,unit,engine,strategy);
    if(escort){
      const d=engine.distance(probe,escort.carrier),enemyDistance=engine.distance(probe,escort.enemy);
      const between=enemyDistance<engine.distance(escort.carrier,escort.enemy);
      score+=Math.max(0,4-d)*8+(between&&d<=3?12:0)-Math.max(0,d-3)*5;
    }
    if(strategy.posture==="defend"&&!engine.supplyScenario(state)){
      for(const o of state.objectives.filter(o=>o.owner===unit.team)){
        const threatened=strategy.enemies.some(e=>engine.distance(e,o)<=3);
        if(threatened&&engine.distance(probe,o)<=1)score+=engine.objectiveVp(o)*3*(1+strategy.urgency);
      }
    }
    return score;
  }

  function objectiveOpportunityAt(state, unit, q, r, data, engine) {
    const probe = { ...unit, q, r, zone: "board" };
    const units = state.units.map(candidate => candidate.id === unit.id ? probe : candidate);
    if(engine.supplyScenario(state)){
      if(engine.carriedObjective(state,unit))return {score:0,action:"hold",objective:engine.carriedObjective(state,unit),value:0};
      const o=state.objectives.find(o=>!o.carrierId&&o.q===q&&o.r===r);
      return o?{score:140,action:"capture",objective:o,value:140}:{score:0,action:"none",objective:null,value:0};
    }
    const lateUrgency = Math.max(0, (state.round || 1) - 6) * 10 + Math.max(0, (state.phase || 1) - 1) * 6;
    let score = 0;
    let bestAction = "none";
    let bestValue = 0;
    let bestObjective = null;
    for (const objective of state.objectives || []) {
      const phaseVp=engine.objectiveVp(objective);
      if (engine.distance(probe, objective) > 1) continue;
      const nearby = units.filter(candidate => candidate.zone === "board" && engine.distance(candidate, objective) <= 1);
      const friendly = nearby.filter(candidate => candidate.team === unit.team).length;
      const enemy = nearby.filter(candidate => candidate.team !== unit.team).length;
      let value = 0;
      let action = "contest";
      if (friendly > enemy) {
        if (objective.owner === unit.team) {
          action = "hold";
          value = 34 + enemy * 10 + lateUrgency * 0.25;
        } else if (objective.owner) {
          action = "neutralize";
          value = 105 + phaseVp * 6 + lateUrgency;
        } else {
          action = "capture";
          value = 92 + phaseVp * 6 + lateUrgency;
        }
      } else if (friendly === enemy) {
        action = "contest";
        value = objective.owner === unit.team ? 28 + enemy * 8 : objective.owner ? 22 : 14;
      } else if (objective.owner === unit.team) {
        action = "threatened";
        value = 10;
      }
      score += value;
      if (value > bestValue) { bestValue = value; bestAction = action; bestObjective = objective; }
    }
    return { score, action: bestAction, objective: bestObjective, value: bestValue };
  }

  const rollCache = new Map();
  function attackOutcomeStats(state, unit, target, weapon, engine) {
    const accuracy = engine.attackAccuracy(state,unit,target,weapon);
    const critFloor = Number.isFinite(unit.critFloorOverride)?unit.critFloorOverride:(unit.critBoost || (unit?.originalId||unit?.id) === "wing-zero-ew" || ((unit?.originalId||unit?.id) === "guncannon" && sumUpgrades(unit) >= 2)) ? 7 : 9;
    let hitFaces = 0;
    let criticalFaces = 0;
    for (let die = 1; die <= 10; die += 1) {
      if (die >= 9 || (die >= critFloor && die <= 8)) criticalFaces += 1;
      else if (die !== 1 && die + accuracy >= 4) hitFaces += 1;
    }
    const missFaces = Math.max(0, 10 - hitFaces - criticalFaces);
    const probabilities = {
      miss: missFaces / 10,
      hit: hitFaces / 10,
      critical: criticalFaces / 10
    };
    const dice = Math.max(1, weapon.strength + engine.attackStrengthBonus(state,unit,target,weapon));
    const rollDistribution = count => {
      let dist = new Map([["0,0", 1]]);
      for (let index = 0; index < count; index += 1) {
        const next = new Map();
        for (const [key, probability] of dist) {
          const [hits, criticals] = key.split(",").map(Number);
          const add = (h, c, p) => {
            if (p <= 0) return;
            const nextKey = `${h},${c}`;
            next.set(nextKey, (next.get(nextKey) || 0) + probability * p);
          };
          add(hits, criticals, probabilities.miss);
          add(hits + 1, criticals, probabilities.hit);
          add(hits, criticals + 1, probabilities.critical);
        }
        dist = next;
      }
      return dist;
    };
    // The rolls depend only on these; one AI turn asks for the same few thousands of times. Never change a stored list.
    const disarmed=!!unit.statuses?.disarm,rollKey=[dice,hitFaces,criticalFaces,(unit?.originalId||unit?.id)==="gundam",weapon.critical==="extraDice2",disarmed].join("|");
    let distribution = rollCache.get(rollKey);
    if (!distribution) {
    distribution = rollDistribution(dice);

    // Runtime order: Newtype Instincts resolves immediately after the initial roll.
    // The AI always rerolls one Miss when Gundam has one, so model that exact choice.
    if ((unit?.originalId||unit?.id) === "gundam") {
      const rerolled = new Map();
      const add=(h,c,p)=>{if(p<=0)return;const key=`${h},${c}`;rerolled.set(key,(rerolled.get(key)||0)+p);};
      for (const [key, probability] of distribution) {
        const [hits, criticals] = key.split(",").map(Number);
        const misses=dice-hits-criticals;
        if(misses<=0){add(hits,criticals,probability);continue;}
        add(hits,criticals,probability*probabilities.miss);
        add(hits+1,criticals,probability*probabilities.hit);
        add(hits,criticals+1,probability*probabilities.critical);
      }
      distribution=rerolled;
    }

    // Vulcan Cannons adds exactly two dice if the post-Newtype roll contains a Critical.
    // It resolves before Disarm, matching offerWeaponAfterRollEffect -> resolveDisarmReroll.
    if (weapon.critical === "extraDice2" && !unit.statuses?.disarm) {
      const extra = rollDistribution(2);
      const combined = new Map();
      const addCombined=(h,c,p)=>{const key=`${h},${c}`;combined.set(key,(combined.get(key)||0)+p);};
      for (const [key, probability] of distribution) {
        const [hits, criticals] = key.split(",").map(Number);
        if (criticals <= 0) { addCombined(hits,criticals,probability); continue; }
        for (const [extraKey, extraProbability] of extra) {
          const [extraHits, extraCriticals]=extraKey.split(",").map(Number);
          addCombined(hits+extraHits,criticals+extraCriticals,probability*extraProbability);
        }
      }
      distribution=combined;
    }

    if(disarmed){
      // Disarm rerolls every Hit and Critical after attacker After-Attack-Roll effects have
      // resolved, with the same accuracy/critical thresholds. Critical effects are disabled below.
      const resolved=new Map();
      const addResolved=(h,c,p)=>{const key=`${h},${c}`;resolved.set(key,(resolved.get(key)||0)+p);};
      for(const [key,probability] of distribution){
        const [hits,criticals]=key.split(",").map(Number);
        const reroll=rollDistribution(hits+criticals);
        for(const [rerollKey,rerollProbability] of reroll){
          const [rerolledHits,rerolledCriticals]=rerollKey.split(",").map(Number);
          addResolved(rerolledHits,rerolledCriticals,probability*rerollProbability);
        }
      }
      distribution=resolved;
    }
    distribution=[...distribution].map(([key,probability])=>[...key.split(",").map(Number),probability]);
    rollCache.set(rollKey,distribution);
    }

    const hp = Math.max(1, Number(target.hp) || 1);
    const totalShields = Math.max(0, target.upgrades?.shield || 0);
    const inactiveShields = Math.min(totalShields, Math.max(0, target.inactiveShields || 0));
    const activeShields = totalShields - inactiveShields;
    // Shield Break destroys one Shield token before Combat Damage. destroyUpgradeToken
    // effectively removes an active Shield first when one exists.
    const effectiveActiveShields = weapon.effect === "shieldBreak" ? Math.max(0, activeShields - 1) : weapon.effect==="disableAllShields"&&unit.rwsType==="corax"?0:activeShields;
    const objectiveBonus = weapon.effect === "objectiveBonus" && state.objectives.some(objective => engine.distance(target, objective) <= 1) ? 1 : 0;
    const adjacentBonus=weapon.effect==="adjacentDamage2"&&engine.distance(unit,target)===1?2:0;
    const rescuedBonus = Math.max(0, state.rescuedGarrisons?.[unit.team] || 0);
    let expectedIncoming = 0;
    let expectedTaken = 0;
    let usefulDamage = 0;
    let killChance = 0;
    let criticalChance = 0;
    let fractureChance = 0;
    const takenDist = new Array(hp + 1).fill(0); // takenDist[d] = P(takes d), last slot = P(takes >= hp)

    for (const [hits, criticals, probability] of distribution) {
      const criticalEffectsActive=criticals>0&&!disarmed;
      let incoming = Math.max(0,hits + criticals + objectiveBonus+adjacentBonus+Math.max(0,Number(weapon.flatDamageBonus)||0)+Math.max(0,unit.tempDamage||0));
      if (criticalEffectsActive) {
        if (weapon.critical === "damage2") incoming += 2;
        incoming+=engine.upgradeCriticalDamage(unit,weapon);
        if (weapon.critical === "damage1") incoming += 1;
        if (weapon.critical === "damage5") incoming += 5;
        if (weapon.critical === "criticalDamageUpTo4") incoming += Math.min(4, criticals);
        if (weapon.critical === "rescuedGarrisonDamage") incoming += rescuedBonus;
      }
      if (weapon.criticalOverdrivePerCrit) incoming += criticals * weapon.criticalOverdrivePerCrit;
      incoming=Math.max(0,incoming-engine.blockingBitReduction(state,unit,target));
      // Engine timing: Fracture modifies qualifying Combat Damage before Shield prevention.
      const fractured=!!(target.statuses?.fracture&&incoming>=3);
      const damageBeforeShield=incoming+(fractured?3:0);
      const taken = Math.max(0, damageBeforeShield - effectiveActiveShields);
      expectedIncoming += probability * incoming;
      expectedTaken += probability * taken;
      usefulDamage += probability * Math.min(hp, taken);
      if (taken >= hp) killChance += probability;
      takenDist[Math.min(hp, taken)] += probability;
      if (criticalEffectsActive) criticalChance += probability;
      if (fractured) fractureChance += probability;
    }

    return { dice, accuracy, critFloor, expectedIncoming, expectedTaken, usefulDamage, killChance, criticalChance, fractureChance, activeShields:effectiveActiveShields, takenDist };
  }

  function expectedAttackDamage(state, unit, target, weapon, engine) {
    return attackOutcomeStats(state, unit, target, weapon, engine).expectedIncoming;
  }

  // DX Gundam's Last Shooting (open deck, not yet used): when it is defeated by an attacker, it fires a Beam Rifle
  // (TL0, Range 4, Strength 5, Critical Damage +5) back. Unicorn's Newtype Destroyer bans that Response.
  const LAST_SHOOTING_RIFLE = { id: "last-shooting-rifle", timeline: 0, range: 4, strength: 5, critical: "damage5" };
  function lastShootingRisk(state, unit, target, killChance, engine) {
    if (!killChance || (target.originalId || target.id) !== "dx-gundam" || engine.distance(target, unit) > 4) return 0;
    if (state.usedTactics?.has?.(`${target.team}:last-shooting`) || engine.responsesBlocked(unit, [target], target.team)) return 0;
    if (!engine.tacticCardIds(state.factions?.[target.team] || target.team).includes("last-shooting")) return 0;
    const back = attackOutcomeStats(state, target, unit, LAST_SHOOTING_RIFLE, engine);
    // shortcut: the hidden hand holds the card about half the time; use the real draw odds if the bot ever tracks them.
    return 0.5 * killChance * (back.usefulDamage * 10 + back.killChance * (unit.vp || 0) * 24);
  }

  function attackScore(state, unit, target, weapon, engine, isGarrison = false) {
    const stats = attackOutcomeStats(state, unit, target, weapon, engine);
    const vp = isGarrison ? 2 : (target.vp || 0);
    // Only reward damage that can actually matter.  Six damage into a 1 HP Garrison
    // is not six times as valuable as one damage, which prevents expensive weapons
    // from winning the heuristic purely through overkill.
    let score = stats.usefulDamage * 10 + stats.killChance * vp * 24 - weapon.timeline * 6;
    if (isGarrison) score += 24;
    if(engine.carriedObjective(state,target))score+=stats.killChance*100+(["push2","push1Slow"].includes(weapon.critical)?stats.criticalChance*65:0)+(weapon.preAttack==="pull1"?40:0);
    if (stats.killChance >= 0.5) score += 8;
    if (!isGarrison) score -= lastShootingRisk(state, unit, target, stats.killChance, engine);
    if (target.statuses?.fracture && stats.expectedTaken >= 3) score += 18;
    if (weapon.effect === "destroyUpgrade" && sumUpgrades(target)) score += 10 + sumUpgrades(target) * 2;
    if (weapon.effect === "shieldBreak" && target.upgrades?.shield) score += 8;
    if (weapon.effect === "disableAllShields" && target.upgrades?.shield) score += 7 + target.upgrades.shield * 7;
    if (["slow", "fracture", "push2", "push1Slow"].includes(weapon.critical)) score += 5 + stats.criticalChance * 5;
    if (weapon.critical === "disarm") {
      const threat=Math.max(0,...(target.weapons||[]).map(enemyWeapon=>enemyWeapon.strength||0));
      score += stats.criticalChance * (8 + threat * 1.4);
    }
    if (["repeatAtTimeline0","aerialRepeat"].includes(weapon.critical)) score += stats.criticalChance * (12 + stats.usefulDamage * 5);
    if (weapon.critical === "fractureRepeatTimeline0") score += stats.criticalChance * (18 + stats.usefulDamage * 5);
    if (weapon.critical === "extraDice2" && !unit.statuses?.disarm) score += 4; // damage expectation already includes the conditional dice
    if(hardMode(state)&&!isGarrison){
      const strategy=strategicContext(state,unit.team,engine);
      const carrying=!!engine.carriedObjective(state,target);
      if(strategy.focus?.id===target.id)score+=Math.min(28,stats.usefulDamage*4+stats.killChance*12);
      if(carrying)score+=(stats.killChance*55+(["push2","push1Slow"].includes(weapon.critical)?stats.criticalChance*35:0)+(weapon.preAttack==="pull1"?20:0))*(1+strategy.urgency)*(strategy.posture==="attack"?1.3:0.7);
      if(strategy.posture==="defend"&&strategy.carriers.some(c=>engine.distance(c,target)<=4))score+=stats.usefulDamage*3+stats.killChance*22;
      if(!engine.supplyScenario(state)&&strategy.urgency>0&&strategy.posture==="attack"&&state.objectives.some(o=>o.owner!==unit.team&&engine.distance(o,target)<=1))score+=stats.killChance*30*strategy.urgency;
    }
    return { score, ...stats };
  }

  // A Garrison is only worth 2 VP. Unless the gameplan needs the defeat count, the
  // attack creates another benefit (e.g. Mechazawa's Hacking System repair), or the
  // 2 VP flips the final score, do not burn TL4 or a high-cost single-target AoE on it.
  function garrisonKillAllowsExpensiveShot(state, unit, data, engine) {
    const team = unit?.team;
    if (!team) return false;
    const destroyed = state.destroyedGarrisons?.[team] || 0;
    if (destroyed < 3 && (state.hands?.[team] || []).includes("systematic-elimination")) return true;
    if ((unit?.originalId || unit?.id) === "mechazawa" && (state.units || []).some(ally => ally.team === team && ally.zone === "board" && ally.hp < ally.maxHp)) return true;
    if ((state.phase || 1) === 2 && (state.round || 1) >= 8) {
      const strategy = strategicContext(state, team, engine);
      const opponent = team === "fed" ? "zeon" : "fed";
      const swing = Math.max(0, Number(data?.rules?.garrison?.defeatVp ?? 2));
      const before = strategy.projected[team] - strategy.projected[opponent];
      if (before < 0 && before + swing >= 0) return true;
    }
    return false;
  }

  function applyHardGarrisonEfficiency(state, unit, choices, data, engine) {
    // Applies to NORMAL and HARD: expensive attacks on a Garrison are a last resort.
    const planAllows = garrisonKillAllowsExpensiveShot(state, unit, data, engine);
    for (const choice of choices) {
      if (!choice.isGarrison || planAllows) continue;
      const enemyUnitHit = (choice.aoeTargets || []).some(id => state.units.some(target => target.id === id && target.team !== unit.team && target.zone === "board"));
      if (enemyUnitHit) continue;
      const timeline = Number(choice.weapon?.timeline) || 0;
      const aoeTargets = (choice.aoeTargets || []).length;
      const singleTargetAoe = !!choice.weapon?.aoe && aoeTargets <= 1;
      if (timeline >= 4 || (singleTargetAoe && timeline >= 3)) choice.garrisonCostBlocked = true;
    }
    const groups = new Map();
    for (const choice of choices) {
      if (!choice.isGarrison || !choice.target?.id || choice.garrisonCostBlocked) continue;
      if (!groups.has(choice.target.id)) groups.set(choice.target.id, []);
      groups.get(choice.target.id).push(choice);
    }
    for (const group of groups.values()) {
      const reliable = group.filter(choice => !choice.weapon?.aoe && choice.killChance >= 0.45);
      if (!reliable.length) continue;
      const minTimeline = Math.min(...reliable.map(choice => choice.weapon.timeline));
      const economical = reliable
        .filter(choice => choice.weapon.timeline === minTimeline)
        .sort((a, b) => b.score - a.score)[0];
      if (!economical) continue;
      economical.score += 14;
      economical.garrisonEfficient = true;
      for (const choice of group) {
        if (choice === economical || choice.garrisonCostBlocked) continue;
        const enemyUnitHit = (choice.aoeTargets || []).some(id => state.units.some(target => target.id === id && target.team === choice.target.team));
        const multiTarget = (choice.aoeTargets || []).length > 1;
        if (choice.weapon?.aoe && (enemyUnitHit || multiTarget)) continue;
        if (choice.weapon.timeline <= minTimeline) continue;
        choice.score = Math.min(choice.score, economical.score - 18 - (choice.weapon.timeline - minTimeline) * 5);
        choice.garrisonEfficiencySuppressed = true;
      }
    }
  }

  function applyTimelineEfficiency(choices) {
    const RISKY_FINISH_THRESHOLD = 0.50;
    const groups = new Map();
    for (const choice of choices) {
      // AOE weapons can create value across several targets, so do not force them
      // into the single-target economy rule.
      if (choice.weapon?.aoe) continue;
      const key = choice.target?.id;
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(choice);
    }
    for (const group of groups.values()) {
      const riskyFinishes = group.filter(choice => choice.killChance >= RISKY_FINISH_THRESHOLD);
      if (!riskyFinishes.length) continue;
      const minTimeline = Math.min(...riskyFinishes.map(choice => choice.weapon.timeline));
      const economical = riskyFinishes
        .filter(choice => choice.weapon.timeline === minTimeline)
        .sort((a, b) => b.score - a.score)[0];
      if (!economical) continue;
      economical.score += 10;
      economical.timelineEfficient = true;
      for (const choice of riskyFinishes) {
        if (choice.weapon.timeline <= minTimeline) continue;
        // Once a cheaper attack already has at least a coin-flip chance to finish
        // this exact target, the AI deliberately accepts that risk instead of
        // buying certainty with more Timeline.
        choice.score = Math.min(choice.score, economical.score - 1 - (choice.weapon.timeline - minTimeline) * 0.1);
        choice.timelineEfficiencySuppressed = true;
      }
    }
  }

  function twinBusterPattern(unit, rotation, engine, weapon=null) {
    return engine.aoeRawPattern(unit,rotation,weapon).filter(hex=>engine.inBounds(hex.q,hex.r));
  }

  function attacksFrom(state, unit, data, engine, options = {}) {
    const choices = [];
    for (const baseWeapon of unit.weapons) {
      const weapon=unit.nextAttackCriticalOverdrive?{...baseWeapon,criticalOverdrivePerCrit:1}:baseWeapon;
      if(weapon.aoe){
        const engagedIds=new Set((engine.engagedTargets?.(state,unit)||[]).map(target=>target.id));
        for(let rotation=0;rotation<6;rotation+=1){
          const cells=new Set(twinBusterPattern(unit,rotation,engine,weapon).map(hex=>engine.key(hex.q,hex.r)));
          const targets=[...state.units.filter(target=>target.zone==="board"&&target.team!==unit.team),...(state.garrisons||[]).filter(target=>target.team!==unit.team),...engine.deployedRws(state).filter(target=>target.team!==unit.team)]
            .filter(target=>cells.has(engine.key(target.q,target.r))&&engine.hasTwinBusterLine(state,unit,target,weapon));
          if(!targets.length||(engagedIds.size&&!targets.some(target=>engagedIds.has(target.id))))continue;
          const priorAoeExploit=unit.aoeExploitWeakness;
          unit.aoeExploitWeakness=(unit?.originalId||unit?.id)==="gundam-epyon"&&weapon.aoe==="warEdge"&&targets.some(target=>target.weapons&&Object.values(target.statuses||{}).some(Boolean));
          const evaluations=targets.map(target=>({target,isGarrison:!target.weapons,...attackScore(state,unit,target,weapon,engine,!target.weapons)}));
          unit.aoeExploitWeakness=priorAoeExploit;
          const target=evaluations.slice().sort((a,b)=>b.score-a.score)[0]?.target;
          // attackScore includes the Timeline cost. For one AoE roll the cost is paid
          // once, not once per target, so add back the duplicated penalties.
          const score=evaluations.reduce((sum,item)=>sum+item.score,0)+Math.max(0,evaluations.length-1)*weapon.timeline*6;
          choices.push({weapon,target,isGarrison:!target?.weapons,rotation,aoeTargets:targets.map(item=>item.id),score,killChance:Math.max(...evaluations.map(item=>item.killChance)),expectedDamage:evaluations.reduce((sum,item)=>sum+item.expectedIncoming,0),usefulDamage:evaluations.reduce((sum,item)=>sum+item.usefulDamage,0),perTarget:Object.fromEntries(evaluations.map(item=>[item.target.id,{dmg:item.expectedIncoming,kill:item.killChance}]))});
        }
        continue;
      }
      for (const target of engine.legalWeaponTargets(state, unit, weapon)) {
        const isGarrison = !target.weapons;
        const evaluation=attackScore(state, unit, target, weapon, engine, isGarrison);
        choices.push({ weapon, target, isGarrison, score: evaluation.score, killChance:evaluation.killChance, expectedDamage:evaluation.expectedIncoming, usefulDamage:evaluation.usefulDamage });
      }
    }
    applyTimelineEfficiency(choices);
    // The deterministic bot never fires the wasteful Garrison shots. The provider
    // agent is still sent every rules-legal option (it is told the rule in its
    // rules/scratchpad/gameplan instead of having the option hidden from it).
    if (!options.includeBlockedGarrison) applyHardGarrisonEfficiency(state, unit, choices, data, engine);
    const pool = options.includeBlockedGarrison ? choices : choices.filter(choice => !choice.garrisonCostBlocked);
    return pool.sort((a, b) => b.score - a.score);
  }

  function chooseAttack(state, unit, data, engine) {
    return attacksFrom(state, unit, data, engine)[0] || null;
  }

  function tacticAttacksFrom(state,unit,data,engine,options={}){
    if(state.activation?.tacticUsed?.[unit.team]||state.activation?.actionUsed)return [];
    const cards=(state.hands?.[unit.team]||[]).map(id=>data.tactics.find(card=>card.id===id)).filter(card=>card?.timing==="ATTACK"&&(!card.unitOnly||card.unitOnly===(unit.originalId||unit.id)));
    const normalChoices=attacksFrom(state,unit,data,engine,options);
    const original=unit.weapons;
    const choices=[];
    for(const card of cards){
      unit.weapons=[card.weapon];
      attacksFrom(state,unit,data,engine,options).forEach(choice=>{
        // A finite card is a resource: require meaningful gain over a repeatable weapon.
        let score=choice.score-(hardMode(state)?18:14);
        if(card.id==="claiming-vengeance"){
          const objectives=engine.objectiveCandidates(state,unit,choice.target);
          if(objectives.some(objective=>objective.owner&&objective.owner!==unit.team))score+=92;
          else if(objectives.some(objective=>!objective.owner))score+=70;
          if(hardMode(state)&&objectives.length){const strategy=strategicContext(state,unit.team,engine);score+=strategy.urgency*(strategy.posture==="attack"?45:20);}
        }
        if(hardMode(state)&&choice.isGarrison&&!options.includeBlockedGarrison){
          const aoeTargetCount=(choice.aoeTargets||[]).length;
          const hitsEnemyUnit=(choice.aoeTargets||[]).some(id=>state.units.some(target=>target.id===id&&target.team!==unit.team));
          const multiTargetValue=aoeTargetCount>1;
          const normalFinish=normalChoices.find(normal=>normal.target?.id===choice.target?.id&&normal.killChance>=0.45);
          if(normalFinish&&!hitsEnemyUnit&&!multiTargetValue)score-=72;
          else if(!hitsEnemyUnit&&!multiTargetValue)score-=10;
          if(card.weapon?.aoe&&aoeTargetCount<=1&&!hitsEnemyUnit)score-=24;
        }
        choices.push({...choice,tactic:card,score});
      });
    }
    unit.weapons=original;
    return choices.sort((a,b)=>b.score-a.score);
  }

  function pickupValue(state, unit, q, r) {
    let value = 0;
    const energyHere = state.energy.some(item => item.q === q && item.r === r);
    const upgradeHere = state.upgrades.some(item => item.q === q && item.r === r);
    if (energyHere) {
      const energy = Math.max(0, unit.energy || 0);
      const energyCommands = [unit.command, unit.command2].filter(command => (command?.energy || 0) > 0);
      const canSpendEnergy = energyCommands.length > 0;
      value += !canSpendEnergy ? 20 : energy === 0 ? 42 : energy === 1 ? 34 : energy === 2 ? 27 : 18;
    }
    if (upgradeHere) {
      // Mystery tokens stay hidden from the AI; only scarcity changes their value.
      const upgrades = sumUpgrades(unit);
      value += upgrades === 0 ? 42 : upgrades === 1 ? 36 : upgrades === 2 ? 30 : 22;
    }
    return { value, hasItem: energyHere || upgradeHere };
  }

  // opts.afterAction: the unit ends here with its primary action spent (a Dash), so a shot from this hex is only a threat for
  // its NEXT activation, after the enemy has acted; game 20261225-110123: Epyon Dashed next to a 1 HP Wing Zero it could not hit.
  function positionScore(state, unit, q, r, data, engine, opts = {}) {
    const probe = { ...unit, q, r, zone: "board" };
    // Evaluate the hypothetical board, not a board that still contains this Unit at
    // its old hex. Otherwise the old position can falsely block an enemy sight-line.
    const simulatedState = {
      ...state,
      units: state.units.map(candidate => candidate.id === unit.id ? probe : candidate)
    };
    const strategy=hardMode(state)?strategicContext(state,unit.team,engine):null;
    let score = 0;
    if(engine.supplyScenario(state)){
      const carrying=engine.carriedObjective(state,unit);
      if(carrying){const enemies=engine.livingEnemies(state,probe);score+=Math.min(6,...enemies.map(e=>engine.distance(probe,e)))*10;}
      else {
        const loose=state.objectives.filter(o=>!o.carrierId);
        for(const o of loose){const d=engine.distance(probe,o);score+=d===0?125:Math.max(0,24-d*4);}
        // Keep a non-zero approach gradient beyond six hexes. A flat score
        // used to make a short-range unit stay idle when all crates were far away.
        if(loose.length)score-=6*Math.min(...loose.map(o=>engine.distance(probe,o)));
        const carriers=engine.livingEnemies(state,probe).filter(e=>engine.carriedObjective(state,e));
        if(carriers.length&&strategy?.posture!=="defend")score-= (loose.length?2:7)*Math.min(...carriers.map(e=>engine.distance(probe,e)));
      }
    }else for (const objective of state.objectives) {
      const distance = engine.distance(probe, objective),weight=engine.objectiveVp(objective)/5;
      if (distance <= 1) {
        // A contest only takes the flag with more units around it; a lost one (Epyon 1-3 on 6,5) still crowds the enemy's next contest a little.
        const around=simulatedState.units.filter(c=>c.zone==="board"&&engine.distance(c,objective)<=1),wins=around.filter(c=>c.team===unit.team).length>around.filter(c=>c.team!==unit.team).length;
        score += (objective.owner === unit.team ? 25 : wins ? 72 : 25)*weight;
      }
      score -= distance * (objective.owner === unit.team ? 0.4 : 1.8)*weight;
    }
    if (hardMode(state)) {
      // HARD mode treats a real capture/neutralize at end of Activation as a
      // strategic action, not merely another positional bonus. This also scales
      // toward the end of a Phase when each Objective is about to score.
      score += objectiveOpportunityAt(state, unit, q, r, data, engine).score * 0.62;
    }
    for (const garrison of state.garrisons) {
      const distance = engine.distance(probe, garrison);
      if (garrison.team === unit.team && distance <= 1) score += 44;
      if (garrison.team !== unit.team && distance <= 2) score += 12;
    }
    const pickup=pickupValue(state,unit,q,r);
    score += pickup.value;
    const attack = chooseAttack(simulatedState, probe, data, engine);
    // In the absence of a shot, close on an actionable target instead of
    // energizing forever. Carriers keep their separate retreat preference.
    if(!attack&&!engine.carriedObjective(state,unit)&&strategy?.posture!=="defend"){
      const enemies=engine.allEnemies(simulatedState,probe);
      const friendlyGarrisons=state.garrisons.filter(g=>g.team===unit.team);
      const distanceToGoal=Math.min(Infinity,...enemies.map(e=>Math.max(0,engine.distance(probe,e)-1)),...friendlyGarrisons.map(g=>Math.max(0,engine.distance(probe,g)-1)));
      if(Number.isFinite(distanceToGoal))score-=5*distanceToGoal;
    }
    if (attack) {
      score += Math.min(85, attack.score * 0.72)*(opts.afterAction?0.25:1);
      // Ending Advance on an item while still retaining a good attack is especially
      // efficient because the pickup costs no extra Timeline or action.
      if(pickup.hasItem)score += 9;
    }
    const threats = simulatedState.units.filter(enemy => enemy.team !== unit.team && enemy.zone === "board").filter(enemy =>
      enemy.weapons.some(weapon => {
        const range=Number.isFinite(weapon.range)?weapon.range:weapon.aoe?3:0;
        return engine.distance(enemy, probe) <= range && (weapon.aoe ? engine.hasTwinBusterLine(simulatedState,enemy,probe,weapon) : (weapon.ignoreLos || engine.hasLineOfSight(simulatedState, enemy, probe)));
      })
    );
    score -= threats.length * (unit.hp <= unit.maxHp * 0.4 ? 9 : 3);
    if(strategy)score+=hardPositionAdjustment(simulatedState,unit,probe,engine,strategy);
    return score;
  }

  function chooseMove(state, unit, candidateKeys, data, engine, allowStay = false, opts = {}) {
    const candidates = [...candidateKeys].map(value => {
      const [q, r] = engine.fromKey(value);
      return { q, r, score: positionScore(state, unit, q, r, data, engine, opts) };
    });
    if (allowStay) candidates.push({ q: unit.q, r: unit.r, score: positionScore(state, unit, unit.q, unit.r, data, engine, opts) + 1 });
    const ranked=candidates.sort((a, b) => b.score - a.score || a.q - b.q || a.r - b.r);
    const best=ranked[0]||null;
    if(!best)return null;
    const pickupCandidates=ranked.filter(candidate=>
      state.energy.some(item=>item.q===candidate.q&&item.r===candidate.r)||
      state.upgrades.some(item=>item.q===candidate.q&&item.r===candidate.r)
    );
    const pickup=pickupCandidates[0];
    // If collecting an item is nearly as good as the absolute best destination,
    // take the free resource now. A clearly superior attack/objective position can
    // still override this bias, so the AI does not chase loot blindly.
    if(pickup&&pickup.score>=best.score-(hardMode(state)&&strategicContext(state,unit.team,engine).posture==="defend"?3:18))return pickup;
    return best;
  }

  function chooseObjectiveMove(state, unit, candidateKeys, data, engine) {
    if (!hardMode(state) && !engine.supplyScenario(state)) return null;
    const current = objectiveOpportunityAt(state, unit, unit.q, unit.r, data, engine);
    const candidates = [...candidateKeys].map(value => {
      const [q, r] = engine.fromKey(value);
      const opportunity = objectiveOpportunityAt(state, unit, q, r, data, engine);
      const gain = opportunity.score - current.score;
      const positional = positionScore(state, unit, q, r, data, engine, { afterAction: true });
      return { q, r, gain, objectiveScore: opportunity.score, action: opportunity.action, objective: opportunity.objective, score: positional + opportunity.score * 0.35 };
    }).filter(candidate => candidate.objectiveScore > 0 && candidate.gain > 0);
    return candidates.sort((a,b)=>b.objectiveScore-a.objectiveScore||b.gain-a.gain||b.score-a.score||a.q-b.q||a.r-b.r)[0]||null;
  }

  function canReachEnemy(state, unit, distance, data, engine, includeGarrisons = true) {
    const reachable = engine.reachable(state, unit, distance);
    reachable.set(engine.key(unit.q, unit.r), 0);
    const enemies = state.units.filter(target => target.team !== unit.team && target.zone === "board");
    if (includeGarrisons) enemies.push(...state.garrisons.filter(target => target.team !== unit.team), ...engine.deployedRws(state).filter(target => target.team !== unit.team));
    return [...reachable.keys()].some(value => {
      const [q, r] = engine.fromKey(value);
      return enemies.some(target => engine.distance({ q, r }, target) === 1);
    });
  }

  function commandTacticScore(state, unit, card, data, engine) {
    if (!card || card.timing !== "COMMAND" || state.activation?.tacticUsed?.[unit.team]) return -Infinity;
    const attacks = attacksFrom(state, unit, data, engine);
    const damaged = unit.maxHp - unit.hp;
    const adjacentObjective = engine.objectiveCandidates(state,unit).find(objective=>objective.owner!==unit.team);
    const visibleEnemyUnits = state.units.filter(enemy => enemy.team !== unit.team && enemy.zone === "board" && engine.distance(unit, enemy) <= 3 && engine.hasLineOfSight(state, unit, enemy));
    const visibleEnemyGarrisons = state.garrisons.filter(enemy => enemy.team !== unit.team && engine.distance(unit, enemy) <= 3 && engine.hasLineOfSight(state, unit, enemy));
    const suddenPressureTargets = visibleEnemyUnits.length + visibleEnemyGarrisons.length;
    const ownGarrisons = state.garrisons.filter(garrison => garrison.team === unit.team && engine.distance(unit, garrison) <= 3 && engine.hasLineOfSight(state, unit, garrison));
    const remote=engine.ownRws(state,unit),rwsAllies=engine.deployedRws(state,unit.team),enemyUnits=engine.livingEnemies(state,unit);
    const scores = {
      "psycho-frame-overload": sumUpgrades(unit)>0&&engine.allEnemies(state,unit).some(t=>engine.distance(unit,t)<=2&&engine.hasLineOfSight(state,unit,t))?32+sumUpgrades(unit)*14:-Infinity,
      "critical-rescue": card.id==="critical-rescue"?(()=>{const gs=state.garrisons.filter(g=>g.team===unit.team);const path=engine.bestMovementPath(state,unit,5,{},null,gs);return path&&engine.pathAdjacentTargets(path,gs).length?65+25*engine.pathAdjacentTargets(path,gs).length:-Infinity;})():-Infinity,
      "swift-appropriation": state.units.some(t=>t!==unit&&t.zone==="board"&&t.team!==unit.team&&engine.distance(unit,t)<=3&&engine.hasLineOfSight(state,unit,t)&&(t.energy||sumUpgrades(t)))?75:-Infinity,
      "full-system-burn": unit.londoBell&&!state.activation.advanced?48:-Infinity,
      "on-site-integration": 48,
      "salvage-systems": damaged>=2?60:damaged===0&&unit.energy===0?38:damaged===1?40:-Infinity,
      "special-ops": state.units.filter(t=>t.team===unit.team&&t.zone==="board"&&t.londoBell).length*38,
      "bit-assault": unit.rwsType==="bit-stave"&&engine.deployedRws(state).length&&enemyUnits.length?46+rwsAllies.length*8:-Infinity,
      "cold-silence": unit.rwsType==="corax"&&remote?.zone==="board"&&enemyUnits.some(t=>engine.distance(remote,t)===1)?44+enemyUnits.filter(t=>engine.distance(remote,t)===1).length*8:-Infinity,
      "isvara-assault": unit.rwsType==="isvara"&&remote?.zone==="board"&&engine.neighbors(remote.q,remote.r).some(([q,r])=>engine.unitLandingHex(state,q,r))&&enemyUnits.some(t=>engine.distance(remote,t)<=2)?62:-Infinity,
      "dismantle": enemyUnits.some(t=>sumUpgrades(t)>0&&rwsAllies.some(r=>engine.distance(r,t)===1))?50+Math.max(...enemyUnits.filter(t=>rwsAllies.some(r=>engine.distance(r,t)===1)).map(sumUpgrades))*8:-Infinity,
      "drone-assault": rwsAllies.some(r=>engine.allEnemies(state,r).some(t=>engine.distance(r,t)===1))?38+rwsAllies.filter(r=>engine.allEnemies(state,r).some(t=>engine.distance(r,t)===1)).length*12:-Infinity,
      "interference-pattern": visibleEnemyUnits.some(t=>!t.statuses?.disarm)?35+visibleEnemyUnits.filter(t=>!t.statuses?.disarm).length*11:-Infinity,
      "all-in": unit.weapons.some(w=>w.id==="pa-240mm") && attacks.length ? 70 : -Infinity,
      "bulwark-siege": (unit.originalId||unit.id)==="pa-guntank" && state.units.some(enemy=>enemy.team!==unit.team&&enemy.zone==="board"&&engine.distance(unit,enemy)<=4) ? 50 : -Infinity,
      "breaker-sweep": visibleEnemyUnits.some(t=>sumUpgrades(t)>0&&engine.distance(unit,t)<=2) ? 40 + Math.max(...visibleEnemyUnits.filter(t=>engine.distance(unit,t)<=2).map(sumUpgrades)) * 10 : -Infinity,
      "built-to-last": damaged > 0 ? Math.min(damaged, sumUpgrades(unit)) * 18 : -Infinity,
      "entrenched-position": (unit?.originalId||unit?.id) === "guntank" ? (adjacentObjective ? 105 : 24) : -Infinity,
      "forward-artillery": (unit?.originalId||unit?.id) === "guncannon" ? 25 + (state.rescuedGarrisons?.[unit.team] || 0) * 14 : -Infinity,
      "last-shot-counts": (unit?.originalId||unit?.id) === "gundam" && attacks.length ? 72 : -Infinity,
      "rookies-momentum": attacks.length ? 58 : -Infinity,
      "lock-down": visibleEnemyUnits.length ? 42 + Math.max(...visibleEnemyUnits.map(sumUpgrades)) * 4 : -Infinity,
      "rescued-extraction": (unit?.originalId||unit?.id) === "zaku-line" && ownGarrisons.length ? 96 : -Infinity,
      "drive-them-back": canReachEnemy(state, unit, 2, data, engine, false) ? 46 : (engine.reachable(state,unit,2).size ? 18 : -Infinity),
      "sudden-pressure": suddenPressureTargets ? suddenPressureTargets * 30 : -Infinity,
      "breaking-line": visibleEnemyUnits.length ? 44 + Math.max(...visibleEnemyUnits.map(sumUpgrades)) * 4 : -Infinity,
      "crimson-execution": ["chars-zaku","red-comet-zaku"].includes((unit?.originalId||unit?.id)) && canReachEnemy(state, unit, data.rules.dash.distance + 1, data, engine) ? 76 : -Infinity,
      "berserk": (unit?.originalId||unit?.id)==="eva-01"&&unit.hp>1&&unit.hp<=5?88:-Infinity,
      "jet-scrander": (unit?.originalId||unit?.id)==="mazinger-z"&&state.units.some(enemy=>enemy.team!==unit.team&&enemy.zone==="board")?48:-Infinity,
      "gundam-go": card.id==="gundam-go"?(()=>{
        const allies=state.units.filter(ally=>ally.team===unit.team&&ally.zone==="board");
        const gain=allies.reduce((sum,ally)=>{
          const reachable=engine.reachable(state,ally,1);
          const current=positionScore(state,ally,ally.q,ally.r,data,engine);
          const best=chooseMove(state,ally,reachable.keys(),data,engine,true);
          return sum+Math.max(0,(best?.score??current)-current);
        },0);
        return allies.length>=2&&gain>4?52+Math.min(28,gain):-Infinity;
      })():-Infinity,
      "kira-kira": attacks.length ? 64 : -Infinity,
      "renewed-power": attacks.length ? 54 : -Infinity,
      "armor-upgrade": unit.hp<=unit.maxHp*0.55 ? 58 : visibleEnemyUnits.length ? 52 : 28,
      "heros-might": (state.rescuedGarrisons?.[unit.team]||0)>=3 && [unit.command,unit.command2].some(c=>(c?.energy||0)>0) ? (unit.energy===0?72:unit.energy===1?62:44) : -Infinity,
      "field-engineers": damaged>0 ? Math.min(4,damaged)*18 : -Infinity,
      "thrust-boosters": (unit.upgrades?.speed||0)===0 && !attacks.length && !engine.carriedObjective(state,unit) ? 52 : 28,
      "armor-shatter": state.units.some(enemy=>enemy.team!==unit.team&&enemy.zone==="board"&&engine.distance(unit,enemy)===1&&!enemy.statuses?.fracture) ? 60 : -Infinity,
      // DX01
      "focus": [unit.command,unit.command2].some(c=>(c?.energy||0)>unit.energy) ? 52 : 30,
      "patch-system": damaged>=2||Object.values(unit.statuses||{}).some(Boolean) ? 48+damaged*5 : -Infinity,
      "clean-shot": visibleEnemyUnits.some(t=>t.hp<=1) ? 90 : visibleEnemyUnits.length ? 40 : -Infinity,
      "pin-down": enemyUnits.some(t=>engine.distance(unit,t)<=2&&engine.hasLineOfSight(state,unit,t)&&!t.statuses?.slow) ? 52 : -Infinity,
      "dx-shoulder-bash": enemyUnits.some(t=>engine.distance(unit,t)===1) ? 44 : -Infinity,
      "dominion-of-zeong": enemyUnits.filter(t=>engine.distance(unit,t)<=3&&engine.hasLineOfSight(state,unit,t)).length*26,
      "zeonic-devotion": 54,
      "through-the-debris": attacks.length ? 54 : -Infinity,
      "federation-advance": attacks.length ? 53 : -Infinity,
      "dig-in": enemyUnits.some(t=>engine.distance(unit,t)<=4) ? 60 : -Infinity,
      "ball-reinforcements": state.currentTick<=17 ? 70 : -Infinity,
      "oggo-reinforcements": state.currentTick<=17 ? 70 : -Infinity,
      "three-man-team": state.units.filter(u=>u.team===unit.team&&u.zone==="board"&&["RX-78-2","RX-77-2","RX-75"].includes(u.model)&&attacksFrom(state,u,data,engine).length).length*30,
      "contest-ground": adjacentObjective ? 80 : -Infinity,
      "minefield-cascade": (state.dxMines||[]).some(m=>m.team===unit.team&&enemyUnits.some(t=>engine.distance(t,m)<=2)) ? 55 : -Infinity,
      "ghost-step": card.id==="ghost-step"?(()=>{const reachable=engine.reachable(state,unit,2);const current=positionScore(state,unit,unit.q,unit.r,data,engine);const best=chooseMove(state,unit,reachable.keys(),data,engine,false);return best&&best.score>=current+8?46+Math.min(24,best.score-current):-Infinity;})():-Infinity
    };
    let score=scores[card.id]??-Infinity;
    if(hardMode(state)){
      const strategy=strategicContext(state,unit.team,engine);
      const risk=exposureAt(state,unit,engine,strategy);
      const carrying=!!engine.carriedObjective(state,unit);
      if(card.id==="armor-upgrade"&&risk>0&&strategy.posture==="defend"&&(carrying||unit.hp<=unit.maxHp*.5))score+=16;
      if(card.id==="field-engineers"&&damaged>=2&&carrying&&risk>0)score+=20;
      if(card.id==="crimson-execution"&&carrying&&strategy.posture==="defend")score=-Infinity;
      if(strategy.phase===2&&strategy.remaining<=1){
        if(card.id==="thrust-boosters"&&state.activation?.advanced)score=-Infinity;
        if(card.id==="renewed-power"&&!attacks.length)score=-Infinity;
        if(card.id==="armor-upgrade"&&risk===0)score=-Infinity;
      }
    }
    return score;
  }

  function chooseCommandTactic(state, unit, data, engine, isLegal = () => true) {
    return (state.hands?.[unit.team] || [])
      .map(id => data.tactics.find(card => card.id === id))
      .filter(card=>card?.timing==="COMMAND"&&(!card.unitOnly||card.unitOnly===(unit.originalId||unit.id))&&isLegal(card))
      .map(card => ({ card, score: commandTacticScore(state, unit, card, data, engine) }))
      .filter(choice => choice.score >= (hardMode(state)?52:50))
      .sort((a, b) => b.score - a.score)[0]?.card || null;
  }

  function strategicPrimary(state,unit,attack,dashChoice,currentScore,data,engine){
    if(!hardMode(state))return null;
    const strategy=strategicContext(state,unit.team,engine);
    const carrying=!!engine.carriedObjective(state,unit);
    const risk=exposureAt(state,unit,engine,strategy);
    // A safe carrier need not buy a low-value attack with Timeline. A threatening
    // enemy or a valuable kill/steal is still a reason to shoot.
    const attackValue=attack?.score??-Infinity;
    const targetCarrier=!!(attack&&engine.carriedObjective(state,attack.target));
    const highValue=attack&&(attack.killChance>=.35||targetCarrier&&strategy.posture==="attack"||attack.tactic?.id==="claiming-vengeance"&&engine.objectiveCandidates(state,unit,attack.target).length);
    if(dashChoice&&!carrying){
      const gain=dashChoice.score-currentScore;
      const dashValue=gain-14;
      if(gain>=20&&(!attack||!highValue&&dashValue>Math.max(0,attackValue)*.65))return "dash";
    }
    if(attack&&!highValue&&strategy.posture==="defend"&&strategy.urgency>=.65&&risk===0&&attackValue<18)return "hold";
    return null;
  }

  function chooseModeTarget(state, unit, mode, data, engine) {
    const targets = [...(mode.targets || [])].map(value => {
      const [q, r] = engine.fromKey(value);
      const targetUnit = state.units.find(candidate => candidate.zone !== "reserve" && candidate.q === q && candidate.r === r);
      const garrison = state.garrisons.find(candidate => candidate.q === q && candidate.r === r)||engine.rwsAt(state,q,r);
      const objective = state.objectives.find(candidate => candidate.q === q && candidate.r === r);
      let score = positionScore(state, unit, q, r, data, engine);
      if (targetUnit) {
        if (targetUnit.team === unit.team) score = (targetUnit.maxHp - targetUnit.hp) * 18 + (targetUnit.vp || 0);
        else score = (targetUnit.vp || 0) * 18 + (targetUnit.maxHp - targetUnit.hp) * 5 + sumUpgrades(targetUnit) * 4;
      }
      if (garrison) score = garrison.team === unit.team ? 80 : 70;
      if (objective) score = objective.owner === unit.team ? 12 : objective.owner ? 125 : 105;
      return { q, r, score };
    });
    return targets.sort((a, b) => b.score - a.score)[0] || null;
  }


  function choosePushDirection(state, source, target, options, steps, engine) {
    const scored=(options||[]).map(option=>{
      const cloneTarget={...target};
      let score=0;
      for(let i=0;i<Math.max(1,steps||1);i+=1){
        const step=engine.forcedPushStep(state,cloneTarget,option.direction);
        if(step.type==="move"){cloneTarget.q=step.q;cloneTarget.r=step.r;score+=4;continue;}
        score+=22;
        if(step.unit)score+=step.unit.team===source.team?-70:90+(step.unit.vp||0)*8;
        else if(step.garrison)score+=step.garrison.team===source.team?-60:80;
        else if(step.base||step.reason==="terrain")score+=28;
        break;
      }
      return {...option,score};
    });
    return scored.sort((a,b)=>b.score-a.score||a.q-b.q||a.r-b.r)[0]||null;
  }


  function choosePullDirection(state, source, target, options, engine) {
    // Pull is optional (up to 1). Include an explicit score-0 "do not move" choice
    // so the AI never has to cause a harmful Collision merely because Pull exists.
    const scored=(options||[]).map(option=>{
      const step=engine.forcedPushStep(state,target,option.direction);
      let score=0;
      if(step.type==="move")score=2;
      else if(step.type==="collision"){
        score=18;
        if(step.unit)score+=step.unit.team===source.team?-80:90+(step.unit.vp||0)*8;
        else if(step.garrison)score+=step.garrison.team===source.team?-70:80;
        else if(step.base||step.reason==="terrain")score+=28;
      }
      return {...option,score};
    });
    scored.push({score:0,stop:true});
    return scored.sort((a,b)=>b.score-a.score||(a.q??999)-(b.q??999)||(a.r??999)-(b.r??999))[0]||{score:0,stop:true};
  }

  function chooseUpgrade(target, defensive = false) {
    if (defensive) {
      if (target.hp <= target.maxHp * 0.5) return "shield";
      if ((target.upgrades?.speed || 0) === 0) return "speed";
      return "strength";
    }
    return ["strength", "shield", "speed"].sort((a, b) => (target.upgrades?.[b] || 0) - (target.upgrades?.[a] || 0))[0];
  }

  function attackBoostValue(state, attacker, targets, weapon, engine, extraDice=3, defense=false) {
    return targets.reduce((sum,target)=>{
      const base=attackOutcomeStats(state,attacker,target,weapon,engine);
      if(defense){
        // Expected useful prevention, with extra value for a threatened unit.
        return Math.min(2,base.expectedTaken)*10+base.killChance*(target.vp||2)*8;
      }
      const boosted=attackOutcomeStats(state,attacker,target,{...weapon,tacticStrengthBonus:(weapon.tacticStrengthBonus||0)+extraDice},engine);
      return sum+Math.max(0,boosted.usefulDamage-base.usefulDamage)*10+Math.max(0,boosted.killChance-base.killChance)*(target.vp||2)*24;
    },0);
  }

  function damageCardValue(target, rawDamage, delta, engine, state) {
    const shield=Math.max(0,(target.upgrades?.shield||0)-(target.inactiveShields||0));
    const hp=Math.max(0,target.hp||0);
    const before=Math.max(0,rawDamage-shield),after=Math.max(0,rawDamage+delta-shield);
    const swing=Math.abs(Math.min(hp,before)-Math.min(hp,after));
    const lethal=(before>=hp)!==(after>=hp);
    return swing*10+(lethal?(target.vp||2)*24+(engine.carriedObjective(state,target)?100:0):0);
  }

  function shouldUseResponse(card, context = {}) {
    if (!card) return false;
    if (card.id === "federation-shield") {
      if(context.blockValue!==undefined)return context.blockValue>=18;
      const damage = Math.max(0, context.damage || 0);
      const activeShields = Math.max(0, context.activeShields || 0);
      const effectiveDamage = Math.max(0, context.effectiveDamage ?? (damage - activeShields));
      const hp = Number.isFinite(context.hp) ? Math.max(0, context.hp) : Infinity;
      if (effectiveDamage === 0) return false;
      return effectiveDamage >= 2 || effectiveDamage >= hp;
    }
    if (card.id === "return-fire" || card.id === "counter-attack") return context.canAttack !== false;
    if (card.id === "shattered-formation") return context.attackerAlive !== false;
    if(card.id==="sacrificial-overload"){
      const selfDefeated=(context.attackerHp||0)<=2;
      return (context.sacrificialTargets||0)>0&&(!selfDefeated||(context.sacrificialKillVp||0)>(context.attackerVp||0));
    }
    if(card.id==="another-timeline"){
      const dice=Math.max(1,context.diceCount||1);
      const damage=Math.max(0,context.attackRollDamage??context.damage??0);
      return damage<Math.max(2,dice*0.55);
    }
    if(card.id==="breaking-blow")return (context.targets||1)>1||(context.targetUpgrades||0)>0||(context.breakingBlowValue||0)>=22;
    if(card.id==="limiter-release"||card.id==="linked-strike")return context.attackBoostValue===undefined?true:context.attackBoostValue>=18;
    if(card.id==="interception")return (context.challengeGain||0)>=3;
    if(card.id==="bit-shield")return context.blockValue===undefined?((context.damage||0)>=2||(context.damage||0)>=(context.hp??Infinity)):context.blockValue>=18;
    if(card.id==="strikethrough")return context.strikethroughValue===undefined?(context.damage||0)>0:context.strikethroughValue>=18;
    if(card.id==="target-reacquisition")return (context.misses||0)>=2;
    if(card.id==="grunts-guard")return context.blockValue===undefined?((context.damage||0)>=2||(context.damage||0)>=(context.hp??Infinity)):context.blockValue>=18;
    if(card.id==="quick-block"){
      const damage=Math.max(0,context.damage||0), hp=Number.isFinite(context.hp)?context.hp:Infinity;
      return context.blockValue===undefined?(damage>=2||damage>=hp):context.blockValue>=18;
    }
    if(card.id==="neutralize")return context.attackerAlive!==false&&(context.neutralizeValue===undefined||context.neutralizeValue>=18);
    if(card.id==="iron-blooded-tenacity")return true;
    if(["formative-strength","systematic-elimination","saylas-encouragement","protective-shot"].includes(card.id))return true;
    if(card.id==="interference")return (context.interferenceDice||0)>=4;
    if (["iron-grip", "shield-recovery", "logistics-relay", "exploited-chaos"].includes(card.id)) return true;
    // DX01
    if(["cowardly-reflex","zaku-ambush-tactics","last-shooting","colony-suppression","veteran-swing","bold-stand"].includes(card.id))return true;
    if(card.id==="federation-fire"||card.id==="underdog-strike")return context.attackBoostValue===undefined?true:context.attackBoostValue>=18;
    if(["dx-federation-shield","formation-defense","defensive-matrix","zeon-fortification"].includes(card.id)){
      const damage=Math.max(0,context.damage||0), hp=Number.isFinite(context.hp)?context.hp:Infinity;
      return context.blockValue===undefined?(damage>=2||damage>=hp):context.blockValue>=18;
    }
    return false;
  }

  const api = { attackOutcomeStats, strategicContext, strategicPrimary, attackBoostValue, damageCardValue, attacksFrom, tacticAttacksFrom, chooseAttack, positionScore, chooseMove, chooseObjectiveMove, objectiveOpportunityAt, commandTacticScore, chooseCommandTactic, chooseModeTarget, choosePushDirection, choosePullDirection, chooseUpgrade, shouldUseResponse };
  root.GA_AI = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
