import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STACK_STEP_X, STACK_STEP_Y, inMotion, notepadKey, packetAnchors, stackKey, stackLayout, stackOffset, stackTopOffset } from '../src/render.ts';
import type { Step } from '../src/interp.ts';
import type { StackState } from '../src/interp.ts';

const STEP_X = 0.75;
const STEP_Y = 0.5;

test('a card is offset by its height above the bottom card, one step per axis; the bottom card sits at the anchor', () => {
  assert.equal(STACK_STEP_X, STEP_X);
  assert.equal(STACK_STEP_Y, STEP_Y);
  assert.deepEqual(stackOffset(0, 1), { dx: 0, dy: 0 });
  assert.deepEqual(stackOffset(1, 1), { dx: -STEP_X, dy: -STEP_Y });
  assert.deepEqual(stackOffset(53, 1), { dx: -53 * STEP_X, dy: -53 * STEP_Y });
  assert.deepEqual(stackOffset(2, 0.5), { dx: -STEP_X, dy: -STEP_Y });
  assert.deepEqual(stackTopOffset(0, 1), { dx: 0, dy: 0 });
  assert.deepEqual(stackTopOffset(1, 1), { dx: 0, dy: 0 });
  assert.deepEqual(stackTopOffset(4, 1), { dx: -3 * STEP_X, dy: -3 * STEP_Y });
  assert.deepEqual(stackTopOffset(10, 1), { dx: -9 * STEP_X, dy: -9 * STEP_Y });
  assert.deepEqual(stackTopOffset(54, 1), { dx: -53 * STEP_X, dy: -53 * STEP_Y });
});

test('a stack draws its top ten cards at their heights and folds the rest into a slab one step per card', () => {
  const ten = stackLayout(10, 1);
  assert.equal(ten.slabCards, 0);
  assert.equal(ten.slabDx, 0);
  assert.equal(ten.slabDy, 0);
  assert.deepEqual(ten.drawn.map((l) => l.index), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.deepEqual(ten.drawn.map((l) => [l.dx, l.dy]), Array.from({ length: 10 }, (_, i) => [0 - i * STEP_X, 0 - i * STEP_Y]));

  const deep = stackLayout(54, 1);
  assert.equal(deep.slabCards, 44);
  assert.equal(deep.slabDx, 44 * STEP_X);
  assert.equal(deep.slabDy, 44 * STEP_Y);
  assert.deepEqual(deep.drawn.map((l) => l.index), [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
  assert.deepEqual(
    deep.drawn.map((l) => [l.dx, l.dy]),
    Array.from({ length: 10 }, (_, i) => [0 - (44 + i) * STEP_X, 0 - (44 + i) * STEP_Y]),
  );
  // the slab fills the space from the bottom card to the lowest drawn card, per axis
  assert.equal(deep.slabDx, -deep.drawn[0].dx);
  assert.equal(deep.slabDy, -deep.drawn[0].dy);
});

test('an eleventh card folds into the slab and moves nothing', () => {
  const ten = stackLayout(10, 1);
  const eleven = stackLayout(11, 1);
  assert.equal(eleven.slabCards, ten.slabCards + 1);
  assert.equal(eleven.slabDx - ten.slabDx, STEP_X);
  assert.equal(eleven.slabDy - ten.slabDy, STEP_Y);
  // the cards that stay drawn keep their offsets: the lowest drawn card of `ten` is
  // now the bottom of the slab, the other nine sit where they were
  const tenOffsets = new Set(ten.drawn.map((l) => `${l.dx},${l.dy}`));
  const kept = eleven.drawn.filter((l) => tenOffsets.has(`${l.dx},${l.dy}`));
  assert.deepEqual(
    kept.map((l) => [l.dx, l.dy]),
    Array.from({ length: 9 }, (_, i) => [0 - (i + 1) * STEP_X, 0 - (i + 1) * STEP_Y]),
  );
  // a deep stack grows the same way: one more slab card, one more step to the top
  const deep = stackLayout(60, 1);
  const deeper = stackLayout(61, 1);
  assert.equal(deeper.slabCards, deep.slabCards + 1);
  assert.equal(deeper.slabDx - deep.slabDx, STEP_X);
  assert.equal(deeper.slabDy - deep.slabDy, STEP_Y);
  const top60 = stackTopOffset(60, 1);
  const top61 = stackTopOffset(61, 1);
  assert.equal(top61.dx - top60.dx, -STEP_X);
  assert.equal(top61.dy - top60.dy, -STEP_Y);
});

function fakeStack(count: number, x: number, y: number, scale = 1): StackState {
  const cards = Array.from({ length: count }, (_, uid) => ({
    uid, lit: '10h', faceUp: false, back: 'classic-03', tilt: 0,
  }));
  return { id: 0, name: 'A', cards, at: { x, y }, scale, order: 0 };
}

test('a moving packet leaves from the source top card and lands on the destination top card', () => {
  // source has 5 cards, destination has 3 after the move; one card moves
  const from = fakeStack(5, 100, 200);
  const to = fakeStack(3, 400, 300);
  const moved = 1;
  const a = packetAnchors(from, to, moved);
  // the packet hangs from its top card: anchor + packet top offset = top card position, per axis
  assert.equal(a.x0 + stackTopOffset(moved, from.scale).dx, from.at.x + stackTopOffset(from.cards.length, from.scale).dx);
  assert.equal(a.y0 + stackTopOffset(moved, from.scale).dy, from.at.y + stackTopOffset(from.cards.length, from.scale).dy);
  assert.equal(a.x1 + stackTopOffset(moved, to.scale).dx, to.at.x + stackTopOffset(to.cards.length, to.scale).dx);
  assert.equal(a.y1 + stackTopOffset(moved, to.scale).dy, to.at.y + stackTopOffset(to.cards.length, to.scale).dy);
  // concrete numbers: 5 cards -> top at -4 steps; 3 cards -> top at -2 steps
  assert.equal(a.x0, 100 - 4 * STEP_X);
  assert.equal(a.y0, 200 - 4 * STEP_Y);
  assert.equal(a.x1, 400 - 2 * STEP_X);
  assert.equal(a.y1, 300 - 2 * STEP_Y);
});
test('a stack sprite is keyed by what it shows, not by which state object it is', () => {
  const a = fakeStack(3, 100, 200);
  const b = fakeStack(3, 100, 200);
  b.id = 7;
  b.name = 'B';
  assert.equal(stackKey(a), stackKey(b)); // different objects and names, same picture
  // drawn cards: a face, a back, a tilt change the picture
  const lit = fakeStack(3, 100, 200);
  lit.cards[2] = { ...lit.cards[2], faceUp: true };
  assert.notEqual(stackKey(lit), stackKey(a));
  const tilted = fakeStack(3, 100, 200);
  tilted.cards[2] = { ...tilted.cards[2], tilt: 5 };
  assert.notEqual(stackKey(tilted), stackKey(a));
  const otherBack = fakeStack(3, 100, 200);
  otherBack.cards[2] = { ...otherBack.cards[2], back: 'classic-01' };
  assert.notEqual(stackKey(otherBack), stackKey(a));
  // place and size
  assert.notEqual(stackKey(fakeStack(3, 101, 200)), stackKey(a));
  assert.notEqual(stackKey(fakeStack(3, 100, 200, 2)), stackKey(a));
  // hidden cards below the top ten make the slab thicker only through the count
  const deep = fakeStack(12, 0, 0);
  const deepHiddenChanged = fakeStack(12, 0, 0);
  deepHiddenChanged.cards[11] = { ...deepHiddenChanged.cards[11], faceUp: true, tilt: 9 };
  assert.equal(stackKey(deep), stackKey(deepHiddenChanged));
  assert.notEqual(stackKey(fakeStack(11, 0, 0)), stackKey(deep));
  // the top ten cards are drawn (indices 0..9), so changing any of them changes the picture
  for (const i of [0, 5, 9]) {
    const deepTopChanged = fakeStack(12, 50, 60);
    deepTopChanged.cards[i] = { ...deepTopChanged.cards[i], faceUp: true, tilt: 3 };
    assert.notEqual(stackKey(fakeStack(12, 50, 60)), stackKey(deepTopChanged), `drawn card ${i} is in the key`);
  }
});

test('a notepad sprite is keyed by its place, size and lines; its id and name do not matter', () => {
  const base = { id: 1, name: 'pad', at: { x: 900, y: 80 }, scale: 1, width: 360, height: 480, lines: ['count = 1'], order: 0 };
  assert.equal(notepadKey(base), notepadKey({ ...base, id: 2, name: 'other' }));
  assert.notEqual(notepadKey({ ...base, lines: ['count = 2'] }), notepadKey(base));
  assert.notEqual(notepadKey({ ...base, lines: ['count = 1', ''] }), notepadKey(base), 'a blank line still draws a row');
  assert.notEqual(notepadKey({ ...base, at: { x: 899, y: 80 } }), notepadKey(base));
  assert.notEqual(notepadKey({ ...base, scale: 2 }), notepadKey(base));
  assert.notEqual(notepadKey({ ...base, width: 520, height: 260 }), notepadKey(base), 'paper size changes the picture');
});
test('inMotion is true only inside a move or flip animation', () => {
  const step = (op: Step['op'], animMs: number): Step => ({ op, tempoMs: 1000, animMs });
  const move = step({ kind: 'move', uids: [1], from: 1, to: 2, landTilts: [0] }, 200);
  assert.equal(inMotion(move, null), false);
  assert.equal(inMotion(move, 0), true);
  assert.equal(inMotion(move, 199), true);
  assert.equal(inMotion(move, 200), false);
  assert.equal(inMotion(move, 500), false);
  assert.equal(inMotion(step({ kind: 'flip', stack: 1 }, 300), 100), true);
  assert.equal(inMotion(step({ kind: 'flip', stack: 1 }, 0), 0), false);
  assert.equal(inMotion(step({ kind: 'wait' }, 0), 0), false);
  assert.equal(inMotion(step({ kind: 'padLine', pad: 1, text: 'x' }, 200), 50), false);
  assert.equal(inMotion(step({ kind: 'padSet', pad: 1, index: 0, text: 'x' }, 200), 50), false);
  assert.equal(inMotion(step({ kind: 'padAdd', pad: 1, index: 0, text: 'x' }, 200), 50), false);
});