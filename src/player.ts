// Playback state machine, DOM-free: cursor, elapsed time, the current scene
// and the scene the step in flight produces. Seeking to a boundary caches all
// boundary scenes (frames) so scrubbing is O(1) per move.
//
// Playback timeline:
//   [ initial hold: INITIAL_HOLD_MS ] -> action 0 -> action 1 -> ... -> action k-1
// The bar counts positions 0..k: 0 is the initial scene (during the hold or at
// a boundary before any action), i is the boundary after i actions or the
// action i in flight. The initial hold runs whenever playback starts from a
// boundary at cursor 0 (Play, autoplay, Replay, loop wrap); Step skips it and
// goes straight to the next action.

import { applyOp, type Compiled, type FrameState } from './interp.ts';

/** Fixed length of the initial-state hold, independent of script tempo/anim. */
export const INITIAL_HOLD_MS = 1000;

export class Player {
  readonly prog: Compiled;
  cursor = 0;
  /** Milliseconds into the current hold or step; null when standing at a boundary. */
  elapsed: number | null = null;
  /** Scene at the boundary. */
  scene: FrameState;
  /** Scene the step in flight produces, computed when the step starts. */
  nextScene: FrameState | null = null;
  active = false;
  oneShot = false;
  /** True while holding the initial scene for INITIAL_HOLD_MS before action 0. */
  holding = false;
  /** Continuous playback wraps to step 0 at the end instead of stopping. */
  loop = false;
  /** Every boundary scene, built on the first seek so seeking anywhere is O(1). */
  private frames: FrameState[] | null = null;

  constructor(prog: Compiled) {
    this.prog = prog;
    this.scene = prog.initial;
  }

  get total(): number {
    return this.prog.steps.length;
  }

  /**
   * The position the controls bar shows, 0..total: 0 during the initial hold
   * or at the initial boundary, i while action i is in flight (i = cursor + 1)
   * or at the boundary after i actions.
   */
  get position(): number {
    if (this.holding) return 0;
    if (this.elapsed !== null && this.cursor < this.total) return this.cursor + 1;
    return this.cursor;
  }

  /** Standing on the final scene of a non-empty script. */
  get atEnd(): boolean {
    return this.total > 0 && this.cursor >= this.total && this.elapsed === null && !this.holding;
  }

  play(): void {
    if (this.total === 0) return;
    if (this.active) {
      // A step in progress was a one-shot; Play turns it into continuous playback.
      this.oneShot = false;
      return;
    }
    if (this.elapsed === null && this.cursor >= this.total) this.restart();
    if (this.elapsed === null) {
      if (this.cursor === 0) {
        // Starting from the initial boundary: hold the initial scene for one
        // fixed step before the first action.
        this.holding = true;
        this.elapsed = 0;
        this.scene = this.prog.initial;
        this.nextScene = null;
      } else {
        this.elapsed = 0;
        this.beginStep();
      }
    }
    this.oneShot = false;
    this.active = true;
  }

  pause(): void {
    this.active = false;
  }

  step(): void {
    if (this.total === 0) return;
    if (this.holding) {
      // Step skips the initial hold and starts action 0 immediately.
      this.holding = false;
      this.elapsed = 0;
      this.scene = this.prog.initial;
      this.beginStep();
      this.oneShot = true;
      this.active = true;
      return;
    }
    if (this.cursor >= this.total) return;
    if (this.elapsed !== null) {
      // A step is in flight: skip what is left of it (its animation and idle
      // tail) and begin the next step at once, so rapid Step presses walk the
      // script without waiting for each animation.
      this.cursor++;
      if (this.nextScene) this.scene = this.nextScene;
      this.nextScene = null;
      this.elapsed = null;
      if (this.cursor >= this.total) {
        this.active = false;
        this.oneShot = false;
        return;
      }
    }
    this.elapsed = 0;
    this.beginStep();
    this.oneShot = true;
    this.active = true;
  }

  reset(): void {
    this.active = false;
    this.oneShot = false;
    this.restart();
  }

  /**
   * Jump to the boundary after `step` steps (0..total, clamped): stops playback
   * or a one-shot step and stands still on that frame. Stepping, playing and
   * resetting continue from there.
   */
  seek(step: number): void {
    const k = Math.max(0, Math.min(this.total, Math.trunc(step)));
    this.active = false;
    this.oneShot = false;
    this.holding = false;
    this.elapsed = null;
    this.nextScene = null;
    this.cursor = k;
    this.scene = this.frameAt(k);
  }

  private frameAt(k: number): FrameState {
    if (k === 0) return this.prog.initial;
    if (!this.frames) {
      const frames: FrameState[] = [this.prog.initial];
      for (const st of this.prog.steps) frames.push(applyOp(frames[frames.length - 1], st.op));
      this.frames = frames;
    }
    return this.frames[k];
  }

  /**
   * Advance the clock by `dt` milliseconds while playing. Returns whether
   * playback is still running (true also during a one-shot step or the hold).
   */
  advance(dt: number): boolean {
    if (!this.active) return false;
    this.elapsed = (this.elapsed ?? 0) + dt;
    for (;;) {
      if (this.holding) {
        if (this.elapsed < INITIAL_HOLD_MS) break;
        this.elapsed -= INITIAL_HOLD_MS;
        this.holding = false;
        if (this.total === 0) {
          this.active = false;
          this.elapsed = null;
          break;
        }
        this.cursor = 0;
        this.scene = this.prog.initial;
        this.beginStep();
        continue;
      }
      const st = this.prog.steps[this.cursor];
      if (!st) {
        this.active = false;
        this.elapsed = null;
        break;
      }
      if (this.elapsed < st.tempoMs) break;
      this.elapsed -= st.tempoMs;
      this.cursor++;
      if (this.nextScene) this.scene = this.nextScene;
      this.nextScene = null;
      if (this.oneShot) {
        this.oneShot = false;
        this.active = false;
        this.elapsed = null;
        break;
      }
      if (this.cursor >= this.total) {
        if (this.loop) {
          // Wrap to the initial hold and keep the leftover time, so each
          // cycle shows the initial scene and the loop's rhythm stays even.
          this.cursor = 0;
          this.scene = this.prog.initial;
          this.holding = true;
          this.nextScene = null;
          continue;
        }
        this.active = false;
        this.elapsed = null;
        break;
      }
      this.beginStep();
    }
    return this.active;
  }

  private beginStep(): void {
    const st = this.prog.steps[this.cursor];
    if (st) this.nextScene = applyOp(this.scene, st.op);
  }

  private restart(): void {
    this.cursor = 0;
    this.elapsed = null;
    this.nextScene = null;
    this.holding = false;
    this.scene = this.prog.initial;
  }
}
