// Interpreter (v2, Python-like): AST -> the initial scene plus a list of small
// step operations.
//
// The script runs to completion up front (so every mistake is an error before
// anything plays) and produces `initial` and `steps`. An op carries only what
// changes, so the compiled program is one initial scene plus the ops; the
// player applies each op to get the next scene (see applyOp). While playing it
// holds one live scene; a seek caches every boundary scene in Player.frames so
// scrubbing is O(1) (memory is cheap, the ops stay the source of truth).
//
// Values are numbers, strings, True/False, card literals, lists, stacks,
// notepads and nil. There is no attribute syntax: queries and actions are
// calls, e.g. top(A), len(A), move(A, hand, 1), flip(hand), append(values, i),
// append(pad, "text"); assigning into a list or a notepad line is written
// values[1] = 7, pad[0] += " more".

import { cardRank, cardSuit, isCardLiteral, standardDeck } from './cards.ts';
import {
  BUILTINS,
  MAX_TEXT_LENGTH,
  OPTIONS,
  parseScript,
  ScriptError,
  type CallExpr,
  type Expr,
  type Stmt,
} from './script.ts';

export const DEFAULT_BACK = 'classic-01';
const DEFAULT_TEMPO_MS = 1000;
/** The default share of each step's tempo spent animating, from 0 to 1. */
const DEFAULT_ANIM_FRACTION = 0.8;
export const MAX_LOOP_ITERATIONS = 100000;
export const MAX_STEPS = 5000;
/** Default logical stage size in pixels; a script can change it with canvas(width, height). */
export const DEFAULT_CANVAS_W = 1280;
export const DEFAULT_CANVAS_H = 720;
/** Allowed canvas() width and height bounds. */
export const MIN_CANVAS = 64;
export const MAX_CANVAS = 4096;
/** The default random tilt range for a card landing on a stack, in degrees; 0 is upright. */
export const MIN_TILT_DEG = -10;
export const MAX_TILT_DEG = 20;
/** How many values one list may hold. */
export const MAX_LIST_ITEMS = 2000;

/**
 * A number of degrees on the circular arc from `lo` to `hi`, walking in the
 * increasing direction (clockwise on the table) and wrapping at 360:
 * tilt(45, -175) is the arc 45..185; tilt(20, -10) walks the long way to 350.
 * Equal ends fix the angle; a full turn (tilt(0, 360)) covers the whole circle.
 */
function randomTilt(lo: number, hi: number, random: () => number): number {
  const raw = hi - lo;
  if (raw === 0) return lo;
  const span = ((raw % 360) + 360) % 360 || 360;
  return lo + random() * span;
}

/** What tilt() sets for the moves compiled after it: one fixed angle, or a random range. */
type TiltSetting = { kind: 'fixed'; deg: number } | { kind: 'range'; lo: number; hi: number };

export interface Pt { x: number; y: number }
/** `tilt` is an absolute angle in degrees, 0 upright; it never accumulates. */
export interface CardState { uid: number; lit: string; faceUp: boolean; back: string; tilt: number }
export interface StackState {
  id: number;
  name: string;
  cards: CardState[];
  at: Pt;
  scale: number;
  /** Declaration order across stacks and notepads: lower draws first (behind). */
  order: number;
}
/** Default notepad paper size in stage units at scale 1. */
const NOTEPAD_DEFAULT_W = 360;
const NOTEPAD_DEFAULT_H = 480;

/** A notepad on the table: plain text lines, top line first, written by the script. */
export interface NotepadState {
  id: number;
  name: string;
  at: Pt;
  scale: number;
  /** Base paper dimensions in stage units at scale 1; the drawn sheet is width*scale by height*scale. */
  width: number;
  height: number;
  lines: string[];
  /** Declaration order across stacks and notepads: lower draws first (behind). */
  order: number;
}
export interface FrameState {
  stacks: StackState[];
  notepads: NotepadState[];
}
export type StepOp =
  | { kind: 'move'; uids: number[]; from: number; to: number; landTilts: number[] }
  /** Move the top cards onto another stack while turning the packet over. */
  | { kind: 'flipto'; uids: number[]; from: number; to: number; landTilts: number[] }
  | { kind: 'flip'; stack: number }
  /** Reorder a stack to the uid order picked at compile time. */
  | { kind: 'shuffle'; stack: number; uids: number[] }
  /** Remove stacks and/or notepads from the stage; the objects fly off top-right as they go. */
  | { kind: 'remove'; stacks: number[]; pads: number[] }
  /** Create a stack on the stage mid-script; it flies in from the bottom right. */
  | { kind: 'createStack'; stack: StackState }
  /** Create a notepad on the stage mid-script; it flies in from the bottom right. */
  | { kind: 'createPad'; pad: NotepadState }
  /** Add a line at the bottom of a notepad. */
  | { kind: 'padLine'; pad: number; text: string }
  /** Set line `index` of a notepad, growing it with blank lines when needed. */
  | { kind: 'padSet'; pad: number; index: number; text: string }
  /** Add text to the end of line `index` of a notepad, growing it when needed. */
  | { kind: 'padAdd'; pad: number; index: number; text: string }
  | { kind: 'wait' };
export interface Step {
  op: StepOp;
  tempoMs: number;
  /** Milliseconds of animation at the start of the step: tempoMs x the anim share. */
  animMs: number;
}

/** Ops that draw a transition (move, flipto, flip, shuffle, remove). */
export function opAnimates(op: StepOp): boolean {
  return (
    op.kind === 'move' ||
    op.kind === 'flipto' ||
    op.kind === 'flip' ||
    op.kind === 'shuffle' ||
    op.kind === 'remove' ||
    op.kind === 'createStack' ||
    op.kind === 'createPad'
  );
}

/** An animating op whose compiled animMs is above zero has a motion phase. */
export function stepHasAnimation(st: Step): boolean {
  return opAnimates(st.op) && st.animMs > 0;
}
export interface StageSize {
  width: number;
  height: number;
}

export interface Compiled {
  initial: FrameState;
  steps: Step[];
  /** Logical stage size in pixels (default 1280x720; set by canvas(width, height)). */
  stage: StageSize;
}
/** The calls that take option calls (at, scale, back, face) inside their arguments. */
const OPTION_TAKERS = new Set(['deck', 'notepad', 'standard']);

export interface CompileOpts {
  /** Known back names; when given, an unknown `back` name is a compile error. */
  backs?: Iterable<string>;
  /** Cap on the number of steps a script may produce (default MAX_STEPS). */
  maxSteps?: number;
  /** Compile-time randomness (tilt ranges, shuffle), a function returning [0, 1); default Math.random. */
  random?: () => number;
}

export function stackOf(frame: FrameState, id: number): StackState {
  const s = frame.stacks.find((x) => x.id === id);
  if (!s) throw new Error(`no stack with id ${id}`);
  return s;
}

function replaceStack(frame: FrameState, id: number, cards: CardState[]): FrameState {
  return { ...frame, stacks: frame.stacks.map((s) => (s.id === id ? { ...s, cards } : s)) };
}

function notepadOf(frame: FrameState, id: number): NotepadState {
  const p = frame.notepads.find((x) => x.id === id);
  if (!p) throw new Error(`no notepad with id ${id}`);
  return p;
}

function replaceNotepad(frame: FrameState, id: number, lines: string[]): FrameState {
  return { ...frame, notepads: frame.notepads.map((p) => (p.id === id ? { ...p, lines } : p)) };
}

/** Line `index` of `lines`, grown with blank lines up to it; callers resolved index >= 0. */
function withLine(lines: string[], index: number): string[] {
  const next = lines.slice();
  while (next.length <= index) next.push('');
  return next;
}

/**
 * Apply one step op to a scene and return the next scene. Pure: the frame
 * given is never mutated, and everything the op does not touch is shared.
 */
export function applyOp(frame: FrameState, op: StepOp): FrameState {
  switch (op.kind) {
    case 'wait':
      return frame;
    case 'move': {
      const uids = new Set(op.uids);
      const from = stackOf(frame, op.from);
      const to = stackOf(frame, op.to);
      // Every moved card gets its landing tilt; cards already on the stack keep theirs.
      const moving = from.cards
        .filter((c) => uids.has(c.uid))
        .map((c, i) => ({ ...c, tilt: op.landTilts[i] }));
      const rest = from.cards.filter((c) => !uids.has(c.uid));
      const next = replaceStack(frame, op.from, rest);
      return replaceStack(next, op.to, moving.concat(to.cards));
    }
    case 'flipto': {
      const uids = new Set(op.uids);
      const from = stackOf(frame, op.from);
      const to = stackOf(frame, op.to);
      // The picked packet turns over as it travels: its order reverses and every
      // card toggles its facing. Every card takes its landing tilt; cards already
      // on the destination keep theirs.
      const tilts = new Map(op.uids.map((uid, i) => [uid, op.landTilts[i]]));
      const landed = from.cards
        .filter((c) => uids.has(c.uid))
        .reverse()
        .map((c) => ({ ...c, faceUp: !c.faceUp, tilt: tilts.get(c.uid)! }));
      const rest = from.cards.filter((c) => !uids.has(c.uid));
      const next = replaceStack(frame, op.from, rest);
      return replaceStack(next, op.to, landed.concat(to.cards));
    }
    case 'remove': {
      const stacks = new Set(op.stacks);
      const pads = new Set(op.pads);
      return {
        stacks: frame.stacks.filter((s) => !stacks.has(s.id)),
        notepads: frame.notepads.filter((p) => !pads.has(p.id)),
      };
    }
    case 'createStack': {
      return { ...frame, stacks: [...frame.stacks, op.stack] };
    }
    case 'createPad': {
      return { ...frame, notepads: [...frame.notepads, op.pad] };
    }
    case 'flip': {
      // Flipping takes no new angle: it mirrors each card's tilt (+x <-> -x).
      const cards = stackOf(frame, op.stack).cards.slice().reverse().map((c) => ({ ...c, faceUp: !c.faceUp, tilt: c.tilt === 0 ? 0 : -c.tilt }));
      return replaceStack(frame, op.stack, cards);
    }
    case 'shuffle': {
      const byUid = new Map(stackOf(frame, op.stack).cards.map((c) => [c.uid, c]));
      // Shuffling straightens the pile: every card lands square again.
      const cards = op.uids.map((uid) => ({ ...byUid.get(uid)!, tilt: 0 }));
      return replaceStack(frame, op.stack, cards);
    }
    case 'padLine': {
      const lines = [...notepadOf(frame, op.pad).lines, op.text];
      return replaceNotepad(frame, op.pad, lines);
    }
    case 'padSet': {
      const lines = withLine(notepadOf(frame, op.pad).lines, op.index);
      lines[op.index] = op.text;
      return replaceNotepad(frame, op.pad, lines);
    }
    case 'padAdd': {
      const lines = withLine(notepadOf(frame, op.pad).lines, op.index);
      lines[op.index] = lines[op.index] + op.text;
      return replaceNotepad(frame, op.pad, lines);
    }
  }
}

type Val =
  | { k: 'num'; n: number }
  | { k: 'str'; s: string }
  | { k: 'bool'; b: boolean }
  | { k: 'card'; lit: string; face?: boolean }
  | { k: 'nil' }
  | { k: 'list'; items: Val[] }
  | { k: 'stack'; id: number }
  | { k: 'pad'; id: number }
  | { k: 'face'; up: boolean }
  | { k: 'none' }
  | { k: 'all' };

function valKind(v: Val): string {
  switch (v.k) {
    case 'num': return 'a number';
    case 'str': return 'a string';
    case 'bool': return 'True/False';
    case 'card': return 'a card';
    case 'nil': return 'nil';
    case 'list': return 'a list';
    case 'stack': return 'a stack';
    case 'pad': return 'a notepad';
    case 'face': return 'UP/DOWN';
    case 'none': return 'None';
    case 'all': return "'all'";
  }
}

function stackName(s: StackState): string {
  return s.name ? `stack '${s.name}'` : 'the stack';
}

function showVal(v: Val): string {
  switch (v.k) {
    case 'num': return String(v.n);
    case 'str': return v.s;
    case 'bool': return v.b ? 'True' : 'False';
    case 'card': return v.lit;
    case 'nil': return 'nil';
    case 'list': return '[' + v.items.map(showVal).join(', ') + ']';
    case 'stack': return '<stack>';
    case 'pad': return '<notepad>';
    case 'face': return v.up ? 'UP' : 'DOWN';
    case 'none': return 'None';
    case 'all': return 'all';
  }
}

/** A value for an error message about a wrong type: the number itself, otherwise its kind. */
function describe(v: Val): string {
  return v.k === 'num' ? String(v.n) : valKind(v);
}

/** Values that can be joined into text: number, string, True/False, card. */
function isTextLike(v: Val): boolean {
  return v.k === 'num' || v.k === 'str' || v.k === 'bool' || v.k === 'card';
}

/** fnmatch-style full match: * is any sequence (including empty), ? is one character. */
function wildcardMatch(text: string, pattern: string): boolean {
  let ti = 0;
  let pi = 0;
  let star = -1;
  let mark = 0;
  while (ti < text.length) {
    if (pi < pattern.length && (pattern[pi] === '?' || pattern[pi] === text[ti])) {
      ti++;
      pi++;
    } else if (pi < pattern.length && pattern[pi] === '*') {
      star = pi++;
      mark = ti;
    } else if (star !== -1) {
      pi = star + 1;
      mark++;
      ti = mark;
    } else return false;
  }
  while (pi < pattern.length && pattern[pi] === '*') pi++;
  return pi === pattern.length;
}

class Interp {
  private nextUid = 1;
  private nextStackId = 1;
  private nextPadId = 1;
  /** Shared declaration order for stacks and notepads (draw depth). */
  private nextOrder = 0;
  private tempoMs = DEFAULT_TEMPO_MS;
  private animFraction = DEFAULT_ANIM_FRACTION;
  private tiltSetting: TiltSetting = { kind: 'range', lo: MIN_TILT_DEG, hi: MAX_TILT_DEG };
  private stage: StageSize = { width: DEFAULT_CANVAS_W, height: DEFAULT_CANVAS_H };
  private canvasSet = false;
  private scene: FrameState = { stacks: [], notepads: [] };
  private initialScene: FrameState | null = null;
  private vars = new Map<string, Val>();
  /** Names of removed objects, so later references give a line-numbered error. */
  private removedStacks = new Map<number, string>();
  private removedPads = new Map<number, string>();
  /** New objects not yet bound by their assignment, with the line that created them. */
  private unnamedStacks = new Map<number, number>();
  private unnamedPads = new Map<number, number>();
  private steps: Step[] = [];
  private loopIterations = 0;
  /** Line of a break waiting to be consumed by a loop, or null. */
  private breakLine: number | null = null;
  private readonly backs?: Set<string>;
  private readonly maxSteps: number;
  private readonly random: () => number;

  constructor(opts: CompileOpts) {
    if (opts.backs) this.backs = new Set(opts.backs);
    this.maxSteps = opts.maxSteps ?? MAX_STEPS;
    this.random = opts.random ?? Math.random;
  }

  run(stmts: Stmt[]): Compiled {
    this.execBlock(stmts);
    if (this.breakLine !== null) {
      this.err(this.breakLine, `'break' is only allowed inside a loop`);
    }
    const unnamedStack = [...this.unnamedStacks.values()][0];
    if (unnamedStack !== undefined) this.err(unnamedStack, `deck() must be assigned to a name, like A = deck([...])`);
    const unnamedPad = [...this.unnamedPads.values()][0];
    if (unnamedPad !== undefined) this.err(unnamedPad, `notepad() must be assigned to a name, like pad = notepad(...)`);
    return { initial: this.initialScene ?? this.scene, steps: this.steps, stage: { ...this.stage } };
  }

  private err(line: number, msg: string): never {
    throw new ScriptError(line, msg);
  }

  private step(op: StepOp, line: number, timing?: { tempoMs: number; animFraction: number }): void {
    if (this.steps.length >= this.maxSteps) {
      this.err(line, `script produced more than ${this.maxSteps} steps`);
    }
    if (this.initialScene === null) this.initialScene = this.scene;
    this.scene = applyOp(this.scene, op);
    const tempoMs = timing ? timing.tempoMs : this.tempoMs;
    // anim is a share of the step's tempo, rounded to whole milliseconds (the
    // share is 0..1, so rounding can never push the flight past the tempo);
    // wait() passes 0 so it never animates.
    const animMs = Math.round(tempoMs * (timing ? timing.animFraction : this.animFraction));
    this.steps.push({ op, tempoMs, animMs });
  }

  /** Runs statements in order; returns true when a `break` wants to leave the enclosing loop. */
  private execBlock(stmts: Stmt[]): boolean {
    for (const st of stmts) if (this.exec(st)) return true;
    return false;
  }

  private exec(st: Stmt): boolean {
    switch (st.k) {
      case 'assign': {
        let v: Val;
        if (st.op === '=') {
          v = this.eval(st.expr, st.line);
        } else {
          const cur = this.vars.get(st.name);
          if (!cur) this.err(st.line, `unknown name '${st.name}'`);
          const rhs = this.eval(st.expr, st.line);
          v = st.op === '+=' ? this.add(cur, rhs, st.line, '+=') : this.sub(cur, rhs, st.line, '-=');
        }
        this.bind(st.name, v, st.line);
        return false;
      }
      case 'loop': {
        for (;;) {
          const c = this.eval(st.cond, st.line);
          if (c.k !== 'bool') {
            this.err(st.line, `'${st.until ? 'until' : 'while'}' needs a True/False condition, got ${valKind(c)}`);
          }
          if (st.until ? c.b : !c.b) break;
          this.loopIterations++;
          if (this.loopIterations > MAX_LOOP_ITERATIONS) {
            this.err(st.line, `loop ran too long (more than ${MAX_LOOP_ITERATIONS} iterations)`);
          }
          if (this.execBlock(st.body)) {
            // This loop consumes the break; a break only ever leaves the innermost loop.
            this.breakLine = null;
            break;
          }
        }
        return false;
      }
      case 'if': {
        const c = this.eval(st.cond, st.line);
        if (c.k !== 'bool') this.err(st.line, `'if' needs a True/False condition, got ${valKind(c)}`);
        return this.execBlock(c.b ? st.then : st.else ?? []);
      }
      case 'break': {
        this.breakLine = st.line;
        return true;
      }
      case 'call': {
        this.evalCall(st.expr);
        return false;
      }
      case 'setindex': {
        const target = this.vars.get(st.name);
        if (!target) this.err(st.line, `unknown name '${st.name}'`);
        if (target.k !== 'list' && target.k !== 'pad') {
          this.err(st.line, `cannot assign into ${valKind(target)}; only a list or a notepad takes an index assignment`);
        }
        const idx = this.eval(st.index, st.line);
        if (target.k === 'pad') {
          const np = this.padArg(target, st.line, 'notepad');
          const j = this.indexOf(idx, np.lines.length, st.line, 'a notepad');
          if (st.op === '-=') this.err(st.line, `'-=' needs a number, got a string`);
          const text = this.displayable(this.eval(st.expr, st.line), st.line, 'a notepad line');
          if (st.op === '=') this.step({ kind: 'padSet', pad: np.id, index: j, text }, st.line);
          else this.step({ kind: 'padAdd', pad: np.id, index: j, text }, st.line);
          return false;
        }
        const j = this.indexOf(idx, target.items.length, st.line, 'a list');
        if (j >= MAX_LIST_ITEMS) this.err(st.line, `a list holds at most ${MAX_LIST_ITEMS} values`);
        const rhs = this.eval(st.expr, st.line);
        while (target.items.length <= j) target.items.push({ k: 'nil' });
        if (st.op === '=') target.items[j] = rhs;
        else if (st.op === '+=') target.items[j] = this.add(target.items[j], rhs, st.line, '+=');
        else target.items[j] = this.sub(target.items[j], rhs, st.line, '-=');
        return false;
      }
    }
  }

  private bind(name: string, v: Val, line: number): void {
    const prev = this.vars.get(name);
    if (prev && (prev.k === 'stack' || prev.k === 'pad') && !(v.k === prev.k && v.id === prev.id)) {
      const live = prev.k === 'stack'
        ? this.scene.stacks.find((x) => x.id === prev.id)
        : this.scene.notepads.find((x) => x.id === prev.id);
      if (live) {
        let other = 0;
        for (const [n, val] of this.vars) {
          if (n !== name && val.k === prev.k && val.id === prev.id) other++;
        }
        if (other === 0) {
          const what = prev.k === 'stack'
            ? (live.name ? `stack '${live.name}'` : 'the stack')
            : (live.name ? `notepad '${live.name}'` : 'the notepad');
          this.err(line, `cannot reassign '${name}': it is the last name for ${what}`);
        }
      }
    }
    if (v.k === 'stack') {
      const s = this.scene.stacks.find((x) => x.id === v.id);
      if (s && s.name === '') {
        s.name = name;
        this.unnamedStacks.delete(v.id);
      }
    } else if (v.k === 'pad') {
      const np = this.scene.notepads.find((x) => x.id === v.id);
      if (np && np.name === '') {
        np.name = name;
        this.unnamedPads.delete(v.id);
      }
    }
    this.vars.set(name, v);
  }

  /** Resolves an index written in a script against a sequence of `len` items; negative counts from the end. */
  private indexOf(v: Val, len: number, line: number, what: string): number {
    if (v.k !== 'num' || !Number.isInteger(v.n)) {
      this.err(line, `an index must be a whole number, got ${describe(v)}`);
    }
    let i = v.n;
    if (i < 0) i += len;
    if (i < 0) this.err(line, `index ${v.n} is out of range for ${what} of ${len}`);
    return i;
  }

  /** Reads `target[index]` for a list, string or notepad; past either end gives nil. */
  private readIndex(target: Val, index: number, line: number): Val {
    if (target.k === 'list') {
      const i = index < 0 ? index + target.items.length : index;
      if (i < 0 || i >= target.items.length) return { k: 'nil' };
      return target.items[i];
    }
    if (target.k === 'str') {
      const i = index < 0 ? index + target.s.length : index;
      if (i < 0 || i >= target.s.length) return { k: 'nil' };
      return { k: 'str', s: target.s[i] };
    }
    if (target.k === 'pad') {
      const lines = this.padArg(target, line, 'index').lines;
      const i = index < 0 ? index + lines.length : index;
      if (i < 0 || i >= lines.length) return { k: 'nil' };
      return { k: 'str', s: lines[i] };
    }
    this.err(line, `cannot index ${valKind(target)}; only lists, strings and notepads can be indexed`);
  }

  /** The source stack, destination stack and card count shared by move() and flipto(). */
  private pickedArgs(
    pos: Val[],
    opts: Map<string, Val[]>,
    line: number,
    fn: string,
  ): { src: StackState; dst: StackState; want: number } {
    if (opts.size > 0) this.err(line, `${fn}() takes no options`);
    if (pos.length < 2 || pos.length > 3) {
      this.err(line, `${fn}() takes a source stack, a destination stack and an optional count`);
    }
    const src = this.stackArg(pos[0], line, fn);
    const dst = this.stackArg(pos[1], line, fn);
    if (src.id === dst.id) this.err(line, `${fn}(): source and destination are the same stack`);
    if (src.cards.length === 0) this.err(line, `${fn}(): ${stackName(src)} is empty`);
    let want = src.cards.length;
    const third = pos[2];
    if (third && third.k !== 'all') {
      if (third.k !== 'num') this.err(line, `${fn}(): the count must be a number or all, got ${valKind(third)}`);
      if (!Number.isInteger(third.n) || third.n < 1) {
        this.err(line, `${fn}(): the count must be a positive whole number, got ${showVal(third)}`);
      }
      want = third.n;
    }
    if (want > src.cards.length) {
      this.err(line, `${fn}(): ${stackName(src)} has ${src.cards.length} card${src.cards.length === 1 ? '' : 's'}, cannot move ${want}`);
    }
    return { src, dst, want };
  }

  /** Two finite numbers greater than 0, for notepad(size(w, h)). */
  private sizeOf(args: Val[], line: number): { width: number; height: number } {
    if (args.length !== 2) this.err(line, `notepad(): size needs two numbers`);
    for (const a of args) {
      if (a.k !== 'num' || !Number.isFinite(a.n) || a.n <= 0) {
        this.err(line, `notepad(): size needs numbers greater than 0, got ${describe(a)}`);
      }
    }
    return { width: (args[0] as { n: number }).n, height: (args[1] as { n: number }).n };
  }

  private stackArg(v: Val, line: number, fn: string): StackState {
    if (v.k !== 'stack') this.err(line, `${fn}(): expected a stack, got ${valKind(v)}`);
    const s = this.scene.stacks.find((x) => x.id === v.id);
    if (!s) {
      const name = this.removedStacks.get(v.id);
      this.err(line, `${fn}(): ${name ? `stack '${name}'` : 'the stack'} was removed`);
    }
    return s;
  }

  private padArg(v: Val, line: number, fn: string): NotepadState {
    if (v.k !== 'pad') this.err(line, `${fn}(): expected a notepad, got ${valKind(v)}`);
    const np = this.scene.notepads.find((x) => x.id === v.id);
    if (!np) {
      const name = this.removedPads.get(v.id);
      this.err(line, `${fn}(): ${name ? `notepad '${name}'` : 'the notepad'} was removed`);
    }
    return np;
  }

  private settingCheck(name: string, line: number): void {
    if (this.steps.length > 0) this.err(line, `${name}() is a setting and must come before the first action`);
  }

  private evalCall(e: CallExpr): Val {
    const name = e.name;
    if (!BUILTINS.has(name)) {
      if (OPTIONS.has(name)) {
        this.err(e.line, `${name}() is an option; it goes inside a call that takes it, like deck(..., ${name}(...))`);
      }
      this.err(e.line, this.vars.has(name) ? `'${name}' is not a function` : `unknown function '${name}'`);
    }
    const pos: Val[] = [];
    const opts = new Map<string, Val[]>();
    for (const a of e.args) {
      if (a.k === 'call' && OPTIONS.has(a.name)) {
        if (opts.has(a.name)) this.err(e.line, `${name}(): option '${a.name}' given twice`);
        if (a.args.some((x) => x.k === 'call' && OPTIONS.has(x.name))) {
          this.err(e.line, `${a.name}() takes values, not options`);
        }
        opts.set(a.name, a.args.map((x) => this.eval(x, e.line)));
      } else {
        pos.push(this.eval(a, e.line));
      }
    }
    if (opts.size > 0 && !OPTION_TAKERS.has(name)) {
      this.err(e.line, `${name}() takes no options, got ${[...opts.keys()].join(', ')}`);
    }
    return this.builtin(name, pos, opts, e.line);
  }

  private builtin(name: string, pos: Val[], opts: Map<string, Val[]>, line: number): Val {
    switch (name) {
      case 'deck': return this.fnDeck(pos, opts, line);
      case 'standard': return this.fnStandard(pos, opts, line);
      case 'notepad': {
        for (const k of opts.keys()) if (k !== 'at' && k !== 'scale' && k !== 'size') this.err(line, `notepad(): unknown option '${k}'`);
        if (pos.length > 0) this.err(line, `notepad() takes no positional values`);
        const at = opts.has('at') ? this.pointOf(opts.get('at')!, line, 'notepad', 'at') : { x: 0, y: 0 };
        const scale = opts.has('scale') ? this.scaleOf(opts.get('scale')!, line, 'notepad') : 1;
        const size = opts.has('size')
          ? this.sizeOf(opts.get('size')!, line)
          : { width: NOTEPAD_DEFAULT_W, height: NOTEPAD_DEFAULT_H };
        const np: NotepadState = { id: this.nextPadId++, name: '', at, scale, width: size.width, height: size.height, lines: [], order: this.nextOrder++ };
        this.unnamedPads.set(np.id, line);
        if (this.steps.length > 0) {
          this.step({ kind: 'createPad', pad: np }, line);
        } else {
          this.scene = { ...this.scene, notepads: [...this.scene.notepads, np] };
        }
        return { k: 'pad', id: np.id };
      }
      case 'tempo': {
        // Not a layout setting: may be called at any point and changes the
        // timing of every step compiled after it.
        this.tempoMs = this.msArg(pos, opts, line, 'tempo');
        return { k: 'none' };
      }
      case 'anim': {
        // Share of each step's tempo spent animating: 0 = instant, 1 = the
        // whole step. May be called anywhere; applies to steps compiled after it.
        if (pos.length !== 1 || opts.size > 0) this.err(line, `anim() takes one number from 0 to 1`);
        const v = pos[0];
        if (v.k !== 'num' || !Number.isFinite(v.n)) {
          this.err(line, `anim() needs a number from 0 to 1, got ${describe(v)}`);
        }
        if (v.n < 0 || v.n > 1) this.err(line, `anim() needs a number from 0 to 1, got ${v.n}`);
        this.animFraction = v.n;
        return { k: 'none' };
      }
      case 'canvas': {
        this.settingCheck('canvas', line);
        if (this.canvasSet) this.err(line, `canvas() may only be called once`);
        if (pos.length !== 2) this.err(line, `canvas() takes a width and a height, like canvas(1280, 720)`);
        for (const v of pos) {
          if (v.k !== 'num' || !Number.isFinite(v.n) || !Number.isInteger(v.n)) {
            this.err(line, `canvas() needs whole numbers for width and height, got ${describe(v)}`);
          }
        }
        const [wv, hv] = pos;
        if (wv.k !== 'num' || hv.k !== 'num') throw new Error('unreachable');
        const width = wv.n;
        const height = hv.n;
        if (width < MIN_CANVAS || width > MAX_CANVAS || height < MIN_CANVAS || height > MAX_CANVAS) {
          this.err(line, `canvas() needs width and height from ${MIN_CANVAS} to ${MAX_CANVAS}, got ${width} by ${height}`);
        }
        this.stage = { width, height };
        this.canvasSet = true;
        return { k: 'none' };
      }
      case 'wait': {
        const n = this.msArg(pos, opts, line, 'wait');
        this.step({ kind: 'wait' }, line, { tempoMs: n, animFraction: 0 });
        return { k: 'none' };
      }
      case 'tilt': {
        // Not a layout setting: may be called at any point and changes the
        // tilt every move compiled after it lands its top card at.
        if (pos.length !== 1 && pos.length !== 2) {
          this.err(line, `tilt() takes one angle for a fixed tilt, like tilt(20), or two for a random range, like tilt(-10, 20)`);
        }
        const degs = pos.map((v) => {
          if (v.k !== 'num' || !Number.isFinite(v.n)) {
            this.err(line, `tilt() needs finite numbers of degrees, got ${describe(v)}`);
          }
          return v.n;
        });
        if (degs.length === 1) this.tiltSetting = { kind: 'fixed', deg: degs[0] };
        else this.tiltSetting = { kind: 'range', lo: degs[0], hi: degs[1] };
        return { k: 'none' };
      }
      case 'move':
      case 'flipto': {
        const { src, dst, want } = this.pickedArgs(pos, opts, line, name);
        const taken = src.cards.slice(0, want);
        // A flipto lands the packet reversed, so its tilt draws follow the
        // landed order (old bottom first). Under the same random stream that
        // makes flipto(A, B) identical to flip(A) then move(A, B).
        const landTilts =
          name === 'flipto'
            ? [...taken].reverse().map(() => this.nextLandTilt()).reverse()
            : taken.map(() => this.nextLandTilt());
        this.step({
          kind: name === 'move' ? 'move' : 'flipto',
          uids: taken.map((c) => c.uid),
          from: src.id,
          to: dst.id,
          landTilts,
        }, line);
        return { k: 'none' };
      }
      case 'remove': {
        if (opts.size > 0 || pos.length === 0) this.err(line, `remove() takes one or more stacks or notepads`);
        const stacks: number[] = [];
        const pads: number[] = [];
        for (const target of pos) {
          if (target.k === 'stack') {
            if (this.removedStacks.has(target.id)) {
              const name = this.removedStacks.get(target.id);
              this.err(line, `remove(): ${name ? `stack '${name}'` : 'the stack'} was removed`);
            }
            const s = this.scene.stacks.find((x) => x.id === target.id);
            if (!s) this.err(line, `remove(): the stack was removed`);
            this.removedStacks.set(s.id, s.name);
            stacks.push(s.id);
          } else if (target.k === 'pad') {
            if (this.removedPads.has(target.id)) {
              const name = this.removedPads.get(target.id);
              this.err(line, `remove(): ${name ? `notepad '${name}'` : 'the notepad'} was removed`);
            }
            const np = this.scene.notepads.find((x) => x.id === target.id);
            if (!np) this.err(line, `remove(): the notepad was removed`);
            this.removedPads.set(np.id, np.name);
            pads.push(np.id);
          } else {
            this.err(line, `remove() takes stacks or notepads, got ${valKind(target)}`);
          }
        }
        this.step({ kind: 'remove', stacks, pads }, line);
        return { k: 'none' };
      }
      case 'flip': {
        if (pos.length !== 1 || opts.size > 0) this.err(line, `flip() takes one stack`);
        const s = this.stackArg(pos[0], line, 'flip');
        if (s.cards.length === 0) this.err(line, `flip(): ${stackName(s)} is empty`);
        this.step({ kind: 'flip', stack: s.id }, line);
        return { k: 'none' };
      }
      case 'shuffle': {
        if (pos.length !== 1 || opts.size > 0) this.err(line, `shuffle() takes one stack`);
        const s = this.stackArg(pos[0], line, 'shuffle');
        // Unbiased Fisher-Yates; the resulting uid order is fixed at compile time.
        const cards = s.cards.slice();
        for (let i = cards.length - 1; i > 0; i--) {
          const j = Math.floor(this.random() * (i + 1));
          [cards[i], cards[j]] = [cards[j], cards[i]];
        }
        this.step({ kind: 'shuffle', stack: s.id, uids: cards.map((c) => c.uid) }, line);
        return { k: 'none' };
      }
      case 'top': {
        if (pos.length !== 1 || opts.size > 0) this.err(line, `top() takes one stack`);
        const s = this.stackArg(pos[0], line, 'top');
        if (s.cards.length === 0) return { k: 'nil' };
        return { k: 'card', lit: s.cards[0].lit };
      }
      case 'len': {
        if (pos.length !== 1 || opts.size > 0) this.err(line, `len() takes one value`);
        const v = pos[0];
        if (v.k === 'stack') return { k: 'num', n: this.stackArg(v, line, 'len').cards.length };
        if (v.k === 'pad') return { k: 'num', n: this.padArg(v, line, 'len').lines.length };
        if (v.k === 'list') return { k: 'num', n: v.items.length };
        if (v.k === 'str') return { k: 'num', n: v.s.length };
        this.err(line, `len() needs a stack, a list, a string or a notepad, got ${valKind(v)}`);
      }
      case 'suit': {
        if (pos.length !== 1 || opts.size > 0) this.err(line, `suit() takes one card`);
        if (pos[0].k !== 'card') this.err(line, `suit() needs a card, got ${valKind(pos[0])}`);
        const s = cardSuit(pos[0].lit);
        return s === null ? { k: 'nil' } : { k: 'str', s };
      }
      case 'rank': {
        if (pos.length !== 1 || opts.size > 0) this.err(line, `rank() takes one card`);
        if (pos[0].k !== 'card') this.err(line, `rank() needs a card, got ${valKind(pos[0])}`);
        return { k: 'num', n: cardRank(pos[0].lit) };
      }
      case 'matches': {
        if (opts.size > 0 || pos.length !== 2) this.err(line, `matches() takes a card and a string pattern`);
        if (pos[0].k !== 'card') this.err(line, `matches(): expected a card, got ${valKind(pos[0])}`);
        if (pos[1].k !== 'str') this.err(line, `matches(): the pattern must be a string, got ${valKind(pos[1])}`);
        return { k: 'bool', b: wildcardMatch(pos[0].lit, pos[1].s) };
      }
      case 'split': {
        if (opts.size > 0 || pos.length !== 2) this.err(line, `split() takes a string and a separator`);
        if (pos[0].k !== 'str') this.err(line, `split(): expected a string, got ${valKind(pos[0])}`);
        if (pos[1].k !== 'str') this.err(line, `split(): the separator must be a string, got ${valKind(pos[1])}`);
        if (pos[1].s === '') this.err(line, `split() needs a non-empty separator`);
        const parts = pos[0].s.split(pos[1].s);
        if (parts.length > MAX_LIST_ITEMS) {
          this.err(line, `split() makes more than ${MAX_LIST_ITEMS} values`);
        }
        return { k: 'list', items: parts.map((s) => ({ k: 'str' as const, s })) };
      }
      case 'join': {
        if (opts.size > 0 || pos.length !== 2) this.err(line, `join() takes a list and a separator`);
        if (pos[0].k !== 'list') this.err(line, `join(): expected a list, got ${valKind(pos[0])}`);
        if (pos[1].k !== 'str') this.err(line, `join(): the separator must be a string, got ${valKind(pos[1])}`);
        const pieces: string[] = [];
        for (const v of pos[0].items) {
          if (isTextLike(v)) pieces.push(showVal(v));
          else this.err(line, `join() cannot join ${valKind(v)}`);
        }
        const out = pieces.join(pos[1].s);
        if (out.length > MAX_TEXT_LENGTH) this.err(line, `text is too long (more than ${MAX_TEXT_LENGTH} characters)`);
        return { k: 'str', s: out };
      }
      case 'append': {
        if (opts.size > 0 || pos.length !== 2) this.err(line, `append() takes a list or a notepad and a value`);
        const target = pos[0];
        if (target.k === 'pad') {
          const np = this.padArg(target, line, 'append');
          const text = this.displayable(pos[1], line, 'append()');
          this.step({ kind: 'padLine', pad: np.id, text }, line);
          return { k: 'none' };
        }
        if (target.k === 'list') {
          if (target.items.length >= MAX_LIST_ITEMS) {
            this.err(line, `append(): a list holds at most ${MAX_LIST_ITEMS} values`);
          }
          target.items.push(pos[1]);
          return { k: 'none' };
        }
        this.err(line, `append(): expected a list or a notepad, got ${valKind(target)}`);
      }
      case 'up':
      case 'down': {
        if (opts.size > 0 || pos.length === 0) this.err(line, `${name}() takes one or more card literals`);
        const face = name === 'up';
        const items: Val[] = pos.map((v) => {
          if (v.k !== 'card') this.err(line, `${name}(): expected cards, got ${valKind(v)}`);
          return { k: 'card', lit: v.lit, face };
        });
        return { k: 'list', items };
      }
    }
    this.err(line, `unknown function '${name}'`);
  }

  private fnStandard(pos: Val[], opts: Map<string, Val[]>, line: number): Val {
    for (const k of opts.keys()) if (k !== 'face') this.err(line, `standard(): unknown option '${k}'`);
    if (pos.length !== 1) this.err(line, `standard() takes 52 or 54`);
    const n = pos[0];
    if (n.k !== 'num' || (n.n !== 52 && n.n !== 54)) {
      this.err(line, `standard(): expected 52 or 54, got ${describe(n)}`);
    }
    let faceUp = false;
    if (opts.has('face')) faceUp = this.faceOf(opts.get('face')!, line, 'standard');
    const lits = standardDeck(n.n as 52 | 54);
    if (faceUp) lits.reverse();
    return { k: 'list', items: lits.map((lit) => (faceUp ? { k: 'card', lit, face: true } : { k: 'card', lit })) };
  }

  private fnDeck(pos: Val[], opts: Map<string, Val[]>, line: number): Val {
    for (const k of opts.keys()) {
      if (k !== 'at' && k !== 'scale' && k !== 'back') {
        const hint = k === 'face' ? '; put the facing on the cards with up(...)/down(...), or use standard(54, face(UP))' : '';
        this.err(line, `deck(): unknown option '${k}'${hint}`);
      }
    }
    const back = opts.has('back') ? this.backOf(opts.get('back')!, line, 'deck') : DEFAULT_BACK;
    if (this.backs && !this.backs.has(back)) this.err(line, `unknown back '${back}'`);
    let at: Pt | null = null;
    if (opts.has('at')) at = this.pointOf(opts.get('at')!, line, 'deck', 'at');
    const scale = opts.has('scale') ? this.scaleOf(opts.get('scale')!, line, 'deck') : 1;
    if (pos.length !== 1) this.err(line, `deck() takes one list of cards`);

    const arg = pos[0];
    if (arg.k === 'num') {
      this.err(line, `deck() takes a list of cards; for a standard deck write standard(${arg.n})`);
    }
    if (arg.k !== 'list') this.err(line, `deck() needs a list of cards, got ${valKind(arg)}`);

    const specs: { lit: string; face?: boolean }[] = [];
    const walk = (v: Val): void => {
      if (v.k === 'card') {
        if (!isCardLiteral(v.lit)) this.err(line, `deck(): '${v.lit}' is not a card`);
        specs.push({ lit: v.lit, face: v.face });
      } else if (v.k === 'list') {
        for (const it of v.items) walk(it);
      } else {
        this.err(line, `deck(): a deck list holds cards, got ${valKind(v)}`);
      }
    };
    walk(arg);
    const cards: CardState[] = specs.map((c) => ({ uid: this.nextUid++, lit: c.lit, faceUp: c.face ?? false, back, tilt: 0 }));

    const idx = this.scene.stacks.length;
    const id = this.nextStackId++;
    const st: StackState = { id, name: '', cards, at: at ?? { x: 240 + idx * 240, y: 430 }, scale, order: this.nextOrder++ };
    this.unnamedStacks.set(id, line);
    if (this.steps.length > 0) {
      this.step({ kind: 'createStack', stack: st }, line);
    } else {
      this.scene = { ...this.scene, stacks: [...this.scene.stacks, st] };
    }
    return { k: 'stack', id };
  }

  private faceOf(vals: Val[], line: number, fn: string): boolean {
    if (vals.length === 1 && vals[0].k === 'face') return vals[0].up;
    this.err(line, `${fn}(): face needs UP or DOWN, like face(UP)`);
  }

  private backOf(vals: Val[], line: number, fn: string): string {
    if (vals.length === 1 && vals[0].k === 'str') {
      // With no back list to check against (a bare compile), at least hold the
      // name to the shape of a back name so it cannot build a path.
      if (!this.backs && !/^[a-z0-9][a-z0-9-]*$/.test(vals[0].s)) {
        this.err(line, `${fn}(): back needs a name of lowercase letters, digits and dashes, like back("classic-01")`);
      }
      return vals[0].s;
    }
    this.err(line, `${fn}(): back needs one string, like back("classic-01")`);
  }

  private pointOf(vals: Val[], line: number, fn: string, opt: string): Pt {
    if (vals.length !== 2) this.err(line, `${fn}(): ${opt} needs two numbers, like ${opt}(240, 430)`);
    const [x, y] = vals;
    if (x.k !== 'num' || y.k !== 'num') {
      this.err(line, `${fn}(): ${opt} needs two numbers, got ${valKind(x)} and ${valKind(y)}`);
    }
    if (!Number.isFinite(x.n) || !Number.isFinite(y.n)) {
      this.err(line, `${fn}(): ${opt} needs two finite numbers, like ${opt}(240, 430)`);
    }
    return { x: x.n, y: y.n };
  }

  private scaleOf(vals: Val[], line: number, fn: string): number {
    if (vals.length === 1 && vals[0].k === 'num' && Number.isFinite(vals[0].n) && vals[0].n > 0) return vals[0].n;
    this.err(line, `${fn}(): scale needs one finite number greater than 0, like scale(0.8)`);
  }

  /** The angle the top card of the next compiled move lands at, from the current tilt setting. */
  private nextLandTilt(): number {
    const s = this.tiltSetting;
    return s.kind === 'fixed' ? s.deg : randomTilt(s.lo, s.hi, this.random);
  }

  /** The one non-negative number-of-milliseconds argument of tempo() and wait(). */
  private msArg(pos: Val[], opts: Map<string, Val[]>, line: number, fn: string): number {
    if (pos.length !== 1 || opts.size > 0) this.err(line, `${fn}() takes one number of milliseconds`);
    const n = pos[0];
    if (n.k !== 'num' || !Number.isFinite(n.n) || n.n < 0) {
      this.err(line, `${fn}() needs a non-negative number of milliseconds, got ${describe(n)}`);
    }
    return n.n;
  }

  private displayable(v: Val, line: number, fn: string): string {
    if (isTextLike(v) || v.k === 'nil') return showVal(v);
    this.err(line, `${fn} cannot show ${valKind(v)}`);
  }

  private add(l: Val, r: Val, line: number, op: string): Val {
    if (l.k === 'num' && r.k === 'num') return { k: 'num', n: l.n + r.n };
    if (l.k === 'str' || r.k === 'str') {
      // Text joins only with text-like scalars: a number, True/False, a card or a
      // string. nil, lists, stacks and notepads have no text form in a script expression.
      if (isTextLike(l) && isTextLike(r)) {
        const s = showVal(l) + showVal(r);
        if (s.length > MAX_TEXT_LENGTH) this.err(line, `text is too long (more than ${MAX_TEXT_LENGTH} characters)`);
        return { k: 'str', s };
      }
      this.err(line, `'${op}' cannot join ${valKind(l)} with ${valKind(r)}; only numbers, True/False, cards and strings join with text`);
    }
    this.err(line, `'${op}' needs two numbers or a string, got ${valKind(l)} and ${valKind(r)}`);
  }

  private sub(l: Val, r: Val, line: number, op: string): Val {
    if (l.k === 'num' && r.k === 'num') return { k: 'num', n: l.n - r.n };
    this.err(line, `'${op}' needs two numbers, got ${valKind(l)} and ${valKind(r)}`);
  }

  private boolOf(v: Val, line: number, what: string): boolean {
    if (v.k !== 'bool') this.err(line, `'${what}' needs True/False, got ${valKind(v)}`);
    return v.b;
  }

  private eval(e: Expr, line: number): Val {
    switch (e.k) {
      case 'num': return { k: 'num', n: e.v };
      case 'str': return { k: 'str', s: e.v };
      case 'bool': return { k: 'bool', b: e.v };
      case 'card': return { k: 'card', lit: e.v };
      case 'name': {
        if (this.vars.has(e.v)) return this.vars.get(e.v)!;
        if (BUILTINS.has(e.v)) this.err(line, `'${e.v}' is a function, not a value`);
        if (e.v === 'nil') return { k: 'nil' };
        if (e.v === 'UP') return { k: 'face', up: true };
        if (e.v === 'DOWN') return { k: 'face', up: false };
        if (e.v === 'all') return { k: 'all' };
        this.err(line, `unknown name '${e.v}'`);
      }
      case 'list': return { k: 'list', items: e.items.map((x) => this.eval(x, line)) };
      case 'index': {
        const target = this.eval(e.target, line);
        const idx = this.eval(e.idx, line);
        if (idx.k !== 'num' || !Number.isInteger(idx.n)) {
          this.err(line, `an index must be a whole number, got ${describe(idx)}`);
        }
        return this.readIndex(target, idx.n, line);
      }
      case 'un': {
        const v = this.eval(e.e, line);
        if (e.op === 'not') return { k: 'bool', b: !this.boolOf(v, line, 'not') };
        if (v.k !== 'num') this.err(line, `'-' needs a number, got ${valKind(v)}`);
        return { k: 'num', n: -v.n };
      }
      case 'bin': {
        if (e.op === 'and') {
          const l = this.eval(e.l, line);
          if (!this.boolOf(l, line, 'and')) return { k: 'bool', b: false };
          return { k: 'bool', b: this.boolOf(this.eval(e.r, line), line, 'and') };
        }
        if (e.op === 'or') {
          const l = this.eval(e.l, line);
          if (this.boolOf(l, line, 'or')) return { k: 'bool', b: true };
          return { k: 'bool', b: this.boolOf(this.eval(e.r, line), line, 'or') };
        }
        const l = this.eval(e.l, line);
        const r = this.eval(e.r, line);
        if (e.op === '+' || e.op === '-') return e.op === '+' ? this.add(l, r, line, '+') : this.sub(l, r, line, '-');
        if (e.op === '*' || e.op === '/' || e.op === '%' || e.op === '**') {
          if (l.k !== 'num' || r.k !== 'num') {
            this.err(line, `'${e.op}' needs two numbers, got ${valKind(l)} and ${valKind(r)}`);
          }
          if (e.op === '*') return { k: 'num', n: l.n * r.n };
          if (e.op === '**') {
            if (l.n === 0 && r.n < 0) this.err(line, 'zero cannot be raised to a negative power');
            const n = l.n ** r.n;
            if (!Number.isFinite(n)) this.err(line, `'**' result is not a finite number`);
            return { k: 'num', n };
          }
          if (r.n === 0) this.err(line, e.op === '%' ? 'modulo by zero' : 'division by zero');
          if (e.op === '/') return { k: 'num', n: l.n / r.n };
          // Python modulo: the result has the sign of the divisor (a == (a // b) * b + a % b).
          const rem = l.n % r.n;
          let mod = rem;
          if (rem !== 0 && ((rem < 0) !== (r.n < 0))) mod = rem + r.n;
          if (mod === 0) mod = r.n < 0 ? -0 : 0;
          return { k: 'num', n: mod };
        }
        if (e.op === '==' || e.op === '!=') {
          let eq: boolean;
          if (l.k === 'nil' || r.k === 'nil') eq = l.k === 'nil' && r.k === 'nil';
          else if (l.k !== r.k) this.err(line, `cannot compare ${valKind(l)} with ${valKind(r)}`);
          else if (l.k === 'num') eq = l.n === (r as typeof l).n;
          else if (l.k === 'str') eq = l.s === (r as typeof l).s;
          else if (l.k === 'card') eq = l.lit === (r as typeof l).lit;
          else if (l.k === 'bool') eq = l.b === (r as typeof l).b;
          else if (l.k === 'face') eq = l.up === (r as typeof l).up;
          else this.err(line, `cannot compare ${valKind(l)} with ${valKind(r)}`);
          return { k: 'bool', b: e.op === '==' ? eq : !eq };
        }
        if (l.k !== 'num' || r.k !== 'num') {
          this.err(line, `'${e.op}' needs two numbers, got ${valKind(l)} and ${valKind(r)}`);
        }
        const a = l.n;
        const b = r.n;
        const res = e.op === '<' ? a < b : e.op === '<=' ? a <= b : e.op === '>' ? a > b : a >= b;
        return { k: 'bool', b: res };
      }
      case 'call': return this.evalCall(e);
    }
  }
}

/** The face literals and back names a compiled script ever draws. */
export function usedArt(prog: Compiled): { faces: string[]; backs: string[] } {
  const faces = new Set<string>();
  const backs = new Set<string>();
  const visit = (fr: FrameState): void => {
    for (const s of fr.stacks) {
      for (const c of s.cards) {
        if (c.faceUp) faces.add(c.lit);
        else backs.add(c.back);
      }
    }
  };
  let state = prog.initial;
  visit(state);
  for (const st of prog.steps) {
    state = applyOp(state, st.op);
    visit(state);
  }
  return { faces: [...faces], backs: [...backs] };
}

export function compileScript(src: string, opts: CompileOpts = {}): Compiled {
  const stmts = parseScript(src);
  return new Interp(opts).run(stmts);
}