(function (root) {
  "use strict";

  const DATA = root.GA_DATA || (typeof require !== "undefined" ? require("./data.js") : null);
  const DIR_EVEN = [[1,-1],[1,0],[0,1],[-1,0],[-1,-1],[0,-1]];
  const DIR_ODD  = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[0,-1]];
  const key = (q, r) => `${q},${r}`;
  const fromKey = value => value.split(",").map(Number);
  const timelineSlot = value => ((value - 1) % 10) + 1;
  const inBounds = (q, r) => {
    if(q < 0 || q >= DATA.map.cols || r < 0 || r >= DATA.map.rows)return false;
    return !(DATA.map.invalidCells||[]).some(([iq,ir])=>iq===q&&ir===r);
  };

  function matchSidePalette(factions, team) {
    const faction=factions?.[team]||team;
    if(faction==="zeon")return "red";
    if(faction==="fed")return "blue";
    const opposingSide=team==="fed"?"zeon":"fed";
    const opposingFaction=factions?.[opposingSide]||opposingSide;
    if(opposingFaction==="zeon")return "blue";
    if(opposingFaction==="fed")return "red";
    return team==="fed"?"blue":"red";
  }

  function neighbors(q, r) {
    const dirs = q & 1 ? DIR_ODD : DIR_EVEN;
    return dirs.map(([dq, dr]) => [q + dq, r + dr]).filter(([nq, nr]) => inBounds(nq, nr));
  }

  function oddqToCube(q, r) {
    const x = q;
    const z = r - (q - (q & 1)) / 2;
    return { x, y: -x - z, z };
  }

  function cubeToOddq(cube) {
    return [cube.x, cube.z + (cube.x - (cube.x & 1)) / 2];
  }

  function distance(a, b) {
    const ac = oddqToCube(a.q, a.r);
    const bc = oddqToCube(b.q, b.r);
    return Math.max(Math.abs(ac.x - bc.x), Math.abs(ac.y - bc.y), Math.abs(ac.z - bc.z));
  }

  // Flat-top odd-q hexes in exact scaled coordinates: center (3q, 2r+parity),
  // vertices (+/-2,0), (+/-1,+/-1). The three strip constraints describe
  // the entire polygon, not just samples at integer cube distances.
  const sightCache=new Map();
  function lineVariants(a,b) {
    const cacheKey=`${a.q},${a.r}:${b.q},${b.r}`;
    if(sightCache.has(cacheKey))return sightCache.get(cacheKey);
    if(a.q===b.q&&a.r===b.r)return [[{q:a.q,r:a.r}]];
    const x0=3*a.q,y0=2*a.r+(a.q&1),dx=3*b.q-x0,dy=2*b.r+(b.q&1)-y0;
    const eps=1e-10, intervals=[];
    for(let q=Math.min(a.q,b.q)-1;q<=Math.max(a.q,b.q)+1;q++){
      for(let r=Math.min(a.r,b.r)-1;r<=Math.max(a.r,b.r)+1;r++){
        const x=x0-3*q,y=y0-2*r-(q&1);
        let lo=0,hi=1;
        for(const [v,d,limit] of [[y,dy,1],[x+y,dx+dy,2],[x-y,dx-dy,2]]){
          if(!d){if(Math.abs(v)>limit){lo=1;hi=0;break;}continue;}
          const t1=(-limit-v)/d,t2=(limit-v)/d;
          lo=Math.max(lo,Math.min(t1,t2));hi=Math.min(hi,Math.max(t1,t2));
          if(hi-lo<=eps)break;
        }
        // A single vertex contact has zero length; it is not a crossed hex.
        if(hi-lo>eps)intervals.push({lo,hi,hex:{q,r}});
      }
    }
    intervals.sort((a,b)=>a.lo-b.lo||a.hi-b.hi||a.hex.q-b.hex.q||a.hex.r-b.hex.r);
    const groups=[];
    for(const hit of intervals){
      const last=groups[groups.length-1];
      // Positive-length intervals coincide ONLY on a shared edge. The attacker
      // may choose either hex independently for each such interval (FAQ Q.3).
      if(last&&Math.abs(hit.lo-last.lo)<eps&&Math.abs(hit.hi-last.hi)<eps)last.hexes.push(hit.hex);
      else groups.push({lo:hit.lo,hi:hit.hi,hexes:[hit.hex]});
    }
    let paths=[[]];for(const group of groups)paths=paths.flatMap(path=>group.hexes.map(hex=>[...path,hex]));
    if(sightCache.size>=4096)sightCache.delete(sightCache.keys().next().value);
    sightCache.set(cacheKey,paths);return paths;
  }
  function line(a,b){return lineVariants(a,b)[0]||[];}

  function elevationAt(state, q, r) {
    return state.board[key(q, r)]?.elevation ?? 0;
  }

  function terrainAt(state, q, r) {
    return state.board[key(q, r)]?.terrain || "ground";
  }

  function unitAt(state, q, r) {
    return state.units.find(unit => unit.zone === "board" && unit.q === q && unit.r === r) || null;
  }

  function garrisonAt(state, q, r) {
    return state.garrisons?.find(garrison => garrison.q === q && garrison.r === r) || null;
  }

  // RWS are independent battlefield entities; never enter state.units or Timeline.
  function rwsAt(state,q,r){return (state.rws||[]).find(x=>x.zone==="board"&&x.q===q&&x.r===r)||null;}
  function deployedRws(state,team=null){return (state.rws||[]).filter(x=>x.zone==="board"&&(team===null||x.team===team));}
  function ownRws(state,unit){return (state.rws||[]).find(x=>x.ownerId===unit.id&&x.team===unit.team)||null;}
  // Unit landing hexes may contain collectibles; RWS Empty Hex may not contain any token.
  function impassableAt(state,q,r){return terrainAt(state,q,r)==="impassable";}
  function unitLandingHex(state,q,r){return inBounds(q,r)&&!impassableAt(state,q,r)&&!unitAt(state,q,r)&&!garrisonAt(state,q,r)&&!baseAt(q,r)&&!rwsAt(state,q,r);}
  function featureTokenAt(state,q,r){return [...(state.objectives||[]).filter(o=>!o.carrierId),...(state.energy||[]),...(state.upgrades||[]),...(state.interactionPoints||[])].some(t=>t.q===q&&t.r===r);}
  function emptyHex(state,q,r){return unitLandingHex(state,q,r)&&!featureTokenAt(state,q,r);}
  function rwsDestinations(state,owner,rws=ownRws(state,owner),global=false){
    if(!rws||(!global&&owner?.zone!=="board"))return [];
    return Object.values(state.board).filter(h=>emptyHex(state,h.q,h.r)&&(global||(distance(owner,h)<=rws.range&&hasLineOfSight(state,owner,h))));
  }
  function placeRws(state,rws,q,r){if(!rws||!emptyHex(state,q,r))return false;rws.q=q;rws.r=r;rws.zone="board";rws.hp=1;return true;}
  function returnRws(rws){if(!rws)return false;rws.zone="supply";rws.q=null;rws.r=null;rws.hp=rws.maxHp;return true;}
  function defeatRws(state,rws){if(!rws||rws.zone!=="board"||rws.hp>0)return false;const side=rws.team==="fed"?"zeon":"fed";state.vp[side]+=rws.vp;returnRws(rws);return true;}
  function allEnemies(state,source){return [...livingEnemies(state,source),...(state.garrisons||[]).filter(g=>g.team!==source.team),...deployedRws(state).filter(r=>r.team!==source.team)];}
  function adjacentRws(state,team,target,type=null){return deployedRws(state,team).filter(r=>(!type||r.rwsType===type)&&distance(r,target)===1);}
  function blockingBitReduction(state,attacker,target){return attacker?.team!==target?.team?adjacentRws(state,target.team,target,"bit-stave").length:0;}
  function challengePairs(state,defenders,team,onlyAerial=false){
    const candidates=state.units.filter(u=>u.team===team&&u.zone==="board"&&!defenders.includes(u)&&(!onlyAerial||u.challenge));
    return candidates.flatMap(unit=>defenders.filter(d=>d.team===team&&(d.weapons?d.zone==="board":d.entityType==="rws"?d.zone==="board":state.garrisons.includes(d))&&distance(unit,d)<=(unit.challengeRange||2)&&hasLineOfSight(state,unit,d)&&!baseAt(unit.q,unit.r)&&(!d.weapons?!featureTokenAt(state,unit.q,unit.r):true)).map(defender=>({unit,defender})));
  }
  function swapChallenge(unit,defender){const q=unit.q,r=unit.r;unit.q=defender.q;unit.r=defender.r;defender.q=q;defender.r=r;}

  function baseAt(q, r) {
    return DATA.map.featureCoordinates.bases.find(base => base.q === q && base.r === r) || null;
  }

  function lineOfSightDetails(state, attacker, target, options={}) {
    // Adjacent targets never have an intervening hex, so LOS is automatically clear.
    if (distance(attacker,target) <= 1) return {clear:true,paths:[{clear:true,path:line(attacker,target),blocker:null}]};
    const aElev = elevationAt(state, attacker.q, attacker.r);
    const tElev = elevationAt(state, target.q, target.r);
    const highElev = Math.max(aElev,tElev);
    const sameElevation = aElev === tElev;
    const inspectPath = path => {
      for (const hex of path.slice(1,-1)) {
        if(!inBounds(hex.q,hex.r))return {clear:false,path,blocker:{...hex,type:"edge"}};
        const hexElevation=elevationAt(state,hex.q,hex.r);
        // p.20: terrain above both endpoints always blocks. If the endpoints are at
        // different elevations, terrain level with the higher endpoint also blocks.
        const terrainBlocks = hexElevation > highElev || (!sameElevation && hexElevation === highElev);
        if (terrainBlocks) {
          return {clear:false,path,blocker:{...hex,type:"terrain",elevation:hexElevation}};
        }

        // Allied pieces never block LOS. Enemy Units, Garrisons, and structures only
        // block at the shared elevation, or at the higher endpoint's elevation when
        // the acting unit and target are on different levels. Objectives are not structures.
        const blockingUnit=options.ignorePieces?null:unitAt(state,hex.q,hex.r);
        if (blockingUnit && blockingUnit.team !== attacker.team && hexElevation === highElev) {
          return {clear:false,path,blocker:{...hex,type:"unit",elevation:hexElevation,id:blockingUnit.id}};
        }
        const blockingGarrison=options.ignorePieces?null:garrisonAt(state,hex.q,hex.r);
        if (blockingGarrison && blockingGarrison.team !== attacker.team && hexElevation === highElev) {
          return {clear:false,path,blocker:{...hex,type:"garrison",elevation:hexElevation,id:blockingGarrison.id}};
        }

        const blockingBase=baseAt(hex.q,hex.r);
        if (blockingBase && blockingBase.team !== attacker.team && hexElevation === highElev) {
          return {clear:false,path,blocker:{...hex,type:"base",elevation:hexElevation}};
        }
      }
      return {clear:true,path,blocker:null};
    };
    // When the center-to-center line lies exactly between two hexes, the attacker chooses
    // which of the two hex paths to use. LOS therefore succeeds if either path is clear.
    const paths=lineVariants(attacker,target).map(inspectPath);
    return {clear:paths.some(result=>result.clear),paths};
  }

  function hasLineOfSight(state, attacker, target, options={}) {
    return lineOfSightDetails(state,attacker,target,options).clear;
  }

  // Core Rules pp.20,25: all SP/AoE attacks use normal terrain and enemy
  // structure LOS, but ignore intervening Units and Garrisons. Keep the legacy
  // helper name for the shared human/AI callers. A weapon can explicitly ignore LOS.
  function hasTwinBusterLine(state, attacker, target, weapon=null) {
    if (!attacker || !target) return false;
    return !!weapon?.ignoreLos || hasLineOfSight(state, attacker, target, {ignorePieces:true});
  }

  function engagedEnemies(state, unit) {
    if (!unit || unit.zone !== "board") return [];
    const elevation = elevationAt(state, unit.q, unit.r);
    return livingEnemies(state, unit).filter(enemy =>
      distance(unit, enemy) === 1 && elevationAt(state, enemy.q, enemy.r) === elevation
    );
  }

  function engagedGarrisons(state, unit) {
    if (!unit || unit.zone !== "board") return [];
    const elevation = elevationAt(state, unit.q, unit.r);
    return (state.garrisons || []).filter(garrison =>
      garrison.team !== unit.team &&
      distance(unit, garrison) === 1 &&
      elevationAt(state, garrison.q, garrison.r) === elevation
    );
  }

  function engagedTargets(state, unit) {
    if((unit?.originalId||unit?.id)==="eva-01")return [];
    return [...engagedEnemies(state, unit), ...engagedGarrisons(state, unit)];
  }

  function hasHover(unit){return !!(unit?.hover||unit?.temporaryHover||["wing-zero-ew","gundam-epyon"].includes(unit?.originalId||unit?.id)||((unit?.originalId||unit?.id)==="delta-plus"&&(unit.upgrades?.speed||0)>0));}
  function upgradeCriticalDamage(attacker,weapon){
    if(weapon.critical==="unicornUpgradeDamage")return Math.min(4,Object.values(attacker.upgrades||{}).reduce((a,b)=>a+b,0));
    if(weapon.critical==="shieldUpgradeDamage")return Math.min(4,attacker.upgrades?.shield||0);return 0;
  }
  function gruntEligible(attacker,defender){return (defender?.vp??DATA.rules.garrison.defeatVp)<(attacker?.vp??0);}
  function responsesBlocked(attacker,defenders,team){return [attacker,...(defenders||[])].some(u=>u&&u.team!==team&&(u.originalId||u.id)==="unicorn-gundam");}
  function movementBudget(state,unit,allowance,options={}){
    return Math.max(0,allowance-(!options.ignoreEngagement&&engagedTargets(state,unit).length?1:0)-(!options.ignoreWater&&!hasHover(unit)&&terrainAt(state,unit.q,unit.r)==="water"?1:0));
  }
  // Validate each traversed hex from the original movement state. Passing through an
  // allied piece is legal but ending on one is not. Jump uses the original height.
  function pathSteps(state,unit,path,allowance,options={}){
    const origin=path[0],at=path[path.length-1],budget=movementBudget(state,unit,allowance,options),startElevation=elevationAt(state,origin.q,origin.r);
    let cost=0;
    const step=(a,b)=>1+((options.ignoreElevation||hasHover(unit))?0:Math.max(0,elevationAt(state,b.q,b.r)-Math.max(elevationAt(state,a.q,a.r),startElevation>0?startElevation:0)));
    for(let i=1;i<path.length;i++)cost+=step(path[i-1],path[i]);
    return neighbors(at.q,at.r).flatMap(([q,r])=>{
      const k=key(q,r);if(options.forbidden?.has(k))return [];
      const occupant=unitAt(state,q,r),garrison=garrisonAt(state,q,r),base=baseAt(q,r);
      const jump=startElevation>0&&elevationAt(state,q,r)<startElevation;
      if(impassableAt(state,q,r)&&!hasHover(unit))return [];
      if(base&&base.team!==unit.team||!jump&&((occupant&&occupant.team!==unit.team)||(garrison&&garrison.team!==unit.team)))return [];
      const next=cost+step(at,{q,r});if(next>budget)return [];
      return [{q,r,cost:next,canEnd:!occupant&&!garrison&&!base&&!rwsAt(state,q,r)&&!impassableAt(state,q,r)}];
    });
  }
  function pathAdjacentTargets(path,targets){return targets.filter(t=>path.slice(1).some(h=>distance(h,t)===1));}
  // Normal destination selection uses a cheapest legal route, not a route
  // scored by how many enemies it passes. Keep the actual route for Responses.
  function shortestMovementPath(state,unit,allowance,options={},destination){
    const target=key(destination.q,destination.r),origin={q:unit.q,r:unit.r};
    if(!reachable(state,unit,allowance,options).has(target))return null;
    const queue=[{path:[origin],cost:0}],costs=new Map([[key(origin.q,origin.r),0]]);
    while(queue.length){
      queue.sort((a,b)=>a.cost-b.cost);const node=queue.shift(),at=node.path.at(-1),atKey=key(at.q,at.r);
      if(node.cost!==costs.get(atKey))continue;
      if(atKey===target)return node.path;
      for(const h of pathSteps(state,unit,node.path,allowance,options)){
        const k=key(h.q,h.r);if(costs.has(k)&&costs.get(k)<=h.cost)continue;
        costs.set(k,h.cost);queue.push({path:[...node.path,{q:h.q,r:h.r}],cost:h.cost});
      }
    }
    return null;
  }
  function bestMovementPath(state,unit,allowance,options={},destination=null,targets=[],positionScore=()=>0){
    const origin={q:unit.q,r:unit.r};let frontier=[{path:[origin],cost:0}],best=null,bestScore=-Infinity;
    const scores=new Map();const scoreAt=h=>{const k=key(h.q,h.r);if(!scores.has(k))scores.set(k,positionScore(h));return scores.get(k);};
    const reachableDestinations=reachable(state,unit,allowance,options);
    if(destination&&!reachableDestinations.has(key(destination.q,destination.r)))return null;
    const budget=movementBudget(state,unit,allowance,options);
    for(let i=0;i<budget&&frontier.length;i++){
      const next=new Map();for(const node of frontier)for(const h of pathSteps(state,unit,node.path,allowance,options)){
        const path=[...node.path,{q:h.q,r:h.r}];const affected=pathAdjacentTargets(path,targets);
        const score=affected.length*35+scoreAt(h)-h.cost*.15;
        const atDestination=!destination||(h.q===destination.q&&h.r===destination.r);
        if(h.canEnd&&atDestination&&(!options.destinationFilter||options.destinationFilter(h))&&score>bestScore){best=path;bestScore=score;}
        if(h.cost<budget&&(!destination||distance(h,destination)<=budget-h.cost)){
          const k=key(h.q,h.r)+"|"+h.cost+"|"+affected.map(x=>x.id).sort().join(",");
          if(!next.has(k))next.set(k,{path,cost:h.cost,score:score-(destination?distance(h,destination)*4:0)});
        }
      }frontier=[...next.values()].sort((a,b)=>b.score-a.score).slice(0,240);
    }
    // Beam-search fallback: reconstruct a legal shortest path using the same step rules.
    if(!best&&destination){const queue=[[origin]],seen=new Set([key(origin.q,origin.r)]);while(queue.length){const path=queue.shift();for(const h of pathSteps(state,unit,path,allowance,options)){const k=key(h.q,h.r);if(seen.has(k))continue;seen.add(k);const candidate=[...path,{q:h.q,r:h.r}];if(h.canEnd&&h.q===destination.q&&h.r===destination.r)return candidate;queue.push(candidate);}}}
    return best;
  }
  function reachable(state, unit, allowance, options = {}) {
    const engagementPenalty = !options.ignoreEngagement && engagedTargets(state, unit).length ? 1 : 0;
    // Hover ignores terrain effects during movement. That includes Azure Fang's
    // "start in Water: Move -1" penalty as well as elevation climb costs.
    const hovering = hasHover(unit);
    const waterPenalty = !options.ignoreWater && !hovering && terrainAt(state,unit.q,unit.r)==="water" ? 1 : 0;
    const effectiveAllowance = Math.max(0, allowance - engagementPenalty - waterPenalty);
    const start = key(unit.q, unit.r);
    const startElevation = elevationAt(state, unit.q, unit.r);
    // Ignoring terrain costs does not switch off the unit's normal Jump state.
    // A movement ability such as Zeon Zealotry can ignore elevation costs while a
    // unit that started elevated still bypasses enemies below its starting level.
    const jumping = startElevation > 0;
    const queue = [[unit.q, unit.r, 0]];
    const visited = new Map([[start, 0]]);
    const costs = new Map();
    while (queue.length) {
      const [q, r, cost] = queue.shift();
      if (cost >= effectiveAllowance) continue;
      for (const [nq, nr] of neighbors(q, r)) {
        const nk = key(nq, nr);
        if (options.forbidden?.has(nk)) continue;

        const occupant = unitAt(state, nq, nr);
        const isEnemyUnit = !!occupant && occupant.team !== unit.team;
        const garrison = garrisonAt(state, nq, nr);
        const isEnemyGarrison = !!garrison && garrison.team !== unit.team;
        const base = baseAt(nq,nr);
        const isEnemyBase = !!base && base.team !== unit.team;

        const nextElevation = elevationAt(state, nq, nr);
        // Rule (p.17, Jumping): a unit jumping from elevated terrain may bypass enemy units
        // or enemy Garrisons at a lower elevation than its own starting elevation.
        const jumpsOverEnemy = jumping && nextElevation < startElevation;
        // Jump may bypass only enemy Units/Garrisons below the starting elevation.
        // Enemy Bases are structures and remain impassable at every elevation.
        if (isEnemyBase) continue;
        // Impassable Terrain (p.40): only Hover moves through it, and no unit ends there.
        if (impassableAt(state,nq,nr) && !hovering) continue;
        if ((isEnemyUnit || isEnemyGarrison) && !jumpsOverEnemy) continue;

        const currentElevation = elevationAt(state, q, r);
        const ignoresTerrainElevation = !!options.ignoreElevation || hovering;
        // Rule (p.17, Jumping): while jumping, the unit's starting elevation remains
        // its reference height for the whole movement. Returning from lower terrain
        // to that starting elevation costs only the entered hex; extra climb cost is
        // paid only for elevation above the starting elevation.
        const effectiveCurrentElevation = jumping ? Math.max(currentElevation, startElevation) : currentElevation;
        const climbCost = ignoresTerrainElevation ? 0 : Math.max(0, nextElevation - effectiveCurrentElevation);
        const next = cost + 1 + climbCost;
        if (next > effectiveAllowance) continue;
        if (visited.has(nk) && visited.get(nk) <= next) continue;
        visited.set(nk, next);
        queue.push([nq, nr, next]);

        // A unit may pass through allied Units, Garrisons, and structures, but it may
        // never end movement in any occupied hex or on a Base.
        const blocksEnding = !!occupant || !!garrison || !!base || !!rwsAt(state,nq,nr) || impassableAt(state,nq,nr);
        if (blocksEnding) costs.delete(nk);
        else costs.set(nk, next);
      }
    }
    return costs;
  }


  function forcedMoveTargetOnBoard(state,target) {
    if(!state||!target)return false;
    if(target.zone==="board")return true;
    return (state.garrisons||[]).some(garrison=>garrison.id===target.id);
  }

  function pushDirectionOptions(state, source, target) {
    if (!state || !source || !target || !forcedMoveTargetOnBoard(state,target)) return [];
    if (source.team!==target.team&&entrenched(state,target)) return [];
    const currentDistance=distance(source,target);
    const targetCube=oddqToCube(target.q,target.r);
    return neighbors(target.q,target.r)
      .map(([q,r])=>({q,r,d:distance(source,{q,r})}))
      .filter(candidate=>candidate.d>currentDistance)
      .map(candidate=>{
        const cube=oddqToCube(candidate.q,candidate.r);
        return {
          q:candidate.q,r:candidate.r,
          direction:{x:cube.x-targetCube.x,y:cube.y-targetCube.y,z:cube.z-targetCube.z}
        };
      });
  }

  function pullDirectionOptions(state, source, target) {
    if (!state || !source || !target || !forcedMoveTargetOnBoard(state,target)) return [];
    if (source.team!==target.team&&entrenched(state,target)) return [];
    const currentDistance=distance(source,target);
    const targetCube=oddqToCube(target.q,target.r);
    return neighbors(target.q,target.r)
      .map(([q,r])=>({q,r,d:distance(source,{q,r})}))
      // Pull is "up to" the printed distance and never moves the target into the
      // pulling model's own hex. At distance 1 this leaves no legal Pull step,
      // so the attack simply continues without movement or Collision Damage.
      .filter(candidate=>candidate.d<currentDistance && !(candidate.q===source.q&&candidate.r===source.r))
      .map(candidate=>{
        const cube=oddqToCube(candidate.q,candidate.r);
        return {
          q:candidate.q,r:candidate.r,
          direction:{x:cube.x-targetCube.x,y:cube.y-targetCube.y,z:cube.z-targetCube.z}
        };
      });
  }

  function forcedPushStep(state, target, direction) {
    if (!state || !target || !forcedMoveTargetOnBoard(state,target) || !direction) return { type:"blocked", reason:"invalid" };
    const currentCube=oddqToCube(target.q,target.r);
    const destinationCube={
      x:currentCube.x+direction.x,
      y:currentCube.y+direction.y,
      z:currentCube.z+direction.z
    };
    const [q,r]=cubeToOddq(destinationCube);
    // The board edge stops forced movement; it is not a collision and causes no Damage.
    if(!inBounds(q,r))return {type:"blocked",reason:"edge",q:target.q,r:target.r};
    const currentElevation=elevationAt(state,target.q,target.r);
    const destinationElevation=elevationAt(state,q,r);
    if(destinationElevation>currentElevation||impassableAt(state,q,r))return {type:"collision",reason:"terrain",q,r};
    const occupiedUnit=unitAt(state,q,r)||rwsAt(state,q,r);
    const occupiedGarrison=garrisonAt(state,q,r);
    const occupiedBase=baseAt(q,r);
    if(occupiedUnit||occupiedGarrison||occupiedBase){
      return {type:"collision",reason:"occupied",q,r,unit:occupiedUnit,garrison:occupiedGarrison,base:occupiedBase};
    }
    return {type:"move",q,r};
  }

  function shuffle(values, rng = Math.random) {
    const out = values.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function boardData() {
    const e1 = new Set((DATA.map.elevation1||[]).map(([q,r]) => key(q,r)));
    const e2 = new Set((DATA.map.elevation2||[]).map(([q,r]) => key(q,r)));
    const water = new Set((DATA.map.water||[]).map(([q,r]) => key(q,r)));
    const impassable = new Set((DATA.map.impassable||[]).map(([q,r]) => key(q,r)));
    const minovsky = new Set((DATA.map.minovsky||[]).map(([q,r]) => key(q,r)));
    const board = {};
    for (let q = 0; q < DATA.map.cols; q++) {
      for (let r = 0; r < DATA.map.rows; r++) {
        if(!inBounds(q,r))continue;
        board[key(q,r)] = { q, r, elevation: e2.has(key(q,r)) ? 2 : e1.has(key(q,r)) ? 1 : 0, terrain: water.has(key(q,r)) ? "water" : impassable.has(key(q,r)) ? "impassable" : minovsky.has(key(q,r)) ? "minovsky" : "ground" };
      }
    }
    return board;
  }

  function setupGame(rng = Math.random, factions = { fed:"fed", zeon:"zeon" }) {
    const selected = shuffle(DATA.mysteryPool, rng).slice(0, DATA.map.featureCoordinates.upgrades.length);
    const matchFactions={fed:factions.fed||"fed",zeon:factions.zeon||"zeon"};
    const customMatch=Object.values(matchFactions).some(id=>DATA.customTeams?.[id]);
    const units = ["fed","zeon"].flatMap(side=>{
      const custom=DATA.customTeams?.[matchFactions[side]];
      const roster=custom?custom.units.map(id=>DATA.units.find(u=>u.id===id)):DATA.units.filter(unit=>unit.team===matchFactions[side]);
      return roster.map((unit,index)=>({...customMatch?JSON.parse(JSON.stringify(unit)):unit,originalTeam:unit.team,team:side,
        ...(custom&&roster.filter(u=>u.id===unit.id).length>1?{copyNumber:roster.slice(0,index+1).filter(u=>u.id===unit.id).length}:{}),
        ...(customMatch?{id:`${unit.id}-${side}-${index+1}`,originalId:unit.id}:matchFactions.fed===matchFactions.zeon&&["witch","unicorn","pa01"].includes(unit.team)?{id:`${unit.id}-${side}`,originalId:unit.id}:{})}));
    })
      .map((unit, index) => ({
      ...unit,
      maxHp: unit.hp,
      zone: "reserve",
      q: null,
      r: null,
      energy: 0,
      upgrades: { shield: 0, speed: 0, strength: 0 },
      inactiveShields: 0,
      statuses: { slow: false, fracture: false, disarm: false },
      nextAt: unit.tl,
      timelineSeq: index + 1,
      tempStrength: 0,
      tempAccuracy: 0,
      movementBonus: 0,
      critFloorOverride: null,
      heroBeamSaberBonus: 0,
      progressiveRepeatUsed: false,
      destroyUpgradeAfterAttack: false,
      berserkActive: false,
      hackingPending: 0,
      critBoost: false,
      nextAttackDiscount: 0,
      lastShotBonus: false,
      nextAttackCriticalOverdrive: false,
      rescuedGarrisons: 0,
      hasDeployed: false
    }));
    const garrisons = [];
    for (const team of ["fed","zeon"]) {
      DATA.map.featureCoordinates.garrisons[team].forEach(([q,r], index) => garrisons.push({ id: `${team}-g${index+1}`, team, q, r, hp: 1, maxHp: 1 }));
    }
    const upgrades = DATA.map.featureCoordinates.upgrades.map(([q,r], index) => ({ id: `up-${index+1}`, q, r, type: selected[index], revealed: false }));
    const energy = DATA.map.featureCoordinates.energy.map(([q,r], index) => ({ id: `energy-${index+1}`, q, r }));
    const objectives = DATA.map.featureCoordinates.objectives.map(([q,r], index) => ({ id: `obj-${index+1}`, number:index+1, q, r, owner: null, carrierId:null, vp:DATA.map.objectiveValues?.[index]??5 }));
    const interactionPoints = (DATA.map.featureCoordinates.interactionPoints||[]).map(([q,r], index) => ({ id: `ip-${index+1}`, q, r }));
    const rws=units.filter(u=>u.rwsType).map(u=>({...DATA.rwsTypes[u.rwsType],rwsType:u.rwsType,entityType:"rws",id:`rws-${u.id}-${u.team}`,ownerId:u.id,team:u.team,maxHp:1,zone:"supply",q:null,r:null}));
    const state = {
      scenarioId: DATA.map.id, phase: 1, round: 1, status: "playing", board: boardData(), units, garrisons, upgrades, energy, objectives, interactionPoints, rws,
      factions:matchFactions,
      vp: { fed: 0, zeon: 0 }, rescuedGarrisons: { fed: 0, zeon: 0 }, destroyedGarrisons: { fed: 0, zeon: 0 }, usedTactics: new Set(), hands: { fed: [], zeon: [] }, tacticDecks: { fed: [], zeon: [] }, retiredTactics: { fed: [], zeon: [] }, tacticCycles: { fed: 1, zeon: 1 },
      currentTick: 1, resolvedThisTick: new Set(), log: [], activeUnitId: null,
      timelineSeqCounter: units.length, lastActivatedTeam: null,
      activation: { advanced: false, actionUsed: false, commandUsed: {}, tacticUsed: { fed: false, zeon: false }, timelineSpent: 0 }, winner: null
    };
    dealTacticHands(state, rng);
    return state;
  }

  function dealTacticHands(state, rng = Math.random) {
    for (const team of ["fed", "zeon"]) dealTacticHand(state, team, rng);
    return state.hands;
  }

  function st01Faction(faction) { return faction==="white-devil"||faction==="rival"; }
  function tacticCardIds(faction) {
    const base=DATA.tacticDecks?.[faction]||DATA.tactics.filter(card=>card.team===faction).map(card=>card.id);
    return st01Faction(faction)?[...base,...DATA.st01CommonPool]:[...base];
  }
  function tacticDeckSize(faction) {
    return st01Faction(faction)?DATA.tacticDecks[faction].length+DATA.st01CommonDraw:tacticCardIds(faction).length;
  }
  function buildTacticDeck(faction,rng=Math.random) {
    if(!st01Faction(faction))return shuffle(tacticCardIds(faction),rng);
    const common=shuffle(DATA.st01CommonPool,rng).slice(0,DATA.st01CommonDraw);
    return shuffle([...DATA.tacticDecks[faction],...common],rng);
  }

  function dealTacticHand(state, team, rng = Math.random) {
    const faction=state.factions?.[team]||team;
    if (!state.tacticDecks[team].length && !state.hands[team].length && !state.retiredTactics[team].length) {
      state.tacticDecks[team] = buildTacticDeck(faction,rng);
    }
    const drawCount=state.phase===1?3:(DATA.teams[faction]?.phaseTwoTacticDraw??3);
    const drawn = state.tacticDecks[team].splice(0, drawCount);
    state.hands[team].push(...drawn);
    return state.hands[team];
  }

  function retireTacticCard(state, team, id) {
    const index=state.hands[team].indexOf(id);
    if(index<0) return false;
    state.hands[team].splice(index,1);
    if(!state.retiredTactics[team].includes(id)) state.retiredTactics[team].push(id);
    state.usedTactics.add(`${team}:${id}`);
    return true;
  }

  function advanceUnitTimeline(state, unit, amount) {
    const cost=Math.max(0,Number(amount)||0);
    if(!unit||cost===0)return unit?.nextAt;
    unit.nextAt += cost;
    state.timelineSeqCounter=(state.timelineSeqCounter||0)+1;
    unit.timelineSeq=state.timelineSeqCounter;
    return unit.nextAt;
  }

  // FAQ 28: snapshot the turn order before moving any tokens.
  function timelineOrder(state,units){
    const remaining=[...new Set(units)],ordered=[];let previous=state.lastActivatedTeam;
    while(remaining.length){
      const tick=Math.min(...remaining.map(u=>u.nextAt));
      const candidates=remaining.filter(u=>u.nextAt===tick).sort((a,b)=>(a.timelineSeq??0)-(b.timelineSeq??0));
      const u=candidates.find(u=>previous&&u.team!==previous)||candidates[0];
      ordered.push(u);previous=u.team;remaining.splice(remaining.indexOf(u),1);
    }
    return ordered;
  }
  function advanceTimelineGroup(state,units,amount){
    const ordered=timelineOrder(state,units);ordered.forEach(u=>advanceUnitTimeline(state,u,amount));return ordered;
  }
  // FAQ Q.22: reserve stacking order for a simultaneous effect, without moving
  // any tokens yet. A defeat-prevention response must not pay a penalty.
  function reserveDefeatOrder(state,units){
    const ordered=timelineOrder(state,units.filter(u=>u?.weapons&&u.zone==="board"));
    const order=new Map();if(ordered.length<2)return order;
    for(const u of ordered){state.timelineSeqCounter=(state.timelineSeqCounter||0)+1;order.set(u,state.timelineSeqCounter);}
    return order;
  }
  // Transferred Shield tokens reactivate; untouched ones keep their state.
  function transferUpgrade(from,to,type,count=1){
    const moved=Math.min(Math.max(0,count),from.upgrades[type]||0);
    if(!moved)return 0;
    if(type==='shield')from.inactiveShields=Math.max(0,(from.inactiveShields||0)-moved);
    from.upgrades[type]-=moved;to.upgrades[type]=(to.upgrades[type]||0)+moved;
    return moved;
  }
  function winnerByVp(state){return state.vp.fed===state.vp.zeon?(state.lastActivatedTeam||"zeon"):state.vp.fed>state.vp.zeon?"fed":"zeon";}
  function rollInitialInitiative(state,rng=Math.random){
    if(state.initialInitiative)return state.initialInitiative;
    const firstTick=Math.min(...state.units.map(u=>u.nextAt));
    const teams=new Set(state.units.filter(u=>u.nextAt===firstTick).map(u=>u.team));
    if(teams.size<2)return null;
    const rolls=[];let fed,zeon;
    do{fed=Math.floor(rng()*10)+1;zeon=Math.floor(rng()*10)+1;rolls.push({fed,zeon});}while(fed===zeon);
    return state.initialInitiative={winner:fed>zeon?"fed":"zeon",rolls};
  }
  function chooseNextUnit(state) {
    const candidates = state.units.filter(unit => unit.nextAt === state.currentTick && !state.resolvedThisTick.has(unit.id));
    if (!candidates.length) return null;
    const preferredTeam=state.lastActivatedTeam==="fed"?"zeon":state.lastActivatedTeam==="zeon"?"fed":(new Set(candidates.map(u=>u.team)).size>1?rollInitialInitiative(state)?.winner:null);
    const dataIndex=unit=>DATA.units.findIndex(x=>x.id===(unit.originalId||unit.id));
    return candidates.sort((a,b)=>{
      if(a.team!==b.team&&preferredTeam){
        if(a.team===preferredTeam)return -1;
        if(b.team===preferredTeam)return 1;
      }
      const seqA=Number.isFinite(a.timelineSeq)?a.timelineSeq:dataIndex(a)+1;
      const seqB=Number.isFinite(b.timelineSeq)?b.timelineSeq:dataIndex(b)+1;
      if(seqA!==seqB)return seqA-seqB;
      return dataIndex(a)-dataIndex(b);
    })[0];
  }

  function livingEnemies(state, unit) {
    return state.units.filter(other => other.zone === "board" && other.team !== unit.team);
  }

  function legalWeaponTargets(state, unit, weapon) {
    const enemyUnits = livingEnemies(state, unit);
    const enemyGarrisons = (state.garrisons || []).filter(garrison => garrison.team !== unit.team);
    const engaged = engagedTargets(state, unit);
    // Core rule: Engagement exists only against adjacent enemies at the same
    // elevation. While Engaged, a single-target attack must include one of those
    // Engaging targets. The weapon type is unrestricted: ranged weapons remain
    // legal if their normal Range/LOS requirements are met. AoE attacks enforce
    // the same "must include an Engaging target" rule in the AoE selector.
    const targetPool = engaged.length ? engaged : [...enemyUnits, ...enemyGarrisons, ...deployedRws(state).filter(r=>r.team!==unit.team)];
    return targetPool.filter(target => {
      if (distance(unit, target) > weapon.range) return false;
      return weapon.ignoreLos || hasLineOfSight(state, unit, target);
    });
  }

  function classifyAttackDie(die, accuracy, critFloor) {
    if (die === 1) return "miss";
    if (die >= 9 || (die >= critFloor && die <= 8)) return "critical";
    const modified = die + accuracy;
    return modified >= 4 ? "hit" : "miss";
  }

  function summarizeAttackResult(state, attacker, defender, weapon, result) {
    result.hits = result.results.filter(value => value === "hit").length;
    result.criticals = result.results.filter(value => value === "critical").length;
    result.damage = result.hits + result.criticals;
    const criticalEffectsActive=result.criticals>0&&!result.criticalEffectsDisabled;
    if (weapon.critical === "damage1" && criticalEffectsActive) result.damage += 1;
    if (weapon.critical === "damage2" && criticalEffectsActive) result.damage += 2;
    if (weapon.critical === "damage5" && criticalEffectsActive) result.damage += 5;
    if(criticalEffectsActive)result.damage+=upgradeCriticalDamage(attacker,weapon);
    if (weapon.critical === "criticalDamageUpTo4" && criticalEffectsActive) result.damage += Math.min(4,result.criticals);
    // Team/tactic effects that key off the rolled Critical result are not a printed
    // Critical Hit Effect. Disarm suppresses weapon.critical effects, but it does not
    // erase Critical results or bonuses such as GQX KIRA KIRA!.
    if (weapon.criticalOverdrivePerCrit && result.criticals>0) result.damage += result.criticals * weapon.criticalOverdrivePerCrit;
    if (weapon.flatDamageBonus) result.damage += Math.max(0, Number(weapon.flatDamageBonus)||0);
    if(attacker.tempDamage)result.damage+=Math.max(0,attacker.tempDamage);
    result.criticalBonusDamage = 0;
    if (weapon.critical === "rescuedGarrisonDamage" && criticalEffectsActive) {
      result.criticalBonusDamage = Math.max(0, Number(state?.rescuedGarrisons?.[attacker?.team]) || 0);
      result.damage += result.criticalBonusDamage;
    }
    if (weapon.effect === "objectiveBonus" && state.objectives.some(o => distance(defender, o) <= 1)) result.damage += 1;
    if (weapon.effect === "adjacentDamage2" && distance(attacker,defender) === 1) result.damage += 2;
    return result;
  }

  function attackStrengthBonus(state,attacker,defender,weapon){
    const defenderIsDamaged=Number.isFinite(defender?.hp)&&Number.isFinite(defender?.maxHp)&&defender.hp<defender.maxHp;
    const damageTaken=Math.max(0,(attacker.maxHp||attacker.hp)-attacker.hp);
    const fightToEnd=(attacker?.originalId||attacker?.id)==="barbatos-lupus-rex"?(damageTaken>=12?2:damageTaken>=6?1:0):0;
    const exploitWeakness=(attacker?.originalId||attacker?.id)==="gundam-epyon"&&(attacker.aoeExploitWeakness||(defender?.statuses&&Object.values(defender.statuses).some(Boolean)))?2:0;
    const heroSaber=weapon.id==="hero-beam-saber"?(attacker.heroBeamSaberBonus||0):0;
    const heroAllies=weapon.effect==="heroAlliesStrength"?state.units.filter(unit=>unit.id!==attacker.id&&unit.team===attacker.team&&unit.zone==="board"&&distance(attacker,unit)<=3&&hasLineOfSight(state,attacker,unit)).length*2:0;
    return (attacker.upgrades?.strength||0)+(attacker.tempStrength||0)+(weapon.effect==="speedStrength"?(attacker.upgrades.speed||0):0)+fightToEnd+exploitWeakness+heroSaber+heroAllies+(weapon.effect==="rwsAdjacentStrength"?adjacentRws(state,attacker.team,defender).length:0)+
      Math.max(0,Number(weapon?.tacticStrengthBonus)||0)+firingLine(state,attacker)+
      ((attacker?.originalId||attacker?.id)==="zaku-enforcer"&&defenderIsDamaged?1:0)+
      (weapon.effect==="strengthVsHighVp"&&(defender?.vp||0)>=9?3:0)+(entrenched(state,attacker)?2:0);
  }
  // DX01 Guntank Entrenched: "While this unit is on or adjacent to an Objective, it gains [Strength +2] and can't be moved by enemies."
  function entrenched(state,unit){return (unit?.originalId||unit?.id)==="dx-guntank"&&unit.zone==="board"&&(state.objectives||[]).some(o=>Number.isFinite(o.q)&&distance(unit,o)<=1);}
  // PA01 Guncannon Firing Line: "If this unit hasn't moved this activation, its attacks gain [Accuracy +1] and [Strength +1]."
  function firingLine(state,attacker){return (attacker?.originalId||attacker?.id)==="pa-guncannon"&&attacker.movedSerial!==state.activationSerial?1:0;}
  // SP attack footprints from the printed cards, in axial (q,r) with the attacker at (0,0) and the first hex adjacent.
  const AOE_PATTERNS={
    twinBuster:[[0,-1],[0,-2],[0,-3],[1,-1],[1,-2],[1,-3],[2,-2],[2,-3],[3,-3]],
    warEdge:[[0,-1],[0,-2],[1,-1],[1,-2],[2,-2]],
    paCannon:[[0,-1],[0,-2],[-1,-1],[1,-2]],
    bopMissile:[[0,-1],[0,-2],[1,-1],[1,-2],[1,-3],[2,-2],[2,-3]]
  };
  AOE_PATTERNS.godDrill=AOE_PATTERNS.twinBuster;AOE_PATTERNS.breastFire=AOE_PATTERNS.warEdge;
  function aoeRawPattern(unit,rotation=0,weapon=null){
    const source={x:unit.q,z:unit.r-(unit.q-(unit.q&1))/2};
    const rotate=offset=>{let value={...offset};for(let i=0;i<rotation;i++)value={x:-value.z,y:-value.x,z:-value.y};return value;};
    return (AOE_PATTERNS[weapon?.aoe]||AOE_PATTERNS.twinBuster).map(([q,r])=>{
      const value=rotate({x:q,z:r,y:-q-r});const x=source.x+value.x,z=source.z+value.z;
      return {q:x,r:z+(x-(x&1))/2};
    });
  }

  // p27: an Accuracy modifier from an ability that applies to some AoE targets applies to all targeted units.
  function coraxAccuracy(state,attacker,defender,weapon){
    const targets=weapon?.aoeTargets?.length?weapon.aoeTargets:[defender];
    return Math.max(...targets.map(target=>adjacentRws(state,attacker.team,target,"corax").length));
  }
  function attackAccuracy(state,attacker,defender,weapon=null){
    const elevationMod=Math.sign(elevationAt(state,attacker.q,attacker.r)-elevationAt(state,defender.q,defender.r));
    const targeted=(attacker?.originalId||attacker?.id)==="guntank"&&Object.values(attacker.upgrades).reduce((a,b)=>a+b,0)>=2?1:0;
    // Apply the Water Accuracy modifier independently at both endpoints.
    const waterMod=-Number(terrainAt(state,attacker.q,attacker.r)==="water")-Number(terrainAt(state,defender.q,defender.r)==="water");
    // Minovsky Particles (p.40): -2 for a non-adjacent attack when either end is inside; not cumulative.
    const minovskyMod=distance(attacker,defender)>1&&(terrainAt(state,attacker.q,attacker.r)==="minovsky"||terrainAt(state,defender.q,defender.r)==="minovsky")?-2:0;
    return elevationMod+waterMod+minovskyMod+targeted+(attacker.tempAccuracy||0)+(Number(weapon?.tacticAccuracyBonus)||0)+firingLine(state,attacker)+coraxAccuracy(state,attacker,defender,weapon)+(Number(weapon?.accuracyBonus)||0);
  }

  function attackCritFloor(attacker){
    if(Number.isFinite(attacker.critFloorOverride))return attacker.critFloorOverride;
    return attacker.critBoost||(attacker?.originalId||attacker?.id)==="wing-zero-ew"||((attacker?.originalId||attacker?.id)==="guncannon"&&Object.values(attacker.upgrades).reduce((a,b)=>a+b,0)>=2)?7:9;
  }

  function rollAttack(state, attacker, defender, weapon, rng = Math.random) {
    const strengthBonus=attackStrengthBonus(state,attacker,defender,weapon);
    const count = Math.max(1, weapon.strength + strengthBonus);
    const accuracy=attackAccuracy(state,attacker,defender,weapon);
    const dice = Array.from({ length: count }, () => Math.floor(rng() * 10) + 1);
    const critFloor=attackCritFloor(attacker);
    const results = dice.map(die=>classifyAttackDie(die,accuracy,critFloor));
    const disarmedPending=!!attacker.statuses.disarm;
    return summarizeAttackResult(state,attacker,defender,weapon,{
      dice, results, accuracy, critFloor, coraxAccuracy:coraxAccuracy(state,attacker,defender,weapon),
      rerollEligible:(attacker?.originalId||attacker?.id)==="gundam",
      disarmed:false, disarmedPending, disarmRerolled:[], criticalEffectsDisabled:false
    });
  }

  function attackResultFromDice(state,attacker,defender,weapon,dice,options={}) {
    const accuracy=attackAccuracy(state,attacker,defender,weapon);
    const critFloor=attackCritFloor(attacker);
    const results=dice.map(die=>classifyAttackDie(die,accuracy,critFloor));
    return summarizeAttackResult(state,attacker,defender,weapon,{dice:[...dice],results,accuracy,critFloor,coraxAccuracy:coraxAccuracy(state,attacker,defender,weapon),rerollEligible:false,disarmed:false,disarmedPending:false,disarmRerolled:[],criticalEffectsDisabled:!!options.criticalEffectsDisabled});
  }

  function rerollAttackPool(state,attacker,defender,weapon,result,rng=Math.random){
    if(!result?.dice?.length)return result;
    const dice=result.dice.map(()=>Math.floor(rng()*10)+1);
    const fresh=attackResultFromDice(state,attacker,defender,weapon,dice);
    fresh.rerollEligible=(attacker?.originalId||attacker?.id)==="gundam";
    fresh.disarmedPending=!!attacker.statuses?.disarm;
    fresh.sharedThreshold=!!result.sharedThreshold;
    fresh.poolRerolled=true;
    return fresh;
  }

  function resolveDisarmAttack(state, attacker, defender, weapon, result, rng = Math.random) {
    if(!result?.disarmedPending||!attacker?.statuses?.disarm)return result;
    const rerolled=[];
    // p28: any die of four or greater is a hit, so Disarm re-rolls Criticals too.
    result.results.forEach((classification,index)=>{
      if(classification==="miss")return;
      rerolled.push({index,from:result.dice[index]});
      result.dice[index]=Math.floor(rng()*10)+1;
      result.results[index]=classifyAttackDie(result.dice[index],result.accuracy,result.critFloor);
    });
    attacker.statuses.disarm=false;
    result.disarmedPending=false;
    result.disarmed=true;
    result.disarmRerolled=rerolled.map(entry=>entry.index);
    result.disarmRerollDetails=rerolled;
    result.criticalEffectsDisabled=true;
    return summarizeAttackResult(state,attacker,defender,weapon,result);
  }

  function resolveSharedDisarmAttack(state, attacker, defenders, weapon, result, rng = Math.random) {
    if(!result?.disarmedPending||!attacker?.statuses?.disarm)return result;
    const targets=(defenders||[]).filter(Boolean);
    if(!targets.length)return resolveDisarmAttack(state,attacker,defenders?.[0]||attacker,weapon,result,rng);
    const critFloor=attackCritFloor(attacker);
    const accuracies=targets.map(defender=>attackAccuracy(state,attacker,defender,weapon));
    const rerolled=[];
    result.dice.forEach((die,index)=>{
      const classifications=accuracies.map(accuracy=>classifyAttackDie(die,accuracy,critFloor));
      // A shared AoE die is rerolled when it is a Hit or Critical for at least one
      // affected target, independent of which AoE target is first in the array.
      if(classifications.every(c=>c==="miss"))return;
      rerolled.push({index,from:die});
      result.dice[index]=Math.floor(rng()*10)+1;
    });
    const reference=targets[0];
    result.accuracy=attackAccuracy(state,attacker,reference,weapon);
    result.critFloor=critFloor;
    result.results=result.dice.map(die=>classifyAttackDie(die,result.accuracy,critFloor));
    attacker.statuses.disarm=false;
    result.disarmedPending=false;
    result.disarmed=true;
    result.disarmRerolled=rerolled.map(entry=>entry.index);
    result.disarmRerollDetails=rerolled;
    result.criticalEffectsDisabled=true;
    return summarizeAttackResult(state,attacker,reference,weapon,result);
  }

  function rerollAttackDie(state, attacker, defender, weapon, result, index, rng = Math.random) {
    if (!result.rerollEligible || !Number.isInteger(index) || index<0 || index>=result.dice.length || result.results[index]!=="miss") return false;
    result.rerollEligible=false;
    result.rerolledIndex=index;
    result.rerollFrom=result.dice[index];
    result.dice[index]=Math.floor(rng()*10)+1;
    result.results[index]=classifyAttackDie(result.dice[index],result.accuracy,result.critFloor);
    summarizeAttackResult(state,attacker,defender,weapon,result);
    return true;
  }

  function setCriticalDie(state,attacker,defender,weapon,result,index){
    if(!result||!Number.isInteger(index)||index<0||index>=result.dice.length)return false;
    result.dice[index]=10;result.results[index]="critical";summarizeAttackResult(state,attacker,defender,weapon,result);return true;
  }
  function addAttackDice(state,attacker,defender,weapon,result,count,rng=Math.random){
    for(let index=0;index<count;index++){
      const die=Math.floor(rng()*10)+1;
      result.dice.push(die);
      result.results.push(classifyAttackDie(die,result.accuracy,result.critFloor));
    }
    return summarizeAttackResult(state,attacker,defender,weapon,result);
  }

  function reactivateShields(unit) {
    if (!unit) return 0;
    const totalShields = Math.max(0, unit.upgrades?.shield || 0);
    const reactivated = Math.min(totalShields, Math.max(0, unit.inactiveShields || 0));
    unit.inactiveShields = 0;
    return reactivated;
  }

  function applyDamage(target, amount, options = {}) {
    // Damage is direct by default. Attack resolution must opt in so status effects such
    // as Fracture cannot be triggered by Tactics, abilities, Push collisions, or hazards.
    // `true` remains available as a concise compatibility shorthand for attack callers.
    const isAttack = options === true || options?.attack === true || options?.sourceType === "attack";
    const incoming = Math.max(0, amount);

    // GQX High Mobility Frame: forced movement still resolves normally, but the
    // unit ignores only the Collision Damage created by Push/Pull.
    if (options?.sourceType === "collision" && target?.ignoreForcedCollisionDamage) {
      return { incoming, blocked: 0, taken: 0, fractured: false, collisionIgnored: true };
    }

    // Rule timing: Fracture modifies Combat Damage before Shield prevention resolves.
    // Keep `incoming` as the original pre-Fracture amount for callers/logging.
    const fractured = !!(target.statuses?.fracture && isAttack && incoming >= 3);
    const damageBeforeShield = incoming + (fractured ? 3 : 0);
    if (fractured) target.statuses.fracture = false;

    const totalShields = Math.max(0, target.upgrades?.shield || 0);
    const inactiveShields = Math.min(totalShields, Math.max(0, target.inactiveShields || 0));
    const activeShields = Math.max(0, totalShields - inactiveShields);
    const blocked = Math.min(activeShields, damageBeforeShield);
    if (blocked) target.inactiveShields = inactiveShields + blocked;
    const taken = damageBeforeShield - blocked;
    target.hp = Math.max(0, target.hp - taken);
    if (taken > 0 && target.weapons) target.damagedFlag = true; // read by Sayla's Encouragement
    return { incoming, blocked, taken, fractured };
  }

  function pickupAt(state, unit) {
    const events = [];
    const energyIndex = state.energy.findIndex(item => item.q === unit.q && item.r === unit.r);
    if (energyIndex >= 0) {
      state.energy.splice(energyIndex, 1);
      unit.energy += 1;
      events.push({ type: "energy", amount: 1 });
      logEvent(state,`${unit.name} เก็บ Energy +1`);
    }
    const upgradeIndex = state.upgrades.findIndex(item => item.q === unit.q && item.r === unit.r);
    if (upgradeIndex >= 0) {
      const item = state.upgrades.splice(upgradeIndex, 1)[0];
      unit.upgrades[item.type] += 1;
      events.push({ type: "upgrade", upgrade: item.type, amount: 1 });
      logEvent(state,`${unit.name} เปิด Mystery Upgrade: ${item.type.toUpperCase()}`);
    }
    // Operation Gravedigger: ending a movement on an Interaction Point removes it and gives 2 Fusion Charges.
    const pointIndex = (state.interactionPoints||[]).findIndex(item => item.q === unit.q && item.r === unit.r);
    if (pointIndex >= 0 && !unit.entityType) {
      state.interactionPoints.splice(pointIndex, 1);
      unit.fusionCharges = (unit.fusionCharges || 0) + 2;
      events.push({ type: "fusion", amount: 2 });
      logEvent(state,`${unit.name} เก็บ Fusion Charge 2 อัน`);
    }
    return events;
  }


  function recordGarrisonRescue(state, unit) {
    if (!state || !unit?.team) return 0;
    if (!state.rescuedGarrisons) state.rescuedGarrisons = { fed: 0, zeon: 0 };
    state.rescuedGarrisons[unit.team] = (state.rescuedGarrisons[unit.team] || 0) + 1;
    unit.rescuedGarrisons = (unit.rescuedGarrisons || 0) + 1;
    return state.rescuedGarrisons[unit.team];
  }

  function supplyScenario(state){return state?.scenarioId==="azure-fang";}
  function objectiveVp(objective){return objective?.vp??5;}
  function carriedObjective(state,unit){return supplyScenario(state)&&unit?state.objectives.find(o=>o.carrierId===unit.id&&o.owner===unit.team)||null:null;}
  function syncObjective(state,unit){const o=carriedObjective(state,unit);if(o){o.q=unit.q;o.r=unit.r;}return o;}
  function dropObjective(state,unit,position=unit){const o=carriedObjective(state,unit);if(!o)return null;o.carrierId=null;o.owner=null;o.q=position.q;o.r=position.r;logEvent(state,`${unit.name} DROPPED OBJECTIVE ${o.number??o.id}`);return o;}
  function canCaptureObjective(state,unit,o){return !!(unit&&o&&(!supplyScenario(state)||(unit.zone==="board"&&!unit.entityType&&!carriedObjective(state,unit)&&o.owner!==unit.team)));}
  function captureObjective(state,unit,o){if(!canCaptureObjective(state,unit,o))return false;o.owner=unit.team;if(supplyScenario(state)){o.carrierId=unit.id;o.q=unit.q;o.r=unit.r;}return true;}
  function objectiveCandidates(state,unit,center=unit){return (state.objectives||[]).filter(o=>distance(center,o)<=1&&(!supplyScenario(state)||canCaptureObjective(state,unit,o)&&(!o.carrierId||o.carrierId===center.id)));}
  function pickupObjective(state,unit){if(!supplyScenario(state)||unit.zone!=="board"||carriedObjective(state,unit))return null;const o=state.objectives.find(o=>!o.carrierId&&o.q===unit.q&&o.r===unit.r);if(!o||!captureObjective(state,unit,o))return null;logEvent(state,`${unit.name} PICKED UP OBJECTIVE ${o.number??o.id}`);return o;}
  function contestObjectives(state, unit) {
    if (!unit || unit.zone !== "board") return [];
    if(supplyScenario(state))return [];
    return state.objectives.filter(objective=>distance(unit,objective)<=1).map(objective=>{
      const nearby=state.units.filter(candidate=>candidate.zone==="board"&&distance(candidate,objective)<=1);
      const friendly=nearby.filter(candidate=>candidate.team===unit.team).length;
      const enemy=nearby.filter(candidate=>candidate.team!==unit.team).length;
      if (friendly<=enemy) return {objective,success:false,action:"blocked",friendly,enemy};
      if (objective.owner===unit.team) return {objective,success:true,action:"held",friendly,enemy};
      if (objective.owner && objective.owner!==unit.team) {
        if(state.scenarioId==="shattered-vortex"){objective.owner=unit.team;return {objective,success:true,action:"captured",friendly,enemy};}
        objective.owner=null;
        return {objective,success:true,action:"neutralized",friendly,enemy};
      }
      objective.owner=unit.team;
      return {objective,success:true,action:"captured",friendly,enemy};
    });
  }

  // Same as game.js addLog: the short on-screen log and the full history (match record, AI prompts, reviews).
  function logEvent(state,message){state.log.unshift(message);(state.history||=[]).push(`P${state.phase} R${state.round}: ${message}`);}

  function defeatUnit(state, unit, byTeam, penaltyOrder=null) {
    if (unit.hp > 0) return false;
    if(unit.entityType==="rws")return defeatRws(state,unit);
    const remote=ownRws(state,unit);if(remote&&remote.zone==="board"&&remote.hp>0)returnRws(remote);
    state.vp[byTeam] += unit.vp;
    state.defeats=(state.defeats||0)+1;
    const faction=state.factions?.[byTeam]||byTeam;
    logEvent(state,`${unit.name} ถูกทำลาย — ${DATA.teams[faction].short} +${unit.vp} VP`);
    dropObjective(state,unit);
    unit.zone = "reserve";
    unit.q = null; unit.r = null;
    unit.hp = unit.maxHp;
    unit.statuses = { slow: false, fracture: false, disarm: false };
    if((unit?.originalId||unit?.id)==="eva-01"&&unit.berserkActive){
      unit.upgrades={shield:0,speed:0,strength:0};
      unit.inactiveShields=0;
      unit.berserkActive=false;
    }
    // DX01: Reinforcements leave the game (FAQ Q.47/Q.109); Basic Model takes 1 less Timeline penalty (Q.48).
    if(unit.reinforcement){unit.removedFromGame=true;unit.nextAt=Infinity;return true;}
    if(unit.zeongHead)revertZeongHead(unit);
    advanceUnitTimeline(state,unit,unit.basicModel?1:2);
    if(penaltyOrder?.has(unit))unit.timelineSeq=penaltyOrder.get(unit);
    return true;
  }
  // FAQ Q.42: Emergency Escape is not a defeat; Upgrades, Energy and statuses stay. Zeong Head's defeat reverts it to Zeong in the Reserve.
  const ZEONG_FORM_KEYS=["name","hp","maxHp","card","weapons","command","response","response2","ongoing","ongoing2","vp","model"];
  function transformZeongHead(unit){
    const head=DATA.zeongHead;if(!head||unit.zeongHead)return false;
    unit.zeongForm=Object.fromEntries(ZEONG_FORM_KEYS.map(k=>[k,unit[k]]));
    Object.assign(unit,{name:head.name,hp:head.hp,maxHp:head.hp,card:head.card,weapons:JSON.parse(JSON.stringify(head.weapons)),command:null,response:head.response,response2:null,ongoing:head.ongoing,ongoing2:head.ongoing2,vp:head.vp??unit.vp,zeongHead:true});
    return true;
  }
  function revertZeongHead(unit){if(!unit.zeongForm)return;Object.assign(unit,unit.zeongForm);unit.hp=unit.maxHp;unit.zeongForm=null;unit.zeongHead=false;}

  function teamBases(team){return DATA.map.featureCoordinates.bases.filter(item => item.team === team);}
  function beginDeploy(state, unit, base = teamBases(unit.team)[0]) {
    unit.zone = "board";
    unit.q = base.q;
    unit.r = base.r;
    unit.hasDeployed = true;
    if((unit?.originalId||unit?.id)==="mazinger-z")unit.upgrades.shield=(unit.upgrades.shield||0)+1;
    if((unit?.originalId||unit?.id)==="dx-guntank")unit.energy+=1; // Fueled, also on redeploy (FAQ Q.144)
    return true;
  }

  function redeploy(state, unit, base) { return beginDeploy(state, unit, base); }

  function scoreObjectives(state) {
    for (const objective of state.objectives) if (objective.owner&&(!supplyScenario(state)||objective.carrierId)) state.vp[objective.owner] += objectiveVp(objective);
  }

  const api = { entrenched, transformZeongHead, revertZeongHead, aoeRawPattern, firingLine, unitLandingHex, rollInitialInitiative, supplyScenario, objectiveVp, carriedObjective, syncObjective, dropObjective, canCaptureObjective, captureObjective, objectiveCandidates, pickupObjective, attackStrengthBonus, hasHover, upgradeCriticalDamage, gruntEligible, responsesBlocked, movementBudget, pathSteps, pathAdjacentTargets, shortestMovementPath, bestMovementPath, attackAccuracy, rwsAt, deployedRws, ownRws, emptyHex, rwsDestinations, placeRws, returnRws, defeatRws, allEnemies, adjacentRws, blockingBitReduction, challengePairs, swapChallenge, setCriticalDie, key, fromKey, timelineSlot, inBounds, matchSidePalette, neighbors, distance, line, lineVariants, elevationAt, terrainAt, unitAt, garrisonAt, baseAt, lineOfSightDetails, hasLineOfSight, hasTwinBusterLine, engagedEnemies, engagedGarrisons, engagedTargets, reachable, pushDirectionOptions, pullDirectionOptions, forcedPushStep, shuffle, tacticCardIds, tacticDeckSize, buildTacticDeck, setupGame, dealTacticHand, dealTacticHands, retireTacticCard, advanceUnitTimeline, advanceTimelineGroup, reserveDefeatOrder, timelineOrder, transferUpgrade, winnerByVp, chooseNextUnit, livingEnemies, legalWeaponTargets, rollAttack, attackResultFromDice, rerollAttackPool, resolveDisarmAttack, resolveSharedDisarmAttack, rerollAttackDie, addAttackDice, reactivateShields, applyDamage, pickupAt, recordGarrisonRescue, contestObjectives, defeatUnit, beginDeploy, redeploy, scoreObjectives, teamBases, impassableAt };
  root.GA_ENGINE = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
