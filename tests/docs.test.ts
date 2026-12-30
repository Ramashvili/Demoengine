import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyOp, compileScript, type FrameState } from '../src/interp.ts';
import { ScriptError } from '../src/script.ts';

const DOC = readFileSync(fileURLToPath(new URL('../lessons/lessons.md', import.meta.url)), 'utf8');

function blocks(): string[] {
  const out: string[] = [];
  const re = /^```\n([\s\S]*?)^```$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(DOC)) !== null) out.push(m[1]);
  return out;
}

const linesOf = (f: FrameState, pad = 0): string[] => f.notepads[pad].lines;

test('every example script in lessons/lessons.md compiles', () => {
  const list = blocks();
  assert.ok(list.length >= 31, `found ${list.length} example blocks`);
  for (const src of list) {
    try {
      const p = compileScript(src);
      assert.ok(p.steps.length >= 0);
    } catch (e) {
      const msg = e instanceof ScriptError ? e.message : String(e);
      assert.fail(`example failed: ${msg}\n---\n${src}`);
    }
  }
});

test('the examples in lessons/lessons.md end the way the text says', () => {
  const replay = (src: string) => {
    const p = compileScript(src);
    let s = p.initial;
    for (const st of p.steps) s = applyOp(s, st.op);
    return { p, s };
  };
  const block = (needle: string): string => {
    const b = blocks().find((x) => x.includes(needle));
    assert.ok(b, `no example containing ${needle}`);
    return b;
  };
  const stack = (f: FrameState, name: string) => {
    const s = f.stacks.find((x) => x.name === name);
    assert.ok(s, `no stack ${name}`);
    return s;
  };

  // the first stack: default placement, no notepad drawn
  const first = replay(block('A = deck([10h, 5d, JOKER-B])'));
  assert.deepEqual(first.s.stacks[0].at, { x: 240, y: 430 });
  assert.deepEqual(first.s.stacks[0].cards.map((c) => c.lit), ['10h', '5d', 'JOKER-B']);
  assert.deepEqual(first.s.notepads, []);

  // placing and sizing a stack: canvas, at, scale, back
  const placedRep = replay(block('back("classic-07")'));
  assert.deepEqual(placedRep.p.stage, { width: 960, height: 600 });
  const placed = placedRep.s;
  assert.deepEqual(stack(placed, 'A').at, { x: 640, y: 360 });
  assert.equal(stack(placed, 'B').scale, 0.8);
  assert.equal(stack(placed, 'B').cards[0].back, 'classic-07');

  // standard deck: 54 cards
  assert.equal(stack(replay(block('deck(standard(54), at(420, 430))')).s, 'A').cards.length, 54);

  // facing one card at a time
  assert.deepEqual(
    stack(replay(block('up(2s, JOKER-B)')).s, 'A').cards.map((c) => c.faceUp),
    [false, false, false, true, true],
  );

  // face-up standard deck: joker on top, all face up
  const faceUp = stack(replay(block('standard(54, face(UP))')).s, 'A').cards;
  assert.equal(faceUp[0].lit, 'JOKER-C');
  assert.ok(faceUp.every((c) => c.faceUp));

  // a notepad: declared at (1080, 320), one line
  const hello = replay(block('append(pad, "hello")'));
  assert.deepEqual(hello.s.notepads[0].at, { x: 1080, y: 320 });
  assert.deepEqual(linesOf(hello.s), ['hello']);

  // a sized notepad: base paper dimensions, scale stays 1
  const sz = replay(block('size(520, 260)'));
  const szPad = sz.s.notepads[0];
  assert.equal(szPad.width, 520);
  assert.equal(szPad.height, 260);
  assert.equal(szPad.scale, 1);
  assert.deepEqual(szPad.lines, ['wide pad']);

  // reading the table: len and top
  assert.deepEqual(linesOf(replay(block('append(pad, top(A))')).s), ['3', '10h']);

  // table, hand and pile: B ends 3c, 5d, 10h face up
  const pr = replay(block('append(pad, "packet flipped")'));
  assert.deepEqual(stack(pr.s, 'B').cards.map((c) => c.lit), ['JOKER-B', '5d', '10h']);
  assert.ok(stack(pr.s, 'B').cards.every((c) => c.faceUp));
  assert.deepEqual(linesOf(pr.s), ['packet flipped']);

  // one card at a time: two single moves
  const one = replay(block('move(A, B, 1)'));
  assert.equal(one.p.steps.length, 2);
  assert.deepEqual(stack(one.s, 'B').cards.map((c) => c.lit), ['JOKER-C', '10h']);

  // tilt: fixed 12 then the wrapped 45..185 arc (continuous, 185 excluded)
  const tiltRun = replay(block('tilt(45, -175)'));
  const tilts = stack(tiltRun.s, 'B').cards.map((c) => c.tilt);
  assert.equal(tilts.length, 6);
  for (const t of tilts.slice(0, 2)) {
    assert.ok(t >= 45 && t < 185, 'each card in the moved packet draws from the wrapped arc');
  }
  assert.deepEqual(tilts.slice(2), [12, 0, 0, 0], 'earlier cards keep their tilt');

  // shuffling a stack: one animated step, every card still there once
  const sh = replay(block('shuffle(A)'));
  assert.equal(sh.p.steps.length, 1);
  assert.equal(sh.p.steps[0].op.kind, 'shuffle');
  const shCards = stack(sh.s, 'A').cards;
  assert.equal(shCards.length, 54);
  assert.equal(new Set(shCards.map((c) => c.lit)).size, 54);
  const shOp = sh.p.steps[0].op;
  if (shOp.kind !== 'shuffle') throw new Error('op');
  assert.deepEqual(shCards.map((c) => c.uid), shOp.uids, 'the stack stands in the compiled order');

  // flipping while moving: reversed, turned over, each card takes a landing tilt
  const ft = replay(block('flipto(A, B, 2)'));
  assert.equal(ft.p.steps.length, 1);
  assert.equal(ft.p.steps[0].op.kind, 'flipto');
  assert.deepEqual(stack(ft.s, 'A').cards.map((c) => c.lit), ['3c']);
  assert.deepEqual(stack(ft.s, 'B').cards.map((c) => c.lit), ['JOKER-B', '10h']);
  assert.ok(stack(ft.s, 'B').cards.every((c) => c.faceUp));
  assert.ok(
    stack(ft.s, 'B').cards.every((c) => c.tilt >= -10 && c.tilt < 20),
    'both cards in the turned packet take landing tilts',
  );

  // timing: three moves, slowing down then landing at once
  const tr = replay(block('tempo(1200)'));
  assert.deepEqual(
    tr.p.steps.map((s) => [s.op.kind, s.tempoMs, s.animMs]),
    [['move', 1200, 600], ['move', 400, 100], ['move', 400, 0]],
  );
  assert.deepEqual(stack(tr.s, 'B').cards.map((c) => c.lit), ['3c', 'JOKER-C', '10h']);

  // waiting: a step of its own between two moves, motionless, independent of tempo/anim
  const wt = replay(block('wait(800)'));
  assert.deepEqual(wt.p.steps.map((s) => s.op.kind), ['move', 'wait', 'move']);
  assert.equal(wt.p.steps[1].tempoMs, 800);
  assert.equal(wt.p.steps[1].animMs, 0);
  assert.deepEqual(stack(wt.s, 'B').cards.map((c) => c.lit), ['JOKER-B', '10h']);

  // suits, ranks and wildcard matching
  assert.deepEqual(
    linesOf(replay(block('append(pad, suit(top(A)))')).s),
    ['h', '10', 'False', 'True', 'nil', '14', 'True'],
  );

  // numbers and text
  assert.deepEqual(linesOf(replay(block('n = 2 + 3 - 1')).s), ['n is 4', 'True', 'True', '10h', '1024', '2']);

  // expressions as arguments: TEMPO 800, anim 1/4 of it = 200
  const expr = replay(block('TEMPO = 800'));
  assert.equal(expr.p.steps[0].tempoMs, 800);
  assert.equal(expr.p.steps[0].animMs, 200);

  // changing a value
  assert.deepEqual(linesOf(replay(block('i += 3')).s), ['7']);

  // a list of values: 2 and 10 on the pad
  assert.deepEqual(linesOf(replay(block('append(values, 7)')).s), ['2', '10']);

  // nil on an empty stack and past a list's end
  assert.deepEqual(linesOf(replay(block('append(pad, values[0] == nil)')).s), ['nil', 'True', 'True']);

  // writing into a list: growth, negative index and +=
  assert.deepEqual(linesOf(replay(block('values[3] = 9')).s), ['7 7 9']);

  // strings index and measure
  assert.deepEqual(linesOf(replay(block('word[5] == nil')).s), ['5', 'c', 's', 'True']);

  // split and join
  assert.deepEqual(linesOf(replay(block('words = split(word, " ")')).s), ['one+three', 'one-two-three']);

  // editing notepad lines
  const nl = replay(block('pad[4] = "late"'));
  assert.deepEqual(linesOf(nl.s), ['changed', 'second!', '', '', 'late', 'late', '6']);
  assert.equal(nl.p.steps.length, 8);
  assert.deepEqual(
    nl.p.steps.map((s) => s.op.kind),
    ['padLine', 'padLine', 'padSet', 'padAdd', 'padSet', 'padSet', 'padLine', 'padLine'],
  );

  // several notepads
  const multi = replay(block('right = notepad(at(744, 272), scale(0.8))')).s;
  assert.deepEqual(multi.notepads.map((p) => p.name), ['left', 'right']);
  assert.equal(multi.notepads[1].scale, 0.8);
  assert.deepEqual(linesOf(multi, 0), ['left pad']);
  assert.deepEqual(linesOf(multi, 1), ['right pad']);

  // loops: a full standard deck gives up three cards one at a time
  const lp = replay(block('while i < 3:'));
  assert.deepEqual(linesOf(lp.s), ['Ad', '2d', '3d']);
  assert.equal(stack(lp.s, 'A').cards.length, 51);
  assert.deepEqual(stack(lp.s, 'B').cards.map((c) => c.lit), ['3d', '2d', 'Ad']);
  assert.ok(stack(lp.s, 'B').cards.every((c) => c.faceUp), 'flipto turns each card face up');
  assert.deepEqual(linesOf(replay(block('until i == 3:')).s), ['until 0', 'until 1', 'until 2']);

  // branches: ready
  assert.deepEqual(linesOf(replay(block('else:')).s), ['ready']);

  // removing an object: both go, the flight is a step, earlier frames keep them
  const removed = replay(block('remove(A, pad)'));
  assert.deepEqual(removed.p.steps.map((s) => s.op.kind), ['flipto', 'remove']);
  const removedOp = removed.p.steps[1].op;
  if (removedOp.kind !== 'remove') throw new Error('op');
  assert.equal(removedOp.stacks.length, 1);
  assert.equal(removedOp.pads.length, 1);
  assert.equal(removed.p.steps[1].animMs, 960, 'default anim share 0.8 of tempo 1200');
  assert.deepEqual(removed.s.stacks.map((s) => s.name), ['B']);
  assert.equal(removed.s.notepads.length, 0);
  assert.equal(removed.p.initial.notepads.length, 1, 'the initial frame still carries the pad');
  assert.equal(removed.p.initial.stacks.find((s) => s.name === 'A')?.cards.length, 54);

  // breaking out of a loop: stops at i == 2 before writing or counting it
  const br = replay(block('if i == 2:'));
  assert.deepEqual(linesOf(br.s), ['i is 0', 'i is 1']);
  assert.equal(br.p.steps.length, 2);

  // creating objects later: flip, create B, move, create pad, write
  const order = replay(block('append(pad, "after the move")'));
  assert.deepEqual(order.p.steps.map((s) => s.op.kind), ['flip', 'createStack', 'move', 'createPad', 'padLine']);
  assert.equal(order.p.steps[1].animMs, 960, 'creation step uses tempo 1200 x anim 0.8');
  assert.equal(order.p.steps[3].animMs, 960);
  assert.deepEqual(order.p.initial.stacks.map((s) => s.name), ['A']);
  assert.deepEqual(order.p.initial.notepads, []);
  assert.deepEqual(order.s.stacks.map((s) => s.name), ['A', 'B']);
  assert.deepEqual(stack(order.s, 'B').cards.map((c) => c.lit), ['3c']);
  assert.deepEqual(linesOf(order.s), ['after the move']);

  // worked example: a shuffled deck, the question, then the 0-based depth of Jc
  const rd = replay(block('How deep is '));
  const rb = stack(rd.s, 'B');
  assert.equal(rb.cards[0].lit, 'Jc');
  assert.equal(rb.cards[0].faceUp, true);
  const depth = rb.cards.length - 1;
  assert.ok(depth >= 0 && depth <= 53);
  const rpad = rd.s.notepads[0];
  assert.equal(rpad.width, 420);
  assert.equal(rpad.height, 260);
  assert.equal(rpad.scale, 1.4);
  assert.equal(rpad.lines[0], 'How deep is Jc card?');
  assert.equal(rpad.lines[1], 'We expect value between 0 and 53.');
  assert.equal(rpad.lines[3], `depth: ${depth}`);
});

test('the worked example is lessons/count-depth.txt verbatim', () => {
  const lesson = readFileSync(fileURLToPath(new URL('../lessons/count-depth.txt', import.meta.url)), 'utf8').trimEnd();
  const found = blocks().filter((b) => b.includes('How deep is '));
  assert.equal(found.length, 1, 'one worked example block');
  assert.equal(found[0].trimEnd(), lesson);
});

test('the examples never rely on an undeclared notepad', () => {
  for (const src of blocks()) {
    const p = compileScript(src);
    const pads = new Set(p.initial.notepads.map((np) => np.id));
    for (const st of p.steps) {
      if (st.op.kind === 'createPad') pads.add(st.op.pad.id);
      if (st.op.kind === 'padLine' || st.op.kind === 'padSet' || st.op.kind === 'padAdd') {
        assert.ok(pads.has(st.op.pad), src.split('\n')[0]);
      }
    }
  }
});