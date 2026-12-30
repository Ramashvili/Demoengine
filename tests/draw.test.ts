// The draw path (drawFrame, drawMove, drawFlip, sprites) against a recording
// 2d context and a fake document, so the frame structure is pinned in Node:
// what is blitted from sprites, what is drawn live, in which order, and which
// work is cached.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOp, compileScript, type Compiled } from '../src/interp.ts';
import { drawFrame, type Images } from '../src/render.ts';

interface Call {
  m: string;
  a: unknown[];
}

class Ctx {
  canvas: { width: number; height: number };
  calls: Call[] = [];
  fillStyle = '';
  strokeStyle = '';
  lineWidth = 1;
  font = '';
  textBaseline = '';

  constructor(canvas: { width: number; height: number }) {
    this.canvas = canvas;
  }

  private rec(m: string, a: unknown[]): void {
    this.calls.push({ m, a });
  }

  setTransform(...a: number[]): void { this.rec('setTransform', a); }
  clearRect(...a: number[]): void { this.rec('clearRect', a); }
  drawImage(...a: unknown[]): void { this.rec('drawImage', a); }
  save(): void { this.rec('save', []); }
  restore(): void { this.rec('restore', []); }
  translate(...a: number[]): void { this.rec('translate', a); }
  rotate(...a: number[]): void { this.rec('rotate', a); }
  scale(...a: number[]): void { this.rec('scale', a); }
  beginPath(): void { this.rec('beginPath', []); }
  moveTo(...a: number[]): void { this.rec('moveTo', a); }
  lineTo(...a: number[]): void { this.rec('lineTo', a); }
  arcTo(...a: number[]): void { this.rec('arcTo', a); }
  arc(...a: (number | boolean)[]): void { this.rec('arc', a); }
  closePath(): void { this.rec('closePath', []); }
  fill(): void { this.rec('fill', []); }
  stroke(): void { this.rec('stroke', []); }
  clip(): void { this.rec('clip', []); }
  fillText(text: string, x: number, y: number): void { this.rec('fillText', [text, x, y]); }
  measureText(t: string): { width: number } { return { width: t.length * 8 }; }
}

class FakeCanvas {
  width = 300;
  height = 150;
  ctx: Ctx | null = null;
  getContext(): Ctx {
    if (!this.ctx) this.ctx = new Ctx(this);
    return this.ctx;
  }
}

const created: FakeCanvas[] = [];
(globalThis as { document?: unknown }).document = {
  createElement(tag: string): FakeCanvas {
    assert.equal(tag, 'canvas');
    const c = new FakeCanvas();
    created.push(c);
    return c;
  },
};
after(() => {
  delete (globalThis as { document?: unknown }).document;
});

const images: Images = {
  face: (lit) => ({ kind: 'face', id: lit }) as unknown as CanvasImageSource,
  back: (name) => ({ kind: 'back', id: name }) as unknown as CanvasImageSource,
};

function fresh(width = 1280, height = 720): Ctx {
  created.length = 0;
  return new Ctx({ width, height });
}

const scrub = (c: Ctx): CanvasRenderingContext2D => c as unknown as CanvasRenderingContext2D;

function draws(c: Ctx): Call[] {
  return c.calls.filter((k) => k.m === 'drawImage');
}
/** Sprite copies: drawImage(canvas, x, y) on the main context. */
function blits(c: Ctx): Call[] {
  return draws(c).filter((k) => k.a.length === 3);
}
/** Individual card draws: drawImage(image, x, y, w, h). */
function cardDraws(c: Ctx): Call[] {
  return draws(c).filter((k) => k.a.length === 5);
}
function cardIds(c: Ctx): string[] {
  return cardDraws(c).map((k) => `${(k.a[0] as { kind: string }).kind}:${(k.a[0] as { id: string }).id}`);
}
function pathOps(): { fills: number; strokes: number } {
  let fills = 0;
  let strokes = 0;
  for (const c of created) {
    for (const k of c.ctx?.calls ?? []) {
      if (k.m === 'fill') fills++;
      if (k.m === 'stroke') strokes++;
    }
  }
  return { fills, strokes };
}

const MOVE = [
  'tempo(200)',
  'anim(1)',
  'A = deck([up(10h), 5d], at(240, 430))',
  'B = deck([], at(520, 430))',
  'pad = notepad(at(900, 80))',
  'move(A, B, 1)',
].join('\n');

test('a move blits the static scene from sprites and draws only the packet live, on top', () => {
  const prog = compileScript(MOVE);
  const after = applyOp(prog.initial, prog.steps[0].op);
  const ctx = fresh();
  drawFrame(scrub(ctx), prog, 0, 0, prog.initial, after, images);
  assert.deepEqual(cardIds(ctx), ['face:10h'], 'only the moving card is drawn as a card');
  const ds = draws(ctx);
  const lastBlit = ds.map((d, i) => (d.a.length === 3 ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  const firstCard = ds.findIndex((d) => d.a.length === 5);
  assert.ok(lastBlit >= 0 && lastBlit < firstCard, 'sprites first, the packet after (over the notepad too)');
  assert.equal(ctx.calls.filter((k) => k.m === 'stroke').length, 0, 'card outlines are baked into the bitmaps');
});

test('a moved card is drawn at a different place mid-flight than at rest, and the end frame is the after scene', () => {
  const prog = compileScript(MOVE);
  const after = applyOp(prog.initial, prog.steps[0].op);
  const mid = fresh();
  drawFrame(scrub(mid), prog, 0, 100, prog.initial, after, images);
  const midCard = cardDraws(mid)[0].a;
  const end = fresh();
  drawFrame(scrub(end), prog, 0, 200, prog.initial, after, images); // animMs 200: over
  assert.equal(cardDraws(end).length, 0, 'at rest the card is part of the destination stack sprite');
  const steady = fresh();
  drawFrame(scrub(steady), prog, 1, null, after, null, images);
  assert.deepEqual(blits(end).map((k) => k.a.slice(1)), blits(steady).map((k) => k.a.slice(1)));
  const rest = applyOp(prog.initial, prog.steps[0].op);
  const restCard = rest.stacks.find((s) => s.name === 'B')!.cards[0];
  assert.deepEqual({ ...midCard[0] as object }, { kind: 'face', id: restCard.lit });
  assert.notDeepEqual(midCard.slice(1), [0, 0, 0, 0]);
});

test('a flip squashes the stack between the lower and upper sprites and swaps faces at the midpoint', () => {
  const prog = compileScript('tempo(200)\nanim(1)\nA = deck([10h, 5d], at(240, 430))\npad = notepad(at(900, 80))\nflip(A)');
  const after = applyOp(prog.initial, prog.steps[0].op);
  const early = fresh();
  drawFrame(scrub(early), prog, 0, 50, prog.initial, after, images); // p = 0.25
  assert.deepEqual(cardIds(early), ['back:classic-01', 'back:classic-01']);
  assert.ok(early.calls.some((k) => k.m === 'scale' && Math.abs(k.a[0] as number) < 1), 'squashed');
  const dsE = draws(early);
  assert.equal(dsE[dsE.length - 1].a.length, 3, 'the notepad sprite stays on top');
  const late = fresh();
  drawFrame(scrub(late), prog, 0, 150, prog.initial, after, images); // p = 0.75
  assert.deepEqual(cardIds(late), ['face:10h', 'face:5d'], 'deepest first: the bottom card, then the top');
  const dsL = draws(late);
  assert.equal(dsL[dsL.length - 1].a.length, 3);
});

test('a notepad write does not animate: mid-window it shows the after state at once', () => {
  const prog = compileScript('pad = notepad(at(900, 80))\nappend(pad, "hi")');
  const after = applyOp(prog.initial, prog.steps[0].op);
  const ctx = fresh();
  drawFrame(scrub(ctx), prog, 0, 100, prog.initial, after, images);
  assert.equal(cardDraws(ctx).length, 0);
  assert.ok(blits(ctx).length >= 1);
  assert.ok(created.some((c) => c.ctx?.calls.some((k) => k.m === 'fillText' && k.a[0] === 'hi')));
});

test('sprites are reused while standing and across a replay', () => {
  const prog = compileScript(MOVE);
  const after = applyOp(prog.initial, prog.steps[0].op);
  const ctx = fresh();
  drawFrame(scrub(ctx), prog, 1, null, after, null, images);
  const made = created.length;
  const n = draws(ctx).length;
  assert.equal(made, 3, 'three sprites: two stacks and the notepad');
  drawFrame(scrub(ctx), prog, 1, null, after, null, images);
  assert.equal(created.length, made, 'same state: no new bitmaps');
  assert.equal(draws(ctx).length, n * 2);
  // a replay rebuilds the state objects; the content is the same, so are the sprites
  const replay = applyOp(prog.initial, prog.steps[0].op);
  assert.notEqual(replay, after);
  drawFrame(scrub(ctx), prog, 1, null, replay, null, images);
  assert.equal(created.length, made, 'replay finds the same sprites by content');
});

test('the slab costs the same at 54 cards as at 11, and nothing extra at 10', () => {
  const pile = (n: number): Compiled => compileScript(`A = deck([${Array.from({ length: n }, () => '10h').join(', ')}], at(640, 360))`);
  const ops = (n: number) => {
    const prog = pile(n);
    const ctx = fresh();
    drawFrame(scrub(ctx), prog, 0, null, prog.initial, null, images);
    return pathOps();
  };
  const ten = ops(10);
  const eleven = ops(11);
  const full = ops(54);
  assert.equal(eleven.fills, ten.fills + 1, 'the slab silhouette appears at the 11th card');
  assert.equal(eleven.strokes, ten.strokes + 1);
  assert.equal(full.fills, eleven.fills, '44 hidden cards cost no more paint calls than 1');
  assert.equal(full.strokes, eleven.strokes);
});

test('drawFrame clips and scales to the script stage size, not a fixed 1280x720', () => {
  const prog = compileScript('canvas(400, 400)\nA = deck([10h], at(900, 300))\nB = deck([10h], at(200, 200))\n');
  assert.deepEqual(prog.stage, { width: 400, height: 400 });
  const ctx = fresh(400, 400);
  drawFrame(scrub(ctx), prog, 0, null, prog.initial, null, images);
  assert.ok(created.some((c) => c.width === 1 && c.height === 1), 'the stack beyond 400x400 renders blank');
  for (const c of created) {
    assert.ok(c.width <= 402 && c.height <= 402, `sprite ${c.width}x${c.height} is clipped to the 400x400 stage`);
  }
  // the visible stack is drawn at 1:1 device pixels (canvas.width / stage.width = 1)
  const visible = created.find((c) => c.width > 1)!;
  assert.ok(visible && visible.width > 200 && visible.width <= 402);
});

test('a removed object flies off the top right at 30 degrees over animMs, then is gone', () => {
  const prog = compileScript([
    'tempo(400)',
    'anim(0.5)',
    'A = deck([up(10h)], at(100, 200))',
    'B = deck([3c], at(500, 430))',
    'remove(A)',
  ].join('\n'));
  const after = applyOp(prog.initial, prog.steps[0].op);
  assert.deepEqual(after.stacks.map((s) => s.name), ['B']);
  assert.equal(prog.steps[0].animMs, 200);
  const outer = (c: Ctx) => c.calls.find((k) => k.m === 'translate')!.a as [number, number];
  const at50 = fresh();
  drawFrame(scrub(at50), prog, 0, 50, prog.initial, after, images);
  const [dx50, dy50] = outer(at50);
  assert.ok(dx50 > 0 && dy50 < 0, 'moving right and up');
  assert.ok(Math.abs(dy50 / dx50 + Math.sqrt(3)) < 1e-6, '30 degrees right of straight up');
  assert.equal(cardDraws(at50).length, 1, 'the target is drawn live during removal');
  const at100 = fresh();
  drawFrame(scrub(at100), prog, 0, 100, prog.initial, after, images);
  const [dx100, dy100] = outer(at100);
  assert.ok(Math.abs(dx100 / dx50 - 8) < 1e-9 && Math.abs(dy100 / dy50 - 8) < 1e-9, 'eased progress at p=0.5 vs 0.25');
  const over = fresh();
  drawFrame(scrub(over), prog, 0, 200, prog.initial, after, images); // animMs 200: over, shows after state
  assert.equal(cardDraws(over).length, 0, 'once animMs has passed only the remaining sprites show');
  // a notepad removal also draws the pad live while flying
  const padProg = compileScript('tempo(400)\nanim(1)\npad = notepad(at(900, 80))\nappend(pad, "bye")\nremove(pad)\n');
  const padBefore = applyOp(padProg.initial, padProg.steps[0].op);
  const padAfter = applyOp(padBefore, padProg.steps[1].op);
  const padCtx = fresh();
  drawFrame(scrub(padCtx), padProg, 1, 100, padBefore, padAfter, images);
  assert.ok(padCtx.calls.some((k) => k.m === 'fillText' && k.a[0] === 'bye'), 'the pad is drawn while flying off');
  // several targets all fly at once in one remove step
  const manyProg = compileScript([
    'tempo(400)',
    'anim(1)',
    'A = deck([10h], at(100, 200))',
    'pad = notepad(at(900, 80))',
    'append(pad, "x")',
    'remove(A, pad)',
  ].join('\n'));
  const manyBefore = applyOp(manyProg.initial, manyProg.steps[0].op);
  const manyAfter = applyOp(manyBefore, manyProg.steps[1].op);
  const manyCtx = fresh();
  drawFrame(scrub(manyCtx), manyProg, 1, 100, manyBefore, manyAfter, images);
  assert.equal(cardDraws(manyCtx).length, 1, 'the removed stack is drawn live');
  assert.ok(manyCtx.calls.some((k) => k.m === 'fillText' && k.a[0] === 'x'), 'the removed notepad is drawn live too');
  assert.equal(manyAfter.stacks.length, 0);
  assert.equal(manyAfter.notepads.length, 0);
});

test('a mid-script created object flies in from bottom-right at bearing 150 over animMs', () => {
  const prog = compileScript([
    'tempo(400)',
    'anim(0.5)',
    'A = deck([10h], at(100, 200))',
    'flip(A)',
    'C = deck([5d], at(500, 300))',
  ].join('\n'));
  assert.deepEqual(prog.steps.map((s) => s.op.kind), ['flip', 'createStack']);
  assert.equal(prog.steps[1].animMs, 200);
  const before = applyOp(prog.initial, prog.steps[0].op);
  const after = applyOp(before, prog.steps[1].op);
  assert.deepEqual(before.stacks.map((s) => s.name), ['A']);
  assert.deepEqual(after.stacks.map((s) => s.name), ['A', 'C']);
  const outer = (c: Ctx) => c.calls.find((k) => k.m === 'translate')!.a as [number, number];
  const at50 = fresh();
  drawFrame(scrub(at50), prog, 1, 50, before, after, images);
  const [dx50, dy50] = outer(at50);
  assert.ok(dx50 > 0 && dy50 > 0, 'starts offset to the bottom right');
  assert.ok(Math.abs(dy50 / dx50 - Math.sqrt(3)) < 1e-6, 'bearing 150 degrees from up');
  assert.equal(cardDraws(at50).length, 1, 'the arriving object is drawn live');
  const at100 = fresh();
  drawFrame(scrub(at100), prog, 1, 100, before, after, images);
  const [dx100] = outer(at100);
  assert.ok(Math.abs(dx50 / dx100 - 0.9375 / 0.5) < 1e-9, 'eased progress at p=0.25 vs 0.5');
  const over = fresh();
  drawFrame(scrub(over), prog, 1, 200, before, after, images); // animMs over: static after scene
  assert.equal(cardDraws(over).length, 0, 'once arrived it is drawn as a sprite');
});

test('off-stage or non-finite positions draw blank sprites instead of oversized ones', () => {
  const prog = compileScript('A = deck([10h], at(5000, 5000))\npad = notepad(at(900, 80))');
  const ctx = fresh();
  assert.doesNotThrow(() => drawFrame(scrub(ctx), prog, 0, null, prog.initial, null, images));
  assert.ok(created.some((c) => c.width === 1 && c.height === 1), 'the off-stage stack renders a blank sprite');
  for (const c of created) {
    assert.ok(c.width <= ctx.canvas.width + 2 && c.height <= ctx.canvas.height + 2, `sprite ${c.width}x${c.height} is clipped to the stage`);
  }
  const base = compileScript('A = deck([10h])');
  const bad = { ...base.initial, stacks: base.initial.stacks.map((s) => ({ ...s, at: { x: Number.NaN, y: 0 } })) };
  const ctx2 = fresh();
  assert.doesNotThrow(() => drawFrame(scrub(ctx2), base, 0, null, bad, null, images));
  assert.ok(created.some((c) => c.width === 1 && c.height === 1));
});
test('tilt turns the short way round the circle during flight', () => {
  const prog = compileScript('tempo(200)\nanim(1)\nA = deck([10h])\nB = deck([])\nC = deck([])\ntilt(-170)\nmove(A, B, 1)\ntilt(170)\nmove(B, C, 1)');
  const state1 = applyOp(prog.initial, prog.steps[0].op);
  const state2 = applyOp(state1, prog.steps[1].op);
  assert.equal(state1.stacks.find((s) => s.name === 'B')!.cards[0].tilt, -170);
  assert.equal(state2.stacks.find((s) => s.name === 'C')!.cards[0].tilt, 170);
  const ctx = fresh();
  drawFrame(scrub(ctx), prog, 1, 100, state1, state2, images); // p = 0.5
  // -170 to 170 is a -20 degree turn (not +340): halfway is -180 degrees
  const degs = ctx.calls.filter((k) => k.m === 'rotate').map((k) => ((k.a[0] as number) * 180) / Math.PI);
  assert.ok(degs.some((d) => Math.abs(Math.abs(d) - 180) < 1e-6), `expected a -180 midpoint, got ${degs.join(', ')}`);
});
test('notepad at(x, y) is the centre of the paper regardless of scale and size', () => {
  const prog = compileScript('pad = notepad(at(500, 300), size(200, 100), scale(2))\nappend(pad, "hi")');
  const state = applyOp(prog.initial, prog.steps[0].op);
  const ctx = fresh();
  drawFrame(scrub(ctx), prog, 1, null, state, null, images);
  // paper is 400x200 drawn by scale 2, centred at (500, 300): x 300..700, y 200..400
  const sprite = created.find((c) => c.width > 1)!;
  const blit = blits(ctx)[0];
  const scale = ctx.canvas.width / 1280;
  const x = (blit.a[1] as number) / scale;
  const y = (blit.a[2] as number) / scale;
  assert.ok(x < 300 && x >= 294, `sprite starts just left of paper x=300, got ${x}`);
  assert.ok(y < 200 && y >= 194, `sprite starts just above paper y=200, got ${y}`);
  let text: Call | undefined;
  for (const c of created) text ??= c.ctx?.calls.find((k) => k.m === 'fillText' && k.a[0] === 'hi');
  assert.ok(text);
  assert.ok((text.a[1] as number) >= 300 && (text.a[1] as number) < 700, 'text inside centered paper');
  assert.ok(sprite.width > 400 && sprite.width < 420, `paper sprite is ~400 wide, got ${sprite.width}`);
});

test('notepad text padding is 15 left/right, 10 top and 8 bottom at scale 1', () => {
  const prog = compileScript([
    'pad = notepad(at(500, 300))',
    ...Array.from({ length: 20 }, (_, i) => `append(pad, "line ${i}")`),
  ].join('\n'));
  let state = prog.initial;
  for (const st of prog.steps) state = applyOp(state, st.op);
  const ctx = fresh();
  drawFrame(scrub(ctx), prog, prog.steps.length, null, state, null, images);
  const calls: { x: number; y: number; text: string }[] = [];
  for (const c of created) {
    for (const k of c.ctx?.calls ?? []) {
      if (k.m === 'fillText' && typeof k.a[0] === 'string' && k.a[0].startsWith('line ')) {
        calls.push({ text: k.a[0] as string, x: k.a[1] as number, y: k.a[2] as number });
      }
    }
  }
  assert.ok(calls.length > 0);
  // default paper 360x480 centred at (500, 300): x 320..680, y 60..540
  assert.equal(calls[0].x, 320 + 15, 'left padding 15');
  assert.equal(calls[0].y, 60 + 10 + 34 - 4 - 2, 'top padding 10, first ruled baseline');
  const bottom = Math.max(...calls.map((c) => c.y));
  assert.ok(bottom + 22 * 0.25 <= 540 - 8, `last baseline ${bottom} respects 8 bottom padding`);
});

test('each declared notepad has its own sprite, drawn in shared declaration order', () => {
  const prog = compileScript([
    'A = deck([10h], at(100, 100))',
    'left = notepad(at(10, 10))',
    'right = notepad(at(500, 10), scale(0.5))',
    'append(left, "one")',
  ].join('\n'));
  const ctx = fresh();
  drawFrame(scrub(ctx), prog, 0, null, prog.initial, null, images);
  assert.equal(created.length, 3, 'one stack sprite and two notepad sprites');
  assert.equal(blits(ctx).length, 3);
  const after = applyOp(prog.initial, prog.steps[0].op);
  const ctx2 = fresh();
  drawFrame(scrub(ctx2), prog, 1, null, after, null, images);
  assert.equal(created.length, 3, 'the stack sprite, the changed left pad and the untouched right pad');
  // no pad declared: no notepad sprite at all
  const bare = compileScript('A = deck([10h], at(100, 100))');
  const ctx3 = fresh();
  drawFrame(scrub(ctx3), bare, 0, null, bare.initial, null, images);
  assert.equal(created.length, 1);
  assert.equal(blits(ctx3).length, 1);
});
test('flipto slides the packet while squashing and swaps to the turned-over packet at the midpoint', () => {
  const prog = compileScript([
    'tempo(200)',
    'anim(1)',
    'A = deck([up(10h), 5d], at(240, 430))',
    'B = deck([], at(520, 430))',
    'pad = notepad(at(900, 80))',
    'flipto(A, B, 2)',
  ].join('\n'));
  const after = applyOp(prog.initial, prog.steps[0].op);
  const early = fresh();
  drawFrame(scrub(early), prog, 0, 50, prog.initial, after, images); // p = 0.25
  assert.deepEqual(cardIds(early), ['back:classic-01', 'face:10h'], 'the picked packet before the turn');
  assert.ok(early.calls.some((k) => k.m === 'scale' && Math.abs(k.a[0] as number) < 1), 'squashed during the turn');
  const late = fresh();
  drawFrame(scrub(late), prog, 0, 150, prog.initial, after, images); // p = 0.75
  assert.deepEqual(cardIds(late), ['back:classic-01', 'face:5d'], 'after the midpoint: reversed and turned over');
  const end = fresh();
  drawFrame(scrub(end), prog, 0, 200, prog.initial, after, images); // animMs 200: over
  assert.equal(cardDraws(end).length, 0, 'at rest the packet is part of the destination sprite');
});
test('flipto turns every card toward its landing tilt during the flight', () => {
  const prog = compileScript([
    'tempo(200)',
    'anim(1)',
    'tilt(80)',
    'A = deck([up(10h), 5d], at(240, 430))',
    'B = deck([], at(520, 430))',
    'pad = notepad(at(900, 80))',
    'flipto(A, B, 2)',
  ].join('\n'));
  const after = applyOp(prog.initial, prog.steps[0].op);
  // both picked cards land at tilt 80: 5d ends on top, 10h ends below it
  assert.equal(after.stacks[1].cards[0].lit, '5d');
  assert.deepEqual(after.stacks[1].cards.map((c) => c.tilt), [80, 80]);
  const degrees = (c: Ctx) =>
    c.calls.filter((k) => k.m === 'rotate').map((k) => +(((k.a[0] as number) * 180) / Math.PI).toFixed(6));
  for (const [elapsed, expected] of [[50, 5], [100, 40], [150, 75]] as const) {
    const ctx = fresh();
    drawFrame(scrub(ctx), prog, 0, elapsed, prog.initial, after, images);
    assert.deepEqual(degrees(ctx), [expected, expected], `elapsed ${elapsed} tilts both cards toward 80 along the eased path`);
  }
});

test('a flip eases card tilts to their mirrored angles through the flight', () => {
  const prog = compileScript([
    'tempo(200)',
    'anim(1)',
    'A = deck([up(10h)], at(240, 430))',
    'B = deck([])',
    'tilt(30)',
    'move(A, B, 1)',
    'flip(B)',
  ].join('\n'));
  const before = applyOp(prog.initial, prog.steps[0].op);
  const after = applyOp(before, prog.steps[1].op);
  assert.equal(after.stacks[1].cards[0].tilt, -30);
  const degrees = (c: Ctx) =>
    c.calls.filter((k) => k.m === 'rotate').map((k) => +(((k.a[0] as number) * 180) / Math.PI).toFixed(6));
  for (const [elapsed, expected] of [[50, [26.25]], [100, []], [150, [-26.25]]] as [number, number[]][]) {
    const ctx = fresh();
    drawFrame(scrub(ctx), prog, 1, elapsed, before, after, images);
    assert.deepEqual(degrees(ctx), expected, `elapsed ${elapsed} tilts toward -30 along the eased shortest path`);
  }
});

test('shuffle draws the stack live while its cards scatter to the new order, then rests as a sprite', () => {
  const prog = compileScript([
    'tempo(200)',
    'anim(1)',
    'A = deck([up(10h), up(5d)], at(240, 430))',
    'B = deck([], at(520, 430))',
    'pad = notepad(at(900, 80))',
    'shuffle(A)',
  ].join('\n'), { random: () => 0 });
  const after = applyOp(prog.initial, prog.steps[0].op);
  const start = fresh();
  drawFrame(scrub(start), prog, 0, 0, prog.initial, after, images);
  assert.deepEqual(cardIds(start), ['face:5d', 'face:10h'], 'at p=0 deepest card first in the old order');
  const mid = fresh();
  drawFrame(scrub(mid), prog, 0, 100, prog.initial, after, images); // p = 0.5
  assert.deepEqual([...cardIds(mid)].sort(), ['face:10h', 'face:5d'], 'both cards are drawn live mid-shuffle');
  const centers = (c: Ctx) =>
    c.calls.filter((k) => k.m === 'translate').map((k) => `${k.a[0]},${k.a[1]}`);
  // scatter and wobble move the cards away from their plain slots at the midpoint
  assert.notDeepEqual(centers(mid), centers(start), 'cards fly off their old slots mid-shuffle');
  assert.ok(mid.calls.some((k) => k.m === 'rotate' && k.a[0] !== 0), 'a wobble rotation at the midpoint');
  const end = fresh();
  drawFrame(scrub(end), prog, 0, 200, prog.initial, after, images);
  assert.equal(cardDraws(end).length, 0, 'at rest the stack is a cached sprite');
});
test('stacks and notepads draw in declaration order; a flipped stack keeps its layer across notepads', () => {
  const prog = compileScript([
    'tempo(200)',
    'anim(1)',
    'pad1 = notepad(at(190, 250))',
    'A = deck([10h], at(300, 300))',
    'pad2 = notepad(at(980, 250))',
    'B = deck([], at(600, 500))',
    'flip(A)',
  ].join('\n'));
  const rest = fresh();
  drawFrame(scrub(rest), prog, 0, null, prog.initial, null, images);
  const restX = blits(rest).map((k) => k.a[1] as number);
  assert.equal(restX.length, 3, 'pad1, A and pad2; the empty B has no sprite');
  assert.deepEqual(restX, [...restX].sort((x, y) => x - y), 'sprites are drawn in declaration order');
  assert.ok(restX[0] < 50 && restX[1] > 150 && restX[2] > 750, 'pad1 behind A behind pad2');

  const after = applyOp(prog.initial, prog.steps[0].op);
  const mid = fresh();
  drawFrame(scrub(mid), prog, 0, 100, prog.initial, after, images); // flip midpoint
  const calls = mid.calls;
  const cardIdx = calls.findIndex((k) => k.m === 'drawImage' && k.a.length === 5);
  const blitIdx = calls
    .map((k, i) => (k.m === 'drawImage' && k.a.length === 3 ? { i, x: k.a[1] as number } : null))
    .filter((b): b is { i: number; x: number } => b !== null);
  assert.equal(blitIdx.length, 2, 'pad1 and pad2 are blitted around the live flipped stack');
  assert.ok(cardIdx > -1);
  const before = blitIdx.filter((b) => b.i < cardIdx);
  const afterBlits = blitIdx.filter((b) => b.i > cardIdx);
  assert.equal(before.length, 1, 'only pad1 (declared before A) is behind the flipped stack');
  assert.ok(before[0].x < 50);
  assert.equal(afterBlits.length, 1, 'pad2 (declared after A) stays in front');
  assert.ok(afterBlits[0].x > 750);
});