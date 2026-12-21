// Azure Fang board: only the two level-2 hills at (2,6) and (12,7) differ from level 1.
// Those garrisons were wrongly set to elevation 1; every other dark-green hill is level 1.
const assert = require('assert'), base = require('path').resolve(__dirname, '..') + '/';
const D = require(base + 'data.js'), E = require(base + 'engine.js');
const map = D.maps['azure-fang'];
assert.equal(map.elevation1.length, 36);
assert.deepEqual(map.elevation2, [[2, 6], [12, 7]]);
assert.equal(map.water.length, 44);
D.map = map;
const s = E.setupGame(() => 0.5, { fed: 'fed', zeon: 'zeon' });
assert.equal(E.elevationAt(s, 2, 6), 2, '2,6 is elevation 2');
assert.equal(E.elevationAt(s, 12, 7), 2, '12,7 is elevation 2');
for (const [q, r] of [[4, 4], [10, 9], [5, 3], [3, 4], [9, 9], [11, 8], [0, 5], [3, 10], [7, 0], [9, 12]]) {
  assert.equal(E.elevationAt(s, q, r), 1, `${q},${r} stays elevation 1`);
}
console.log('✓ Azure Fang elevation: 2,6 and 12,7 are level 2; the rest of the hills stay level 1');
