// 3D dice physics (Rapier): a handful of d10 thrown into a tray. Units: centimetre, second.
// The game has already drawn the faces; the throw is simulated first, then each die gets its numbers printed so that
// the drawn face ends on top. A perfect die shaken in the hand is the same thing: which of its ten equal
// orientations it starts in is a pure 1-in-10 draw, whatever the throw does.
export const LABEL = [9, 4, 1, 8, 5, 2, 7, 10, 3, 6]; // face k sits at angle 36k degrees, even k on the lower half; read off photos of the GA dice
export const WIDTH = 1.6;
const C36 = Math.cos(Math.PI / 5), Z = (1 - C36) / (1 + C36), R = Math.sqrt(1 - Z * Z);

const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };

// Pentagonal trapezohedron, y up. Vertices: 10 around the equator, then the top and bottom points.
export function shape(edge) {
  const v = [...Array(10)].map((_, k) => { const a = k * Math.PI / 5; return [R * Math.cos(a), k % 2 ? -Z : Z, -R * Math.sin(a)]; });
  v.push([0, 1, 0], [0, -1, 0]);
  const quads = LABEL.map((_, k) => [k % 2 ? 10 : 11, (k + 9) % 10, k, (k + 1) % 10]);
  const normals = quads.map(q => { const n = unit(cross(sub(v[q[1]], v[q[0]]), sub(v[q[2]], v[q[0]]))); return dot(n, v[q[0]]) < 0 ? n.map(x => -x) : n; });
  const s = (WIDTH / 2 - edge) / dot(normals[0], v[11]); // core; the rounded edge adds `edge` on every side
  return { verts: v.map(p => p.map(x => x * s)), quads, normals };
}
const NORMALS = shape(0).normals;

// Friction, bounce and drag are estimates, not measurements. drag: how fast a soft surface kills the spin.
export const POWER = [{ speed: 60, spin: 10, height: 4 }, { speed: 130, spin: 25, height: 6 }, { speed: 230, spin: 45, height: 8 }];
export const EDGE = [.03, .07, .2];
export const GLOSS = [{ friction: .6, rough: .8 }, { friction: .35, rough: .25 }, { friction: .1, rough: .04 }];

const poly = (n, r, turn) => a => { const w = 2 * Math.PI / n, t = ((a - turn) % w + w) % w - w / 2; return r * Math.cos(w / 2) / Math.cos(t); };
const superellipse = (r, p) => a => r / (Math.abs(Math.cos(a)) ** p + Math.abs(Math.sin(a)) ** p) ** (1 / p);
// out(angle): distance from the centre to the rim. height(x, z): the floor. corners: where the sheet is pinched.
export const TRAY = [
  { // shop: flat floor, six straight walls folded up at the corners
    out: poly(6, 9, 0), rim: 3.4, lean: 1.1, corners: [...Array(6)].map((_, i) => i * Math.PI / 3), friction: .65, bounce: .2, drag: 1, height: () => 0 },
  { // event: a small square of thick felt with its corners pinched: a lumpy, pan-shaped floor and very high sides
    out: superellipse(5.6, 5), rim: 5.6, lean: 1, corners: [1, 3, 5, 7].map(i => i * Math.PI / 4), friction: .8, bounce: .05, drag: 2,
    height(x, z) {
      const d = Math.hypot(x, z) / this.out(Math.atan2(z, x)), up = Math.max(0, (d - .72) / .28);
      return 1.1 * d * d + (this.rim - 1.1) * Math.min(up, 1.1) ** 2 + .25 * Math.sin(x * 1.1 + 1) * Math.cos(z * 1.2 - .4) * Math.max(0, 1 - up);
    } },
];

const qmul = (a, b) => ({
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w });
export const rotate = (q, v) => { const u = [q.x, q.y, q.z], t = cross(u, v).map(x => 2 * x), c = cross(u, t); return v.map((x, i) => x + q.w * t[i] + c[i]); };
function randomQuat() {
  const [a, b, c] = [Math.random(), Math.random() * 2 * Math.PI, Math.random() * 2 * Math.PI];
  return { x: Math.sqrt(1 - a) * Math.sin(b), y: Math.sqrt(1 - a) * Math.cos(b), z: Math.sqrt(a) * Math.sin(c), w: Math.sqrt(a) * Math.cos(c) };
}
const around = r => (Math.random() * 2 - 1) * r;

// The turn of the printed numbers that puts `face` on body side k: one of the die's ten own symmetries, so only the print moves.
export function printTurn(k, face) {
  const j = LABEL.indexOf(face), flip = (j ^ k) & 1, a = (k - (flip ? 1 - j : j)) * Math.PI / 10; // half of 36 degrees a step
  const spin = { w: Math.cos(a), x: 0, y: Math.sin(a), z: 0 };
  return flip ? qmul(spin, { w: 0, x: Math.cos(Math.PI / 10), y: 0, z: -Math.sin(Math.PI / 10) }) : spin;
}
// The side pointing up and how squarely (1 = level).
export function top(q) { const up = NORMALS.map(n => rotate(q, n)[1]), best = Math.max(...up); return { k: up.indexOf(best), level: best }; }

export function throwOnce(RAPIER, n, { power, tray, edge, gloss }) {
  const T = TRAY[tray], P = POWER[power], G = GLOSS[gloss], world = new RAPIER.World({ x: 0, y: -981, z: 0 });
  world.timestep = 1 / 240;
  const solid = d => world.createCollider(d.setFriction(T.friction).setRestitution(T.bounce));
  if (tray === 0) solid(RAPIER.ColliderDesc.cuboid(20, 2, 20).setTranslation(0, -2, 0));
  else {
    // Solid blocks under the sheet: a thin heightfield lets a pushed die through.
    const cell = 1.2;
    for (let i = -5; i < 5; i++) for (let j = -5; j < 5; j++) {
      const p = []; for (const x of [i * cell, (i + 1) * cell]) for (const z of [j * cell, (j + 1) * cell]) p.push(x, T.height(x, z), z, x, -3, z);
      solid(RAPIER.ColliderDesc.convexHull(new Float32Array(p)));
    }
  }
  // Walls lean out with the sides of the tray; above the rim an unseen one keeps dice in.
  const sides = tray ? 8 : 6, half = Math.PI / sides;
  for (let i = 0; i < sides; i++) {
    const a = (2 * i + !tray) * half, r = T.out(a), wall = (dist, y, hy, tilt) => solid(RAPIER.ColliderDesc.cuboid(2, hy, 9)
      .setTranslation(Math.cos(a) * dist, y, Math.sin(a) * dist).setRotation(qmul({ w: Math.cos(-a / 2), x: 0, y: Math.sin(-a / 2), z: 0 }, { w: Math.cos(tilt / 2), x: 0, y: 0, z: Math.sin(tilt / 2) })));
    const lean = Math.atan2(T.lean, T.rim), foot = tray ? r - T.lean : r;
    wall(foot + T.lean / 2 + 2 * Math.cos(lean), T.rim / 2 - 2 * Math.sin(lean), 3.5, -lean);
    wall(r + (tray ? .2 : T.lean) + 2, 32, 30, 0);
  }
  const pts = new Float32Array(shape(EDGE[edge]).verts.flat()), side = Math.ceil(Math.sqrt(n / 2)), gap = 2.15, aim = around(.3);
  const dice = [...Array(n)].map((_, i) => {
    const j = i % (side * side), v = P.speed * (1 + around(.15));
    const b = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true).setAngularDamping(T.drag).setRotation(randomQuat())
      .setTranslation((j % side - (side - 1) / 2) * gap + around(.1), T.rim + P.height - 2 + Math.floor(i / (side * side)) * gap, 4.5 - Math.floor(j / side) * gap + around(.1))
      .setLinvel(Math.sin(aim) * v, around(P.speed * .1) - (tray ? v : 0), -Math.cos(aim) * v).setAngvel({ x: around(P.spin) - P.spin * .5, y: around(P.spin), z: around(P.spin) }));
    world.createCollider(RAPIER.ColliderDesc.roundConvexHull(pts, EDGE[edge]).setDensity(1.2).setFriction(G.friction).setRestitution(.45), b);
    return b;
  });
  const frames = []; // 60 a second: x y z qx qy qz qw for each die
  const record = () => { const f = new Float32Array(n * 7); dice.forEach((b, i) => { const p = b.translation(), q = b.rotation(); f.set([p.x, p.y, p.z, q.x, q.y, q.z, q.w], i * 7); }); frames.push(f); };
  for (let still = 0, step = 0; still < 24 && step < 960; step++) { // at rest for 0.1 s, or 4 s
    world.step();
    still = dice.every(b => { const v = b.linvel(), w = b.angvel(); return Math.hypot(v.x, v.y, v.z) < .6 && Math.hypot(w.x, w.y, w.z) < .6; }) ? still + 1 : 0;
    if (step % 4 === 0) record();
  }
  record(); // the pose the faces are read from
  const up = dice.map(b => top(b.rotation())), level = Math.min(...up.map(u => u.level)), low = Math.min(...dice.map(b => b.translation().y));
  world.free();
  return { frames, up: up.map(u => u.k), level: low < 0 ? -1 : level };
}
// A leaning die would leave its number in doubt: throw the handful again and keep the most level one,
// but never hold the phone up for long (dice leaning on each other happen on a real table too).
export function simulate(RAPIER, faces, options) {
  let best;
  const start = performance.now();
  while (!(best?.level > .9 || performance.now() - start > 60)) { const t = throwOnce(RAPIER, faces.length, options); if (!best || t.level > best.level) best = t; }
  return { frames: best.frames, level: best.level, prints: faces.map((f, i) => printTurn(best.up[i], f)) };
}
