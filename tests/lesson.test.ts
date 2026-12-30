import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyOp, compileScript } from '../src/interp.ts';

const LESSON = readFileSync(fileURLToPath(new URL('../lessons/count-10h.txt', import.meta.url)), 'utf8');
const DEPTH = readFileSync(fileURLToPath(new URL('../lessons/count-depth.txt', import.meta.url)), 'utf8');

test('the shipped lesson compiles and plays out', () => {
  const p = compileScript(LESSON);
  assert.ok(p.steps.length > 0);
  let s = p.initial;
  for (const st of p.steps) s = applyOp(s, st.op);
  assert.ok(s.notepads[0].lines.length > 0);
});
test('the depth lesson asks, rewrites the count each card, and stops with the target face up on B', () => {
  const p = compileScript(DEPTH);
  let s = p.initial;
  for (const st of p.steps) s = applyOp(s, st.op);
  const a = s.stacks.find((x) => x.name === 'A')!;
  const b = s.stacks.find((x) => x.name === 'B')!;
  assert.equal(b.cards[0].lit, 'Jc');
  assert.equal(b.cards[0].faceUp, true);
  assert.equal(a.cards.some((c) => c.lit === 'Jc'), false);
  const depth = b.cards.length - 1;
  const pad = s.notepads[0].lines;
  assert.equal(pad[0], 'How deep is Jc card?');
  assert.ok(pad.includes(`depth: ${depth}`), 'the counter line shows the 0-based depth');
  const padOps = p.steps.filter((st) => st.op.kind === 'padLine' || st.op.kind === 'padSet');
  assert.ok(padOps.length > 0 && padOps.every((st) => st.op.kind === 'padSet'), 'lines are rewritten, never appended');
  const counterWrites = padOps.filter((st) => st.op.kind === 'padSet' && st.op.text.startsWith('depth:'));
  assert.ok(counterWrites.length >= b.cards.length, 'the counter is rewritten at least once per dealt card');
});
