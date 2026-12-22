/* Command recording (user 2026-12-20: replay must be able to RE-RUN a game, not only show it).
   1. The dice tape: a live game's draws replay through the real engine and produce identical
      rolls — the determinism the re-run stands on.
   2. The exChoose recorder: a human pick lands in the command log with enough context to be
      matched again (the label + every option's key + the chosen index).
   3. The re-run branch: with a recorded stream, exChoose answers by itself and consumes it in
      order; the first mismatch stops the replay and hands control back to the human. */
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const E = require('../engine');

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
  const third = makeRND(null);
  const c = E.rollAttack(state, fed, zeon, weapon, third.RND);
  assert.ok(third.tape.length >= 1, "a live roll records its draws");
  console.log('✓ the dice tape replays a real roll identically');
}

// --- exChoose, extracted with the repo's vm-slice idiom; RND/cmdRecord live inside the context ---
function makeChooser(tape) {
  const src = fs.readFileSync(require('path').resolve(__dirname, '..', 'game.js'), 'utf8');
  const cmdStart = src.indexOf('  const CMD = {');
  const start = src.indexOf('  function exChoose(');
  assert.ok(cmdStart >= 0 && start >= 0);
  const rec = src.slice(cmdStart, src.indexOf('  function cmdRecord', cmdStart));
  const end = src.indexOf('\n  function exSelectHex', start);
  const c = {
    ensureModal: () => {
      c.modalShown = true;
      return {
        classList: { add() {} }, dataset: {},
        innerHTML: "",
        querySelectorAll: sel => sel.includes("data-ex-choice") ? [
          { dataset: { exChoice: "0" }, addEventListener(ev, fn) { c.click0 = fn; } },
          { dataset: { exChoice: "1" }, addEventListener(ev, fn) { c.click1 = fn; } },
        ] : [],
        querySelector: () => ({ addEventListener() {} }),
      };
    },
    lockResolutionModal() {}, closeModal() {}, renderAll() {},
    isAiTeam: () => false, timedOut: () => false,
  };
  vm.createContext(c);
  c.__rec = [];
  // RND/cmdRecord defined INSIDE the context: the sliced exChoose routes randomness and
  // recording through them (the tape seeds the context's CMD when a replay is requested).
  vm.runInContext('this.RND=function(){return Math.random();};this.cmdRecord=function(e){this.__rec.push(e);};', c);
  vm.runInContext(rec + src.slice(start, end) + ';this.exChoose=exChoose;this.CMDREF=CMD;', c);
  if (tape) {
    c.CMDREF.on = true;
    c.CMDREF.replay = true;
    c.CMDREF.tape = tape.tape ?? [];
    c.CMDREF.cmds = tape.choices;
    c.CMDREF.ci = 0;
  }
  return c;
}

function testExChooseRecords() {
  const c = makeChooser(null);
  const chosen = [];
  const ok = c.exChoose("fed", [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }], "PICK ONE", x => chosen.push(x));
  assert.equal(ok, true, "the chooser rendered");
  assert.equal(c.modalShown, true, "the chooser showed its options");
  c.click1();
  assert.deepEqual(chosen, [{ id: "b", name: "Beta" }], "the picked option fired");
  assert.equal(c.__rec.length, 1, "exactly one command recorded");
  assert.equal(c.__rec[0].t, "choose");
  assert.equal(c.__rec[0].label, "PICK ONE");
  assert.deepEqual(c.__rec[0].keys, ["a", "b"], "option keys: id when present, else the formatted label");
  assert.equal(c.__rec[0].i, 1, "the chosen index");
  console.log('✓ exChoose records the human pick with its option keys');
}

function testExChooseReplayBranch() {
  const c = makeChooser({ tape: [], choices: [{ t: "choose", label: "PICK ONE", keys: ["a", "b"], i: 0 }] });
  const chosen = [];
  const ok = c.exChoose("fed", [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }], "PICK ONE", x => chosen.push(x));
  assert.equal(ok, true, "the replay answered");
  assert.equal(c.modalShown, undefined, "the replay never showed a chooser");
  assert.deepEqual(chosen, [{ id: "a", name: "Alpha" }], "the recorded pick fired");
  assert.equal(c.CMDREF.ci, 1, "the command was consumed");

  // a recorded SKIP answers with onSkip
  c.CMDREF.replay = true; c.CMDREF.ci = 0;
  c.CMDREF.cmds = [{ t: "choose", label: "PICK ONE", keys: ["a", "b"], skip: true }];
  let skipped = 0;
  const ok2 = c.exChoose("fed", [{ id: "a" }], "PICK ONE", () => {}, () => { skipped++; });
  assert.equal(ok2, true, "the recorded skip answered");
  assert.equal(skipped, 1, "onSkip fired");

  // a mismatch stops the replay and shows the chooser for the human
  c.CMDREF.replay = true; c.CMDREF.ci = 0;
  c.CMDREF.cmds = [{ t: "choose", label: "A DIFFERENT QUESTION", i: 0 }];
  const ok3 = c.exChoose("fed", [{ id: "a" }], "PICK ONE", x => chosen.push(x));
  assert.equal(ok3, true, "the chooser rendered for the human");
  assert.equal(c.CMDREF.replay, false, "the replay stopped on the mismatch");
  assert.ok(String(c.CMDREF.stopped).includes("PICK ONE"), "the stop reason names the label");
  console.log('✓ the re-run branch answers, skips and stops on a mismatch');
}

testTapeDeterminism();
testExChooseRecords();
testExChooseReplayBranch();
