import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScript, ScriptError, MAX_SCRIPT_LENGTH, MAX_TEXT_LENGTH, MAX_EXPR_DEPTH, type Expr, type Stmt } from '../src/script.ts';
import { standardDeck } from '../src/cards.ts';

const SAMPLE = `# count to ten of hearts
tempo(1000)
anim(0.4)

A = deck(standard(54), at(240, 430))
B = deck([], at(520, 430), back("classic-01"))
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

function callExpr(st: Stmt): Extract<Expr, { k: 'call' }> {
  if (st.k !== 'call') throw new Error(`expected a call, got ${st.k}`);
  return st.expr;
}

test('the sample lesson parses to the expected statement sequence', () => {
  const stmts = parseScript(SAMPLE);
  assert.deepEqual(stmts.map((s) => s.k), [
    'call', 'call', 'assign', 'assign', 'assign', 'assign', 'assign', 'assign', 'loop',
    'call', 'call',
  ]);

  assert.deepEqual(callExpr(stmts[0]).args, [{ k: 'num', v: 1000 }]);
  const deckA = stmts[2];
  if (deckA.k !== 'assign' || deckA.expr.k !== 'call') throw new Error('shape');
  assert.equal(deckA.name, 'A');
  assert.equal(deckA.expr.name, 'deck');
  const init = deckA.expr.args[0];
  if (init.k !== 'call') throw new Error('shape');
  assert.equal(init.name, 'standard');
  assert.deepEqual(init.args, [{ k: 'num', v: 54 }]);
  assert.deepEqual(deckA.expr.args[1], { k: 'call', name: 'at', args: [{ k: 'num', v: 240 }, { k: 'num', v: 430 }], line: 5 });

  const loop = stmts[8];
  if (loop.k !== 'loop') throw new Error('shape');
  assert.equal(loop.until, false);
  assert.deepEqual(loop.cond, { k: 'bin', op: '!=', l: { k: 'call', name: 'top', args: [{ k: 'name', v: 'A' }], line: 12 }, r: { k: 'card', v: '10h' } });
  assert.deepEqual(loop.body.map((s) => s.k), ['call', 'call', 'call', 'assign']);
  const inc = loop.body[3];
  if (inc.k === 'assign') assert.equal(inc.op, '+=');
});

test('expressions: precedence, parens, unary minus, comparisons, calls, index', () => {
  const [a, b, c, d] = parseScript('x = 1 + 2 == 3\ny = (1 + 2) == 3\nz = -2 + 5\nv = top(A) != 10h\n');
  if (a.k !== 'assign' || a.expr.k !== 'bin') throw new Error('shape');
  assert.equal(a.expr.op, '==');
  assert.equal(a.expr.l.k, 'bin');
  if (a.expr.l.k === 'bin') assert.equal(a.expr.l.op, '+');
  if (b.k === 'assign' && b.expr.k === 'bin') assert.equal(b.expr.op, '==');
  if (c.k === 'assign' && c.expr.k === 'bin' && c.expr.l.k === 'un') assert.equal(c.expr.l.op, '-');
  if (d.k === 'assign' && d.expr.k === 'bin') assert.deepEqual(d.expr.r, { k: 'card', v: '10h' });

  const [i] = parseScript('w = values[0] + values[-1]\n');
  if (i.k !== 'assign' || i.expr.k !== 'bin') throw new Error('shape');
  assert.equal(i.expr.l.k, 'index');
  assert.ok(i.expr.r.k === 'index' && i.expr.r.idx.k === 'un' && i.expr.r.idx.e.k === 'num');
});

test('and / or / not bind looser than comparisons', () => {
  const [s] = parseScript('ok = a != b and not c or d < 3\n');
  if (s.k !== 'assign' || s.expr.k !== 'bin') throw new Error('shape');
  assert.equal(s.expr.op, 'or');
  const left = s.expr.l;
  assert.ok(left.k === 'bin' && left.op === 'and');
  if (left.k === 'bin') {
    assert.equal(left.l.k, 'bin');
    assert.ok(left.r.k === 'un' && left.r.op === 'not');
  }
});

test('if / else blocks and nesting', () => {
  const src = [
    'if top(A) == 10h:',
    '    f("yes")',
    'else:',
    '    f("no")',
    'while i < 3:',
    '    if i == 1:',
    '        f("one")',
    '    i += 1',
  ].join('\n');
  const s = parseScript(src);
  assert.deepEqual(s.map((x) => x.k), ['if', 'loop']);
  const iff = s[0];
  if (iff.k !== 'if') throw new Error('shape');
  assert.equal(iff.then.length, 1);
  assert.ok(iff.else && iff.else.length === 1);
  const loop = s[1];
  if (loop.k === 'loop') {
    assert.equal(loop.body.length, 2);
    assert.equal(loop.body[0].k, 'if');
  }
});

test('list literals, option calls and card facings', () => {
  const [s] = parseScript('X = deck([10h, down(5d, 6h), up(2s)], at(10, 20), scale(0.8), back("chimera-104"))\n');
  if (s.k !== 'assign' || s.expr.k !== 'call') throw new Error('shape');
  const list = s.expr.args[0];
  assert.equal(list.k, 'list');
  if (list.k !== 'list') throw new Error('shape');
  assert.deepEqual(list.items.map((it) => (it.k === 'call' ? it.name : it.k)), ['card', 'down', 'up']);
  assert.deepEqual(s.expr.args.slice(1).map((a) => (a.k === 'call' ? a.name : a.k)), ['at', 'scale', 'back']);
});

test('comments, blank lines, BOM and escaped strings', () => {
  const s = parseScript('\uFEFFf("a # b") # trailing comment\n\n  # whole line comment\nflip(hand)\n');
  assert.equal(s.length, 2);
  const first = callExpr(s[0]);
  assert.deepEqual(first.args, [{ k: 'str', v: 'a # b' }]);
  const [q] = parseScript('f("say \\"hi\\"")\n');
  assert.deepEqual(callExpr(q).args, [{ k: 'str', v: 'say "hi"' }]);
});

test('True and False are boolean literals', () => {
  const s = parseScript('f(True)\nx = False\n');
  assert.deepEqual(callExpr(s[0]).args, [{ k: 'bool', v: true }]);
  if (s[1].k === 'assign') assert.deepEqual(s[1].expr, { k: 'bool', v: false });
});

test('syntax errors name the line and what was typed', () => {
  const cases: [string, RegExp][] = [
    ['x = (1 + 2\n', /line 1.*\)/],
    ['x = 1 @ 2\n', /line 1.*@/],
    ['while top(A) == 10h:\nf("x")\n', /line 1.*indented block/],
    ['if True:\n    f("a")\nelif False:\n    f("b")\n', /line 3/],
    ['else:\n    f("a")\n', /line 1.*else/],
    ['1 + 2\n', /line 1.*no effect/],
    ['f("unterminated\n', /line 1.*unterminated/],
    ['x = 1 == 2 == 3\n', /line 1.*chained/],
    ['if x = 3:\n    f("a")\n', /line 1.*'=' is assignment; use '=='/],
    ['y = x = 3\n', /line 1.*'=' is assignment; use '=='/],
    ['A = deck([], at=(1, 2))\n', /line 1.*options are calls/],
    ['f("x")\n    f("y")\n', /line 2.*indentation/],
    ['if True: f("a")\n', /line 1.*next indented line/],
    ['if True:\n    f("a")\nelse: f("b")\n', /line 3.*next indented line/],
    ['if True:\n    f("a")\nelse\n    f("b")\n', /line 3.*expected ':' after 'else'/],
  ];
  for (const [src, re] of cases) {
    assert.throws(() => parseScript(src), (e: unknown) => e instanceof ScriptError && re.test(e.message), src);
  }
});

test('reserved words cannot be names', () => {
  for (const src of ['move = 1\n', 'True = 1\n', 'deck = 1\n', 'all = 5\n', 'UP = 1\n', 'append = 2\n', 'at = 1\n', 'scale = 2\n', 'nil = 1\n', 'tilt = 1\n']) {
    assert.throws(() => parseScript(src), /reserved word|cannot be a name/, src);
  }
});
test('string escapes map to their characters and unknown escapes are rejected', () => {
  const src = 'f("a\\nb\\tc\\rd\\\\e\\"f")\n';
  const [s] = parseScript(src);
  assert.deepEqual(callExpr(s).args, [{ k: 'str', v: 'a\nb\tc\rd\\e"f' }]);
  assert.throws(() => parseScript('f("a\\qb")\n'), (e: unknown) => e instanceof ScriptError && /line 1.*unknown escape '\\q'/.test(e.message));
});

test('bare carriage returns separate lines too', () => {
  const s = parseScript('f("a")\rflip(hand)\r');
  assert.equal(s.length, 2);
  assert.equal(callExpr(s[1]).name, 'flip');
});

test('script, string and number sizes are bounded', () => {
  assert.throws(() => parseScript('#'.repeat(MAX_SCRIPT_LENGTH + 1)), /line 1.*script is too long/);
  assert.throws(() => parseScript(`f("${'x'.repeat(MAX_TEXT_LENGTH + 1)}")\n`), (e: unknown) => e instanceof ScriptError && /line 1.*string is too long/.test(e.message));
  assert.throws(() => parseScript(`x = ${'9'.repeat(400)}\n`), /line 1.*too large/);
});

test('every card literal tokenizes as a card and near misses do not', () => {
  for (const lit of standardDeck(54)) {
    const [s] = parseScript(`f(${lit})\n`);
    assert.deepEqual(callExpr(s).args, [{ k: 'card', v: lit }], lit);
  }
  assert.throws(() => parseScript('f(1H)\n'), /line 1/);
  assert.throws(() => parseScript('f(10X)\n'), /line 1/);
  // a card literal must not run into a letter or digit: AS1 is an identifier
  const [s] = parseScript('f(AS1)\n');
  assert.deepEqual(callExpr(s).args, [{ k: 'name', v: 'AS1' }]);
});
test('parentheses group only (no tuple lists), calls allow a trailing comma, cards cannot be names', () => {
  assert.throws(() => parseScript('f((1, 2))\n'), /line 1.*expected '\)'/);
  const [s] = parseScript('f(1,)\n');
  assert.deepEqual(callExpr(s).args, [{ k: 'num', v: 1 }]);
  assert.throws(() => parseScript('As = 1\n'), /line 1.*'As' is a card literal, not a name/);
});
test('an uppercase suit names the lowercase spelling it wants', () => {
  assert.throws(() => parseScript('f(10H)\n'), /line 1.*card suits are lowercase: '10H' must be written '10h'/);
  assert.throws(() => parseScript('A = deck([AS])\n'), /line 1.*card suits are lowercase: 'AS' must be written 'As'/);
  const [s] = parseScript('f(10h)\n');
  assert.deepEqual(callExpr(s).args, [{ k: 'card', v: '10h' }]);
});
test('indexed assignment parses: name[index] = expr, +=, -=; plain indexing stays an expression', () => {
  const [a, b, c, d] = parseScript('pad[0] = "x"\nvalues[1] += 2\nvalues[-1] -= 1\npad[i + 1] = "y"\n');
  if (a.k !== 'setindex') throw new Error('shape');
  assert.equal(a.name, 'pad');
  assert.equal(a.op, '=');
  assert.deepEqual(a.index, { k: 'num', v: 0 });
  assert.deepEqual(a.expr, { k: 'str', v: 'x' });
  assert.ok(b.k === 'setindex' && b.name === 'values' && b.op === '+=' && b.index.k === 'num');
  assert.ok(c.k === 'setindex' && c.op === '-=' && c.index.k === 'un');
  if (d.k !== 'setindex') throw new Error('shape');
  assert.deepEqual(d.index, { k: 'bin', op: '+', l: { k: 'name', v: 'i' }, r: { k: 'num', v: 1 } });
  // a bare index expression is still not a statement
  assert.throws(() => parseScript('pad[0]\n'), /line 1.*no effect/);
  // reserved words cannot be assigned through an index either
  assert.throws(() => parseScript('len[0] = 1\n'), /line 1.*reserved word|cannot be a name/);
});
test('break parses inside a block and refuses values or assignment', () => {
  const stmts = parseScript('while True:\n    break\n');
  const loop = stmts[0];
  if (loop.k !== 'loop') throw new Error('shape');
  assert.deepEqual(loop.body, [{ k: 'break', line: 2 }]);
  assert.throws(() => parseScript('break 1\n'), /line 1.*break takes no values/);
  assert.throws(() => parseScript('break = 1\n'), /line 1.*reserved word/);
});

test('deep expression nesting is a ScriptError, not a stack overflow', () => {
  const deepParens = `x = ${'('.repeat(MAX_EXPR_DEPTH + 10)}1${')'.repeat(MAX_EXPR_DEPTH + 10)}\n`;
  assert.throws(() => parseScript(deepParens), (e: unknown) => e instanceof ScriptError && /nested too deeply/.test(e.message));
  const deepLists = `x = ${'['.repeat(MAX_EXPR_DEPTH + 10)}${']'.repeat(MAX_EXPR_DEPTH + 10)}\n`;
  assert.throws(() => parseScript(deepLists), (e: unknown) => e instanceof ScriptError && /nested too deeply/.test(e.message));
  const deepPow = `x = ${Array(MAX_EXPR_DEPTH + 10).fill('2').join(' ** ')}\n`;
  assert.throws(() => parseScript(deepPow), (e: unknown) => e instanceof ScriptError && /nested too deeply/.test(e.message));
  // long unary / not chains are iterative now and stay valid
  const negs = parseScript(`x = ${'-'.repeat(1000)}1\n`);
  const nots = parseScript(`x = ${'not '.repeat(1000)}True\n`);
  assert.equal(negs[0].k, 'assign');
  assert.equal(nots[0].k, 'assign');
  // normal nesting still works
  assert.equal(parseScript(`x = ${'('.repeat(50)}1${')'.repeat(50)}\n`)[0].k, 'assign');
});
