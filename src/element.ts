// <card-deck> custom element: script -> compile -> preload -> canvas + optional controls.
// Presentation attributes: src, assets, controls (show the bar), autoplay, loop.

import { compileScript, usedArt, DEFAULT_CANVAS_H, DEFAULT_CANVAS_W, type Compiled } from './interp.ts';
import { Player } from './player.ts';
import { faceFile } from './cards.ts';
import { MONO_FONT_FAMILY, drawFrame, drawError, inMotion, rasteriseCard, type Images } from './render.ts';

declare const __BACK_NAMES__: string[] | undefined;

let defaultAssetsBase = new URL('./assets/', document.baseURI).href;

export function setDefaultAssetsBase(base: string): void {
  defaultAssetsBase = base;
}

/** Deep card-table green, distinct from the beige pages that usually embed the widget. */
const STAGE_BG = '#2f5b4c';

/**
 * One 128x128 tile of the stage background: the felt colour with sparse pixels
 * up to 8 levels lighter or darker, turned into a data URL once at module load
 * so the canvas CSS paints the grain without per-frame renderer work.
 */
const NOISE_TILE = (() => {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const img = g.createImageData(128, 128);
  const base = [0x2f, 0x5b, 0x4c];
  for (let i = 0; i < img.data.length; i += 4) {
    const delta = Math.random() < 0.32 ? Math.floor(Math.random() * 17) - 8 : 0;
    img.data[i] = base[0] + delta;
    img.data[i + 1] = base[1] + delta;
    img.data[i + 2] = base[2] + delta;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
})();

const STYLE = `
:host { display: block; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
.wrap { display: flex; flex-direction: column; gap: 0; }
.frame { border: 1px solid #7d8a75; line-height: 0; }
canvas { width: 100%; aspect-ratio: ${DEFAULT_CANVAS_W} / ${DEFAULT_CANVAS_H}; height: auto; display: block; background-color: ${STAGE_BG}; background-image: url("${NOISE_TILE}"); background-size: 128px 128px; background-repeat: repeat; }
.bar { display: flex; gap: 8px; align-items: center; padding: 6px 8px; border-radius: 0 0 4px 4px; background: #233f35; color: #f1ede2; }
.progress { display: flex; align-items: center; gap: 8px; flex: 1 1 180px; order: 3; }
.buttons { display: contents; }
.bar[hidden] { display: none; }
button { font: inherit; padding: 6px var(--btn-pad, 14px); border-radius: 6px; border: 1px solid currentColor; background: transparent; color: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
button:hover { background: rgba(255, 255, 255, 0.12); }
.count { flex: 0 0 auto; font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; opacity: 0.8; text-align: right; }
.bar input[type="range"] { flex: 1 1 60px; min-width: 0; width: 0; margin: 0; accent-color: currentColor; }
button .icon { font-size: 1em; line-height: 1; }
button[data-act="play"] { order: 1; display: inline-grid; justify-items: center; }
button[data-act="step"] { order: 2; }
button[data-act="reset"] { order: 4; }
button[data-act="play"] > .state, button[data-act="play"] > .ghost { grid-area: 1 / 1; display: inline-flex; align-items: center; gap: 6px; }
button[data-act="play"] > .ghost { visibility: hidden; }
.bar.narrow { flex-wrap: wrap; padding: 6px 3px; }
.bar.narrow .progress { order: 1; flex: 1 1 100%; }
.bar.narrow .buttons { order: 2; display: flex; align-items: center; gap: var(--btn-gap, 3px); flex: 1 1 100%; min-width: 0; overflow-x: auto; }
.bar.narrow .buttons button { flex: 0 0 auto; }
.bar.narrow button[data-act="reset"] { margin-left: auto; }
`;

/** Bundled monospace face shared by every widget on the page; loaded before the first draw. */
const fontJobs = new Map<string, Promise<void>>();

function loadFont(url: string): Promise<void> {
  let job = fontJobs.get(url);
  if (!job) {
    job = (async () => {
      if (typeof FontFace === 'undefined') throw new Error('FontFace is not supported');
      const face = new FontFace(MONO_FONT_FAMILY, `url("${url}")`, { style: 'normal', weight: '400' });
      const loaded = await face.load();
      document.fonts.add(loaded);
    })();
    fontJobs.set(url, job);
    job.catch(() => {
      if (fontJobs.get(url) === job) fontJobs.delete(url);
    });
  }
  return job;
}

// Rasterised card bitmaps by absolute URL, shared by every <card-deck> on the
// page: a face used by two widgets is loaded and rasterised once. A failed load
// is dropped from the cache so a later widget can try again.
const rasterCache = new Map<string, Promise<HTMLCanvasElement>>();

function loadRaster(url: string): Promise<HTMLCanvasElement> {
  let job = rasterCache.get(url);
  if (!job) {
    job = new Promise<HTMLImageElement>((resolve, reject) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error('image load failed'));
      im.src = url;
    }).then(rasteriseCard);
    rasterCache.set(url, job);
    job.catch(() => {
      if (rasterCache.get(url) === job) rasterCache.delete(url);
    });
  }
  return job;
}

/** All face SVGs in one file: null-separated pairs of name, SVG text. Loaded once per page. */
type FacePack = Map<string, string>;
const facePacks = new Map<string, Promise<FacePack>>();
const faceRasters = new Map<string, Promise<HTMLCanvasElement>>();

function loadFacePack(url: string): Promise<FacePack> {
  let job = facePacks.get(url);
  if (!job) {
    job = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const parts = text.split('\0');
      const map: FacePack = new Map();
      for (let i = 0; i + 1 < parts.length; i += 2) {
        if (parts[i]) map.set(parts[i], parts[i + 1]);
      }
      return map;
    })();
    facePacks.set(url, job);
    job.catch(() => {
      if (facePacks.get(url) === job) facePacks.delete(url);
    });
  }
  return job;
}

function loadPackedFace(packUrl: string, packJob: Promise<FacePack>, file: string): Promise<HTMLCanvasElement> {
  const key = `${packUrl}\0${file}`;
  let job = faceRasters.get(key);
  if (!job) {
    job = (async () => {
      const pack = await packJob;
      const svg = pack.get(file);
      if (svg === undefined) throw new Error(`missing face '${file}'`);
      const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      let im: HTMLImageElement;
      try {
        im = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('image load failed'));
          img.src = blobUrl;
        });
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
      return rasteriseCard(im);
    })();
    faceRasters.set(key, job);
    job.catch(() => {
      if (faceRasters.get(key) === job) faceRasters.delete(key);
    });
  }
  return job;
}

export class CardDeckElement extends HTMLElement {
  static observedAttributes = ['controls', 'autoplay', 'loop', 'aria-label'];

  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private imgApi: Images | null = null;
  private barEl!: HTMLElement;
  private playBtn!: HTMLButtonElement;
  private playIcon!: HTMLElement;
  private playLabel!: HTMLElement;
  private countEl!: HTMLElement;
  private scrubEl!: HTMLInputElement;
  /** What the Play/Pause button currently shows; syncPlayButton only writes when it changes. */
  private playShown = '';
  private error: string | null = null;
  private player: Player | null = null;
  private raf = 0;
  private last = 0;
  private ro: ResizeObserver | null = null;
  private built = false;
  /** What the canvas currently shows; see frameKey. */
  private drawnKey = '';
  /** Logical stage size; set from the compiled script's canvas() setting. */
  private stageW = DEFAULT_CANVAS_W;
  private stageH = DEFAULT_CANVAS_H;

  connectedCallback(): void {
    if (!this.built) {
      this.built = true;
      this.build();
      void this.load();
    } else {
      this.observe();
    }
  }

  disconnectedCallback(): void {
    this.stopRaf();
    this.player?.pause();
    this.syncPlayButton();
    this.ro?.disconnect();
    this.ro = null;
  }

  get controls(): boolean {
    return this.hasAttribute('controls');
  }

  set controls(v: boolean) {
    this.toggleAttribute('controls', Boolean(v));
  }

  get autoplay(): boolean {
    return this.hasAttribute('autoplay');
  }

  set autoplay(v: boolean) {
    this.toggleAttribute('autoplay', Boolean(v));
  }

  get loop(): boolean {
    return this.hasAttribute('loop');
  }

  set loop(v: boolean) {
    this.toggleAttribute('loop', Boolean(v));
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.built) return;
    if (name === 'aria-label') this.canvas.setAttribute('aria-label', newValue ?? 'Card animation');
    else if (name === 'controls') this.syncBar();
    else if (name === 'loop') {
      if (this.player) this.player.loop = this.hasAttribute('loop');
    } else if (name === 'autoplay' && newValue !== null) {
      this.play();
    }
  }

  /** The bar shows only when `controls` is set and the script has at least one step. */
  private syncBar(): void {
    if (this.barEl) {
      this.barEl.hidden = !this.hasAttribute('controls') || (this.player !== null && this.player.total === 0);
      if (!this.barEl.hidden) this.reserveCountWidth();
      this.layoutBar();
    }
  }

  /**
   * Pick one of two layouts from the measured bar width: all controls inline
   * when the buttons and counter fit with a usable slider, else the narrow
   * layout (progress row on top, Play+Step left / Reset right below). If wider
   * fonts make the button row itself overflow, shrink only the button padding
   * (and gap as a last resort) just enough to fit.
   */
  private layoutBar(): void {
    if (!this.barEl || this.barEl.hidden) return;
    const bar = this.barEl;
    if (bar.clientWidth === 0) return;
    const buttonsEl = bar.querySelector('.buttons') as HTMLElement | null;
    const buttons = [...bar.querySelectorAll('button[data-act]')] as HTMLElement[];
    if (!buttonsEl || buttons.length !== 3 || !this.countEl) return;

    // Measure natural button widths in the inline layout with default padding.
    bar.classList.remove('narrow');
    bar.style.removeProperty('--btn-pad');
    bar.style.removeProperty('--btn-gap');
    const natural = buttons.reduce((sum, b) => sum + b.getBoundingClientRect().width, 0);
    const countW = this.countEl.getBoundingClientRect().width;
    const WIDE_GAP = 8;
    const WIDE_PAD = 16;
    const MIN_SLIDER = 80;
    const wideNeeded = natural + 3 * WIDE_GAP + (countW + 8 + MIN_SLIDER) + WIDE_PAD;
    if (bar.clientWidth + 0.5 >= wideNeeded) return;

    bar.classList.add('narrow');
    let pad = 14;
    let gap = 3;
    bar.style.setProperty('--btn-pad', `${pad}px`);
    bar.style.setProperty('--btn-gap', `${gap}px`);
    const reset = bar.querySelector('button[data-act="reset"]') as HTMLElement | null;
    const over = () => {
      const padR = parseFloat(getComputedStyle(bar).paddingRight) || 0;
      const innerRight = bar.getBoundingClientRect().right - padR;
      return (
        buttonsEl.scrollWidth > buttonsEl.clientWidth + 0.5 ||
        bar.scrollWidth > bar.clientWidth + 0.5 ||
        (reset !== null && reset.getBoundingClientRect().right > innerRight + 0.5)
      );
    };
    while (over() && (pad > 0 || gap > 0)) {
      const overflow = Math.max(0, buttonsEl.scrollWidth - buttonsEl.clientWidth);
      if (pad > 0) {
        const next = Math.max(0, pad - Math.max(1, Math.ceil(overflow / 6)));
        if (next !== pad) {
          pad = next;
          bar.style.setProperty('--btn-pad', `${pad}px`);
          continue;
        }
      }
      if (gap > 0) {
        gap -= 1;
        bar.style.setProperty('--btn-gap', `${gap}px`);
        continue;
      }
      break;
    }
  }

  /** Reserve room for the widest counter string (total / total) so the number never changes widths. */
  private reserveCountWidth(): void {
    if (!this.player || !this.countEl) return;
    const max = `${this.player.total} / ${this.player.total}`;
    const probe = document.createElement('span');
    probe.className = 'count';
    probe.textContent = max;
    probe.style.cssText = 'position:absolute;display:inline-block;visibility:hidden;pointer-events:none;white-space:nowrap;';
    this.countEl.parentElement?.appendChild(probe);
    const w = probe.getBoundingClientRect().width;
    probe.remove();
    const chars = String(this.player.total).length * 2 + 3;
    this.countEl.style.minWidth = w > 0 ? `${Math.ceil(w)}px` : `${chars}ch`;
  }

  private build(): void {
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${STYLE}</style>
<div class="wrap">
  <div class="frame"><canvas part="canvas" role="img" aria-label="Card animation"><div class="fallback"><p>Fallback for browsers without canvas support: the card script this widget plays is shown below as code.</p><pre><code></code></pre></div></canvas></div>
  <div class="bar" role="group" aria-label="playback">
    <div class="progress">
      <span class="count" aria-live="off">0 / 0</span>
      <input class="scrub" type="range" min="0" max="0" step="1" value="0" aria-label="Step position" disabled />
    </div>
    <div class="buttons">
      <button data-act="play" type="button"><span class="state"><span class="icon" aria-hidden="true">▶️</span><span class="label">Play</span></span><span class="ghost" aria-hidden="true"><span class="icon">⏸️</span>Pause</span><span class="ghost" aria-hidden="true"><span class="icon">▶️</span>Replay</span></button>
      <button data-act="step" type="button"><span class="icon" aria-hidden="true">⏭️</span>Step</button>
      <button data-act="reset" type="button"><span class="icon" aria-hidden="true">🔄</span>Reset</button>
    </div>
  </div>
</div>`;
    this.canvas = root.querySelector('canvas')!;
    this.canvas.setAttribute('aria-label', this.getAttribute('aria-label') ?? 'Card animation');
    this.ctx = this.canvas.getContext('2d')!;
    this.barEl = root.querySelector('.bar')!;
    this.syncBar();
    this.playBtn = root.querySelector('button[data-act="play"]')!;
    this.playIcon = root.querySelector('.state .icon')!;
    this.playLabel = root.querySelector('.state .label')!;
    this.countEl = root.querySelector('.count')!;
    this.scrubEl = root.querySelector('input.scrub')!;
    this.scrubEl.addEventListener('input', () => this.seek(Number(this.scrubEl.value)));
    root.querySelector('.bar')!.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement).closest('button[data-act]');
      if (!btn) return;
      const act = (btn as HTMLElement).dataset.act;
      if (act === 'play') {
        // One Play/Pause button: it pauses while continuous playback runs, else plays.
        if (this.isPlaying()) this.pause();
        else this.play();
      } else if (act === 'step') this.step();
      else if (act === 'reset') this.reset();
    });
  }

  private observe(): void {
    if (!this.canvas) return;
    if (this.ro) return;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this);
    this.resize();
  }

  private async readScript(): Promise<string> {
    const src = this.getAttribute('src');
    if (src) {
      let res: Response;
      try {
        res = await fetch(new URL(src, document.baseURI).href);
      } catch {
        throw new Error(`could not load script '${src}'`);
      }
      if (!res.ok) throw new Error(`could not load script '${src}' (HTTP ${res.status})`);
      return await res.text();
    }
    const script = this.querySelector('script');
    return (script ? script.textContent : this.textContent) ?? '';
  }

  private assetBase(): { raw: string; base: string } {
    const raw = this.getAttribute('assets') ?? defaultAssetsBase;
    const base = new URL(raw.endsWith('/') ? raw : `${raw}/`, document.baseURI).href;
    return { raw, base };
  }

  private async preload(prog: Compiled, rawBase: string, base: string): Promise<Images> {
    const faces = new Map<string, HTMLCanvasElement>();
    const backs = new Map<string, HTMLCanvasElement>();
    const art = usedArt(prog);

    const load = (rel: string) =>
      loadRaster(base + rel).catch(() => {
        throw new Error(`could not load image '${rawBase.replace(/\/$/, '')}/${rel}'`);
      });

    const jobs: Promise<void>[] = [];
    const rawDir = rawBase.replace(/\/$/, '');
    if (art.faces.length > 0) {
      const packUrl = base + 'faces.pack';
      const packJob = loadFacePack(packUrl).catch(() => {
        throw new Error(`could not load face pack '${rawDir}/faces.pack'`);
      });
      for (const lit of art.faces) {
        const f = faceFile(lit);
        if (!f) throw new Error(`unknown card literal '${lit}'`);
        jobs.push(
          loadPackedFace(packUrl, packJob, f)
            .catch((e) => {
              if (e instanceof Error && e.message.startsWith('could not load face pack')) throw e;
              throw new Error(`could not load face '${rawDir}/faces.pack' (${f})`);
            })
            .then((c) => { faces.set(lit, c); }),
        );
      }
    }
    for (const name of art.backs) {
      jobs.push(load(`backs/${encodeURIComponent(name)}.svg`).then((c) => { backs.set(name, c); }));
    }
    await Promise.all(jobs);
    return { face: (lit) => faces.get(lit), back: (name) => backs.get(name) };
  }

  private async load(): Promise<void> {
    try {
      const text = await this.readScript();
      const fallback = this.shadowRoot?.querySelector('canvas .fallback code');
      if (fallback) fallback.textContent = text;
      const known = typeof __BACK_NAMES__ === 'undefined' ? undefined : __BACK_NAMES__;
      const prog = compileScript(text, { backs: known });
      this.setStage(prog.stage.width, prog.stage.height);
      const { raw, base } = this.assetBase();
      const fontPath = 'fonts/demoengine-mono.woff2';
      const fontJob = loadFont(base + fontPath).catch(() => {
        throw new Error(`could not load font '${raw.replace(/\/$/, '')}/${fontPath}'`);
      });
      const [images] = await Promise.all([this.preload(prog, raw, base), fontJob]);
      this.imgApi = images;
      this.clearError();
      this.player = new Player(prog);
      this.player.loop = this.hasAttribute('loop');
      this.syncBar();
      this.syncControls();
      this.observe();
      if (this.hasAttribute('autoplay')) this.play();
    } catch (e) {
      this.reportError(e);
      this.observe();
      this.draw(true);
    }
  }

  private setStage(width: number, height: number): void {
    if (width === this.stageW && height === this.stageH) return;
    this.stageW = width;
    this.stageH = height;
    if (this.canvas) this.canvas.style.aspectRatio = `${width} / ${height}`;
    this.drawnKey = '';
    if (this.canvas && this.player) this.resize();
  }

  private resize(): void {
    if (!this.canvas) return;
    this.layoutBar();
    const dpr = window.devicePixelRatio || 1;
    const cssW = this.canvas.clientWidth || this.clientWidth || 640;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round((w * this.stageH) / this.stageW));
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this.draw(true);
  }

  /**
   * Identifies what the canvas should show. '' while an animated step (a move,
   * flipto, flip or shuffle) is in motion, where every frame differs and it always redraws;
   * otherwise the cursor and whether the clock is standing still or in the
   * remaining part of a step (its idle tail, or a notepad write/wait step, whose
   * frame is the same from one rAF to the next), which is drawn only once.
   */
  private frameKey(): string {
    if (this.error) return `error:${this.error}`;
    const p = this.player;
    if (!p || !this.imgApi) return 'empty';
    if (p.holding) return 'hold';
    if (p.elapsed !== null && p.cursor < p.total && inMotion(p.prog.steps[p.cursor], p.elapsed)) return '';
    return `${p.cursor}:${p.elapsed === null ? 'stand' : 'still'}`;
  }

  private draw(force = false): void {
    if (!this.ctx) return;
    const key = this.frameKey();
    if (!force && key !== '' && key === this.drawnKey) return;
    this.drawnKey = key;
    const s = this.canvas.width / this.stageW;
    this.ctx.setTransform(s, 0, 0, s, 0, 0);
    this.ctx.clearRect(0, 0, this.stageW, this.stageH);
    try {
      if (this.error) {
        drawError(this.ctx, this.error, this.stageW);
        return;
      }
      const p = this.player;
      if (!p || !this.imgApi) return;
      drawFrame(this.ctx, p.prog, p.cursor, p.elapsed, p.scene, p.nextScene, this.imgApi);
    } catch (e) {
      this.fail(e);
    }
  }

  private reportError(e: unknown): void {
    this.error = e instanceof Error ? e.message : String(e);
    this.setAttribute('data-error', this.error);
  }

  /** Play, Step and Reset after an error try again: the message is dropped until the next failure. */
  private clearError(): void {
    if (this.error === null) return;
    this.error = null;
    this.removeAttribute('data-error');
  }

  /**
   * A render error stops playback and shows the message on the canvas: an
   * exception thrown out of the rAF loop used to leave a stale frame handle and
   * an active player behind, which wedged every later Play or Step.
   */
  private fail(e: unknown): void {
    this.reportError(e);
    this.player?.pause();
    this.stopRaf();
    this.syncControls();
    this.drawnKey = this.frameKey();
    try {
      this.ctx.clearRect(0, 0, this.stageW, this.stageH);
      drawError(this.ctx, this.error!, this.stageW);
    } catch {
      // Nothing left to show; the message is on the data-error attribute.
    }
  }

  play(): void {
    const p = this.player;
    if (!p) return;
    this.clearError();
    p.play();
    if (p.active) this.start();
    this.syncControls();
  }

  pause(): void {
    const p = this.player;
    if (!p) return;
    p.pause();
    this.stopRaf();
    this.draw(true);
    this.syncControls();
  }

  step(): void {
    const p = this.player;
    if (!p) return;
    this.clearError();
    p.step();
    if (p.active) this.start();
    this.syncControls();
  }

  reset(): void {
    this.clearError();
    this.player?.reset();
    this.stopRaf();
    this.draw(true);
    this.syncControls();
  }

  /** Travel to the boundary after `step` steps (the slider); stops playback there. */
  seek(step: number): void {
    const p = this.player;
    if (!p) return;
    this.clearError();
    p.seek(step);
    this.stopRaf();
    this.draw(true);
    this.syncControls();
  }

  /** Keep the Play/Pause label, the step counter and the slider in step with the player. */
  private syncControls(): void {
    this.syncPlayButton();
    const p = this.player;
    const total = p ? p.total : 0;
    // Position 0 is the initial scene (shown during the initial hold); action
    // i in flight or completed shows i.
    const shown = p ? p.position : 0;
    if (this.scrubEl) {
      if (this.scrubEl.max !== String(total)) this.scrubEl.max = String(total);
      const disabled = !p || total === 0;
      if (this.scrubEl.disabled !== disabled) this.scrubEl.disabled = disabled;
      if (this.scrubEl.value !== String(shown)) this.scrubEl.value = String(shown);
    }
    if (this.countEl) {
      const label = p ? `${shown} / ${total}` : '0 / 0';
      if (this.countEl.textContent !== label) this.countEl.textContent = label;
    }
  }

  /** Continuous playback (not a Step one-shot) is running. */
  private isPlaying(): boolean {
    const p = this.player;
    return !!p && p.active && !p.oneShot;
  }

  /** The Play button shows Pause while playing, Replay at the end, Play otherwise. */
  private syncPlayButton(): void {
    if (!this.playBtn) return;
    const state = this.isPlaying() ? 'pause' : this.player?.atEnd ? 'replay' : 'play';
    if (state === this.playShown) return;
    this.playShown = state;
    this.playIcon.textContent = state === 'pause' ? '⏸️' : '▶️';
    this.playLabel.textContent = state === 'pause' ? 'Pause' : state === 'replay' ? 'Replay' : 'Play';
  }

  private stopRaf(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private start(): void {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    try {
      const dt = Math.max(0, now - this.last);
      this.last = now;
      const p = this.player;
      if (p && p.active) p.advance(dt);
      this.draw();
      this.syncControls();
      if (p && p.active) this.raf = requestAnimationFrame(this.tick);
      else this.raf = 0;
    } catch (e) {
      this.fail(e);
    }
  };
}