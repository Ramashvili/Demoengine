import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, compileScript, DEFAULT_BACK, MIN_TILT_DEG, MAX_TILT_DEG, MAX_LIST_ITEMS, usedArt, type Compiled, type FrameState, type StackState } from '../src/interp.ts';
import { ScriptError } from '../src/script.ts';

const LESSON = `# count to ten of hearts
tempo(500)
anim(0.5)

A = deck(standard(52), at(240, 430))
B = deck([], at(520, 430), back("classic-07"))
hand = deck([], at(360, 200))
pad = notepad(at(900, 80))
values = []

i = 0
while top(A) != 10h:
    move(A, hand, 1)
    flip(hand)
    move(hand, B)
    i += 1

append(pad, "count = " + i)
append(values, i)
`;

const BACKS = new Set(['classic-01', 'classic-03', 'classic-07', 'chimera-07']);

/** Replay the ops to get every frame: frames[k] is the scene before step k. */
function framesOf(p: Compiled): FrameState[] {
  const out: FrameState[] = [p.initial];
  for (const s of p.steps) out.push(applyOp(out[out.length - 1], s.op));
  return out;
}

function byName(frame: FrameState, name: string): StackState {
  const s = frame.stacks.find((x) => x.name === name);
  if (!s) throw new Error(`no stack named ${name}`);
  return s;
}

test('the 10h lesson compiles: counts 35 cards, writes the count on the pad; a list append is not a step', () => {
  const p = compileScript(LESSON, { backs: BACKS });
  // 35 iterations x 3 steps + the pad write; append(values, i) only stores
  assert.equal(p.steps.length, 35 * 3 + 1);
  const f = framesOf(p);

  const f0 = f[0];
  assert.deepEqual(f0.stacks.map((s) => s.name), ['A', 'B', 'hand']);
  assert.equal(byName(f0, 'A').cards.length, 52);
  assert.equal(byName(f0, 'A').cards[0].lit, 'Ad');
  assert.equal(byName(f0, 'A').cards[0].faceUp, false);
  assert.deepEqual(byName(f0, 'A').at, { x: 240, y: 430 });
  assert.equal(byName(f0, 'A').cards[0].back, 'classic-01');
  assert.equal(byName(f0, 'B').cards.length, 0);
  assert.equal(byName(f0, 'hand').cards.length, 0);
  assert.deepEqual(byName(f0, 'hand').at, { x: 360, y: 200 });
  assert.deepEqual(f0.notepads[0].at, { x: 900, y: 80 });
  assert.deepEqual(f0.notepads[0].lines, []);

  // after first move: one facedown card in the hand stack
  const f1 = f[1];
  assert.equal(byName(f1, 'A').cards.length, 51);
  assert.equal(byName(f1, 'hand').cards.length, 1);
  assert.equal(byName(f1, 'hand').cards[0].lit, 'Ad');
  assert.equal(byName(f1, 'hand').cards[0].faceUp, false);
  const op0 = p.steps[0].op;
  assert.equal(op0.kind, 'move');
  if (op0.kind === 'move') {
    assert.equal(op0.from, byName(f0, 'A').id);
    assert.equal(op0.to, byName(f0, 'hand').id);
  }

  // after flip: the held card is face up
  const f2 = f[2];
  assert.equal(byName(f2, 'hand').cards[0].faceUp, true);
  assert.equal(p.steps[1].op.kind, 'flip');

  // after move to B: B holds the card face up, hand empty
  const f3 = f[3];
  assert.equal(byName(f3, 'hand').cards.length, 0);
  assert.equal(byName(f3, 'B').cards.length, 1);
  assert.equal(byName(f3, 'B').cards[0].lit, 'Ad');
  assert.equal(byName(f3, 'B').cards[0].faceUp, true);

  // the loop stops with 10h on top of A
  const last = f[f.length - 1];
  assert.equal(byName(last, 'A').cards.length, 17);
  assert.equal(byName(last, 'A').cards[0].lit, '10h');
  assert.equal(byName(last, 'B').cards.length, 35);
  assert.deepEqual(last.notepads[0].lines, ['count = 35']);
  // per-step timing carried from the settings
  assert.equal(p.steps[0].tempoMs, 500);
  assert.equal(p.steps[0].animMs, 250);
});

test('54 faceup is the flipped image of 54 facedown: reversed order, all face up', () => {
  const p = compileScript('A = deck(standard(54, face(UP)))\n', { backs: BACKS });
  const cards = p.initial.stacks[0].cards;
  assert.equal(cards.length, 54);
  assert.equal(cards[0].lit, 'JOKER-C');
  assert.equal(cards[1].lit, 'JOKER-B');
  assert.equal(cards[2].lit, 'Ks');
  assert.equal(cards[53].lit, 'Ad');
  assert.ok(cards.every((c) => c.faceUp));
});

test('move keeps packet order; flip reverses and toggles every card', () => {
  const p = compileScript([
    'A = deck([10h, 5d, 3c])',
    'B = deck([])',
    'hand = deck([])',
    'move(A, hand, 2)',
    'flip(hand)',
    'move(hand, B)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  const f1 = f[1];
  assert.deepEqual(byName(f1, 'A').cards.map((c) => c.lit), ['3c']);
  assert.deepEqual(byName(f1, 'hand').cards.map((c) => c.lit), ['10h', '5d']);
  assert.deepEqual(byName(f1, 'hand').cards.map((c) => c.faceUp), [false, false]);
  const f2 = f[2];
  assert.deepEqual(byName(f2, 'hand').cards.map((c) => c.lit), ['5d', '10h']);
  assert.deepEqual(byName(f2, 'hand').cards.map((c) => c.faceUp), [true, true]);
  const f3 = f[3];
  assert.deepEqual(byName(f3, 'B').cards.map((c) => c.lit), ['5d', '10h']);
  assert.equal(byName(f3, 'B').cards[0].faceUp, true);
});

test('move with all takes the whole stack; empty moves and flips are errors; top of an empty stack is nil', () => {
  const p = compileScript('A = deck([10h, 5d])\nB = deck([])\nmove(A, B, all)\n', { backs: BACKS });
  const f = framesOf(p);
  assert.equal(byName(f[1], 'A').cards.length, 0);
  assert.equal(byName(f[1], 'B').cards.length, 2);
  for (const src of [
    'A = deck([])\nB = deck([])\nmove(A, B, 1)\n',
    'A = deck([])\nB = deck([])\nmove(A, B)\n',
    'A = deck([10h])\nB = deck([])\nmove(A, B, 2)\n',
    'A = deck([])\nflip(A)\n',
    'A = deck([])\nB = deck([])\nmove(A, A)\n',
  ]) {
    assert.throws(() => compileScript(src, { backs: BACKS }), ScriptError, src);
  }
  const q = compileScript('pad = notepad()\nA = deck([])\nB = deck([10h])\nappend(pad, top(A))\nappend(pad, top(B))\n', { backs: BACKS });
  const fq = framesOf(q);
  assert.deepEqual(fq[fq.length - 1].notepads[0].lines, ['nil', '10h']);
});

test('nil: reading nothing gives nil; it compares equal only to nil and is refused elsewhere', () => {
  const p = compileScript([
    'pad = notepad()',
    'A = deck([])',
    'values = []',
    'append(pad, top(A) == nil)',
    'append(pad, nil == nil)',
    'append(pad, nil != nil)',
    'append(pad, values[0] == nil)',
    'append(pad, top(A) != 10h)',
    'append(pad, nil == 1)',
    'append(pad, 1 == nil)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines,
    ['True', 'True', 'False', 'True', 'True', 'False', 'False']);
  for (const [src, re] of [
    ['pad = notepad()\nappend(pad, len(nil))\n', /line 2.*got nil/],
    ['pad = notepad()\nappend(pad, nil + 1)\n', /line 2.*nil/],
    ['pad = notepad()\nappend(pad, nil < 1)\n', /line 2.*nil/],
    ['pad = notepad()\nif nil:\n    append(pad, "x")\n', /line 2.*True\/False condition, got nil/],
    ['A = deck([])\nB = deck([])\nmove(nil, B)\n', /line 3.*expected a stack, got nil/],
    ['pad = notepad()\nappend(pad, 3 == nil)\nappend(pad, 3 < nil)\n', /line 3.*nil/],
  ] as [string, RegExp][]) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => {
      assert.ok(e instanceof ScriptError, String(e));
      assert.match(e.message, re);
      return true;
    }, src);
  }
});

test('per-card facing in brackets: down(...) and up(...) take several cards', () => {
  const p = compileScript('X = deck([up(10h), down(5d, 6h), up(2s)])\n', { backs: BACKS });
  const c = p.initial.stacks[0].cards;
  assert.deepEqual(c.map((x) => x.lit), ['10h', '5d', '6h', '2s']);
  assert.deepEqual(c.map((x) => x.faceUp), [true, false, false, true]);
  // unmarked cards default to facedown
  const q = compileScript('X = deck([10h, up(2s)])\n', { backs: BACKS });
  assert.deepEqual(q.initial.stacks[0].cards.map((x) => x.faceUp), [false, true]);
});

test('expressions: arithmetic, precedence, string concat, comparisons, counts', () => {
  const p = compileScript([
    'pad = notepad()',
    'A = deck([10h, 5d])',
    'n = 2 + 3 - 1',
    's = "x" + n',
    'append(pad, s)',
    'append(pad, n < 10)',
    'append(pad, len(A))',
    'append(pad, n)',
    'append(pad, 2 + 3 * 4)',
    'append(pad, 10 / 4)',
    'append(pad, 8 - 2 * 3)',
    'append(pad, (1 + 2) * 3)',
    'append(pad, -6 / 2)',
    'append(pad, 7 / 2 * 2)',
    'append(pad, 7 % 3)',
    'append(pad, 7.5 % 2)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  const notes = f[f.length - 1].notepads[0].lines;
  assert.deepEqual(notes, ['x4', 'True', '2', '4', '14', '2.5', '2', '9', '-3', '7', '1', '1.5']);
});

test('modulo follows Python: sign of the divisor, floats and zero signs', () => {
  const p = compileScript([
    'pad = notepad()',
    'append(pad, 7 % 3)',
    'append(pad, -7 % 3)',
    'append(pad, 7 % -3)',
    'append(pad, -7 % -3)',
    'append(pad, 7.5 % 2)',
    'append(pad, -7.5 % 2)',
    'append(pad, 7.5 % -2)',
    'append(pad, -7.5 % -2)',
    'append(pad, (-7 - (-7 % 3)) / 3)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, ['1', '2', '-2', '-1', '1.5', '0.5', '-0.5', '-1.5', '-3']);
  const errs: [string, RegExp][] = [
    ['pad = notepad()\nappend(pad, 1 % 0)\n', /line 2: modulo by zero/],
    ['pad = notepad()\nappend(pad, 1 % -0)\n', /line 2: modulo by zero/],
    ['pad = notepad()\nappend(pad, 0 ** -1)\n', /line 2: zero cannot be raised to a negative power/],
    ['pad = notepad()\nappend(pad, (-0) ** -2)\n', /line 2: zero cannot be raised to a negative power/],
  ];
  for (const [src, re] of errs) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});

test('** raises numbers to powers with Python precedence and right associativity', () => {
  const p = compileScript([
    'pad = notepad()',
    'append(pad, 2 ** 3)',
    'append(pad, 2 ** 3 ** 2)',
    'append(pad, (2 ** 3) ** 2)',
    'append(pad, -2 ** 2)',
    'append(pad, (-2) ** 2)',
    'append(pad, 2 ** -2)',
    'append(pad, 9 ** (1 / 2))',
    'append(pad, 0 ** 0)',
    'append(pad, 2 * 3 ** 2)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, ['8', '512', '64', '-4', '4', '0.25', '3', '1', '18']);
  const errs: [string, RegExp][] = [
    ['pad = notepad()\nappend(pad, 2 ** "x")\n', /line 2: '\*\*' needs two numbers, got a number and a string/],
    ['pad = notepad()\nappend(pad, (-1) ** 0.5)\n', /line 2: '\*\*' result is not a finite number/],
    ['pad = notepad()\nappend(pad, 10 ** 1000)\n', /line 2: '\*\*' result is not a finite number/],
  ];
  for (const [src, re] of errs) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});

test('suit, rank and matches query cards; rank compares as numbers and jokers share rank 14', () => {
  const p = compileScript([
    'pad = notepad()',
    'append(pad, suit(10h))',
    'append(pad, suit(JOKER-B))',
    'append(pad, rank(10h))',
    'append(pad, rank(JOKER-C))',
    'append(pad, rank(Ad) < rank(10d))',
    'append(pad, rank(Jh) > 10)',
    'append(pad, rank(Jh) <= 10)',
    'append(pad, rank(Ks) == 13)',
    'append(pad, rank(JOKER-B) == rank(JOKER-C))',
    'append(pad, matches(10h, "*h"))',
    'append(pad, matches(10h, "1?h"))',
    'append(pad, matches(10h, "?h"))',
    'append(pad, matches(10h, "10*"))',
    'append(pad, matches(JOKER-B, "JOKER-?"))',
    'append(pad, matches(10h, "*"))',
    'append(pad, matches(10h, "2*"))',
    'append(pad, matches(10h, "10h"))',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, [
    'h', 'nil', '10', '14', 'True', 'True', 'False', 'True', 'True',
    'True', 'True', 'False', 'True', 'True', 'True', 'False', 'True',
  ]);
  for (const [src, re] of [
    ['pad = notepad()\nappend(pad, suit(1))\n', /line 2: suit\(\) needs a card, got a number/],
    ['pad = notepad()\nappend(pad, rank(nil))\n', /line 2: rank\(\) needs a card, got nil/],
    ['suit()\n', /line 1: suit\(\) takes one card/],
    ['rank(10h, 5d)\n', /line 1: rank\(\) takes one card/],
    ['pad = notepad()\nappend(pad, matches(1, "*h"))\n', /line 2: matches\(\): expected a card, got a number/],
    ['pad = notepad()\nappend(pad, matches(10h, 1))\n', /line 2: matches\(\): the pattern must be a string, got a number/],
    ['matches(10h)\n', /line 1: matches\(\) takes a card and a string pattern/],
  ] as [string, RegExp][]) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});

test('a named value can feed the settings: TEMPO = 300, tempo(TEMPO), anim(FRACTION)', () => {
  const p = compileScript([
    'TEMPO = 300',
    'FRACTION = 1 / 2',
    'tempo(TEMPO)',
    'anim(FRACTION)',
    'A = deck([10h])',
    'B = deck([])',
    'move(A, B)',
  ].join('\n'), { backs: BACKS });
  assert.equal(p.steps[0].tempoMs, 300);
  assert.equal(p.steps[0].animMs, 150);
  assert.throws(() => compileScript('pad = notepad()\nappend(pad, 1 / 0)\n', { backs: BACKS }), /line 2.*division by zero/);
  assert.throws(() => compileScript('pad = notepad()\nappend(pad, 1 * "a")\n', { backs: BACKS }), /line 2.*needs two numbers/);
  assert.throws(() => compileScript('pad = notepad()\nappend(pad, 1 % 0)\n', { backs: BACKS }), /line 2.*modulo by zero/);
});

test('expressions are accepted wherever a value is expected', () => {
  const p = compileScript([
    'N = 52',
    'S = 0.8',
    'X = 180',
    'Y = 300',
    'T = 240',
    'BACK = "classic-03"',
    'F = UP',
    'values = []',
    'tempo(T)',
    'anim(1 / 2)',
    'A = deck(standard(N, face(F)), at(X + 60, Y + 130), scale(S), back(BACK))',
    'B = deck([], at(X * 2, Y + 130), scale(S))',
    'pad = notepad(at(X * 4 + 100, Y - 220), scale(S))',
    'append(values, len(A) - 50)',
    'append(pad, values[0 + 0] * 10)',
    'move(A, B, 4 / 2)',
    'wait(T / 4)',
    'i = 0',
    'while i < len(B) - 1:',
    '    i += 1',
    'append(pad, "loops " + i)',
  ].join('\n'), { backs: BACKS });
  const a = p.initial.stacks[0];
  assert.deepEqual(a.at, { x: 240, y: 430 });
  assert.equal(a.scale, 0.8);
  assert.equal(a.cards[0].back, 'classic-03');
  assert.equal(a.cards[0].faceUp, true);
  assert.deepEqual(p.initial.notepads[0].at, { x: 820, y: 80 });
  assert.equal(p.initial.notepads[0].scale, 0.8);
  assert.equal(p.steps[0].tempoMs, 240);
  assert.equal(p.steps[0].animMs, 120);
  const f = framesOf(p);
  const last = f[f.length - 1];
  assert.deepEqual(last.notepads[0].lines, ['20', 'loops 1']);
  assert.equal(byName(last, 'B').cards.length, 2);
});

test('pad writes are steps; list appends are storage only; wait has its own duration', () => {
  const p = compileScript('pad = notepad(at(900, 80))\nvalues = []\nwait(750)\nappend(pad, "hi")\nappend(values, 3)\nappend(values, 4)\n', { backs: BACKS });
  assert.deepEqual(p.steps.map((s) => s.op.kind), ['wait', 'padLine']);
  assert.equal(p.steps[0].tempoMs, 750);
  assert.equal(p.steps[0].animMs, 0);
  assert.deepEqual(p.steps[1].op, { kind: 'padLine', pad: p.initial.notepads[0].id, text: 'hi' });
  const f = framesOf(p);
  const last = f[f.length - 1];
  assert.deepEqual(last.notepads[0].lines, ['hi']);
});

test('timing defaults, anim as a share of tempo, and instant steps at anim(0)', () => {
  const plain = compileScript('A = deck([10h])\nB = deck([])\nmove(A, B)\n', { backs: BACKS });
  assert.equal(plain.steps[0].tempoMs, 1000);
  assert.equal(plain.steps[0].animMs, 800, 'default anim share 0.8 of the 1000 ms step');
  const instant = compileScript('A = deck([10h])\nB = deck([])\nanim(0)\nmove(A, B)\n', { backs: BACKS });
  assert.equal(instant.steps[0].animMs, 0);
  const quarter = compileScript('A = deck([10h])\nB = deck([])\ntempo(400)\nanim(0.25)\nmove(A, B)\n', { backs: BACKS });
  assert.equal(quarter.steps[0].tempoMs, 400);
  assert.equal(quarter.steps[0].animMs, 100);
  const full = compileScript('A = deck([10h])\nB = deck([])\ntempo(200)\nanim(1)\nmove(A, B)\n', { backs: BACKS });
  assert.equal(full.steps[0].animMs, 200, 'anim(1) spends the whole step moving');
  // the share follows tempo set later too
  const late = compileScript('A = deck([10h])\nB = deck([])\nanim(0.5)\ntempo(400)\nmove(A, B)\n', { backs: BACKS });
  assert.equal(late.steps[0].tempoMs, 400);
  assert.equal(late.steps[0].animMs, 200);
  const tight = compileScript('A = deck([10h])\nB = deck([])\nanim(0)\ntempo(50)\nmove(A, B)\n', { backs: BACKS });
  assert.equal(tight.steps[0].animMs, 0);
  assert.equal(tight.steps[0].tempoMs, 50);
});

test('flight time is rounded to whole milliseconds and can never pass the tempo', () => {
  const first = (src: string) =>
    compileScript(`A = deck([10h])\nB = deck([])\n${src}\nmove(A, B)\n`, { backs: BACKS }).steps[0];
  // default share 0.8 of 101 ms = 80.8 -> 81
  let st = first('tempo(101)');
  assert.equal(st.tempoMs, 101);
  assert.equal(st.animMs, 81);
  assert.ok(Number.isInteger(st.animMs), 'whole milliseconds');
  // 333 * 0.25 = 83.25 -> 83; 333 * 0.5 = 166.5 -> 167
  st = first('tempo(333)\nanim(0.25)');
  assert.equal(st.animMs, 83);
  st = first('tempo(333)\nanim(0.5)');
  assert.equal(st.animMs, 167);
  // the ends stay in range: anim(1) equals the tempo, a 1 ms step stays 1
  st = first('tempo(1)\nanim(1)');
  assert.equal(st.animMs, 1);
  st = first('tempo(1000)\nanim(0.8)');
  assert.equal(st.animMs, 800);
});

test('tempo and anim can change mid-script and apply to all subsequent steps', () => {
  const p = compileScript([
    'pad = notepad()',
    'A = deck([10h, 5d, 3c])',
    'B = deck([])',
    'tempo(1000)',
    'anim(0.5)',
    'move(A, B, 1)',
    'tempo(200)',
    'anim(0.25)',
    'move(A, B, 1)',
    'anim(1)',
    'flip(B)',
    'tempo(60)',
    'append(pad, "x")',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(p.steps.map((s) => [s.tempoMs, s.animMs]), [[1000, 500], [200, 50], [200, 200], [60, 60]]);
  // inside a loop the change sticks for the following iterations
  const q = compileScript([
    'A = deck([10h, 5d, 3c])',
    'B = deck([])',
    'i = 0',
    'tempo(900)',
    'anim(0.5)',
    'while i < 2:',
    '    move(A, B, 1)',
    '    tempo(300)',
    '    anim(0.25)',
    '    i += 1',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(q.steps.filter((s) => s.op.kind === 'move').map((s) => [s.tempoMs, s.animMs]), [[900, 450], [300, 75]]);
});

test('lists can be read: len, index, negative index; past the end gives nil', () => {
  const p = compileScript([
    'pad = notepad()',
    'values = []',
    'append(values, 3)',
    'append(values, 4)',
    'append(pad, len(values))',
    'append(pad, values[0] + values[-1])',
    'append(pad, values[2] == nil)',
    'append(pad, values[-3] == nil)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, ['2', '7', 'True', 'True']);
});

test('random tilt is a continuous angle in -10..20', () => {
  const orig = Math.random;
  try {
    Math.random = () => 0;
    let p = compileScript('A = deck([10h])\nB = deck([])\nmove(A, B)\n', { backs: BACKS });
    assert.equal(p.steps[0].op.kind === 'move' ? p.steps[0].op.landTilts[0] : NaN, -10);
    Math.random = () => 0.999999;
    p = compileScript('A = deck([10h])\nB = deck([])\nmove(A, B)\n', { backs: BACKS });
    assert.ok(Math.abs((p.steps[0].op.kind === 'move' ? p.steps[0].op.landTilts[0] : NaN) - (-10 + 30 * 0.999999)) < 1e-9);
    assert.equal(MIN_TILT_DEG, -10);
    assert.equal(MAX_TILT_DEG, 20);
  } finally {
    Math.random = orig;
  }
});

test('every moved card gets a fresh landing tilt; cards already on B keep theirs', () => {
  const p = compileScript([
    'A = deck([10h, 5d, 3c, 2s])',
    'B = deck([])',
    'tilt(20)',
    'move(A, B, 2)',
    'tilt(-5)',
    'move(A, B, 2)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  const b1 = byName(f[1], 'B').cards;
  assert.deepEqual(b1.map((c) => [c.lit, c.tilt]), [['10h', 20], ['5d', 20]]);
  const op = p.steps[0].op;
  if (op.kind !== 'move') throw new Error('shape');
  assert.deepEqual(op.landTilts, [20, 20]);
  const b2 = byName(f[2], 'B').cards;
  assert.deepEqual(b2.map((c) => [c.lit, c.tilt]), [['3c', -5], ['2s', -5], ['10h', 20], ['5d', 20]]);
  // a range draws one angle per moved card, in order
  const orig = Math.random;
  try {
    const seq = [0, 0.999999];
    Math.random = () => seq.shift() ?? 0;
    const r = compileScript('A = deck([10h, 5d, 3c])\nB = deck([])\ntilt(-10, 20)\nmove(A, B, 2)\n', { backs: BACKS });
    const rTilts = byName(framesOf(r).at(-1)!, 'B').cards.map((c) => [c.lit, c.tilt]);
    assert.equal(rTilts[0][0], '10h');
    assert.equal(rTilts[0][1], -10);
    assert.equal(rTilts[1][0], '5d');
    assert.ok(Math.abs((rTilts[1][1] as number) - (-10 + 30 * 0.999999)) < 1e-9);
    assert.deepEqual(seq, [], 'two moved cards, two random draws');
  } finally {
    Math.random = orig;
  }
});

test('flip carries tilts on cards; cards already on a stack keep theirs through later moves', () => {
  const p = compileScript([
    'A = deck([10h, 5d, 3c, 2s])',
    'hand = deck([])',
    'B = deck([])',
    'tilt(15)',
    'move(A, hand, 3)',
    'flip(hand)',
    'tilt(-7)',
    'move(hand, B, all)',
    'move(A, B, 1)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  const inHand = byName(f[1], 'hand').cards;
  assert.deepEqual(inHand.map((c) => [c.lit, c.tilt]), [['10h', 15], ['5d', 15], ['3c', 15]]);
  const flipped = byName(f[2], 'hand').cards;
  assert.deepEqual(flipped.map((c) => [c.lit, c.tilt]), [['3c', -15], ['5d', -15], ['10h', -15]], 'flip mirrors tilts while reversing the stack');
  const onB = byName(f[3], 'B').cards;
  assert.deepEqual(onB.map((c) => [c.lit, c.tilt]), [['3c', -7], ['5d', -7], ['10h', -7]], 'every moved card takes the new angle');
  const after = byName(f[4], 'B').cards;
  assert.deepEqual(after.map((c) => [c.lit, c.tilt]), [['2s', -7], ['3c', -7], ['5d', -7], ['10h', -7]]);
  // cards already on B are untouched by a later move onto it
  const q = compileScript('A = deck([10h, 5d, 3c])\nB = deck([])\ntilt(25)\nmove(A, B, 2)\ntilt(10)\nmove(A, B, 1)\n', { backs: BACKS });
  assert.deepEqual(byName(framesOf(q).at(-1)!, 'B').cards.map((c) => [c.lit, c.tilt]), [['3c', 10], ['10h', 25], ['5d', 25]]);
});

test('lists are plain values: created or appended at any point, no steps, never drawn', () => {
  const p = compileScript('A = deck([10h, 5d])\nB = deck([])\nmove(A, B, 1)\nvalues = []\nappend(values, 5)\nappend(values, 6)\n', { backs: BACKS });
  assert.equal(p.steps.length, 1);
  assert.deepEqual(p.initial.notepads, []);
});

test('a list index write grows the list with nils; negative indexes count from the end', () => {
  const p = compileScript([
    'pad = notepad()',
    'values = [1, 2]',
    'values[0] = 7',
    'values[3] = 9',
    'values[-1] += 1',
    'values[1] += 5',
    'append(pad, len(values))',
    'append(pad, values[0])',
    'append(pad, values[1])',
    'append(pad, values[2] == nil)',
    'append(pad, values[3])',
  ].join('\n'), { backs: BACKS });
  assert.equal(p.steps.length, 5);
  assert.deepEqual(framesOf(p).at(-1)!.notepads[0].lines, ['4', '7', '7', 'True', '10']);
  assert.throws(() => compileScript('values = []\nvalues[-1] = 1\n', { backs: BACKS }), /line 2.*index -1 is out of range for a list of 0/);
});

test('redeclaring a list variable just rebinds it', () => {
  const p = compileScript('pad = notepad()\nvalues = []\nvalues = [1]\nappend(values, 2)\nappend(pad, len(values))\n', { backs: BACKS });
  assert.deepEqual(framesOf(p).at(-1)!.notepads[0].lines, ['2']);
});

test('runtime errors: line number and what was wrong', () => {
  const cases: [string, RegExp][] = [
    ['pad = notepad()\nwhile 1:\n    append(pad, "x")\n', /line 2.*True\/False/],
    ['fip(1)\n', /line 1.*fip/],
    ['pad = notepad()\nappend(pad, unknownvar)\n', /line 2.*unknownvar/],
    ['x = 1 + 10h\n', /line 1/],
    ['x = "a" - 1\n', /line 1/],
    ['x = 1 == "a"\n', /line 1.*compare/],
    ['append(1, 2)\n', /line 1.*list/],
    ['values = []\nappend(values, 1)\nappend(5, 1)\n', /line 3.*list/],
    ['A = deck(53)\n', /line 1.*standard\(53\)/],
    ['A = standard(53)\n', /line 1.*expected 52 or 54/],
    ['A = standard("52")\n', /line 1.*expected 52 or 54, got a string/],
    ['A = deck([10h], back("nosuchback"))\n', /line 1.*nosuchback/],
    ['A = deck([10h], face(UP))\n', /line 1.*unknown option 'face'/],
    ['A = deck([], bogus=1)\n', /line 1.*options are calls/],
    ['A = deck([], bogus(1))\n', /line 1.*unknown function 'bogus'/],
    ['A = deck([], at(1, 2, 3))\n', /line 1.*two numbers/],
    ['A = deck([], at(1, 2), at(3, 4))\n', /line 1.*given twice/],
    ['A = deck([], scale(0))\n', /line 1.*greater than 0/],
    ['A = deck([], back(3))\n', /line 1.*one string/],
    ['A = standard(54, face(3))\n', /line 1.*UP or DOWN/],
    ['A = deck([])\nat(1, 2)\n', /line 2.*is an option/],
    ['x = len(3)\n', /line 1.*len\(\) needs a stack, a list, a string or a notepad, got a number/],
    ['pad = notepad()\nappend(pad, [1] == [1])\n', /line 2.*cannot compare a list/],
    ['move(deck([]), deck([]))\n', /line 1.*the stack is empty/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => {
      assert.ok(e instanceof ScriptError, String(e));
      assert.match(e.message, re);
      return true;
    }, src);
  }
});

test('while and until are duals; a runaway loop is stopped', () => {
  const p = compileScript([
    'A = deck([10h, 5d, 3c])',
    'hand = deck([])',
    'i = 0',
    'until top(A) == 3c:',
    '    move(A, hand, 1)',
    '    i += 1',
  ].join('\n'), { backs: BACKS });
  assert.equal(p.steps.length, 2);

  const w = compileScript([
    'i = 0',
    'while i < 3:',
    '    i += 1',
  ].join('\n'), { backs: BACKS });
  assert.equal(w.steps.length, 0);

  // a condition that is already true skips the body
  const skipped = compileScript('pad = notepad()\nuntil True:\n    append(pad, "x")\n', { backs: BACKS });
  assert.equal(skipped.steps.length, 0);
  // a loop that never ends is stopped with an error
  assert.throws(
    () => compileScript('i = 0\nwhile i == 0:\n    i += 0\n', { backs: BACKS }),
    /too long/,
  );
});

test('default back applies when a deck names none, and backs are checked when known', () => {
  const p = compileScript('A = deck([10h])\n', { backs: BACKS });
  assert.equal(p.initial.stacks[0].cards[0].back, DEFAULT_BACK);
  const q = compileScript('A = deck([10h], back("whatever"))\n');
  assert.equal(q.initial.stacks[0].cards[0].back, 'whatever');
});

test('a card keeps its own back through the hand stack and onto another stack', () => {
  const p = compileScript('A = deck([10h], back("chimera-07"))\nB = deck([])\nhand = deck([])\nmove(A, hand, 1)\nmove(hand, B)\n', { backs: BACKS });
  const f = framesOf(p);
  assert.equal(byName(f[0], 'A').cards[0].back, 'chimera-07');
  assert.equal(byName(f[1], 'hand').cards[0].back, 'chimera-07');
  assert.equal(byName(f[2], 'B').cards[0].back, 'chimera-07');
});

test('a script producing more steps than allowed fails', () => {
  const src = 'pad = notepad()\ni = 0\nwhile i < 5:\n    append(pad, "x")\n    i += 1\n';
  assert.throws(() => compileScript(src, { backs: BACKS, maxSteps: 4 }), /line 4.*more than 4 steps/);
  const p = compileScript(src, { backs: BACKS, maxSteps: 5 });
  assert.equal(p.steps.length, 5);
});

test('True/False, if/else, and/or/not', () => {
  const p = compileScript([
    'pad = notepad()',
    'append(pad, True)',
    'append(pad, False)',
    'append(pad, True == False)',
    'append(pad, True != False)',
    'if 1 < 2 and not False:',
    '    append(pad, "yes")',
    'else:',
    '    append(pad, "no")',
    'if False or 2 >= 3:',
    '    append(pad, "bad")',
    'else:',
    '    append(pad, "good")',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, ['True', 'False', 'False', 'True', 'yes', 'good']);
});

test('assignment forms: =, +=, -=; reading an unknown name says so', () => {
  const p = compileScript('pad = notepad()\ni = 5\ni += 3\ni -= 1\ns = "a"\ns += "b"\nappend(pad, i)\nappend(pad, s)\n', { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, ['7', 'ab']);
  assert.throws(() => compileScript('i += 1\n', { backs: BACKS }), /unknown name 'i'/);
});

test('default stack positions step rightward in declaration order', () => {
  const p = compileScript('A = deck(standard(52))\nB = deck([])\n', { backs: BACKS });
  assert.deepEqual(p.initial.stacks[0].at, { x: 240, y: 430 });
  assert.deepEqual(p.initial.stacks[1].at, { x: 480, y: 430 });
});

test('applyOp is pure and shares untouched stacks', () => {
  const p = compileScript([
    'pad = notepad()',
    'A = deck([10h, 5d])',
    'B = deck([])',
    'hand = deck([])',
    'move(A, hand, 1)',
    'flip(hand)',
    'move(hand, B)',
    'append(pad, "x")',
  ].join('\n'), { backs: BACKS });
  const frozen = JSON.stringify(p.initial);
  let s = p.initial;
  for (const st of p.steps) {
    const before = JSON.stringify(s);
    const next = applyOp(s, st.op);
    assert.equal(JSON.stringify(s), before, 'applyOp mutated its input');
    if (st.op.kind === 'move' && st.op.from === byName(s, 'A').id) {
      assert.equal(byName(next, 'B'), byName(s, 'B'), 'untouched stack is shared');
    }
    if (st.op.kind === 'padLine') assert.equal(next.stacks, s.stacks, 'a pad write leaves the stacks shared');
    s = next;
  }
  assert.equal(JSON.stringify(p.initial), frozen);
});

test('compiled output is the initial scene plus small ops, not per-step snapshots', () => {
  const p = compileScript('pad = notepad()\ni = 0\nwhile i < 2000:\n    append(pad, "x")\n    i += 1\n', { backs: BACKS });
  assert.equal(p.steps.length, 2000);
  assert.deepEqual(Object.keys(p).sort(), ['initial', 'stage', 'steps']);
  assert.ok(JSON.stringify(p).length < 250_000, `${JSON.stringify(p).length} bytes for 2000 steps`);
});
test('canvas(width, height) sets the logical stage size before the first action', () => {
  const dflt = compileScript('A = deck([10h])\n', { backs: BACKS });
  assert.deepEqual(dflt.stage, { width: 1280, height: 720 });
  const p = compileScript('canvas(900, 900)\nA = deck([10h], at(450, 450))\nB = deck([])\nmove(A, B)\n', { backs: BACKS });
  assert.deepEqual(p.stage, { width: 900, height: 900 });
  const square = compileScript('canvas(64, 4096)\nA = deck([10h])\n', { backs: BACKS });
  assert.deepEqual(square.stage, { width: 64, height: 4096 });
  const cases: [string, RegExp][] = [
    ['A = deck([10h])\nB = deck([])\nmove(A, B)\ncanvas(900, 900)\n', /line 4: canvas\(\) is a setting and must come before the first action/],
    ['canvas(900, 900)\ncanvas(800, 600)\n', /line 2: canvas\(\) may only be called once/],
    ['canvas(900)\n', /line 1: canvas\(\) takes a width and a height, like canvas\(1280, 720\)/],
    ['canvas(900, 900, 900)\n', /line 1: canvas\(\) takes a width and a height/],
    ['canvas(900.5, 900)\n', /line 1: canvas\(\) needs whole numbers for width and height, got 900\.5/],
    ['canvas("wide", 900)\n', /line 1: canvas\(\) needs whole numbers for width and height, got a string/],
    ['canvas(63, 720)\n', /line 1: canvas\(\) needs width and height from 64 to 4096, got 63 by 720/],
    ['canvas(1280, 4097)\n', /line 1: canvas\(\) needs width and height from 64 to 4096, got 1280 by 4097/],
    ['canvas(900, 900, at(1, 2))\n', /line 1: canvas\(\) takes no options, got at/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});

test('text joins only with numbers, True/False, cards and strings', () => {
  const p = compileScript('pad = notepad()\nappend(pad, "x" + 1)\nappend(pad, "x" + True)\nappend(pad, "x" + 10h)\nappend(pad, "n=" + 2 + "!")\n', { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, ['x1', 'xTrue', 'x10h', 'n=2!']);
  for (const src of [
    'pad = notepad()\nappend(pad, nil + "x")\n',
    'pad = notepad()\nappend(pad, "x" + nil)\n',
    'pad = notepad()\nvalues = []\nappend(pad, values + "x")\n',
    'pad = notepad()\nA = deck([10h])\nappend(pad, A + "x")\n',
    'v = nil\nv += "y"\n',
  ]) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && /cannot join/.test(e.message), src);
  }
  const long = `a = "${'x'.repeat(3000)}"\nb = a + a\n`;
  assert.throws(() => compileScript(long, { backs: BACKS }), /text is too long/);
});

test('lists hold a bounded number of values', () => {
  assert.equal(MAX_LIST_ITEMS, 2000);
  const src = `values = []\ni = 0\nwhile i < ${MAX_LIST_ITEMS + 1}:\n    append(values, i)\n    i += 1\n`;
  assert.throws(() => compileScript(src, { backs: BACKS }), /line 4.*holds at most 2000/);
  const ok = `values = []\ni = 0\nwhile i < ${MAX_LIST_ITEMS}:\n    append(values, i)\n    i += 1\n`;
  compileScript(ok, { backs: BACKS });
  // an index write may grow a list up to the limit, not past it
  assert.throws(
    () => compileScript(`values = []\nvalues[${MAX_LIST_ITEMS}] = 1\n`, { backs: BACKS }),
    /line 2.*a list holds at most 2000 values/,
  );
  const full = compileScript(`pad = notepad()\nvalues = []\nvalues[${MAX_LIST_ITEMS - 1}] = 1\nappend(pad, len(values))\n`, { backs: BACKS });
  assert.deepEqual(framesOf(full).at(-1)!.notepads[0].lines, ['2000']);
});

test('scale and at need finite numbers', () => {
  const overflow = 'x = 1\ni = 0\nwhile i < 400:\n    x = x * 10\n    i += 1\n';
  assert.throws(() => compileScript(`${overflow}A = deck([10h], scale(x))\n`, { backs: BACKS }), /line 6.*deck\(\): scale needs one finite number greater than 0/);
  assert.throws(() => compileScript(`${overflow}A = deck([10h], at(x, 0))\n`, { backs: BACKS }), /line 6.*deck\(\): at needs two finite numbers/);
  assert.throws(() => compileScript('A = deck([10h], at(1, "x"))\n', { backs: BACKS }), /line 1.*deck\(\): at needs two numbers, got a number and a string/);
});

test('len of a string, and the guards on tempo, anim and wait', () => {
  const p = compileScript('pad = notepad()\nappend(pad, len("abc"))\n', { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f[f.length - 1].notepads[0].lines, ['3']);
  for (const [src, re] of [
    ['tempo(-1)\n', /line 1.*tempo\(\) needs a non-negative number of milliseconds, got -1/],
    ['tempo("x")\n', /line 1.*non-negative number of milliseconds, got a string/],
    ['tempo()\n', /line 1.*takes one number of milliseconds/],
    ['anim(-0.1)\n', /line 1.*anim\(\) needs a number from 0 to 1, got -0\.1/],
    ['anim(1.5)\n', /line 1.*anim\(\) needs a number from 0 to 1, got 1\.5/],
    ['anim("x")\n', /line 1.*anim\(\) needs a number from 0 to 1, got a string/],
    ['anim(nil)\n', /line 1.*anim\(\) needs a number from 0 to 1, got nil/],
    ['anim()\n', /line 1.*anim\(\) takes one number from 0 to 1/],
    ['anim(0.5, 1)\n', /line 1.*anim\(\) takes one number from 0 to 1/],
    ['wait(-1)\n', /line 1.*wait\(\) needs a non-negative number of milliseconds, got -1/],
    ['wait(-0.5)\n', /line 1.*wait\(\) needs a non-negative number of milliseconds, got -0\.5/],
    ['wait(1, 2)\n', /line 1.*takes one number of milliseconds/],
  ] as [string, RegExp][]) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
  // fractional milliseconds are accepted; animMs is still rounded to a whole millisecond
  const frac = compileScript('A = deck([10h])\nB = deck([])\ntempo(1.5)\nwait(1.5)\nmove(A, B)\n', { backs: BACKS });
  assert.equal(frac.steps[0].tempoMs, 1.5);
  assert.equal(frac.steps[0].animMs, 0);
  assert.equal(frac.steps[1].tempoMs, 1.5);
  assert.equal(frac.steps[1].animMs, 1); // Math.round(1.5 * 0.8) = 1
  const third = compileScript('A = deck([10h])\nB = deck([])\ntempo(1000 / 3)\nmove(A, B)\n', { backs: BACKS });
  assert.ok(Math.abs(third.steps[0].tempoMs - 1000 / 3) < 1e-12);
  assert.equal(third.steps[0].animMs, 267);
});

test('append checks its target; notepad is a setting with at and scale, default at (0, 0)', () => {
  assert.throws(() => compileScript('append(1, 2)\n', { backs: BACKS }), /line 1.*append\(\): expected a list or a notepad, got a number/);
  assert.throws(() => compileScript('pad = notepad()\nappend(pad, nil)\nappend(pad, [1])\n', { backs: BACKS }), /line 3.*append\(\) cannot show a list/);
  const late = compileScript('A = deck([10h])\nwait(10)\npad = notepad(at(1, 2))\n', { backs: BACKS });
  assert.deepEqual(late.steps.map((s) => s.op.kind), ['wait', 'createPad']);
  assert.deepEqual(late.initial.notepads, []);
  assert.throws(() => compileScript('pad = notepad(at(1, 2), back("classic-03"))\n', { backs: BACKS }), /line 1.*notepad\(\): unknown option 'back'/);
  assert.throws(() => compileScript('notepad(1)\n', { backs: BACKS }), /line 1.*notepad\(\) takes no positional values/);
  const p = compileScript('pad = notepad()\n');
  assert.equal(p.initial.notepads.length, 1);
  assert.deepEqual(p.initial.notepads[0].at, { x: 0, y: 0 });
  assert.equal(p.initial.notepads[0].scale, 1);
  assert.equal(p.initial.notepads[0].name, 'pad');
});

test('usedArt finds the faces shown face-up and the backs shown face-down', () => {
  const downOnly = compileScript('A = deck(standard(52))\n', { backs: BACKS });
  assert.deepEqual(usedArt(downOnly), { faces: [], backs: [DEFAULT_BACK] });
  const flipped = compileScript('A = deck([10h, 5d])\nflip(A)\n', { backs: BACKS });
  const art = usedArt(flipped);
  assert.deepEqual(new Set(art.faces), new Set(['10h', '5d']));
  // the initial frame still shows them face-down, so the back is needed too
  assert.deepEqual(art.backs, [DEFAULT_BACK]);
  const up = compileScript('A = deck([up(10h)])\n', { backs: BACKS });
  assert.deepEqual(usedArt(up), { faces: ['10h'], backs: [] });
});
test('UP and DOWN are facing values, not strings, and calls reject options they do not take', () => {
  assert.throws(() => compileScript('standard(54, face("up"))\n', { backs: BACKS }), /line 1.*UP or DOWN/);
  assert.throws(() => compileScript('pad = notepad()\nappend(pad, UP)\n', { backs: BACKS }), /line 2.*cannot show UP\/DOWN/);
  const p = compileScript('F = UP\nA = deck(standard(54, face(F)))\n', { backs: BACKS });
  assert.equal(p.initial.stacks[0].cards.every((c) => c.faceUp), true);
  assert.throws(() => compileScript('pad = notepad()\nappend(pad, at(1, 2))\n', { backs: BACKS }), /line 2.*append\(\) takes no options, got at/);
  assert.throws(() => compileScript('A = deck([10h])\nmove(A, A, at(1, 2))\n', { backs: BACKS }), /line 2.*move\(\) takes no options, got at/);
});

test('back names look like names even with no back list to check against', () => {
  assert.throws(() => compileScript('A = deck([10h], back("../../x"))\n'), /line 1.*lowercase letters, digits and dashes/);
  const p = compileScript('A = deck([10h], back("classic-03"))\n');
  assert.equal(p.initial.stacks[0].cards[0].back, 'classic-03');
});
test('tilt(deg) fixes the landing angle and tilt(lo, hi) picks a number in the range', () => {
  const os = Math.random;
  try {
    Math.random = () => 0;
    let p = compileScript('A = deck([10h, 5d])\nB = deck([])\ntilt(20)\nmove(A, B, 1)\nmove(A, B, 1)\n', { backs: BACKS });
    assert.deepEqual(p.steps.map((s) => (s.op.kind === 'move' ? s.op.landTilts[0] : NaN)), [20, 20]);
    Math.random = () => 0.999999;
    p = compileScript('A = deck([10h, 5d])\nB = deck([])\ntilt(20)\nmove(A, B, 1)\n', { backs: BACKS });
    const op = p.steps[0].op;
    assert.equal(op.kind === 'move' ? op.landTilts[0] : NaN, 20, 'a fixed tilt never consults random');

    Math.random = () => 0;
    p = compileScript('A = deck([10h, 5d, 3c])\nB = deck([])\ntilt(-3, 3)\nmove(A, B, 1)\n', { backs: BACKS });
    assert.equal(p.steps[0].op.kind === 'move' ? p.steps[0].op.landTilts[0] : NaN, -3);
    Math.random = () => 0.999999;
    p = compileScript('A = deck([10h, 5d, 3c])\nB = deck([])\ntilt(-3, 3)\nmove(A, B, 1)\n', { backs: BACKS });
    assert.ok(Math.abs((p.steps[0].op.kind === 'move' ? p.steps[0].op.landTilts[0] : NaN) - (-3 + 6 * 0.999999)) < 1e-9);

    // fractional fixed angles and fractional ranges are accepted
    p = compileScript('A = deck([10h])\nB = deck([])\ntilt(1.5)\nmove(A, B, 1)\n', { backs: BACKS });
    assert.equal(p.steps[0].op.kind === 'move' ? p.steps[0].op.landTilts[0] : NaN, 1.5);
    Math.random = () => 0.25;
    p = compileScript('A = deck([10h])\nB = deck([])\ntilt(-0.5, 0.5)\nmove(A, B, 1)\n', { backs: BACKS });
    assert.equal(p.steps[0].op.kind === 'move' ? p.steps[0].op.landTilts[0] : NaN, -0.25);

    // tilt(0) really is upright, and tilt(5, 5) is a fixed 5
    p = compileScript('A = deck([10h, 5d])\nB = deck([])\ntilt(0)\nmove(A, B, 1)\ntilt(5, 5)\nmove(A, B, 1)\n', { backs: BACKS });
    assert.deepEqual(p.steps.map((s) => (s.op.kind === 'move' ? s.op.landTilts[0] : NaN)), [0, 5]);
  } finally {
    Math.random = os;
  }
});

test('tilt may change mid-script and inside a loop', () => {
  const f = framesOf(compileScript([
    'A = deck([10h, 5d, 3c])',
    'B = deck([])',
    'move(A, B, 1)', // default range
    'tilt(0)',
    'move(A, B, 1)', // fixed 0
    'tilt(-2, 2)',
    'move(A, B, 1)', // range -2..2
  ].join('\n'), { backs: BACKS }));
  const b = byName(f[3], 'B').cards;
  assert.ok(b[2].tilt >= MIN_TILT_DEG && b[2].tilt <= MAX_TILT_DEG);
  assert.equal(b[1].tilt, 0, 'tilt(0) between moves');
  assert.ok(b[0].tilt >= -2 && b[0].tilt < 2);

  const p = compileScript([
    'A = deck([10h, 5d, 3c])',
    'B = deck([])',
    'i = 0',
    'while i < 3:',
    '    tilt(i)',
    '    move(A, B, 1)',
    '    i += 1',
  ].join('\n'), { backs: BACKS });
  const g = framesOf(p);
  assert.deepEqual(byName(g[3], 'B').cards.map((c) => c.tilt), [2, 1, 0], 'each loop turn compiled its own fixed tilt');
});

test('a tilt range walks the circle from the first angle to the second, wrapping', () => {
  const os = Math.random;
  const land = (src: string, r: number): number => {
    Math.random = () => r;
    const p = compileScript(src, { backs: BACKS });
    const op = p.steps[0].op;
    return op.kind === 'move' ? op.landTilts[0] : NaN;
  };
  const script = (decl: string) => `A = deck([10h])\nB = deck([])\n${decl}\nmove(A, B, 1)\n`;
  try {
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    // 45 -> -175 wraps to 185: the 140-degree arc 45..185 (185 excluded, continuous)
    assert.equal(land(script('tilt(45, -175)'), 0), 45);
    assert.ok(near(land(script('tilt(45, -175)'), 0.999999), 45 + 140 * 0.999999));
    assert.ok(near(land(script('tilt(45, 185)'), 0.999999), 45 + 140 * 0.999999));
    // not swapped: 20 -> -10 walks the long way to 350 (330 degrees)
    assert.equal(land(script('tilt(20, -10)'), 0), 20);
    assert.ok(near(land(script('tilt(20, -10)'), 0.999999), 20 + 330 * 0.999999));
    // equal ends fix the angle; a full turn covers the whole circle
    assert.equal(land(script('tilt(45, 45)'), 0.5), 45);
    assert.equal(land(script('tilt(0, 360)'), 0), 0);
    assert.ok(near(land(script('tilt(0, 360)'), 0.999999), 360 * 0.999999));
    // beyond a full turn still means one turn round the circle
    assert.ok(near(land(script('tilt(0, 720)'), 0.999999), 360 * 0.999999));
  } finally {
    Math.random = os;
  }
});

test('tilt needs finite angles', () => {
  const frac = compileScript('A = deck([10h])\nB = deck([])\ntilt(1.5)\nmove(A, B, 1)\n', { backs: BACKS });
  assert.equal(frac.steps[0].op.kind === 'move' ? frac.steps[0].op.landTilts[0] : NaN, 1.5);
  for (const [src, re] of [
    ['tilt("x")\n', /line 1.*finite numbers of degrees, got a string/],
    ['tilt(nil)\n', /line 1.*finite numbers of degrees, got nil/],
    ['tilt()\n', /line 1.*takes one angle for a fixed tilt/],
    ['tilt(1, 2, 3)\n', /line 1.*takes one angle for a fixed tilt/],
    ['tilt(1, at(2, 3))\n', /line 1.*takes no options, got at/],
  ] as [string, RegExp][]) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});
test('notepads are declared with notepad(...): default at (0, 0), scale 1, and none is drawn unless declared', () => {
  const none = compileScript('A = deck([10h])\n', { backs: BACKS });
  assert.deepEqual(none.initial.notepads, []);
  const p = compileScript('pad = notepad()\nother = notepad(at(10, 20), scale(0.5))\n', { backs: BACKS });
  assert.equal(p.initial.notepads.length, 2);
  const [pad, other] = p.initial.notepads;
  assert.equal(pad.name, 'pad');
  assert.deepEqual(pad.at, { x: 0, y: 0 });
  assert.equal(pad.scale, 1);
  assert.equal(other.name, 'other');
  assert.deepEqual(other.at, { x: 10, y: 20 });
  assert.equal(other.scale, 0.5);
  assert.notEqual(pad.id, other.id);
  // every creation needs an assignment name
  assert.throws(() => compileScript('notepad(at(5, 5))\n', { backs: BACKS }), /line 1: notepad\(\) must be assigned to a name/);
  assert.throws(() => compileScript('deck([10h])\n', { backs: BACKS }), /line 1: deck\(\) must be assigned to a name/);
});

test('a notepad reads like a file: len, index, negative index; nil past either end', () => {
  const p = compileScript([
    'pad = notepad()',
    'append(pad, "one")',
    'append(pad, "two")',
    'first = pad[0]',
    'last = pad[-1]',
    'missing = pad[2] == nil',
    'past = pad[-3] == nil',
    'append(pad, len(pad))',
    'append(pad, first + "/" + last)',
    'append(pad, missing)',
    'append(pad, past)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f.at(-1)!.notepads[0].lines, ['one', 'two', '2', 'one/two', 'True', 'True']);
  assert.equal(p.steps.length, 6, 'the two initial appends plus the four later writes');
});

test('writing a notepad: set, append text, clear, and writing past the end grows with blank lines', () => {
  const p = compileScript([
    'pad = notepad()',
    'append(pad, "first")',
    'append(pad, "second")',
    'pad[0] += " line"',
    'pad[1] = "changed"',
    'pad[1] += "!"',
    'pad[4] = "late"',
    'pad[2] = ""',
    'append(pad, pad[4])',
    'pad[6] += "end"',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  assert.deepEqual(f.at(-1)!.notepads[0].lines, ['first line', 'changed!', '', '', 'late', 'late', 'end']);
  assert.deepEqual(
    p.steps.map((s) => s.op.kind),
    ['padLine', 'padLine', 'padAdd', 'padSet', 'padAdd', 'padSet', 'padSet', 'padLine', 'padAdd'],
  );
  assert.deepEqual(p.steps[5].op, { kind: 'padSet', pad: p.initial.notepads[0].id, index: 4, text: 'late' });
});

test('several notepads stay independent through ops and share their untouched neighbours', () => {
  const p = compileScript([
    'left = notepad(at(0, 0))',
    'right = notepad(at(400, 0), scale(0.5))',
    'append(left, "a")',
    'append(right, "b")',
    'left[0] += "!"',
    'append(right, "c")',
  ].join('\n'), { backs: BACKS });
  let s = p.initial;
  const frozen = JSON.stringify(s);
  for (const st of p.steps) {
    const before = JSON.stringify(s);
    const next = applyOp(s, st.op);
    assert.equal(JSON.stringify(s), before, 'applyOp mutated its input');
    assert.equal(next.stacks, s.stacks, 'pad writes leave the stacks shared');
    const opPad =
      st.op.kind === 'padLine' || st.op.kind === 'padSet' || st.op.kind === 'padAdd' ? st.op.pad : -1;
    if (opPad === s.notepads[0].id) assert.equal(next.notepads[1], s.notepads[1]);
    else assert.equal(next.notepads[0], s.notepads[0]);
    s = next;
  }
  assert.equal(JSON.stringify(p.initial), frozen);
  assert.deepEqual(s.notepads[0].lines, ['a!']);
  assert.deepEqual(s.notepads[1].lines, ['b', 'c']);
});

test('notepad and index errors name what was typed', () => {
  const cases: [string, RegExp][] = [
    ['pad = notepad()\npad[-1] = "x"\n', /line 2.*index -1 is out of range for a notepad of 0/],
    ['pad = notepad()\npad[-1] += "x"\n', /line 2.*index -1 is out of range for a notepad of 0/],
    ['pad = notepad()\npad[0] -= 1\n', /line 2.*'-=' needs a number, got a string/],
    ['pad = notepad()\npad[0.5] = "x"\n', /line 2.*an index must be a whole number, got 0\.5/],
    ['pad = notepad()\npad[0] = [1]\n', /line 2.*a notepad line cannot show a list/],
    ['pad = notepad()\nappend(pad, pad)\n', /line 2.*append\(\) cannot show a notepad/],
    ['append(pad, "x")\n', /line 1.*unknown name 'pad'/],
    ['pad = notepad()\nA = deck([])\nmove(pad, A)\n', /line 3.*move\(\): expected a stack, got a notepad/],
    ['x = 5\nx[0] = 1\n', /line 2.*cannot assign into a number/],
    ['x = "abc"\nx[0] = "b"\n', /line 2.*cannot assign into a string/],
    ['values = []\nvalues[-1] = 1\n', /line 2.*index -1 is out of range for a list of 0/],
    ['x = 5\npad = notepad()\nappend(pad, x[0])\n', /line 3.*cannot index a number; only lists, strings and notepads can be indexed/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => {
      assert.ok(e instanceof ScriptError, String(e));
      assert.match(e.message, re);
      return true;
    }, src);
  }
});

test('strings index and measure like lists, and cannot be written through an index', () => {
  const p = compileScript([
    'pad = notepad()',
    'text = "cards"',
    'append(pad, len(text))',
    'append(pad, text[0])',
    'append(pad, text[-1])',
    'append(pad, text[1] + text[2])',
    'append(pad, text[5] == nil)',
    'append(pad, text[-6] == nil)',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(framesOf(p).at(-1)!.notepads[0].lines, ['5', 'c', 's', 'ar', 'True', 'True']);
  assert.throws(() => compileScript('pad = notepad()\ntext = "ab"\nappend(pad, text[0.5])\n', { backs: BACKS }), /line 3.*an index must be a whole number, got 0\.5/);
});

test('a list index write grows the list with nils and accepts negative indexes', () => {
  const p = compileScript([
    'pad = notepad()',
    'values = [1, 2]',
    'values[0] = 7',
    'values[3] = 9',
    'values[3] += 1',
    'values[1] -= 1',
    'values[-1] = 10',
    'append(pad, len(values))',
    'append(pad, values[0])',
    'append(pad, values[1])',
    'append(pad, values[2] == nil)',
    'append(pad, values[3])',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(framesOf(p).at(-1)!.notepads[0].lines, ['4', '7', '1', 'True', '10']);
  assert.equal(p.steps.length, 5, 'only the pad writes are steps');
});
test('split cuts text into a list of strings; join puts a list back into one string', () => {
  const p = compileScript([
    'pad = notepad()',
    'words = split("one two three", " ")',
    'append(pad, len(words))',
    'append(pad, words[0] + "|" + words[1] + "|" + words[-1])',
    'append(pad, join(words, "-"))',
    'values = [3, True, 10h, "x"]',
    'append(pad, join(values, ", "))',
    'append(pad, join([], ",") + "!")',
    'append(pad, join([7], ","))',
    'empty = split("", ",")',
    'append(pad, len(empty) + ":" + empty[0] + ":")',
    'comma = split("a,,b", ",")',
    'append(pad, len(comma) + ":" + comma[1] + ":")',
    'nope = split("abc", "x")',
    'append(pad, len(nope) + ":" + nope[0])',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(framesOf(p).at(-1)!.notepads[0].lines, [
    '3',
    'one|two|three',
    'one-two-three',
    '3, True, 10h, x',
    '!',
    '7',
    '1::',
    '3::',
    '1:abc',
  ]);
  assert.equal(p.steps.length, 9, 'split and join are pure computations, not steps');
  const words = compileScript('w = split("a b", " ")\n', { backs: BACKS });
  assert.equal(words.steps.length, 0);
});

test('split and join errors name what was wrong', () => {
  const cases: [string, RegExp][] = [
    ['split(3, ",")\n', /line 1.*split\(\): expected a string, got a number/],
    ['split("a", 3)\n', /line 1.*split\(\): the separator must be a string, got a number/],
    ['split("a", "")\n', /line 1.*split\(\) needs a non-empty separator/],
    ['split("a")\n', /line 1.*split\(\) takes a string and a separator/],
    ['split("a", ",", at(1, 2))\n', /line 1.*split\(\) takes no options, got at/],
    ['join("a", ",")\n', /line 1.*join\(\): expected a list, got a string/],
    ['join([1, 2], 3)\n', /line 1.*join\(\): the separator must be a string, got a number/],
    ['join([nil], ",")\n', /line 1.*join\(\) cannot join nil/],
    ['values = []\njoin([values], ",")\n', /line 2.*join\(\) cannot join a list/],
    ['join([1])\n', /line 1.*join\(\) takes a list and a separator/],
    [`split("${','.repeat(2001)}", ",")\n`, /line 1.*split\(\) makes more than 2000 values/],
    [`join(["${'x'.repeat(3000)}", "${'y'.repeat(3000)}"], ",")\n`, /line 1.*text is too long/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => {
      assert.ok(e instanceof ScriptError, String(e));
      assert.match(e.message, re);
      return true;
    }, src);
  }
});
test('flipto moves the top cards and turns the packet over on the way', () => {
  const p = compileScript([
    'A = deck([up(10h), 5d, 3c])',
    'B = deck([])',
    'tilt(20)',
    'flipto(A, B, 2)',
  ].join('\n'), { backs: BACKS });
  assert.equal(p.steps[0].op.kind, 'flipto');
  const op = p.steps[0].op;
  if (op.kind !== 'flipto') throw new Error('op');
  assert.equal(op.uids.length, 2);
  const s = framesOf(p).at(-1)!;
  assert.deepEqual(s.stacks[0].cards.map((c) => c.lit), ['3c']);
  const b = s.stacks[1].cards;
  assert.deepEqual(b.map((c) => c.lit), ['5d', '10h'], 'the packet lands reversed');
  assert.deepEqual(b.map((c) => c.faceUp), [true, false], 'every card is turned over');
  assert.deepEqual(b.map((c) => c.tilt), [20, 20], 'every card in the turned packet takes the landing tilt');
});

test('flipto takes the landing tilt from the setting in effect for each step', () => {
  // mid-script tilt changes: each flipto uses the angle current at compile time
  const p = compileScript([
    'A = deck([up(10h), 5d, 3c, 2s])',
    'B = deck([])',
    'tilt(15)',
    'flipto(A, B, 2)',
    'tilt(-7)',
    'flipto(A, B, 1)',
  ].join('\n'), { backs: BACKS });
  const b = framesOf(p).at(-1)!.stacks[1].cards;
  assert.deepEqual(b.map((c) => [c.lit, c.tilt]), [['3c', -7], ['5d', 15], ['10h', 15]]);
  // the landed top takes the angle; cards already under it keep their own tilts
  const onto = compileScript([
    'A = deck([up(10h), 5d, 3c])',
    'B = deck([])',
    'tilt(20)',
    'move(A, B, 1)',
    'flipto(A, B, 2)',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(
    framesOf(onto).at(-1)!.stacks[1].cards.map((c) => [c.lit, c.tilt]),
    [['3c', 20], ['5d', 20], ['10h', 20]],
  );
  // a range draw is whole and walks the arc, using the same injected random as tilt
  const seeded = (val: number) => {
    const q = compileScript('A = deck([up(10h), 5d])\nB = deck([])\ntilt(-10, 20)\nflipto(A, B, 2)\n', { backs: BACKS, random: () => val });
    return framesOf(q).at(-1)!.stacks[1].cards[0].tilt;
  };
  assert.equal(seeded(0), -10);
  assert.equal(seeded(0.5), 5);
  assert.ok(Math.abs(seeded(0.999) - (-10 + 30 * 0.999)) < 1e-9);
});

test('flip then move matches flipto for a whole-stack transfer, including random tilt draws', () => {
  const cardProps = (cs: ReturnType<typeof framesOf>[number]['stacks'][number]['cards']) =>
    cs.map((c) => ({ lit: c.lit, faceUp: c.faceUp, back: c.back, tilt: c.tilt }));
  const decks = [
    'A = deck([up(10h), 5d, down(3c, JOKER-B)], back("classic-01"))',
    'B = deck([up(JOKER-C)], back("chimera-07"))',
  ];
  const pair = (opts: { random?: () => number } = {}) => {
    const a = framesOf(compileScript([...decks, 'tilt(20)', 'flip(A)', 'move(A, B)'].join('\n'), { backs: BACKS, ...opts })).at(-1)!;
    const b = framesOf(compileScript([...decks, 'tilt(20)', 'flipto(A, B)'].join('\n'), { backs: BACKS, ...opts })).at(-1)!;
    assert.deepEqual(a.stacks[0].cards, []);
    assert.deepEqual(b.stacks[0].cards, []);
    assert.deepEqual(cardProps(a.stacks[1].cards), cardProps(b.stacks[1].cards));
  };
  pair();
  // same deterministic random stream: each card gets the same landing tilt in both forms
  const seeded = () => {
    let s = 123456789;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  };
  const flipMove = compileScript([...decks, 'tilt(-10, 20)', 'flip(A)', 'move(A, B)'].join('\n'), { backs: BACKS, random: seeded() });
  const flipTo = compileScript([...decks, 'tilt(-10, 20)', 'flipto(A, B)'].join('\n'), { backs: BACKS, random: seeded() });
  assert.deepEqual(
    cardProps(framesOf(flipMove).at(-1)!.stacks[1].cards),
    cardProps(framesOf(flipTo).at(-1)!.stacks[1].cards),
  );
  // with an explicit count the two forms are not equivalent: flip turns the
  // whole stack first, so move selects from the other end (3c, 5d instead of
  // the original top two 10h, 5d)
  const partFlipMove = framesOf(compileScript(['A = deck([10h, 5d, 3c])', 'B = deck([])', 'tilt(0)', 'flip(A)', 'move(A, B, 2)'].join('\n'), { backs: BACKS })).at(-1)!;
  const partFlipTo = framesOf(compileScript(['A = deck([10h, 5d, 3c])', 'B = deck([])', 'tilt(0)', 'flipto(A, B, 2)'].join('\n'), { backs: BACKS })).at(-1)!;
  assert.deepEqual(partFlipMove.stacks[1].cards.map((c) => c.lit), ['3c', '5d']);
  assert.deepEqual(partFlipTo.stacks[1].cards.map((c) => c.lit), ['5d', '10h']);
});

test('flipto defaults to the whole stack and validates like move', () => {
  const whole = compileScript('A = deck([up(10h), 5d])\nB = deck([])\nflipto(A, B)\n', { backs: BACKS });
  const s = framesOf(whole).at(-1)!;
  assert.equal(s.stacks[0].cards.length, 0);
  assert.deepEqual(s.stacks[1].cards.map((c) => c.lit), ['5d', '10h']);
  assert.deepEqual(s.stacks[1].cards.map((c) => c.faceUp), [true, false]);
  assert.ok(s.stacks[1].cards.every((c) => c.tilt >= -10 && c.tilt < 20));
  // same values as move: count must be positive and available, options refused
  const cases: [string, RegExp][] = [
    ['A = deck([10h])\nflipto(A, A)\n', /line 2.*flipto\(\): source and destination are the same stack/],
    ['A = deck([])\nB = deck([10h])\nflipto(A, B)\n', /line 3.*flipto\(\): stack 'A' is empty/],
    ['A = deck([10h])\nB = deck([])\nflipto(A, B, 0)\n', /line 3.*flipto\(\): the count must be a positive whole number, got 0/],
    ['A = deck([10h])\nB = deck([])\nflipto(A, B, 2)\n', /line 3.*flipto\(\): stack 'A' has 1 card, cannot move 2/],
    ['A = deck([10h])\nB = deck([])\nflipto(A, B, "x")\n', /line 3.*flipto\(\): the count must be a number or all, got a string/],
    ['A = deck([10h])\nB = deck([])\nflipto(A, B, at(1, 2))\n', /line 3.*flipto\(\) takes no options, got at/],
    ['A = deck([10h])\nflipto(A)\n', /line 2.*flipto\(\) takes a source stack, a destination stack and an optional count/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
  // turning a face-down card over makes its face part of the art the script uses
  const art = usedArt(compileScript('A = deck([10h])\nB = deck([])\nflipto(A, B)\n', { backs: BACKS }));
  assert.deepEqual(art.faces, ['10h']);
  assert.deepEqual(art.backs, ['classic-01']);
});
test('remove(stack) and remove(notepad) delete the object as one animated step and reject later use', () => {
  const p = compileScript([
    'tempo(400)',
    'anim(1)',
    'A = deck([up(10h), 5d])',
    'B = deck([3c])',
    'pad = notepad(at(900, 80))',
    'append(pad, "x")',
    'remove(A)',
    'remove(pad)',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(p.steps.map((s) => s.op.kind), ['padLine', 'remove', 'remove']);
  assert.equal(p.steps[1].animMs, 400, 'remove respects tempo and anim');
  const f = framesOf(p);
  assert.deepEqual(f[0].stacks.map((s) => s.name), ['A', 'B'], 'the initial frame still has the removed stack');
  assert.equal(f[1].stacks.find((s) => s.name === 'A')?.cards.length, 2, 'append did not remove it');
  assert.deepEqual(f[2].stacks.map((s) => s.name), ['B']);
  assert.deepEqual(f[2].stacks[0].cards.map((c) => c.lit), ['3c']);
  assert.equal(f[2].notepads.length, 1, 'the notepad is still there before its remove');
  assert.equal(f[3].notepads.length, 0);
  // several objects go at once in one step, stacks and notepads together
  const multi = compileScript('A = deck([10h])\nB = deck([5d])\npad = notepad()\nC = deck([3c])\nremove(A, pad, B)\n', { backs: BACKS });
  assert.deepEqual(multi.steps.map((s) => s.op.kind), ['remove']);
  const mop = multi.steps[0].op;
  if (mop.kind !== 'remove') throw new Error('op');
  assert.equal(mop.stacks.length, 2);
  assert.equal(mop.pads.length, 1);
  const mf = framesOf(multi).at(-1)!;
  assert.deepEqual(mf.stacks.map((s) => s.name), ['C']);
  assert.equal(mf.notepads.length, 0);
  assert.equal(multi.steps[0].animMs, 800);

  // removing an empty stack is valid
  const empty = compileScript('A = deck([])\nremove(A)\n', { backs: BACKS });
  assert.equal(framesOf(empty).at(-1)!.stacks.length, 0);

  const cases: [string, RegExp][] = [
    ['A = deck([])\nremove(A)\nremove(A)\n', /line 3: remove\(\): stack 'A' was removed/],
    ['pad = notepad()\nremove(pad)\nappend(pad, "x")\n', /line 3: append\(\): notepad 'pad' was removed/],
    ['pad = notepad()\nremove(pad)\nlen(pad)\n', /line 3: len\(\): notepad 'pad' was removed/],
    ['A = deck([10h])\nB = deck([])\nremove(A)\nmove(A, B)\n', /line 4: move\(\): stack 'A' was removed/],
    ['A = deck([10h])\nremove(1)\n', /line 2: remove\(\) takes stacks or notepads, got a number/],
    ['A = deck([10h])\nremove()\n', /line 2: remove\(\) takes one or more stacks or notepads/],
    ['A = deck([10h])\nremove(A, A)\n', /line 2: remove\(\): stack 'A' was removed/],
    ['A = deck([10h])\nremove(A, at(1, 2))\n', /line 2: remove\(\) takes no options, got at/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});

test('deck and notepad can be created after actions as fly-in steps', () => {
  const p = compileScript([
    'tempo(400)',
    'anim(0.5)',
    'A = deck([10h, 5d], at(240, 430))',
    'flip(A)',
    'B = deck([], at(500, 430))',
    'move(A, B, 1)',
    'pad = notepad(at(700, 80))',
    'append(pad, "x")',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(p.steps.map((s) => s.op.kind), ['flip', 'createStack', 'move', 'createPad', 'padLine']);
  assert.equal(p.steps[1].animMs, 200, 'a mid-script creation step respects tempo and anim');
  assert.equal(p.steps[3].animMs, 200);
  assert.deepEqual(p.initial.stacks.map((s) => s.name), ['A']);
  assert.deepEqual(p.initial.notepads, []);
  const f = framesOf(p);
  assert.deepEqual(f[1].stacks.map((s) => s.name), ['A'], 'still only A after flip');
  assert.deepEqual(f[2].stacks.map((s) => s.name), ['A', 'B']);
  assert.equal(f[2].stacks[1].name, 'B');
  assert.ok(f[2].stacks[1].order > f[2].stacks[0].order, 'created later, so drawn above');
  assert.deepEqual(f[4].notepads.map((x) => x.name), ['pad']);
  assert.deepEqual(f[4].stacks.map((s) => s.name), ['A', 'B']);
  assert.deepEqual(f[5].notepads[0].lines, ['x']);
  // pre-action declarations still make no steps
  const early = compileScript('A = deck([])\npad = notepad()\n', { backs: BACKS });
  assert.equal(early.steps.length, 0);
  assert.deepEqual(early.initial.stacks.map((s) => s.name), ['A']);
  assert.deepEqual(early.initial.notepads.map((s) => s.name), ['pad']);
});

test('every live stack or notepad keeps at least one name; aliases move freely otherwise', () => {
  // the user's example: B may move from A's deck to bar, A may not because it is the last name
  const src = [
    'A = deck([10h])',
    'B = A',
    'bar = 1',
    'B = bar',
    'foo = 2',
    'A = foo',
  ].join('\n');
  assert.throws(
    () => compileScript(src, { backs: BACKS }),
    (e: unknown) => e instanceof ScriptError && /line 6: cannot reassign 'A': it is the last name for stack 'A'/.test(e.message),
  );
  // leaving one alias behind makes the reassignment legal
  const ok = compileScript('A = deck([10h])\nB = A\nB = 1\n', { backs: BACKS });
  assert.equal(ok.steps.length, 0);
  // creating a second deck under the same last name is refused
  assert.throws(
    () => compileScript('A = deck([])\nA = deck([])\n', { backs: BACKS }),
    (e: unknown) => e instanceof ScriptError && /line 2: cannot reassign 'A': it is the last name for stack 'A'/.test(e.message),
  );
  assert.throws(
    () => compileScript('pad = notepad()\npad = notepad()\n', { backs: BACKS }),
    (e: unknown) => e instanceof ScriptError && /line 2: cannot reassign 'pad': it is the last name for notepad 'pad'/.test(e.message),
  );
  // but a second alias keeps the old object named, so the original name can be reused
  const aliased = compileScript('A = deck([10h])\nB = A\nA = deck([5d])\n', { backs: BACKS });
  assert.equal(aliased.initial.stacks.length, 2);
  assert.deepEqual(aliased.initial.stacks.map((s) => s.cards[0].lit), ['10h', '5d']);
  // once removed, the object is gone and its name is free
  const reused = compileScript('A = deck([10h])\nremove(A)\nA = deck([5d])\n', { backs: BACKS });
  assert.deepEqual(reused.steps.map((s) => s.op.kind), ['remove', 'createStack']);
  assert.deepEqual(framesOf(reused).at(-1)!.stacks.map((s) => s.cards[0].lit), ['5d']);
  // self-assignment does not orphan anything
  const self = compileScript('A = deck([10h])\nA = A\n', { backs: BACKS });
  assert.equal(self.initial.stacks.length, 1);
});

test('creation in a loop works after the old object is removed and refuses to orphan it otherwise', () => {
  const loop = compileScript('i = 0\nwhile i < 2:\n    A = deck([])\n    remove(A)\n    i += 1\n', { backs: BACKS });
  assert.deepEqual(loop.steps.map((s) => s.op.kind), ['remove', 'createStack', 'remove']);
  assert.equal(framesOf(loop).at(-1)!.stacks.length, 0);
  assert.throws(
    () => compileScript('i = 0\nwhile i < 2:\n    A = deck([])\n    wait(1)\n    i += 1\n', { backs: BACKS }),
    (e: unknown) => e instanceof ScriptError && /line 3: cannot reassign 'A': it is the last name for stack 'A'/.test(e.message),
  );
});

test('break leaves the innermost while or until loop at once and skips the rest of its body', () => {
  const p = compileScript([
    'pad = notepad()',
    'i = 0',
    'while i < 10:',
    '    if i == 2:',
    '        break',
    '    append(pad, "i is " + i)',
    '    i += 1',
    'append(pad, "after " + i)',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(framesOf(p).at(-1)!.notepads[0].lines, ['i is 0', 'i is 1', 'after 2']);
  assert.equal(p.steps.length, 3, 'break itself makes no step');
  // until loops break the same way
  const q = compileScript([
    'pad = notepad()',
    'i = 0',
    'until i == 10:',
    '    append(pad, i)',
    '    i += 1',
    '    if i == 3:',
    '        break',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(framesOf(q).at(-1)!.notepads[0].lines, ['0', '1', '2']);
});

test('a break only leaves its own loop; an outer loop keeps going', () => {
  const p = compileScript([
    'pad = notepad()',
    'i = 0',
    'while i < 3:',
    '    j = 0',
    '    while j < 5:',
    '        if j == 2:',
    '            break',
    '        append(pad, i + "-" + j)',
    '        j += 1',
    '    append(pad, "row " + i)',
    '    i += 1',
  ].join('\n'), { backs: BACKS });
  assert.deepEqual(framesOf(p).at(-1)!.notepads[0].lines, [
    '0-0', '0-1', 'row 0',
    '1-0', '1-1', 'row 1',
    '2-0', '2-1', 'row 2',
  ]);
});

test('break outside a loop is an error, and break is a reserved word', () => {
  const cases: [string, RegExp][] = [
    ['break\n', /line 1.*'break' is only allowed inside a loop/],
    ['if True:\n    break\n', /line 2.*'break' is only allowed inside a loop/],
    ['pad = notepad()\nwhile False:\n    append(pad, "x")\nbreak\n', /line 4.*'break' is only allowed inside a loop/],
    ['break = 1\n', /line 1.*'break' is a reserved word and cannot be a name/],
    ['break 1\n', /line 1.*break takes no values/],
    ['break()\n', /line 1.*break takes no values/],
    ['break[0] = 1\n', /line 1.*'break' is a reserved word and cannot be a name/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => {
      assert.ok(e instanceof ScriptError, String(e));
      assert.match(e.message, re);
      return true;
    }, src);
  }
});
test('shuffle uses unbiased Fisher-Yates with compile-time randomness and keeps every card property', () => {
  // a constant 0 draws j=0 at every step: swaps 3<->0, 2<->0, 1<->0
  const zero = compileScript(
    'A = deck([10h, 5d, 3c, 2s])\nshuffle(A)\n',
    { backs: BACKS, random: () => 0 },
  );
  assert.equal(zero.steps.length, 1);
  assert.equal(zero.steps[0].op.kind, 'shuffle');
  assert.deepEqual(
    framesOf(zero).at(-1)!.stacks[0].cards.map((c) => c.lit),
    ['5d', '3c', '2s', '10h'],
  );
  // a draw just under 1 picks j=i each time: order unchanged
  const max = compileScript(
    'A = deck([10h, 5d, 3c, 2s])\nshuffle(A)\n',
    { backs: BACKS, random: () => 0.9999 },
  );
  assert.deepEqual(
    framesOf(max).at(-1)!.stacks[0].cards.map((c) => c.lit),
    ['10h', '5d', '3c', '2s'],
  );
  // facing and back travel with the card; shuffle straightens every tilt to 0
  const p = compileScript([
    'A = deck([up(10h), 5d, 3c])',
    'B = deck([])',
    'tilt(20)',
    'move(A, B, 1)',
    'move(A, B)',
    'shuffle(B)',
  ].join('\n'), { backs: BACKS, random: () => 0 });
  const beforeShuffle = framesOf(p).at(-2)!.stacks[1].cards;
  const afterShuffle = framesOf(p).at(-1)!.stacks[1].cards;
  assert.ok(beforeShuffle.every((c) => c.tilt === 20), 'the moves tilted every card');
  const props = (cards: typeof afterShuffle) =>
    Object.fromEntries(cards.map((c) => [c.lit, [c.faceUp, c.back]]));
  assert.deepEqual(props(afterShuffle), props(beforeShuffle));
  assert.ok(afterShuffle.every((c) => c.tilt === 0), 'shuffle resets all tilts to 0');
  assert.notDeepEqual(afterShuffle.map((c) => c.lit), beforeShuffle.map((c) => c.lit));
  // tilt draws and shuffle draws both come from the injected random
  const fixed = compileScript('A = deck([10h])\nB = deck([])\ntilt(5, 20)\nmove(A, B)\n', { backs: BACKS, random: () => 0 });
  const fixedOp = fixed.steps[0].op;
  if (fixedOp.kind !== 'move') throw new Error('op');
  assert.equal(fixedOp.landTilts[0], 5);
});

test('shuffle accepts empty and single-card stacks as one no-op step and validates its argument', () => {
  const empty = compileScript('A = deck([])\nshuffle(A)\n', { backs: BACKS });
  assert.equal(empty.steps.length, 1);
  assert.deepEqual(empty.steps[0].op, { kind: 'shuffle', stack: 1, uids: [] });
  const one = compileScript('A = deck([10h])\nshuffle(A)\n', { backs: BACKS });
  assert.equal(one.steps.length, 1);
  assert.deepEqual(framesOf(one).at(-1)!.stacks[0].cards.map((c) => c.lit), ['10h']);
  const cases: [string, RegExp][] = [
    ['A = deck([10h])\nshuffle()\n', /line 2.*shuffle\(\) takes one stack/],
    ['A = deck([10h])\nshuffle(A, A)\n', /line 2.*shuffle\(\) takes one stack/],
    ['A = deck([10h])\nshuffle(A, at(1, 2))\n', /line 2.*shuffle\(\) takes no options, got at/],
    ['shuffle(1)\n', /line 1.*shuffle\(\): expected a stack, got a number/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});
test('notepad size sets base paper dimensions and scale still multiplies the whole pad', () => {
  const p = compileScript([
    'pad = notepad(at(80, 200), size(520, 260))',
    'pad2 = notepad(at(80, 480), size(300, 200), scale(0.5))',
    'pad3 = notepad()',
  ].join('\n'), { backs: BACKS });
  const pads = framesOf(p).at(-1)!.notepads;
  assert.deepEqual(
    pads.map((n) => [n.width, n.height, n.scale]),
    [[520, 260, 1], [300, 200, 0.5], [360, 480, 1]],
  );
  const cases: [string, RegExp][] = [
    ['notepad(size(1))\n', /line 1.*notepad\(\): size needs two numbers/],
    ['notepad(size(1, 2, 3))\n', /line 1.*notepad\(\): size needs two numbers/],
    ['notepad(size(0, 10))\n', /line 1.*notepad\(\): size needs numbers greater than 0, got 0/],
    ['notepad(size(10, -5))\n', /line 1.*notepad\(\): size needs numbers greater than 0, got -5/],
    ['notepad(size("a", 10))\n', /line 1.*notepad\(\): size needs numbers greater than 0, got a string/],
    ['deck([10h], size(100, 100))\n', /line 1.*deck\(\): unknown option 'size'/],
    ['size = 1\n', /line 1.*'size' is a reserved word and cannot be a name/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => compileScript(src, { backs: BACKS }), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});
test('stacks and notepads share one declaration order for draw depth', () => {
  const p = compileScript([
    'p1 = notepad(at(10, 10))',
    'A = deck([10h])',
    'p2 = notepad(at(700, 10))',
    'B = deck([5d])',
    'p3 = notepad(at(10, 500))',
    'C = deck([2s])',
  ].join('\n'), { backs: BACKS });
  const s = framesOf(p)[0];
  assert.deepEqual(
    s.stacks.map((st) => [st.name, st.order]),
    [['A', 1], ['B', 3], ['C', 5]],
  );
  assert.deepEqual(
    s.notepads.map((np) => np.order),
    [0, 2, 4],
  );
});
test('flip mirrors tilts (+x <-> -x, 0 stays 0) and flipping twice restores order, faces and tilts', () => {
  const p = compileScript([
    'A = deck([10h, 5d, 3c, 2s])',
    'B = deck([])',
    'tilt(20)',
    'move(A, B, 1)',
    'tilt(-7)',
    'move(A, B, 1)',
    'tilt(0)',
    'move(A, B, 2)',
    'flip(B)',
    'flip(B)',
  ].join('\n'), { backs: BACKS });
  const f = framesOf(p);
  const before = byName(f[3], 'B').cards;
  assert.deepEqual(before.map((c) => [c.lit, c.tilt]), [['3c', 0], ['2s', 0], ['5d', -7], ['10h', 20]]);
  const once = byName(f[4], 'B').cards;
  assert.deepEqual(once.map((c) => [c.lit, c.tilt]), [['10h', -20], ['5d', 7], ['2s', 0], ['3c', 0]]);
  assert.ok(once.every((c) => c.faceUp));
  const twice = byName(f[5], 'B').cards;
  assert.deepEqual(twice.map((c) => [c.lit, c.tilt]), [['3c', 0], ['2s', 0], ['5d', -7], ['10h', 20]]);
  assert.ok(twice.every((c) => !c.faceUp));
});