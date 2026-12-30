// Canvas renderer: draws one frame of the compiled program onto a 1280x720 stage.

import { DEFAULT_CANVAS_H, DEFAULT_CANVAS_W, stackOf, stepHasAnimation, type StageSize } from './interp.ts';
import type { CardState, Compiled, FrameState, NotepadState, StackState, Step, StepOp } from './interp.ts';

type MoveOp = Extract<StepOp, { kind: 'move' }>;
type FlipToOp = Extract<StepOp, { kind: 'flipto' }>;
type FlipOp = Extract<StepOp, { kind: 'flip' }>;
type ShuffleOp = Extract<StepOp, { kind: 'shuffle' }>;

const CARD_W = 225;
const CARD_H = 315;
/** Per-card pile offset at scale 1: one step up-left per card of height, separately per axis. */
export const STACK_STEP_X = 0.75;
export const STACK_STEP_Y = 0.5;

/**
 * Where the slab's straight connector lines meet the card's rounded corners:
 * the corner-arc angle on the top-right corner whose outward normal is square
 * to the offset direction (-STACK_STEP_X, -STACK_STEP_Y). It depends only on
 * those two constants, so it is worked out once here; the bottom-left corner
 * uses the angle on the far side (SLAB_TANGENT + PI).
 */
const SLAB_TANGENT = Math.atan2(-STACK_STEP_X, STACK_STEP_Y);
const SLAB_TAN_COS = Math.cos(SLAB_TANGENT);
const SLAB_TAN_SIN = Math.sin(SLAB_TANGENT);
/** How many cards of a stack are drawn as cards; every card below them makes up the slab. */
const DRAWN_LAYERS = 10;
const NOTEPAD_FONT = 22;
const NOTEPAD_LINE = 34;
/** Text padding inside the paper: left/right, top and bottom (stage units at scale 1). */
const NOTEPAD_PAD = 15;
const NOTEPAD_PAD_TOP = 10;
const NOTEPAD_PAD_BOTTOM = 8;

export const MONO_FONT_FAMILY = 'Demoengine Mono';
const MONO = `"${MONO_FONT_FAMILY}", ui-monospace, "DejaVu Sans Mono", Menlo, Consolas, monospace`;
/** Outline shared by drawn cards and slab bands: the card art's corner radius is about 7. */
const CARD_RADIUS = 7;
const CARD_EDGE = '#c8c1ae';
const CARD_EDGE_WIDTH = 1.5;

export interface Images {
  face(lit: string): CanvasImageSource | undefined;
  back(name: string): CanvasImageSource | undefined;
}

/** A card bitmap is the card at 2x (450x630) plus a small margin for the baked outline. */
const CARD_BITMAP_W = CARD_W * 2;
const CARD_BITMAP_H = CARD_H * 2;
const CARD_BITMAP_PAD = 2;

/**
 * Rasterise a loaded card SVG once into a 2x card bitmap (a 450x630 card inside
 * a 2 px margin) with the card outline already drawn into it, and draw the
 * bitmap from then on. Chromium does not cache the raster of a drawn SVG image:
 * a court card or joker (a large SVG with many paths) costs ~2 ms per drawImage
 * every frame, ten face-up cards 20 ms a frame, against ~0.14 ms for the bitmap;
 * the pip cards and the pattern backs cost somewhat less but the same way. The
 * bitmap is 2x card size so it is still 1:1 at the largest canvas the stage
 * needs (1280 px wide at dpr 2); a bitmap also stretches under the flip's
 * ctx.scale(sx, 1) in every browser, where Firefox fits SVG images instead.
 */
export function rasteriseCard(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = CARD_BITMAP_W + CARD_BITMAP_PAD * 2;
  c.height = CARD_BITMAP_H + CARD_BITMAP_PAD * 2;
  const g = c.getContext('2d');
  if (g) {
    g.drawImage(img, CARD_BITMAP_PAD, CARD_BITMAP_PAD, CARD_BITMAP_W, CARD_BITMAP_H);
    // The outline is baked in here (one stroke at 2x) instead of stroking a
    // rounded path around every card on every frame.
    roundRect(g, CARD_BITMAP_PAD, CARD_BITMAP_PAD, CARD_BITMAP_W, CARD_BITMAP_H, CARD_RADIUS * 2);
    g.strokeStyle = CARD_EDGE;
    g.lineWidth = CARD_EDGE_WIDTH * 2;
    g.stroke();
  }
  return c;
}

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * The card-shaped outline around the origin: fill it when `fill` is given, and
 * always stroke it with the shared card edge. Cards and slab bands both use it.
 */
function paintCardShape(ctx: CanvasRenderingContext2D, w: number, h: number, scale: number, fill?: string): void {
  roundRect(ctx, -w / 2, -h / 2, w, h, CARD_RADIUS * scale);
  if (fill !== undefined) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  ctx.strokeStyle = CARD_EDGE;
  ctx.lineWidth = CARD_EDGE_WIDTH * scale;
  ctx.stroke();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  card: CardState,
  cx: number,
  cy: number,
  scale: number,
  images: Images,
  sx: number,
): void {
  const img = card.faceUp ? images.face(card.lit) : images.back(card.back);
  const w = CARD_W * scale;
  const h = CARD_H * scale;
  ctx.save();
  ctx.translate(cx, cy);
  if (card.tilt !== 0) ctx.rotate((card.tilt * Math.PI) / 180);
  if (sx !== 1) ctx.scale(sx, 1);
  if (img) {
    // The bitmap carries the outline, so it is drawn including its margin.
    const padX = (CARD_BITMAP_PAD * w) / CARD_BITMAP_W;
    const padY = (CARD_BITMAP_PAD * h) / CARD_BITMAP_H;
    ctx.drawImage(img, -w / 2 - padX, -h / 2 - padY, w + padX * 2, h + padY * 2);
  } else {
    paintCardShape(ctx, w, h, scale, card.faceUp ? '#ffffff' : '#345');
  }
  ctx.restore();
}

/** One card drawn as a card: its index from the top (0 = top card) and its offset from the stack's anchor. */
interface PileLayer {
  index: number;
  dx: number;
  dy: number;
}

interface StackLayout {
  /** The cards drawn as cards, deepest first. */
  drawn: PileLayer[];
  /** How many cards are folded into the slab under the drawn cards. */
  slabCards: number;
  /** Slab thickness in stage units, per axis: one step per card in it. */
  slabDx: number;
  slabDy: number;
}

/**
 * A stack of `count` cards is anchored on its bottom card at `at`. A card's
 * height h above the bottom card places it at stackOffset(h, scale), a step up
 * left per axis (STACK_STEP_X, STACK_STEP_Y), so the offset depends only on the
 * card's height and never on the cards above it: nothing moves when cards are
 * added on top or taken off. The top DRAWN_LAYERS cards are drawn as cards;
 * every card below them is part of the slab, which is exactly one step thick
 * per card in it.
 */
export function stackLayout(count: number, scale: number): StackLayout {
  const drawnCount = Math.min(count, DRAWN_LAYERS);
  const slabCards = count - drawnCount;
  const drawn: PileLayer[] = [];
  for (let index = drawnCount - 1; index >= 0; index--) {
    const o = stackOffset(count - 1 - index, scale);
    drawn.push({ index, dx: o.dx, dy: o.dy });
  }
  return {
    drawn,
    slabCards,
    slabDx: slabCards * STACK_STEP_X * scale,
    slabDy: slabCards * STACK_STEP_Y * scale,
  };
}

/** Offset of a card `height` cards above the bottom card, measured from the bottom card, per axis. */
export function stackOffset(height: number, scale: number): { dx: number; dy: number } {
  return { dx: 0 - height * STACK_STEP_X * scale, dy: 0 - height * STACK_STEP_Y * scale };
}

/** Offset of the top card (index 0) of a stack of `count` cards from the bottom card, per axis. */
export function stackTopOffset(count: number, scale: number): { dx: number; dy: number } {
  return count > 0 ? stackOffset(count - 1, scale) : { dx: 0, dy: 0 };
}

/**
 * The slab: the silhouette of all hidden cards swept along the up-left offset
 * vector (-STACK_STEP_X, -STACK_STEP_Y), one rounded shape filled and outlined
 * in the card edge colour. The two straight sides meet the rounded corners at
 * the precomputed SLAB_TANGENT angle, whatever the per-axis offset ratio. It
 * costs the same at any depth (one path, two paint calls) where drawing a band
 * and an outline per hidden card was O(hidden): the old stripes were just
 * those overlapping outlines.
 */
function drawSlab(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  slabCards: number,
  scale: number,
  sx: number,
): void {
  const w = CARD_W * scale;
  const h = CARD_H * scale;
  const r = CARD_RADIUS * scale;
  const x0 = -w / 2;
  const x1 = w / 2;
  const y0 = -h / 2;
  const y1 = h / 2;
  // How far the top hidden card sits from the bottom one, per axis.
  const dX = (slabCards - 1) * STACK_STEP_X * scale;
  const dY = (slabCards - 1) * STACK_STEP_Y * scale;
  const t = SLAB_TANGENT;
  const tc = SLAB_TAN_COS;
  const ts = SLAB_TAN_SIN;
  const t2 = t + Math.PI;
  ctx.save();
  ctx.translate(cx, cy);
  if (sx !== 1) ctx.scale(sx, 1);
  ctx.beginPath();
  ctx.moveTo(x0 + r, y1);
  ctx.lineTo(x1 - r, y1);
  ctx.arc(x1 - r, y1 - r, r, Math.PI / 2, 0, true);
  ctx.lineTo(x1, y0 + r);
  ctx.arc(x1 - r, y0 + r, r, 0, t, true);
  ctx.lineTo(x1 - r + r * tc - dX, y0 + r + r * ts - dY);
  ctx.arc(x1 - r - dX, y0 + r - dY, r, t, -Math.PI / 2, true);
  ctx.lineTo(x0 + r - dX, y0 - dY);
  ctx.arc(x0 + r - dX, y0 + r - dY, r, -Math.PI / 2, -Math.PI, true);
  ctx.lineTo(x0 - dX, y1 - r - dY);
  ctx.arc(x0 + r - dX, y1 - r - dY, r, Math.PI, t2, true);
  ctx.lineTo(x0 + r - r * tc, y1 - r - r * ts);
  ctx.arc(x0 + r, y1 - r, r, t2, Math.PI / 2, true);
  ctx.closePath();
  ctx.fillStyle = CARD_EDGE;
  ctx.fill();
  ctx.strokeStyle = CARD_EDGE;
  ctx.lineWidth = CARD_EDGE_WIDTH * scale;
  ctx.stroke();
  ctx.restore();
}

function drawStack(
  ctx: CanvasRenderingContext2D,
  cards: CardState[],
  cx: number,
  cy: number,
  scale: number,
  images: Images,
  sx = 1,
): void {
  const layout = stackLayout(cards.length, scale);
  if (layout.slabCards > 0) drawSlab(ctx, cx, cy, layout.slabCards, scale, sx);
  for (const layer of layout.drawn) {
    drawCard(ctx, cards[layer.index], cx + layer.dx, cy + layer.dy, scale, images, sx);
  }
}

/** How much text one line may hold before it is cut with an ellipsis (the notepad shows ~13 short lines anyway). */
const MAX_WRAP_CHARS = 4000;

/**
 * Wrap `text` to `maxW`: words are measured whole; a word too wide for a line is
 * cut at the widest prefix that fits, found by binary search (so the cost grows
 * with the log of the length, not one measureText call per character).
 */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  if (text.length > MAX_WRAP_CHARS) text = `${text.slice(0, MAX_WRAP_CHARS)}…`;
  const out: string[] = [];
  for (const rawLine of text.split('\n')) {
    if (rawLine === '') { out.push(''); continue; }
    let line = '';
    for (const word of rawLine.split(' ')) {
      const trial = line ? `${line} ${word}` : word;
      if (ctx.measureText(trial).width <= maxW) { line = trial; continue; }
      if (line) { out.push(line); line = ''; }
      if (ctx.measureText(word).width <= maxW) { line = word; continue; }
      let rest = word;
      while (rest.length > 0) {
        let lo = 1;
        let hi = rest.length;
        let best = 1;
        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (ctx.measureText(rest.slice(0, mid)).width <= maxW) { best = mid; lo = mid + 1; } else hi = mid - 1;
        }
        const piece = rest.slice(0, best);
        rest = rest.slice(best);
        if (rest.length === 0) line = piece;
        else out.push(piece);
      }
    }
    out.push(line);
  }
  return out;
}

function notepadRect(np: NotepadState): { x: number; y: number; w: number; h: number } {
  const w = np.width * np.scale;
  const h = np.height * np.scale;
  return { x: np.at.x - w / 2, y: np.at.y - h / 2, w, h };
}

function drawNotepad(ctx: CanvasRenderingContext2D, np: NotepadState): void {
  const s = np.scale;
  const { x, y, w, h } = notepadRect(np);
  ctx.save();
  roundRect(ctx, x, y, w, h, 10 * s);
  ctx.fillStyle = '#faf6ec';
  ctx.fill();
  ctx.strokeStyle = '#d8d1bd';
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();
  ctx.clip();

  const padX = NOTEPAD_PAD * s;
  const padTop = NOTEPAD_PAD_TOP * s;
  const font = NOTEPAD_FONT * s;
  const lh = NOTEPAD_LINE * s;
  const textBottom = y + h - NOTEPAD_PAD_BOTTOM * s;

  ctx.strokeStyle = '#e4decb';
  ctx.lineWidth = 1 * s;
  for (let ly = y + padTop + lh - 4 * s; ly < y + h - 4 * s; ly += lh) {
    ctx.beginPath();
    ctx.moveTo(x + 12 * s, ly);
    ctx.lineTo(x + w - 12 * s, ly);
    ctx.stroke();
  }

  const lines = np.lines;

  // Text sits on the ruled lines: its baseline is the rule itself, lifted a
  // hair (2 stage units) so it rests on the line rather than touching it, and
  // each row moves down one line step.
  const firstRule = padTop + lh - 4;
  ctx.font = `${font}px ${MONO}`;
  ctx.fillStyle = '#1e1e1e';
  ctx.textBaseline = 'alphabetic';
  let ty = y + firstRule - 2 * s;
  outer: for (const line of lines) {
    for (const sub of wrapText(ctx, line, w - padX * 2)) {
      if (ty + font * 0.25 > textBottom) break outer;
      ctx.fillText(sub, x + padX, ty);
      ty += lh;
    }
  }
  ctx.restore();
}

// ---- sprites ---------------------------------------------------------------
// Every stack and every notepad are rendered once into an offscreen bitmap (a
// sprite) at the canvas's device resolution and copied to the canvas on later
// frames. A sprite is keyed by what it shows (a content signature: position,
// scale, and the visible cards with their faces and tilts, or the notepad's
// lines), so it survives across the frames of a transition, across steps, and
// across replays too: a replay builds fresh state objects with the same
// content and finds the same sprites again. The signature map is bounded LRU
// so a long script cannot keep every picture it ever showed alive.

interface Sprite {
  canvas: HTMLCanvasElement;
  /** Its position on the canvas, in device pixels. */
  x: number;
  y: number;
}

interface RenderCache {
  stageW: number;
  stageH: number;
  scale: number;
  /** Content signature -> sprite, least recently used first. */
  sprites: Map<string, Sprite>;
  /** Each state object's signature, computed once (the state is immutable). */
  stackKeys: WeakMap<StackState, string>;
  notepadKeys: WeakMap<NotepadState, string>;
  /** The plan of the step currently in flight; replaced when another step starts. */
  packet: PacketPlan | null;
  flip: FlipPlan | null;
  shuffle: ShufflePlan | null;
  remove: RemovePlan | null;
  create: CreatePlan | null;
}

/** How many sprite bitmaps one canvas keeps; enough for a long lesson, bounded for huge scripts. */
const MAX_SPRITES = 512;

const renderCaches = new WeakMap<CanvasRenderingContext2D, RenderCache>();

function newCache(ctx: CanvasRenderingContext2D, stageW: number, stageH: number): RenderCache {
  return {
    stageW,
    stageH,
    scale: ctx.canvas.width / stageW,
    sprites: new Map(),
    stackKeys: new WeakMap(),
    notepadKeys: new WeakMap(),
    packet: null,
    flip: null,
    shuffle: null,
    remove: null,
    create: null,
  };
}

/** The sprite cache for `ctx`; dropped and rebuilt if the canvas was resized or the stage changed. */
function cacheFor(ctx: CanvasRenderingContext2D): RenderCache {
  let cache = renderCaches.get(ctx);
  if (!cache) {
    cache = newCache(ctx, DEFAULT_CANVAS_W, DEFAULT_CANVAS_H);
    renderCaches.set(ctx, cache);
  }
  return cache;
}

/** Point the cache at `prog.stage`; a stage or resize change drops all cached sprites. */
function useStage(ctx: CanvasRenderingContext2D, stage: StageSize): RenderCache {
  const cache = renderCaches.get(ctx);
  const scale = ctx.canvas.width / stage.width;
  if (!cache || cache.stageW !== stage.width || cache.stageH !== stage.height || cache.scale !== scale) {
    const next = newCache(ctx, stage.width, stage.height);
    renderCaches.set(ctx, next);
    return next;
  }
  return cache;
}

/** A cached sprite, made most recently used again; undefined on a miss. */
function spriteHit(cache: RenderCache, key: string): Sprite | undefined {
  const hit = cache.sprites.get(key);
  if (!hit) return undefined;
  cache.sprites.delete(key);
  cache.sprites.set(key, hit);
  return hit;
}

/** Store a sprite, evicting the least recently used one past the cap. */
function spritePut(cache: RenderCache, key: string, sp: Sprite): Sprite {
  cache.sprites.set(key, sp);
  if (cache.sprites.size > MAX_SPRITES) {
    const oldest = cache.sprites.keys().next().value;
    if (oldest !== undefined) cache.sprites.delete(oldest);
  }
  return sp;
}

/** A 1x1 transparent sprite: copying it onto the canvas changes nothing. */
function blankSprite(): Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  return { canvas, x: 0, y: 0 };
}

/**
 * Render `draw` (stage coordinates) into a fresh bitmap covering the stage
 * rectangle x0..x1, y0..y1, with the stage transform shifted by an integer
 * number of device pixels so the raster is pixel-identical to drawing straight
 * on the canvas. The rectangle is kept inside the stage (the canvas clips
 * anything outside it anyway), so a huge or far-off stack cannot ask for an
 * oversized bitmap; a box that is empty, non-finite or fully off the stage
 * renders nothing.
 */
function makeSprite(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  draw: (g: CanvasRenderingContext2D) => void,
): Sprite {
  if (![x0, y0, x1, y1].every(Number.isFinite)) return blankSprite();
  const cache = cacheFor(ctx);
  const bx0 = Math.max(0, x0);
  const by0 = Math.max(0, y0);
  const bx1 = Math.min(cache.stageW, x1);
  const by1 = Math.min(cache.stageH, y1);
  if (bx1 <= bx0 || by1 <= by0) return blankSprite();
  const scale = cache.scale;
  const x = Math.floor(bx0 * scale) - 1;
  const y = Math.floor(by0 * scale) - 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(bx1 * scale) + 1 - x);
  canvas.height = Math.max(1, Math.ceil(by1 * scale) + 1 - y);
  const g = canvas.getContext('2d');
  if (!g) return blankSprite();
  g.setTransform(scale, 0, 0, scale, -x, -y);
  draw(g);
  return { canvas, x, y };
}

/** Stage-space box around every drawn part of a stack (slab bands and rotated cards, plus the outline). */
function stackBounds(st: StackState): { x0: number; y0: number; x1: number; y1: number } {
  const s = st.scale;
  const halfW = (CARD_W * s + CARD_EDGE_WIDTH * s) / 2;
  const halfH = (CARD_H * s + CARD_EDGE_WIDTH * s) / 2;
  const n = st.cards.length;
  const drawnFrom = Math.max(0, n - DRAWN_LAYERS);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let h = 0; h < n; h++) {
    const o = stackOffset(h, s);
    const cx = st.at.x + o.dx;
    const cy = st.at.y + o.dy;
    const tilt = h >= drawnFrom ? (st.cards[n - 1 - h].tilt * Math.PI) / 180 : 0;
    const ac = Math.abs(Math.cos(tilt));
    const as = Math.abs(Math.sin(tilt));
    const hx = halfW * ac + halfH * as;
    const hy = halfW * as + halfH * ac;
    x0 = Math.min(x0, cx - hx);
    y0 = Math.min(y0, cy - hy);
    x1 = Math.max(x1, cx + hx);
    y1 = Math.max(y1, cy + hy);
  }
  return { x0, y0, x1, y1 };
}

/**
 * Everything a stack's picture depends on: its place, its size, and what is
 * drawn (the card count, which sets the slab, and the top cards with their
 * faces and tilts). Exported for tests.
 */
export function stackKey(st: StackState): string {
  let k = `s|${st.at.x},${st.at.y},${st.scale}|${st.cards.length}`;
  // cards are top-first; the drawn cards are indices 0..drawn-1, not the bottom
  const drawn = Math.min(st.cards.length, DRAWN_LAYERS);
  for (let i = 0; i < drawn; i++) {
    const c = st.cards[i];
    k += `|${c.faceUp ? `u${c.lit}` : `d${c.back}`}:${c.tilt}`;
  }
  return k;
}

/** Everything the notepad's picture depends on: its place, dimensions, scale and the lines it renders. Exported for tests. */
export function notepadKey(np: NotepadState): string {
  return `n|${np.at.x},${np.at.y},${np.scale},${np.width},${np.height}|${np.lines.join('\n')}`;
}

function stackSprite(ctx: CanvasRenderingContext2D, st: StackState, images: Images): Sprite | null {
  if (st.cards.length === 0) return null;
  const cache = cacheFor(ctx);
  let key = cache.stackKeys.get(st);
  if (key === undefined) {
    key = stackKey(st);
    cache.stackKeys.set(st, key);
  }
  const hit = spriteHit(cache, key);
  if (hit) return hit;
  const b = stackBounds(st);
  const sp = makeSprite(ctx, b.x0, b.y0, b.x1, b.y1, (g) => drawStack(g, st.cards, st.at.x, st.at.y, st.scale, images));
  return spritePut(cache, key, sp);
}

function notepadSprite(ctx: CanvasRenderingContext2D, np: NotepadState): Sprite {
  const cache = cacheFor(ctx);
  let key = cache.notepadKeys.get(np);
  if (key === undefined) {
    key = notepadKey(np);
    cache.notepadKeys.set(np, key);
  }
  const hit = spriteHit(cache, key);
  if (hit) return hit;
  const m = 1.5 * np.scale;
  const r = notepadRect(np);
  const sp = makeSprite(ctx, r.x - m, r.y - m, r.x + r.w + m, r.y + r.h + m, (g) => drawNotepad(g, np));
  return spritePut(cache, key, sp);
}

/** Copy sprites at device pixels (no resampling), then put the stage transform back. */
function blitSprites(ctx: CanvasRenderingContext2D, sprites: (Sprite | null)[]): void {
  const scale = cacheFor(ctx).scale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const sp of sprites) if (sp) ctx.drawImage(sp.canvas, sp.x, sp.y);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
}

interface OrderedItem {
  order: number;
  sprite: Sprite | null;
}

/**
 * Every stack and notepad sprite in one declaration order (lower `order`
 * behind), so a stack declared after a notepad draws in front of it and vice
 * versa. `skipStackId` leaves one stack out (drawn live by its transition) and
 * `replaceStack` swaps a stack's state before its sprite is made (move source
 * as it looks after the move).
 */
function frameItems(
  ctx: CanvasRenderingContext2D,
  frame: FrameState,
  images: Images,
  opts: { skipStackId?: number; skipOrders?: Set<number>; replaceStack?: { id: number; stack: StackState } } = {},
): OrderedItem[] {
  const items: OrderedItem[] = [];
  for (const s of frame.stacks) {
    if (s.id === opts.skipStackId || opts.skipOrders?.has(s.order)) continue;
    const shown = opts.replaceStack?.id === s.id ? opts.replaceStack.stack : s;
    items.push({ order: s.order, sprite: stackSprite(ctx, shown, images) });
  }
  for (const np of frame.notepads) {
    if (opts.skipOrders?.has(np.order)) continue;
    items.push({ order: np.order, sprite: notepadSprite(ctx, np) });
  }
  items.sort((a, b) => a.order - b.order);
  return items;
}

/** All items except `skipStackId`, split into those declared before and after it. */
function splitAround(
  ctx: CanvasRenderingContext2D,
  frame: FrameState,
  skipStackId: number,
  images: Images,
): [(Sprite | null)[], (Sprite | null)[]] {
  const items = frameItems(ctx, frame, images, { skipStackId });
  const skipOrder = frame.stacks.find((s) => s.id === skipStackId)?.order ?? Infinity;
  const lo: (Sprite | null)[] = [];
  const hi: (Sprite | null)[] = [];
  for (const it of items) (it.order < skipOrder ? lo : hi).push(it.sprite);
  return [lo, hi];
}

function drawState(
  ctx: CanvasRenderingContext2D,
  frame: FrameState,
  images: Images,
): void {
  blitSprites(ctx, frameItems(ctx, frame, images).map((i) => i.sprite));
}

export interface PacketAnchors {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * The anchor (the centre of its lowest drawn card) of a packet of `movedCount`
 * cards at the start and at the end of its flight: its top card sits where the
 * top card of the source stack was before the move, and where the top card of
 * the destination stack is after it.
 */
export function packetAnchors(from: StackState, to: StackState, movedCount: number): PacketAnchors {
  const fTop = stackTopOffset(from.cards.length, from.scale);
  const fMoved = stackTopOffset(movedCount, from.scale);
  const tTop = stackTopOffset(to.cards.length, to.scale);
  const tMoved = stackTopOffset(movedCount, to.scale);
  return {
    x0: from.at.x + fTop.dx - fMoved.dx,
    y0: from.at.y + fTop.dy - fMoved.dy,
    x1: to.at.x + tTop.dx - tMoved.dx,
    y1: to.at.y + tTop.dy - tMoved.dy,
  };
}

// Plans: what a transition draws that does not change from frame to frame
// (sprite lists, anchors, the moving cards and their starting tilts) is worked
// out once per step instead of every frame. Only the step in flight has a plan:
// the previous one is dropped when another step starts, so a finished step's
// states and sprites can be collected instead of piling up per step.

interface PacketPlan {
  op: MoveOp | FlipToOp;
  before: FrameState;
  after: FrameState;
  /** Every stack and notepad sprite except the flying packet, in declaration order (source stack as it looks after the move). */
  sprites: (Sprite | null)[];
  /** The moved cards as they end up, top first (flipto: already reversed and turned over). */
  cards: CardState[];
  /** The picked cards before the turn, original order (flipto only). */
  beforeCards: CardState[] | null;
  /** Each moved card's tilt before the move and where it lands, by uid. */
  oldTilt: Map<number, number>;
  targetTilt: Map<number, number>;
  from: StackState;
  to: StackState;
  anchors: PacketAnchors;
}

interface FlipPlan {
  op: FlipOp;
  before: FrameState;
  after: FrameState;
  /** Sprites before and after the flipped stack's place in the draw order. */
  beforeLo: (Sprite | null)[];
  beforeHi: (Sprite | null)[];
  afterLo: (Sprite | null)[];
  afterHi: (Sprite | null)[];
  stackBefore: StackState | undefined;
  stackAfter: StackState | undefined;
  /** Each card's tilt before and after the flip (-tilt), by uid. */
  oldTilt: Map<number, number>;
  targetTilt: Map<number, number>;
}

function movePlan(
  ctx: CanvasRenderingContext2D,
  op: MoveOp | FlipToOp,
  before: FrameState,
  after: FrameState,
  images: Images,
): PacketPlan {
  const cache = cacheFor(ctx);
  const hit = cache.packet;
  if (hit && hit.op === op && hit.before === before && hit.after === after) return hit;
  const uids = new Set(op.uids);
  const sprites: (Sprite | null)[] = frameItems(ctx, before, images, {
    replaceStack: { id: op.from, stack: stackOf(after, op.from) },
  }).map((i) => i.sprite);
  const from = stackOf(before, op.from);
  const to = stackOf(after, op.to);
  const cards = to.cards.filter((c) => uids.has(c.uid));
  const oldTilt = new Map<number, number>();
  for (const c of from.cards) if (uids.has(c.uid)) oldTilt.set(c.uid, c.tilt);
  const targetTilt = new Map<number, number>();
  for (const c of cards) targetTilt.set(c.uid, c.tilt);
  const beforeCards = op.kind === 'flipto' ? from.cards.filter((c) => uids.has(c.uid)) : null;
  const plan: PacketPlan = {
    op, before, after, sprites, cards, beforeCards, oldTilt, targetTilt, from, to,
    anchors: packetAnchors(from, to, cards.length),
  };
  cache.packet = plan;
  cache.flip = null;
  cache.shuffle = null;
  cache.remove = null;
  cache.create = null;
  return plan;
}

function flipPlan(ctx: CanvasRenderingContext2D, op: FlipOp, before: FrameState, after: FrameState, images: Images): FlipPlan {
  const cache = cacheFor(ctx);
  const hit = cache.flip;
  if (hit && hit.op === op && hit.before === before && hit.after === after) return hit;
  const [beforeLo, beforeHi] = splitAround(ctx, before, op.stack, images);
  const [afterLo, afterHi] = splitAround(ctx, after, op.stack, images);
  const stackBefore = stackOf(before, op.stack);
  const stackAfter = stackOf(after, op.stack);
  const plan: FlipPlan = {
    op, before, after, beforeLo, beforeHi, afterLo, afterHi, stackBefore, stackAfter,
    oldTilt: new Map(stackBefore.cards.map((c) => [c.uid, c.tilt])),
    targetTilt: new Map(stackAfter.cards.map((c) => [c.uid, c.tilt])),
  };
  cache.flip = plan;
  cache.packet = null;
  cache.shuffle = null;
  cache.remove = null;
  cache.create = null;
  return plan;
}

/** The signed shortest turn from one angle to another, in degrees, in (-180, 180]. */
function tiltDelta(from: number, to: number): number {
  return (((to - from) % 360) + 540) % 360 - 180;
}

function drawPacket(
  ctx: CanvasRenderingContext2D,
  op: MoveOp | FlipToOp,
  before: FrameState,
  after: FrameState,
  p: number,
  images: Images,
): void {
  const plan = movePlan(ctx, op, before, after, images);
  blitSprites(ctx, plan.sprites);

  const e = easeInOut(p);
  // Tilt turns over the flight to the angle the card lands at, the short way
  // round: tilts are degrees on a circle, so -170 to 170 is a 20-degree turn.
  const tiltAt = (uid: number): number => {
    const from = plan.oldTilt.get(uid) ?? 0;
    const to = plan.targetTilt.get(uid) ?? from;
    return from + tiltDelta(from, to) * e;
  };
  // A flipto turns the packet over on the way: before the midpoint it is the
  // picked cards as they were, squashing about the vertical axis; after it,
  // the turned-over packet (reversed, faces toggled) as it lands.
  const flipping = op.kind === 'flipto';
  const early = flipping && p < 0.5;
  const source = early ? plan.beforeCards! : plan.cards;
  const cards = source.map((c) => ({ ...c, tilt: tiltAt(c.uid) }));
  const sx = flipping ? (early ? Math.cos(Math.PI * p) : -Math.cos(Math.PI * p)) : 1;
  const scale = plan.from.scale + (plan.to.scale - plan.from.scale) * e;
  const a = plan.anchors;
  drawStack(ctx, cards, a.x0 + (a.x1 - a.x0) * e, a.y0 + (a.y1 - a.y0) * e, scale, images, sx);
}

/**
 * Deterministic 0..1 hash of an integer, so a shuffle's scatter offsets follow
 * card identity and the same plan draws the same flight every frame.
 */
function hash01(n: number): number {
  let x = n >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

interface ShuffleCard {
  card: CardState;
  /** Height above the bottom card before and after the shuffle. */
  h0: number;
  h1: number;
  /** Peak scatter offset at the midpoint of the flight: dx ±0.7 card width, dy ±0.25 card height. */
  dx: number;
  dy: number;
  /** Peak extra rotation in degrees at the midpoint: ±80°. */
  wobble: number;
}

interface ShufflePlan {
  op: ShuffleOp;
  before: FrameState;
  after: FrameState;
  /** Other stacks and notepads, split into those declared before and after the shuffled stack. */
  lo: (Sprite | null)[];
  hi: (Sprite | null)[];
  at: { x: number; y: number };
  scale: number;
  cards: ShuffleCard[];
}

function shufflePlan(
  ctx: CanvasRenderingContext2D,
  op: ShuffleOp,
  before: FrameState,
  after: FrameState,
  images: Images,
): ShufflePlan {
  const cache = cacheFor(ctx);
  const hit = cache.shuffle;
  if (hit && hit.op === op && hit.before === before && hit.after === after) return hit;
  const [lo, hi] = splitAround(ctx, before, op.stack, images);
  const stackBefore = stackOf(before, op.stack);
  const stackAfter = stackOf(after, op.stack);
  const n = stackAfter.cards.length;
  const oldIndex = new Map(stackBefore.cards.map((c, i) => [c.uid, i]));
  const newIndex = new Map(stackAfter.cards.map((c, i) => [c.uid, i]));
  const cards: ShuffleCard[] = stackAfter.cards.map((card) => ({
    card,
    h0: n - 1 - oldIndex.get(card.uid)!,
    h1: n - 1 - newIndex.get(card.uid)!,
    dx: (hash01(card.uid * 3) - 0.5) * CARD_W * 1.4,
    dy: (hash01(card.uid * 3 + 1) - 0.5) * CARD_H * 0.5,
    wobble: (hash01(card.uid * 3 + 2) - 0.5) * 160,
  }));
  const plan: ShufflePlan = {
    op, before, after, lo, hi, at: stackAfter.at, scale: stackAfter.scale, cards,
  };
  cache.shuffle = plan;
  cache.packet = null;
  cache.flip = null;
  cache.remove = null;
  cache.create = null;
  return plan;
}

function drawShuffle(
  ctx: CanvasRenderingContext2D,
  op: ShuffleOp,
  before: FrameState,
  after: FrameState,
  p: number,
  images: Images,
): void {
  const plan = shufflePlan(ctx, op, before, after, images);
  const e = easeInOut(p);
  const arc = Math.sin(Math.PI * e);
  blitSprites(ctx, plan.lo);
  const { at, scale } = plan;
  const flying = plan.cards.map((c) => {
    const h = c.h0 + (c.h1 - c.h0) * e;
    return {
      c,
      h,
      x: at.x - h * STACK_STEP_X * scale + c.dx * arc,
      y: at.y - h * STACK_STEP_Y * scale + c.dy * arc,
      tilt: c.card.tilt + c.wobble * arc,
    };
  });
  // Deepest (lowest) card first, so crossing cards stack in the right order.
  flying.sort((a, b) => a.h - b.h);
  for (const f of flying) {
    drawCard(ctx, { ...f.c.card, tilt: f.tilt }, f.x, f.y, scale, images, 1);
  }
  blitSprites(ctx, plan.hi);
}

function drawFlip(
  ctx: CanvasRenderingContext2D,
  op: FlipOp,
  before: FrameState,
  after: FrameState,
  p: number,
  images: Images,
): void {
  // Squash about the vertical centre axis; the face swaps at the midpoint.
  // Tilts interpolate along the shortest signed turn from old to mirrored
  // (-tilt), so the turn looks continuous while the order swaps at width 0.
  // Only the squashed stack is drawn every frame; the rest are sprites, split
  // at the stack's place in the shared declaration order.
  const plan = flipPlan(ctx, op, before, after, images);
  const early = p < 0.5;
  const stack = early ? plan.stackBefore : plan.stackAfter;
  const sx = early ? Math.cos(Math.PI * p) : -Math.cos(Math.PI * p);
  const e = easeInOut(p);
  const tiltAt = (uid: number): number => {
    const from = plan.oldTilt.get(uid) ?? 0;
    const to = plan.targetTilt.get(uid) ?? from;
    return from + tiltDelta(from, to) * e;
  };
  blitSprites(ctx, early ? plan.beforeLo : plan.afterLo);
  if (stack) {
    const cards = stack.cards.map((c) => ({ ...c, tilt: tiltAt(c.uid) }));
    drawStack(ctx, cards, stack.at.x, stack.at.y, stack.scale, images, sx);
  }
  blitSprites(ctx, early ? plan.beforeHi : plan.afterHi);
}

/**
 * Whether step `st` is still moving at `elapsed` ms into it. `drawFrame` and the
 * element's `frameKey` both ask this, so skipping a redraw and drawing a
 * transition can never disagree. The compiler rounds `animMs` from tempo x
 * share (0..1), so `animMs` is a whole number never past `tempoMs`.
 */
export function inMotion(st: Step, elapsed: number | null): boolean {
  return elapsed !== null && stepHasAnimation(st) && elapsed < st.animMs;
}

/**
 * Draw the scene. `elapsed` is null when standing at a step boundary (`state`);
 * otherwise it is the milliseconds since step `cursor` started and `after` is
 * the scene that step produces.
 */
type RemoveOp = Extract<StepOp, { kind: 'remove' }>;

interface RemoveSpriteEntry {
  kind: 'sprite';
  order: number;
  sprite: Sprite | null;
}

interface RemoveTargetEntry {
  kind: 'target';
  order: number;
  target: StackState | NotepadState;
  isStack: boolean;
  /** Full translation over the animation: up-right at 30 degrees, fully off stage. */
  dx: number;
  dy: number;
}

type RemoveEntry = RemoveSpriteEntry | RemoveTargetEntry;

interface RemovePlan {
  op: RemoveOp;
  before: FrameState;
  after: FrameState;
  /** Every remaining sprite and each removed target in shared declaration order. */
  entries: RemoveEntry[];
}

function notepadBounds(np: NotepadState): { x0: number; y0: number; x1: number; y1: number } {
  const m = 1.5 * np.scale;
  const r = notepadRect(np);
  return { x0: r.x - m, y0: r.y - m, x1: r.x + r.w + m, y1: r.y + r.h + m };
}

/** Travel along bearing 30 degrees (up-right, 0 = up, clockwise) that puts the whole box off the right or top edge. */
function removeTravel(
  b: { x0: number; y0: number; x1: number; y1: number },
  stage: StageSize,
): { dx: number; dy: number } {
  const bearing = 30 * (Math.PI / 180);
  const ux = Math.sin(bearing);
  const uy = -Math.cos(bearing);
  const toRight = (stage.width - b.x0) / ux;
  const toTop = b.y1 / -uy;
  const distance = Math.max(0, Math.min(toRight, toTop)) + 2;
  return { dx: ux * distance, dy: uy * distance };
}

function removePlan(
  ctx: CanvasRenderingContext2D,
  op: RemoveOp,
  before: FrameState,
  after: FrameState,
  images: Images,
  stage: StageSize,
): RemovePlan {
  const cache = cacheFor(ctx);
  const hit = cache.remove;
  if (hit && hit.op === op && hit.before === before && hit.after === after) return hit;
  const stacks = op.stacks.map((id) => {
    const s = before.stacks.find((x) => x.id === id);
    if (!s) throw new Error('remove target is not in the scene');
    return s;
  });
  const pads = op.pads.map((id) => {
    const np = before.notepads.find((x) => x.id === id);
    if (!np) throw new Error('remove target is not in the scene');
    return np;
  });
  const removedOrders = new Set<number>([...stacks.map((s) => s.order), ...pads.map((p) => p.order)]);
  const entries: RemoveEntry[] = frameItems(ctx, before, images, { skipOrders: removedOrders }).map((it) => ({
    kind: 'sprite',
    order: it.order,
    sprite: it.sprite,
  }));
  for (const s of stacks) {
    const t = removeTravel(stackBounds(s), stage);
    entries.push({ kind: 'target', order: s.order, target: s, isStack: true, ...t });
  }
  for (const p of pads) {
    const t = removeTravel(notepadBounds(p), stage);
    entries.push({ kind: 'target', order: p.order, target: p, isStack: false, ...t });
  }
  entries.sort((a, b) => a.order - b.order);
  const plan: RemovePlan = { op, before, after, entries };
  cache.remove = plan;
  cache.packet = null;
  cache.flip = null;
  cache.shuffle = null;
  cache.create = null;
  return plan;
}

function drawRemove(
  ctx: CanvasRenderingContext2D,
  op: RemoveOp,
  before: FrameState,
  after: FrameState,
  p: number,
  stage: StageSize,
  images: Images,
): void {
  const plan = removePlan(ctx, op, before, after, images, stage);
  const e = easeInOut(p);
  for (const entry of plan.entries) {
    if (entry.kind === 'sprite') {
      blitSprites(ctx, [entry.sprite]);
    } else {
      ctx.save();
      ctx.translate(entry.dx * e, entry.dy * e);
      if (entry.isStack) {
        const s = entry.target as StackState;
        drawStack(ctx, s.cards, s.at.x, s.at.y, s.scale, images);
      } else {
        drawNotepad(ctx, entry.target as NotepadState);
      }
      ctx.restore();
    }
  }
}

type CreateOp = Extract<StepOp, { kind: 'createStack' | 'createPad' }>;

interface CreateSpriteEntry {
  kind: 'sprite';
  order: number;
  sprite: Sprite | null;
}

interface CreateTargetEntry {
  kind: 'target';
  order: number;
  target: StackState | NotepadState;
  isStack: boolean;
  /** Start offset from the final place: bottom-right at bearing 150 degrees, fully off stage. */
  dx: number;
  dy: number;
}

type CreateEntry = CreateSpriteEntry | CreateTargetEntry;

interface CreatePlan {
  op: CreateOp;
  before: FrameState;
  after: FrameState;
  /** Every sprite and the arriving target in shared declaration order. */
  entries: CreateEntry[];
}

/** Start travel from bearing 150 degrees (down-right) that puts the whole box off the right or bottom edge. */
function createTravel(
  b: { x0: number; y0: number; x1: number; y1: number },
  stage: StageSize,
): { dx: number; dy: number } {
  const bearing = 150 * (Math.PI / 180);
  const ux = Math.sin(bearing);
  const uy = -Math.cos(bearing);
  const toRight = (stage.width - b.x0) / ux;
  const toBottom = (stage.height - b.y0) / uy;
  const distance = Math.max(0, Math.min(toRight, toBottom)) + 2;
  return { dx: ux * distance, dy: uy * distance };
}

function createPlan(
  ctx: CanvasRenderingContext2D,
  op: CreateOp,
  before: FrameState,
  after: FrameState,
  images: Images,
  stage: StageSize,
): CreatePlan {
  const cache = cacheFor(ctx);
  const hit = cache.create;
  if (hit && hit.op === op && hit.before === before && hit.after === after) return hit;
  const target: StackState | NotepadState | undefined =
    op.kind === 'createStack'
      ? after.stacks.find((s) => s.id === op.stack.id)
      : after.notepads.find((p) => p.id === op.pad.id);
  if (!target) throw new Error('create target is not in the scene');
  const isStack = op.kind === 'createStack';
  const items = frameItems(ctx, after, images, { skipOrders: new Set([target.order]) });
  const entries: CreateEntry[] = items.map((it) => ({ kind: 'sprite', order: it.order, sprite: it.sprite }));
  const t = isStack ? createTravel(stackBounds(target as StackState), stage) : createTravel(notepadBounds(target as NotepadState), stage);
  entries.push({ kind: 'target', order: target.order, target, isStack, ...t });
  entries.sort((a, b) => a.order - b.order);
  const plan: CreatePlan = { op, before, after, entries };
  cache.create = plan;
  cache.packet = null;
  cache.flip = null;
  cache.shuffle = null;
  cache.remove = null;
  return plan;
}

function drawCreate(
  ctx: CanvasRenderingContext2D,
  op: CreateOp,
  before: FrameState,
  after: FrameState,
  p: number,
  stage: StageSize,
  images: Images,
): void {
  const plan = createPlan(ctx, op, before, after, images, stage);
  const e = easeInOut(p);
  for (const entry of plan.entries) {
    if (entry.kind === 'sprite') {
      blitSprites(ctx, [entry.sprite]);
    } else {
      ctx.save();
      ctx.translate(entry.dx * (1 - e), entry.dy * (1 - e));
      if (entry.isStack) {
        const s = entry.target as StackState;
        drawStack(ctx, s.cards, s.at.x, s.at.y, s.scale, images);
      } else {
        drawNotepad(ctx, entry.target as NotepadState);
      }
      ctx.restore();
    }
  }
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  prog: Compiled,
  cursor: number,
  elapsed: number | null,
  state: FrameState,
  after: FrameState | null,
  images: Images,
): void {
  useStage(ctx, prog.stage);
  if (elapsed !== null && cursor < prog.steps.length && after) {
    const st = prog.steps[cursor];
    if (inMotion(st, elapsed)) {
      const p = elapsed / st.animMs;
      if (st.op.kind === 'move' || st.op.kind === 'flipto') drawPacket(ctx, st.op, state, after, p, images);
      else if (st.op.kind === 'flip') drawFlip(ctx, st.op, state, after, p, images);
      else if (st.op.kind === 'shuffle') drawShuffle(ctx, st.op, state, after, p, images);
      else if (st.op.kind === 'remove') {
        drawRemove(ctx, st.op, state, after, p, prog.stage, images);
      } else if (st.op.kind === 'createStack' || st.op.kind === 'createPad') {
        drawCreate(ctx, st.op, state, after, p, prog.stage, images);
      }
      return;
    }
    // An animated step rests on its after scene once animMs has passed; a
    // step with no animation (notepad write, wait, anim(0)) shows its result at
    // once and stays still for the rest of its tempo.
    drawState(ctx, after, images);
    return;
  }
  drawState(ctx, state, images);
}

export function drawError(ctx: CanvasRenderingContext2D, msg: string, stageW = DEFAULT_CANVAS_W): void {
  const font = 26;
  ctx.save();
  ctx.font = `${font}px ${MONO}`;
  const lines = wrapText(ctx, msg, Math.max(100, stageW - 180));
  let maxW = 0;
  for (const l of lines) maxW = Math.max(maxW, ctx.measureText(l).width);
  const w = maxW + 48;
  const h = lines.length * 36 + 32;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  roundRect(ctx, 40, 40, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = '#b00020';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#b00020';
  ctx.textBaseline = 'top';
  let y = 56;
  for (const l of lines) {
    ctx.fillText(l, 64, y);
    y += 36;
  }
  ctx.restore();
}