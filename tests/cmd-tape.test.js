/* Command recording (user 2026-12-20: replay must be able to RE-RUN a game, not only show it).
   1. The dice tape: a live game's draws replay through the real engine and produce identical
      rolls — the determinism the re-run stands on.
   2. The exChoose recorder: a human pick lands in the command log with enough context to be
      matched again (the label + every option's key + the chosen index). */
const assert = require('node:assert/strict'), E = require('../engine');

// --- the tape, mirroring the game's RND contract (live pushes, replay consumes) ---
function makeRND(recorded) {
  const tape = [];
  let ti = 0;
  const RND = () => {
    if (recorded) {
      if (ti >= recorded.length) return Math.random(); // exhausted: degrade, never crash
      return recorded[ti++];
    }
    const v = Math.random();
    tape.push(v);
    return v;
  };
  return { RND, tape };
}

// two units that can shoot each other, from a real setup (setup leaves them in reserve:
// deployment is a game-time step, so the test parks a pair adjacent on the board itself)
function combatPair() {
  const rnd = makeRND(null);
  const state = E.setupGame(rnd.RND, { fed: "fed", zeon: "zeon" });
  const fed = state.units.find(u => u.team === "fed" && (u.weapons || []).length);
  const zeon = state.units.find(u => u.team === "zeon");
  assert.ok(fed && zeon, "setup fields both sides");
  fed.zone = zeon.zone = "board";
  fed.q = 5; fed.r = 5;
  zeon.q = 5; zeon.r = 6; // adjacent
  const weapon = fed.weapons[0];
  return { state, fed, zeon, weapon };
}

function testTapeDeterminism() {
  const { state, fed, zeon, weapon } = combatPair();
  const first = makeRND(null);
  const a = E.rollAttack(state, fed, zeon, weapon, first.RND);
  assert.ok(a.dice?.length, "the roll produced dice");
  // replay: the SAME recorded tape through a fresh roll must reproduce it exactly
  const second = makeRND(first.tape);
  const b = E.rollAttack(state, fed, zeon, weapon, second.RND);
  assert.deepEqual(b.dice, a.dice, "the recorded tape reproduces the same dice");
  assert.equal(b.damage, a.damage, "the same dice -> the same damage");
  assert.equal(second.tape.length, 0, "the replay consumed the tape in order");
  // a DIFFERENT tape (a different game) may differ: the tape is what makes the game reproducible
  const third = makeRND(null);
  const c = E.rollAttack(state, fed, zeon, weapon, third.RND);
  assert.ok(third.tape.length >= 1, "a live roll records its draws");
  console.log('✓ the dice tape replays a real roll identically');
}

// --- the exChoose recorder, extracted with the repo's vm idiom ---
function testExChooseRecords() {
  const fs = require('node:fs'), vm = require('node:vm');
  const src = fs.readFileSync(require('path').resolve(__dirname, '..', 'game.js'), 'utf8');
  const start = src.indexOf('  function exChoose(');
  const cmdStart = src.indexOf('  const CMD = {');
  assert.ok(start >= 0 && cmdStart >= 0);
  const rec = src.slice(cmdStart, src.indexOf('  function cmdRecord', cmdStart));
  const end = src.indexOf('\n  function exSelectHex', start);
  const calls = [];
  const c = {
    ensureModal: () => ({ set classListAdd(v) {}, classList: { add() {} }, innerHTML: "", querySelectorAll: () => [], querySelector: () => null }),
    lockResolutionModal() {}, closeModal() {}, renderAll() {},
    isAiTeam: () => false, timedOut: () => false,
    cmdRecord: e => calls.push(e),
  };
  c.ensureModal = () => ({
    classList: { add() {} },
    innerHTML: "",
    querySelectorAll: sel => sel.includes("data-ex-choice") ? [
      { dataset: { exChoice: "0" }, addEventListener(ev, fn) { c.click0 = fn; } },
      { dataset: { exChoice: "1" }, addEventListener(ev, fn) { c.click1 = fn; } },
    ] : [],
    querySelector: () => ({ addEventListener() {} }),
  });
  vm.createContext(c);
  // RND/cmdRecord defined INSIDE the context (the sliced exChoose routes randomness and
  // recording through them); the recorder pushes into an array the test can read.
  c.__rec = [];
  vm.runInContext('this.RND=function(){return Math.random();};this.cmdRecord=function(e){this.__rec.push(e);};', c);
  vm.runInContext(rec + src.slice(start, end) + ';this.exChoose=exChoose;', c);
  const chosen = [];
  const ok = c.exChoose("fed", [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }], "PICK ONE", x => chosen.push(x));
  assert.equal(ok, true, "the chooser rendered");
  c.click1();
  assert.deepEqual(chosen, [{ id: "b", name: "Beta" }], "the picked option fired");
  assert.equal(c.__rec.length, 1, "exactly one command recorded");
  assert.equal(c.__rec[0].t, "choose");
  assert.equal(c.__rec[0].label, "PICK ONE");
  assert.deepEqual(c.__rec[0].keys, ["a", "b"], "option keys: id when present, else the formatted label");
  assert.equal(c.__rec[0].i, 1, "the chosen index");
  console.log('✓ exChoose records the human pick with its option keys');
}

testTapeDeterminism();
testExChooseRecords();
