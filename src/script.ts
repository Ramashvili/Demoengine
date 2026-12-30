// Script parser (v2, Python-like): source text -> AST.
//
// Statements are assignments (including index writes), calls, `break` and
// `while`/`until`/`if` blocks with a colon and an indented body. `#` starts a
// comment. There are no attributes: every operation is a named call
// (`move(A, hand, 1)`, `top(A)`, `len(A)`).

import { CARD_LITERAL_SRC } from './cards.ts';

/** Limits that keep a bad or runaway script from locking up the page. */
export const MAX_SCRIPT_LENGTH = 100000;
export const MAX_TEXT_LENGTH = 4000;
/** Maximum recursive nesting of an expression (parentheses, lists, calls, power chains). */
export const MAX_EXPR_DEPTH = 256;

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"' };
const CARD_TOKEN_RE = new RegExp(`^(?:${CARD_LITERAL_SRC})(?![A-Za-z0-9_])`);
// The old spelling (an uppercase suit) gets a pointed error instead of a generic parse failure.
const OLD_CARD_RE = /^(?:10|[2-9AJQK])[DCSH](?![A-Za-z0-9_])/;

export class ScriptError extends Error {
  line: number;
  constructor(line: number, text: string) {
    super(`line ${line}: ${text}`);
    this.name = 'ScriptError';
    this.line = line;
  }
}

export type BinOp = '+' | '-' | '*' | '/' | '%' | '**' | '==' | '!=' | '<' | '<=' | '>' | '>=' | 'and' | 'or';

export type Expr =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'card'; v: string }
  | { k: 'name'; v: string }
  | { k: 'list'; items: Expr[] }
  | { k: 'call'; name: string; args: Expr[]; line: number }
  | { k: 'index'; target: Expr; idx: Expr }
  | { k: 'un'; op: '-' | 'not'; e: Expr }
  | { k: 'bin'; op: BinOp; l: Expr; r: Expr };

export type CallExpr = Extract<Expr, { k: 'call' }>;

export type Stmt =
  | { k: 'assign'; name: string; op: '=' | '+=' | '-='; expr: Expr; line: number }
  | { k: 'setindex'; name: string; index: Expr; op: '=' | '+=' | '-='; expr: Expr; line: number }
  | { k: 'loop'; cond: Expr; until: boolean; body: Stmt[]; line: number }
  | { k: 'if'; cond: Expr; then: Stmt[]; else: Stmt[] | null; line: number }
  | { k: 'break'; line: number }
  | { k: 'call'; expr: CallExpr; line: number };

export const BUILTINS = new Set([
  'deck', 'standard', 'move', 'flipto', 'flip', 'shuffle', 'remove', 'top', 'len', 'suit', 'rank', 'matches', 'append', 'split', 'join', 'wait', 'tempo', 'anim', 'tilt', 'canvas', 'notepad', 'up', 'down',
]);

// Options of those calls, written as calls themselves: deck([...], at(420, 420),
// scale(0.8), back("classic-01")), standard(54, face(UP)), pad = notepad(at(900, 80), size(360, 480)).
export const OPTIONS = new Set(['at', 'scale', 'back', 'face', 'size']);

// Words of the grammar and builtin names; none of them can be a variable.
export const RESERVED = new Set([
  'while', 'until', 'if', 'else', 'break', 'and', 'or', 'not', 'True', 'False', 'nil',
  'UP', 'DOWN', 'all', ...BUILTINS, ...OPTIONS,
]);

interface Tok {
  t: 'ident' | 'num' | 'str' | 'card' | 'punct';
  v: string;
  n?: number;
}

interface Line {
  no: number;
  indent: number;
  text: string;
}

interface Cur {
  toks: Tok[];
  i: number;
  line: number;
  depth: number;
}

function fail(line: number, msg: string): never {
  throw new ScriptError(line, msg);
}

function tokenize(text: string, line: number): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t') { i++; continue; }
    if (c === '#') break;
    if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\' && j + 1 < text.length) {
          const esc = text[j + 1];
          if (!Object.hasOwn(ESCAPES, esc)) {
            fail(line, `unknown escape '\\${esc}' in a string (use \\n, \\t, \\r, \\\\ or \\")`);
          }
          s += ESCAPES[esc];
          j += 2;
        } else { s += text[j]; j++; }
        if (s.length > MAX_TEXT_LENGTH) fail(line, `string is too long (more than ${MAX_TEXT_LENGTH} characters)`);
      }
      if (j >= text.length) fail(line, 'unterminated string');
      out.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    const rest = text.slice(i);
    // Card literals first: 10h, As, JOKER-B.
    let m = CARD_TOKEN_RE.exec(rest);
    if (m) { out.push({ t: 'card', v: m[0] }); i += m[0].length; continue; }
    const oldCard = OLD_CARD_RE.exec(rest);
    if (oldCard) {
      const fixed = oldCard[0].slice(0, -1) + oldCard[0].slice(-1).toLowerCase();
      fail(line, `card suits are lowercase: '${oldCard[0]}' must be written '${fixed}'`);
    }
    m = /^\d+(?:\.\d+)?/.exec(rest);
    if (m) {
      const n = Number(m[0]);
      if (!Number.isFinite(n)) fail(line, `number '${m[0].length > 24 ? `${m[0].slice(0, 24)}...` : m[0]}' is too large to represent`);
      out.push({ t: 'num', v: m[0], n });
      i += m[0].length;
      continue;
    }
    m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    if (m) { out.push({ t: 'ident', v: m[0] }); i += m[0].length; continue; }
    const two = rest.slice(0, 2);
    if (two === '==' || two === '!=' || two === '<=' || two === '>=' || two === '+=' || two === '-=' || two === '**') {
      out.push({ t: 'punct', v: two });
      i += 2;
      continue;
    }
    if ('()[],:=<>+-*/%'.includes(c)) { out.push({ t: 'punct', v: c }); i++; continue; }
    fail(line, `unexpected character '${c}'`);
  }
  return out;
}

function splitLines(src: string): Line[] {
  const out: Line[] = [];
  src.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).forEach((raw, idx) => {
    let inStr = false;
    let cut = raw.length;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inStr = !inStr;
      else if (ch === '#' && !inStr) { cut = i; break; }
    }
    const code = raw.slice(0, cut);
    if (code.trim() === '') return;
    const lead = /^[ \t]*/.exec(code)![0];
    out.push({ no: idx + 1, indent: lead.replace(/\t/g, '    ').length, text: code.trim() });
  });
  return out;
}

function curOf(line: Line): Cur {
  return { toks: tokenize(line.text, line.no), i: 0, line: line.no, depth: 0 };
}

function peek(c: Cur): Tok | undefined { return c.toks[c.i]; }

function isPunct(t: Tok | undefined, v: string): boolean {
  return !!t && t.t === 'punct' && t.v === v;
}

function isWord(t: Tok | undefined, v: string): boolean {
  return !!t && t.t === 'ident' && t.v === v;
}

function wantPunct(c: Cur, v: string): void {
  const t = c.toks[c.i];
  if (!isPunct(t, v)) fail(c.line, t ? `expected '${v}', got '${t.v}'` : `expected '${v}'`);
  c.i++;
}

function expectEnd(c: Cur): void {
  const t = c.toks[c.i];
  if (t) fail(c.line, `unexpected '${t.v}' after the statement`);
}

// ---- expressions ----

function enterExpr(c: Cur): void {
  if (c.depth >= MAX_EXPR_DEPTH) {
    fail(c.line, `expression is nested too deeply (more than ${MAX_EXPR_DEPTH} levels)`);
  }
  c.depth++;
}

function parseExpr(c: Cur): Expr {
  enterExpr(c);
  try {
    return parseOr(c);
  } finally {
    c.depth--;
  }
}

function parseOr(c: Cur): Expr {
  let l = parseAnd(c);
  while (isWord(peek(c), 'or')) {
    c.i++;
    l = { k: 'bin', op: 'or', l, r: parseAnd(c) };
  }
  return l;
}

function parseAnd(c: Cur): Expr {
  let l = parseNot(c);
  while (isWord(peek(c), 'and')) {
    c.i++;
    l = { k: 'bin', op: 'and', l, r: parseNot(c) };
  }
  return l;
}

function parseNot(c: Cur): Expr {
  let count = 0;
  while (isWord(peek(c), 'not')) {
    c.i++;
    count++;
  }
  let e = parseComparison(c);
  while (count-- > 0) e = { k: 'un', op: 'not', e };
  return e;
}

const COMPARE_OPS = ['==', '!=', '<', '<=', '>', '>='];

function isCompare(t: Tok | undefined): boolean {
  return t !== undefined && t.t === 'punct' && COMPARE_OPS.includes(t.v);
}

function parseComparison(c: Cur): Expr {
  const l = parseAdditive(c);
  const t = peek(c);
  if (isPunct(t, '=')) fail(c.line, `'=' is assignment; use '==' to compare`);
  if (t && isCompare(t)) {
    c.i++;
    const r = parseAdditive(c);
    if (isCompare(peek(c))) fail(c.line, 'comparison cannot be chained');
    return { k: 'bin', op: t.v as BinOp, l, r };
  }
  return l;
}

function parseAdditive(c: Cur): Expr {
  let l = parseMultiplicative(c);
  for (;;) {
    const t = peek(c);
    if (isPunct(t, '+') || isPunct(t, '-')) {
      c.i++;
      l = { k: 'bin', op: t!.v as BinOp, l, r: parseMultiplicative(c) };
    } else break;
  }
  return l;
}

function parseMultiplicative(c: Cur): Expr {
  let l = parseUnary(c);
  for (;;) {
    const t = peek(c);
    if (isPunct(t, '*') || isPunct(t, '/') || isPunct(t, '%')) {
      c.i++;
      l = { k: 'bin', op: t!.v as BinOp, l, r: parseUnary(c) };
    } else break;
  }
  return l;
}

function parseUnary(c: Cur): Expr {
  let count = 0;
  while (isPunct(peek(c), '-')) {
    c.i++;
    count++;
  }
  let e = parsePower(c);
  while (count-- > 0) e = { k: 'un', op: '-', e };
  return e;
}

/** Python precedence: ** binds tighter than unary minus and is right-associative; 2 ** -1 works. */
function parsePower(c: Cur): Expr {
  enterExpr(c);
  try {
    const l = parsePostfix(c);
    if (isPunct(peek(c), '**')) {
      c.i++;
      return { k: 'bin', op: '**', l, r: parseUnary(c) };
    }
    return l;
  } finally {
    c.depth--;
  }
}

function parsePostfix(c: Cur): Expr {
  let e = parseAtom(c);
  for (;;) {
    const t = peek(c);
    if (isPunct(t, '(')) {
      if (e.k !== 'name') fail(c.line, 'only a named function can be called');
      c.i++;
      const args: Expr[] = [];
      if (!isPunct(peek(c), ')')) {
        for (;;) {
          const a = peek(c);
          const b = c.toks[c.i + 1];
          if (a && a.t === 'ident' && isPunct(b, '=')) {
            fail(c.line, `'${a.v}=' is not an option; options are calls, like ${a.v}(...)`);
          }
          args.push(parseExpr(c));
          if (isPunct(peek(c), ',')) {
            c.i++;
            if (isPunct(peek(c), ')')) break;
            continue;
          }
          break;
        }
      }
      wantPunct(c, ')');
      e = { k: 'call', name: e.v, args, line: c.line };
    } else if (isPunct(t, '[')) {
      c.i++;
      const idx = parseExpr(c);
      wantPunct(c, ']');
      e = { k: 'index', target: e, idx };
    } else break;
  }
  return e;
}

function parseAtom(c: Cur): Expr {
  const t = c.toks[c.i];
  if (!t) fail(c.line, 'expected an expression');
  if (t.t === 'num') { c.i++; return { k: 'num', v: t.n! }; }
  if (t.t === 'str') { c.i++; return { k: 'str', v: t.v }; }
  if (t.t === 'card') { c.i++; return { k: 'card', v: t.v }; }
  if (t.t === 'ident') {
    if (t.v === 'True' || t.v === 'False') { c.i++; return { k: 'bool', v: t.v === 'True' }; }
    c.i++;
    return { k: 'name', v: t.v };
  }
  if (isPunct(t, '(')) {
    c.i++;
    const first = parseExpr(c);
    wantPunct(c, ')');
    return first;
  }
  if (isPunct(t, '[')) {
    c.i++;
    const items: Expr[] = [];
    if (!isPunct(peek(c), ']')) {
      for (;;) {
        items.push(parseExpr(c));
        if (isPunct(peek(c), ',')) {
          c.i++;
          if (isPunct(peek(c), ']')) break;
          continue;
        }
        break;
      }
    }
    wantPunct(c, ']');
    return { k: 'list', items };
  }
  fail(c.line, `unexpected '${t.v}' in expression`);
}

// ---- statements ----

interface Parsed {
  stmt: Stmt;
  block: boolean;
}

function parseStatement(ln: Line): Parsed {
  const c = curOf(ln);
  const first = c.toks[0];
  if (!first) fail(ln.no, 'empty statement');

  if (isWord(first, 'while') || isWord(first, 'until')) {
    c.i = 1;
    const cond = parseExpr(c);
    wantPunct(c, ':');
    if (c.toks[c.i]) fail(ln.no, `put the block on the next indented line, not after ':'`);
    return { stmt: { k: 'loop', cond, until: first.v === 'until', body: [], line: ln.no }, block: true };
  }
  if (isWord(first, 'if')) {
    c.i = 1;
    const cond = parseExpr(c);
    wantPunct(c, ':');
    if (c.toks[c.i]) fail(ln.no, `put the block on the next indented line, not after ':'`);
    return { stmt: { k: 'if', cond, then: [], else: null, line: ln.no }, block: true };
  }
  if (isWord(first, 'else')) fail(ln.no, `'else' without 'if'`);

  const secondTok = c.toks[1];
  const assigns = secondTok !== undefined && secondTok.t === 'punct' && (secondTok.v === '=' || secondTok.v === '+=' || secondTok.v === '-=');
  if (first.t === 'card' && assigns) fail(ln.no, `'${first.v}' is a card literal, not a name`);
  if (first.t === 'ident') {
    const second = secondTok;
    const isAssign = assigns;
    if (isAssign) {
      if (RESERVED.has(first.v)) {
        fail(ln.no, `'${first.v}' is a reserved word and cannot be a name`);
      }
      c.i = 2;
      const expr = parseExpr(c);
      expectEnd(c);
      return {
        stmt: { k: 'assign', name: first.v, op: second.v as '=' | '+=' | '-=', expr, line: ln.no },
        block: false,
      };
    }
    if (isPunct(second, '[')) {
      // `name[index] = expr` (and +=, -=). If what follows the bracket is not
      // an assignment operator, fall back to parsing the statement as an
      // expression (which then reports that it has no effect).
      c.i = 2;
      const index = parseExpr(c);
      if (isPunct(peek(c), ']')) {
        c.i++;
        const opTok = peek(c);
        if (opTok && opTok.t === 'punct' && (opTok.v === '=' || opTok.v === '+=' || opTok.v === '-=')) {
          if (RESERVED.has(first.v)) {
            fail(ln.no, `'${first.v}' is a reserved word and cannot be a name`);
          }
          c.i++;
          const expr = parseExpr(c);
          expectEnd(c);
          return {
            stmt: { k: 'setindex', name: first.v, index, op: opTok.v as '=' | '+=' | '-=', expr, line: ln.no },
            block: false,
          };
        }
      }
      c.i = 0;
    }
    if (isWord(first, 'break')) {
      if (c.toks.length > 1) fail(ln.no, 'break takes no values');
      return { stmt: { k: 'break', line: ln.no }, block: false };
    }
  }

  const expr = parseExpr(c);
  expectEnd(c);
  if (expr.k !== 'call') fail(ln.no, 'expression has no effect; a statement is an assignment or a call');
  return { stmt: { k: 'call', expr, line: ln.no }, block: false };
}

function startsWithElse(ln: Line): boolean {
  const c = curOf(ln);
  return isWord(c.toks[0], 'else');
}

function parseBlock(lines: Line[], start: number, indent: number): [Stmt[], number] {
  const out: Stmt[] = [];
  let i = start;
  while (i < lines.length) {
    const ln = lines[i];
    if (ln.indent < indent) break;
    if (ln.indent > indent) fail(ln.no, 'unexpected indentation');
    const { stmt, block } = parseStatement(ln);
    i++;
    if (block) {
      if (i >= lines.length || lines[i].indent <= indent) fail(ln.no, `expected an indented block after '${ln.text}'`);
      const childIndent = lines[i].indent;
      const [body, ni] = parseBlock(lines, i, childIndent);
      i = ni;
      if (stmt.k === 'loop') stmt.body = body;
      else if (stmt.k === 'if') {
        stmt.then = body;
        if (i < lines.length && lines[i].indent === indent && startsWithElse(lines[i])) {
          const elseLn = lines[i];
          const c = curOf(elseLn);
          if (c.toks.length === 1) fail(elseLn.no, `expected ':' after 'else'`);
          if (!isPunct(c.toks[1], ':')) fail(elseLn.no, `expected ':' after 'else', got '${c.toks[1].v}'`);
          if (c.toks.length > 2) fail(elseLn.no, `put the block on the next indented line, not after 'else:'`);
          i++;
          if (i >= lines.length || lines[i].indent <= indent) fail(elseLn.no, `expected an indented block after 'else:'`);
          const elseIndent = lines[i].indent;
          const [elseBody, ni2] = parseBlock(lines, i, elseIndent);
          stmt.else = elseBody;
          i = ni2;
        }
      }
    }
    out.push(stmt);
  }
  return [out, i];
}

export function parseScript(src: string): Stmt[] {
  if (src.length > MAX_SCRIPT_LENGTH) {
    throw new ScriptError(1, `script is too long (more than ${MAX_SCRIPT_LENGTH} characters)`);
  }
  const lines = splitLines(src);
  if (lines.length === 0) return [];
  const minIndent = Math.min(...lines.map((l) => l.indent));
  if (minIndent > 0) for (const l of lines) l.indent -= minIndent;
  const [stmts, next] = parseBlock(lines, 0, 0);
  if (next < lines.length) fail(lines[next].no, 'unexpected indentation');
  return stmts;
}