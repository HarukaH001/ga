// 3D dice: whatever the throw does, the face on top is the one the game drew, and every die rests in the tray.
const assert = require('node:assert/strict'), dir = '../assets/dice3d/';
(async () => {
  const [RAPIER, S] = await Promise.all([import(dir + 'rapier-0.14.0.js').then(m => m.default), import(dir + 'sim.js')]);
  await RAPIER.init();
  const { normals, verts } = S.shape(0), near = (a, b) => Math.hypot(...a.map((x, i) => x - b[i])) < 1e-6;
  for (let k = 0; k < 10; k++) {
    assert.equal(S.LABEL[k] + S.LABEL[(k + 5) % 10], 11, 'opposite faces add up to 11');
    for (let face = 1; face <= 10; face++) {
      const q = S.printTurn(k, face);
      assert(near(S.rotate(q, normals[S.LABEL.indexOf(face)]), normals[k]), `print ${face} on side ${k}`);
      assert(verts.every(v => verts.some(w => near(S.rotate(q, v), w))), 'the print turn maps the die onto itself');
    }
  }
  let throws = 0, leaning = 0, longest = 0, slowest = 0;
  for (const tray of [0, 1]) for (const power of [0, 1, 2]) for (const n of [1, 3, 5, 8, 12, 18]) for (const [edge, gloss] of [[0, 0], [1, 1], [2, 2]]) {
    const faces = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 10)), t0 = performance.now();
    const { frames, prints, level } = S.simulate(RAPIER, faces, { tray, power, edge, gloss }), end = frames[frames.length - 1];
    slowest = Math.max(slowest, performance.now() - t0); longest = Math.max(longest, frames.length / 60); throws++;
    if (level < .9) leaning++;
    faces.forEach((face, i) => {
      const [x, y, z, qx, qy, qz, qw] = end.subarray(i * 7), q = { x: qx, y: qy, z: qz, w: qw };
      const ups = S.LABEL.map((l, j) => [S.rotate(q, S.rotate(prints[i], normals[j]))[1], l]).sort((a, b) => b[0] - a[0]);
      assert.equal(ups[0][1], face, 'the drawn face is on top');
      assert(Math.hypot(x, z) < S.TRAY[tray].out(Math.atan2(z, x)) + 1 && y > 0, `die left tray ${tray}: ${x} ${y} ${z}`);
    });
  }
  assert(leaning <= throws * .4, `${leaning} of ${throws} throws end with a leaning die`);
  console.log(`3D dice: ${throws} throws ok, ${leaning} with a leaning die, longest ${longest.toFixed(1)} s, slowest to work out ${slowest.toFixed(0)} ms`);
})().catch(e => { console.error(e); process.exit(1); });
