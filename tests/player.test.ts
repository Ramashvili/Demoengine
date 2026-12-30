import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, compileScript, type FrameState } from '../src/interp.ts';
import { INITIAL_HOLD_MS, Player } from '../src/player.ts';
import { stepHasAnimation } from '../src/interp.ts';

const HOLD = INITIAL_HOLD_MS;

const SRC = [
  'A = deck([10h, 5d])',
  'B = deck([])',
  'hand = deck([])',
  'pad = notepad()',
  'move(A, hand, 1)',
  'move(hand, B)',
  'append(pad, "x")',
].join('\n');

function make(): Player {
  return new Player(compileScript(SRC));
}

function cards(frame: FrameState, name: string): string[] {
  const s = frame.stacks.find((x) => x.name === name);
  if (!s) throw new Error(`no stack named ${name}`);
  return s.cards.map((c) => c.lit);
}

test('play holds the initial scene for one fixed step, then runs every step and stops at the end', () => {
  const p = make();
  assert.equal(p.total, 3);
  assert.equal(p.position, 0);
  assert.equal(p.atEnd, false);
  p.play();
  assert.equal(p.active, true);
  assert.equal(p.holding, true);
  assert.equal(p.position, 0);
  assert.equal(p.elapsed, 0);
  p.advance(HOLD - 1);
  assert.equal(p.holding, true);
  assert.equal(p.elapsed, HOLD - 1);
  assert.equal(p.position, 0);
  p.advance(1);
  assert.equal(p.holding, false);
  assert.equal(p.cursor, 0);
  assert.equal(p.elapsed, 0);
  assert.equal(p.position, 1, 'action 0 starts the moment the hold ends');
  p.advance(3500);
  assert.equal(p.active, false);
  assert.equal(p.cursor, 3);
  assert.equal(p.elapsed, null);
  assert.equal(p.position, 3);
  assert.equal(p.atEnd, true);
  assert.deepEqual(cards(p.scene, 'A'), ['5d']);
  assert.deepEqual(cards(p.scene, 'B'), ['10h']);
  assert.deepEqual(p.scene.notepads[0].lines, ['x']);
});

test('step plays exactly one step and skips the initial hold', () => {
  const p = make();
  p.step();
  assert.equal(p.active, true);
  assert.equal(p.holding, false);
  assert.equal(p.oneShot, true);
  assert.equal(p.cursor, 0);
  assert.equal(p.elapsed, 0);
  assert.equal(p.position, 1, 'one click from position 0 moves to position 1');
  p.advance(500);
  assert.equal(p.active, true, 'mid-step');
  assert.equal(p.position, 1);
  p.advance(600);
  assert.equal(p.active, false);
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, null);
  assert.equal(p.nextScene, null);
  assert.equal(p.position, 1);
  assert.equal(p.atEnd, false);
  assert.deepEqual(cards(p.scene, 'A'), ['5d']);
  assert.deepEqual(cards(p.scene, 'hand'), ['10h']);
});

test('step during the initial hold abandons it and starts action 0', () => {
  const p = make();
  p.play();
  p.advance(300);
  assert.equal(p.holding, true);
  p.step();
  assert.equal(p.holding, false);
  assert.equal(p.oneShot, true);
  assert.equal(p.active, true);
  assert.equal(p.cursor, 0);
  assert.equal(p.elapsed, 0);
  assert.equal(p.position, 1);
  p.advance(1000);
  assert.equal(p.cursor, 1);
  assert.equal(p.active, false);
  assert.equal(p.elapsed, null);
});

test('pause freezes the clock in the hold and mid-step, and resuming continues', () => {
  const p = make();
  p.play();
  p.advance(300);
  p.pause();
  assert.equal(p.active, false);
  assert.equal(p.holding, true);
  assert.equal(p.elapsed, 300);
  assert.equal(p.advance(500), false);
  assert.equal(p.elapsed, 300);
  assert.equal(p.cursor, 0);
  p.play();
  assert.equal(p.active, true);
  assert.equal(p.holding, true);
  assert.equal(p.elapsed, 300, 'resume keeps the hold progress');
  p.advance(700);
  assert.equal(p.holding, false, 'the hold finished at 1000 ms');
  assert.equal(p.cursor, 0);
  assert.equal(p.elapsed, 0);
  assert.equal(p.position, 1);
  p.advance(200);
  p.pause();
  assert.equal(p.elapsed, 200);
  p.play();
  assert.equal(p.elapsed, 200);
  p.advance(800);
  assert.equal(p.cursor, 1);
  assert.equal(p.active, true);
  assert.equal(p.position, 2);
});

test('play at the end restarts from the initial scene with the hold', () => {
  const p = make();
  p.play();
  p.advance(HOLD + 3500);
  assert.equal(p.cursor, 3);
  assert.equal(p.atEnd, true);
  p.play();
  assert.equal(p.cursor, 0);
  assert.equal(p.holding, true);
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  assert.equal(p.position, 0);
  assert.equal(p.atEnd, false);
  assert.equal(p.scene, p.prog.initial);
  assert.deepEqual(p.scene.notepads[0].lines, []);
});

test('play during a one-shot step turns it into continuous playback', () => {
  const p = make();
  p.step();
  p.advance(200);
  p.play();
  assert.equal(p.oneShot, false);
  assert.equal(p.active, true);
  assert.equal(p.holding, false, 'continuing a step does not re-enter the hold');
  p.advance(1000);
  assert.equal(p.cursor, 1);
  assert.equal(p.active, true);
});

test('the bar counts 0..k and stays in synch with the step shown', () => {
  // one-step pad write: 0 / 1 during the initial hold, 1 / 1 when the action starts
  const pad = new Player(compileScript('tempo(200)\npad = notepad()\nappend(pad, "x")'));
  assert.equal(pad.total, 1);
  assert.equal(pad.position, 0);
  assert.equal(pad.atEnd, false);
  pad.play();
  assert.equal(pad.position, 0, 'the initial hold shows position 0');
  pad.advance(100);
  assert.equal(pad.position, 0);
  pad.advance(HOLD - 100);
  assert.equal(pad.holding, false);
  assert.equal(pad.cursor, 0);
  assert.equal(pad.elapsed, 0);
  assert.equal(pad.position, 1, 'the write commits at the start of action 1');
  pad.advance(200);
  assert.equal(pad.cursor, 1);
  assert.equal(pad.position, 1);
  assert.equal(pad.atEnd, true);

  const p = make();
  assert.equal(p.total, 3);
  assert.equal(p.position, 0);
  p.play();
  assert.equal(p.position, 0);
  p.advance(HOLD);
  assert.equal(p.position, 1, 'action 1 in flight');
  assert.equal(p.elapsed, 0);
  p.advance(400);
  assert.equal(p.position, 1);
  p.advance(600); // step 0 ends at 1000 ms and step 1 starts
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, 0);
  assert.equal(p.position, 2, 'animating action advances when it starts');
  p.advance(1000);
  assert.equal(p.cursor, 2);
  assert.equal(p.elapsed, 0);
  assert.equal(p.position, 3, 'the non-animated write also advances when it starts');
  p.advance(1000);
  assert.equal(p.cursor, 3);
  assert.equal(p.position, 3);
  assert.equal(p.atEnd, true);
  // seek boundaries map onto positions 0..3
  p.seek(0);
  assert.equal(p.position, 0);
  p.seek(2);
  assert.equal(p.position, 2);
  p.seek(3);
  assert.equal(p.position, 3);
  assert.equal(p.atEnd, true);
});

test('a zero-step script has position 0 only and never plays', () => {
  const p = new Player(compileScript('pad = notepad()'));
  assert.equal(p.total, 0);
  assert.equal(p.position, 0);
  assert.equal(p.atEnd, false);
  p.play();
  assert.equal(p.active, false);
  p.step();
  assert.equal(p.active, false);
  assert.equal(p.advance(1000), false);
});

test('reset returns to the initial boundary at once', () => {
  const p = make();
  p.play();
  p.advance(HOLD + 500);
  assert.equal(p.holding, false);
  p.reset();
  assert.equal(p.cursor, 0);
  assert.equal(p.elapsed, null);
  assert.equal(p.active, false);
  assert.equal(p.holding, false);
  assert.equal(p.elapsed, null);
  assert.equal(p.nextScene, null);
  assert.equal(p.position, 0);
  assert.equal(p.atEnd, false);
  assert.equal(p.scene, p.prog.initial);
});

test('step pressed during a step skips its animation and begins the next step', () => {
  const p = make();
  p.step();
  p.advance(200);
  assert.equal(p.elapsed, 200);
  p.step();
  assert.equal(p.cursor, 1, 'step 0 landed at its end at once');
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  assert.equal(p.oneShot, true);
  assert.deepEqual(cards(p.scene, 'A'), ['5d']);
  assert.deepEqual(cards(p.scene, 'hand'), ['10h']);
  p.step();
  assert.equal(p.cursor, 2);
  assert.equal(p.elapsed, 0);
  assert.deepEqual(cards(p.scene, 'B'), ['10h']);
  p.step();
  assert.equal(p.cursor, 3);
  assert.equal(p.elapsed, null);
  assert.equal(p.active, false);
  assert.equal(p.atEnd, true);
  assert.deepEqual(p.scene.notepads[0].lines, ['x']);
});

test('step while paused mid-step skips the frozen step and begins the next', () => {
  const p = make();
  p.step();
  p.advance(400);
  p.pause();
  assert.equal(p.elapsed, 400);
  p.step();
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  p.advance(1100);
  assert.equal(p.cursor, 2);
  assert.equal(p.active, false);
  assert.equal(p.elapsed, null);
});

test('step during continuous play skips the step in flight and stops after the next', () => {
  const p = make();
  p.play();
  p.advance(HOLD + 300);
  p.step();
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, 0);
  assert.equal(p.oneShot, true);
  assert.equal(p.active, true);
  p.advance(1100);
  assert.equal(p.cursor, 2);
  assert.equal(p.active, false);
});

test('advance landing exactly on a step boundary finishes that step and starts the next', () => {
  const p = make();
  p.play();
  p.advance(HOLD + 1000); // default tempo is 1000 ms
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  assert.notEqual(p.nextScene, null, 'the next step is prepared at once');
  p.advance(999);
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, 999);
  p.advance(1);
  assert.equal(p.cursor, 2);
  assert.equal(p.elapsed, 0);
});

test('zero-length steps complete without hanging after the hold', () => {
  const src = ['tempo(0)', 'A = deck([10h, 5d])', 'B = deck([])', 'move(A, B, 1)', 'move(A, B, 1)'].join('\n');
  const p = new Player(compileScript(src));
  assert.equal(p.total, 2);
  assert.equal(p.prog.steps[0].tempoMs, 0);
  assert.equal(p.prog.steps[0].animMs, 0);
  p.play();
  p.advance(0);
  assert.equal(p.holding, true, 'the fixed hold still runs first');
  assert.equal(p.active, true);
  p.advance(HOLD);
  assert.equal(p.cursor, 2);
  assert.equal(p.active, false);
  assert.equal(p.elapsed, null);
  assert.deepEqual(cards(p.scene, 'B'), ['5d', '10h']);
});

test('reset while paused, then play, starts again with the hold', () => {
  const p = make();
  p.play();
  p.advance(HOLD + 400);
  p.pause();
  p.reset();
  assert.equal(p.elapsed, null);
  assert.equal(p.active, false);
  p.play();
  assert.equal(p.cursor, 0);
  assert.equal(p.holding, true);
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  p.advance(HOLD);
  assert.equal(p.holding, false);
  assert.equal(p.cursor, 0);
  assert.equal(p.elapsed, 0);
  assert.equal(p.position, 1);
  assert.deepEqual(cards(p.scene, 'A'), ['10h', '5d'], 'the action did not start until the hold ended');
  assert.deepEqual(cards(p.scene, 'hand'), []);
  p.advance(1000);
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  assert.deepEqual(cards(p.scene, 'A'), ['5d']);
  assert.deepEqual(cards(p.scene, 'hand'), ['10h']);
});

test('seek jumps to any step boundary scene, clamps the number and stops playback', () => {
  const p = make();
  assert.equal(p.total, 3);
  p.seek(2);
  assert.equal(p.cursor, 2);
  assert.equal(p.active, false);
  assert.equal(p.elapsed, null);
  assert.equal(p.nextScene, null);
  assert.deepEqual(cards(p.scene, 'B'), ['10h']);
  let expect = p.prog.initial;
  for (const st of p.prog.steps.slice(0, 2)) expect = applyOp(expect, st.op);
  assert.deepEqual(p.scene, expect, 'the sought scene equals replaying from the start');

  p.seek(0);
  assert.equal(p.scene, p.prog.initial);
  assert.deepEqual(cards(p.scene, 'A'), ['10h', '5d']);
  p.seek(3);
  assert.deepEqual(cards(p.scene, 'B'), ['10h']);
  assert.deepEqual(p.scene.notepads[0].lines, ['x']);

  p.seek(99);
  assert.equal(p.cursor, 3);
  p.seek(-5);
  assert.equal(p.cursor, 0);
  p.seek(1.9);
  assert.equal(p.cursor, 1);

  // stops continuous playback and drops the step in flight
  p.seek(0);
  p.play();
  p.advance(HOLD + 300);
  assert.equal(p.active, true);
  p.seek(2);
  assert.equal(p.active, false);
  assert.equal(p.elapsed, null);
  assert.equal(p.nextScene, null);

  // stepping continues from where the seek left it
  p.seek(1);
  p.step();
  p.advance(1000);
  assert.equal(p.cursor, 2);
  assert.deepEqual(cards(p.scene, 'B'), ['10h']);

  // at the end, play restarts from the initial scene with the hold
  p.seek(3);
  assert.equal(p.atEnd, true);
  p.play();
  assert.equal(p.cursor, 0);
  assert.equal(p.holding, true);
  assert.equal(p.scene, p.prog.initial);

  // a script with no steps can be sought too
  const empty = new Player(compileScript(''));
  empty.seek(5);
  assert.equal(empty.cursor, 0);
});

test('loop wraps through the initial hold each cycle and carries leftover time', () => {
  const p = make();
  p.loop = true;
  p.play();
  // hold 1000 + three 1000 ms steps = 4000 ms per cycle; 4500 lands 500 ms
  // into the next cycle's initial hold
  assert.equal(p.advance(HOLD + 3500), true);
  assert.equal(p.active, true);
  assert.equal(p.oneShot, false);
  assert.equal(p.cursor, 0);
  assert.equal(p.holding, true);
  assert.equal(p.elapsed, 500);
  assert.deepEqual(cards(p.scene, 'A'), ['10h', '5d'], 'scene is back at the initial state');
  assert.deepEqual(cards(p.scene, 'B'), []);
  assert.equal(p.position, 0);
  // the leftover 500 ms finishes the hold and starts step 0 with 0 elapsed
  p.advance(500);
  assert.equal(p.holding, false);
  assert.equal(p.cursor, 0);
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  assert.deepEqual(p.nextScene?.stacks.find((s) => s.name === 'hand')?.cards.map((c) => c.lit), ['10h']);
  // one full action step ends and starts step 1
  p.advance(1000);
  assert.equal(p.cursor, 1);
  assert.equal(p.elapsed, 0);
  assert.equal(p.active, true);
  // remaining steps (2000) + next hold (1000) brings the cycle to step 0 again
  p.advance(3000);
  assert.equal(p.active, true);
  assert.equal(p.cursor, 0);
  assert.equal(p.holding, false);
  assert.equal(p.elapsed, 0);
});

test('loop applies only to continuous playback; without loop playback stops at the end', () => {
  const stepped = make();
  stepped.loop = true;
  stepped.step();
  stepped.advance(1000);
  assert.equal(stepped.active, false, 'a Step one-shot ends at the end of its step');
  assert.equal(stepped.cursor, 1);
  assert.equal(stepped.elapsed, null);

  const off = make();
  off.loop = true;
  off.play();
  off.loop = false;
  off.advance(HOLD + 3500);
  assert.equal(off.active, false);
  assert.equal(off.cursor, 3);
  assert.equal(off.elapsed, null);

  // toggling loop on during playback makes it wrap at the next end
  const on = make();
  on.play();
  on.advance(HOLD + 2500);
  assert.equal(on.cursor, 2);
  on.loop = true;
  on.advance(500);
  assert.equal(on.active, true);
  assert.equal(on.cursor, 0);
  assert.equal(on.holding, true);
  assert.equal(on.elapsed, 0);

  // a zero-step script never spins
  const empty = new Player(compileScript(''));
  empty.loop = true;
  empty.play();
  assert.equal(empty.active, false);
  assert.equal(empty.advance(100), false);
});

test('stepHasAnimation is true only for an animating op with a non-zero animMs', () => {
  const p = compileScript('tempo(200)\nanim(0)\nA = deck([10h])\nB = deck([])\nmove(A, B, 1)').steps[0];
  assert.equal(stepHasAnimation(p), false);
  const q = compileScript('tempo(200)\nanim(1)\nA = deck([10h])\nB = deck([])\nmove(A, B, 1)').steps[0];
  assert.equal(stepHasAnimation(q), true);
});