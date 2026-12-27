// Draws a simulated throw with three.js. One canvas and one WebGL context for the page; it is moved to where the dice are shown.
import * as T from './three-0.160.0.js';
import RAPIER from './rapier-0.14.0.js';
import { shape, simulate, LABEL, EDGE, GLOSS, TRAY } from './sim.js';
await RAPIER.init();

export const canvas = document.createElement('canvas');
canvas.className = 'dice3d-canvas'; canvas.setAttribute('aria-hidden', 'true');
const gl = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }); // throws without WebGL: dice3d.js then stays with the flat dice
gl.shadowMap.enabled = true; gl.shadowMap.type = T.PCFSoftShadowMap;
const scene = new T.Scene(), cam = new T.PerspectiveCamera(35, 4 / 3, 1, 100);
const VIEW = [[29.5, 13, .6], [27.5, 9.5, 3.4]]; // camera height, distance back and the height it looks at, for each tray
scene.add(new T.HemisphereLight('#fff6ea', '#3c3a44', 1.7));
const sun = new T.DirectionalLight('#fff', 2.4); sun.position.set(-10, 24, 6); sun.castShadow = true;
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16 }); sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -.001; scene.add(sun);
const room = new T.Scene(); room.background = new T.Color('#3a3330'); // lamps for shiny dice to reflect
for (const [x, y, z, w, h, d] of [[-9, 4, 2, .2, 5, 7], [9, 3, -3, .2, 3, 8], [1, 4, -9, 9, 3, .2], [-3, 3, 9, 5, 4, .2], [3, 9, -4, 3, .2, 2]]) {
  const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshBasicMaterial()); m.material.color.setScalar(3.5); m.position.set(x, y, z); room.add(m);
}
const env = new T.PMREMGenerator(gl).fromScene(room, .02).texture;

function paint(w, h, fn) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'));
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
}
const geometry = (pos, extra, name, size) => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute(name, new T.Float32BufferAttribute(extra, size)); return g; };

// ---- trays: rings [radius, height] around the centre, joined into one skin
function skin(rings, material) {
  const seg = 96, pos = [], uv = [], ix = [];
  rings.forEach((ring, r) => { for (let i = 0; i <= seg; i++) { const a = i / seg * 2 * Math.PI, [d, y] = ring(a), x = Math.cos(a) * d, z = Math.sin(a) * d; pos.push(x, y, z); uv.push(x / 8, z / 8); if (r && i) { const q = r * (seg + 1) + i, p = q - seg - 1; ix.push(p - 1, p, q - 1, p, q, q - 1); } } });
  const g = geometry(pos, uv, 'uv', 2); g.setIndex(ix); g.computeVertexNormals();
  const m = new T.Mesh(g, material); m.receiveShadow = m.castShadow = true; return m;
}
const fuzz = (base, n) => { const t = paint(512, 512, g => { g.fillStyle = base; g.fillRect(0, 0, 512, 512); for (let i = 0; i < n; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.14)'; g.fillRect(Math.random() * 512, Math.random() * 512, i % 2 ? 4 : 1, i % 2 ? 1 : 4); } }); t.wrapS = t.wrapT = T.RepeatWrapping; return t; };
function buildTray(i) {
  const tray = TRAY[i], g = new T.Group(), { out, rim, lean } = tray;
  const cloth = new T.MeshStandardMaterial({ map: fuzz(i ? '#46566b' : '#b5161f', 14000), roughness: 1, side: T.DoubleSide, flatShading: !i });
  const back = i ? cloth : new T.MeshStandardMaterial({ color: '#17171b', roughness: .55, side: T.DoubleSide, flatShading: true });
  const lift = a => i ? .9 * Math.max(0, Math.cos(4 * (a - Math.PI / 4))) ** 8 : 0; // the pinched corners stand a little higher
  const thick = i ? .55 : .3, top = a => out(a) + lean * (i ? .25 : 1);
  if (i) g.add(skin([...Array(31)].map((_, r) => a => { const d = out(a) * r / 30; return [d, tray.height(Math.cos(a) * d, Math.sin(a) * d) + lift(a) * Math.max(0, r / 15 - 1) ** 3]; }).concat(a => [top(a), rim + lift(a) + .15]), cloth));
  else g.add(skin([() => [0, 0], a => [out(a), 0], a => [top(a), rim]], cloth));
  g.add(skin([a => [top(a), rim + lift(a) + (i ? .15 : 0)], a => [top(a) + thick, rim + lift(a) - .05], a => [out(a) + thick, -.4]], back));
  const steel = new T.MeshStandardMaterial({ color: '#cfd3d8', roughness: .25, metalness: .9, envMap: env });
  for (const a of tray.corners) { // the two sides pressed together and held by a snap
    const fin = new T.Group(), flap = new T.Mesh(new T.BoxGeometry(1.7, i ? 2.4 : 2.9, i ? 1 : .55), back), snap = new T.Mesh(new T.SphereGeometry(.34, 16, 10), steel);
    flap.position.y = snap.position.y = rim + lift(a) - (i ? 1.3 : 1.5); flap.castShadow = true; snap.position.y += .5; snap.position.z = i ? .5 : .28; snap.scale.z = .5;
    const other = snap.clone(); other.position.z *= -1;
    fin.add(flap, snap, other); fin.position.set(Math.cos(a) * (top(a) + .75), 0, Math.sin(a) * (top(a) + .75)); fin.rotation.y = -a; g.add(fin);
  }
  return g;
}

// ---- dice: every corner of the core becomes a small ball, flats and edges are stitched between them
function buildDie(edge) {
  const { verts, quads, normals } = shape(edge), V = a => new T.Vector3(...a), N = normals.map(V), P = verts.map(V), mix = (a, b, t) => a.clone().lerp(b, t).normalize(), pos = [], nor = [];
  const tri = (...p) => { // p = [corner, normal] x 3, wound outwards
    const w = p.map(([v, n]) => v.clone().addScaledVector(n, edge)), out = w[1].clone().sub(w[0]).cross(w[2].clone().sub(w[0]));
    if (out.dot(p[0][1].clone().add(p[1][1]).add(p[2][1])) < 0) { p.reverse(); w.reverse(); }
    w.forEach((v, i) => { pos.push(...v); nor.push(...p[i][1]); });
  };
  const shared = (a, b) => quads[a].filter(i => quads[b].includes(i));
  quads.forEach((q, k) => { const c = q.map(i => [P[i], N[k]]); tri(c[0], c[1], c[2]); tri(c[0], c[2], c[3]); });
  for (let a = 0; a < 10; a++) for (let b = 0; b < a; b++) {
    const e = shared(a, b); if (e.length !== 2) continue;
    for (let s = 0; s < 4; s++) {
      const n = mix(N[a], N[b], s / 4), m = mix(N[a], N[b], (s + 1) / 4), [p, q] = e.map(i => P[i]);
      tri([p, n], [q, n], [q, m]); tri([p, n], [q, m], [p, m]);
      for (const c of [p, q]) tri([c, c.clone().normalize()], [c, n], [c, m]);
    }
  }
  const dp = [], uv = [], s = .37 * (.8 - edge) / .73;
  quads.forEach((q, k) => {
    const up = P[q[0]].clone().sub(P[q[2]]).normalize(), right = up.clone().cross(N[k]), c = P[q[2]].clone().lerp(P[q[0]], .43).addScaledVector(N[k], edge + .004);
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { dp.push(...c.clone().addScaledVector(right, x * s).addScaledVector(up, y * s)); uv.push((k + (x + 1) / 2) / 10, (y + 1) / 2); }
  });
  return [geometry(pos, nor, 'normal', 3), geometry(dp, uv, 'uv', 2)];
}
const digits = new T.MeshBasicMaterial({ transparent: true, map: paint(1280, 128, g => {
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  LABEL.forEach((l, k) => { g.font = `600 ${l === 10 ? 92 : 108}px "Avenir Next","Trebuchet MS",Arial,sans-serif`; g.fillText(l, k * 128 + 64, 68); if (l === 6 || l === 9) { g.beginPath(); g.arc(k * 128 + 104, 102, 7, 0, 7); g.fill(); } });
}) });
const body = new T.MeshStandardMaterial({ color: '#0c0c0e', metalness: .05, envMap: env });
const made = {}, once = (key, fn) => made[key] ??= fn();

// Throws n dice: see simulate() in sim.js.
export const roll = (n, options, faces) => ({ ...simulate(RAPIER, n, options, faces), options: { ...options } });
// Shows a throw inside `host`; returns how long it takes in ms. The last picture stays.
let tray = null, dice = [], run = 0;
export function play(host, { frames, prints, options }) {
  const me = ++run;
  if (canvas.parentNode !== host) host.replaceChildren(canvas);
  if (tray) scene.remove(tray);
  dice.forEach(d => scene.remove(d));
  scene.add(tray = once('tray' + options.tray, () => buildTray(options.tray)));
  const [solid, print] = once('die' + options.edge, () => buildDie(EDGE[options.edge]));
  const [up, back, aim] = VIEW[options.tray]; cam.position.set(0, up, back); cam.lookAt(0, aim, .2);
  body.roughness = GLOSS[options.gloss].rough;
  dice = prints.map(p => { const d = new T.Mesh(solid, body), n = new T.Mesh(print, digits); d.castShadow = d.receiveShadow = true; n.quaternion.copy(p); d.add(n); scene.add(d); return d; });
  const w = canvas.clientWidth || 360, h = canvas.clientHeight || 270;
  gl.setPixelRatio(Math.min(2, devicePixelRatio)); gl.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
  const start = performance.now(), last = frames.length - 1, q = new T.Quaternion();
  (function draw() {
    if (me !== run) return;
    const at = Math.min(last, (performance.now() - start) * .06), i = Math.floor(at), a = frames[i], b = frames[Math.min(last, i + 1)];
    dice.forEach((d, n) => { const o = n * 7; d.position.fromArray(a, o).lerp(new T.Vector3().fromArray(b, o), at - i); d.quaternion.fromArray(a, o + 3).slerp(q.fromArray(b, o + 3), at - i); });
    gl.render(scene, cam);
    if (at < last) requestAnimationFrame(draw);
  })();
  return frames.length / .06 + 150;
}
