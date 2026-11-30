import { Landmark } from "../types/pose";
import { angle } from "../utils/pose";

// MediaPipe BlazePose landmark numbers
const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;
const LEFT_HIP = 23;
const RIGHT_HIP = 24;
const LEFT_KNEE = 25;
const RIGHT_KNEE = 26;

export type CrunchState = "down" | "curling" | "up" | "lowering";

export type CrunchEvent = { depth: number; frame: number };

const vis = (p: Landmark | undefined) =>
  p ? (typeof p.visibility === "number" ? p.visibility : 1) : 0;

/**
 * The "crunch angle": the angle at the hip between the shoulder and the knee, in degrees.
 * Lying on your back with knees bent it is large (about 110-140). Curling your shoulders up
 * toward your knees makes it smaller. Film from the SIDE.
 * Uses the side of the body the camera sees best (the other side is often hidden).
 */
export function hipAngleOf(landmarks: Landmark[]): number | null {
  if (landmarks.length <= RIGHT_KNEE) return null;

  const left = [landmarks[LEFT_SHOULDER], landmarks[LEFT_HIP], landmarks[LEFT_KNEE]];
  const right = [landmarks[RIGHT_SHOULDER], landmarks[RIGHT_HIP], landmarks[RIGHT_KNEE]];
  if (left.some((p) => !p) || right.some((p) => !p)) return null;

  const leftScore = left.reduce((sum, p) => sum + vis(p), 0);
  const rightScore = right.reduce((sum, p) => sum + vis(p), 0);
  const leftAngle = angle(left[0], left[1], left[2]);
  const rightAngle = angle(right[0], right[1], right[2]);

  if (Math.abs(leftScore - rightScore) < 0.3) return (leftAngle + rightAngle) / 2;
  return leftScore > rightScore ? leftAngle : rightAngle;
}

export type CrunchOptions = {
  /** How far the angle must drop below its resting value to start a crunch (degrees). */
  minDrop?: number;
  /** A crunch ends when the angle is back within this many degrees of the resting value. */
  recover?: number;
  /**
   * Fraction of the total drop that must be recovered to count a rep (0–1).
   * E.g. 0.35 means the angle must recover at least 35% of the way back toward rest.
   * This fires in addition to `recover` (whichever triggers first counts the rep).
   */
  recoverRatio?: number;
  /** The resting value slowly follows slow drift (degrees per frame), so shifting position is not a crunch. */
  leak?: number;
  /** Moving-average window (frames) to calm tracking jitter. */
  smoothing?: number;
  /** If curled this many frames without coming back, give up and start fresh. */
  maxCurledFrames?: number;
};

/**
 * Counts crunches (and sit-ups) from the hip angle. It does not use fixed angles, because
 * everyone lies and bends their knees differently. Instead it learns your resting angle and
 * counts a rep each time the angle drops by at least `minDrop` and comes back.
 *
 * Three ways a rep can be counted (whichever fires first):
 * 1. **Absolute recovery** – angle returns within `recover` degrees of rest.
 * 2. **Ratio recovery** – angle recovers ≥ `recoverRatio` of the total drop.
 * 3. **Direction reversal** – angle was rising (returning from crunch) then starts
 *    falling again (new crunch started), so the previous one clearly finished.
 */
export class CrunchCounter {
  reps = 0;
  state: CrunchState = "down";
  lastDepth = 0;
  /** The resting angle it has learned (null until it has seen data). */
  rest: number | null = null;
  /** The lowest angle in the crunch in progress. */
  low: number | null = null;

  private frame = 0;
  private curledFrames = 0;
  private curled = false;
  private recent: number[] = [];
  /** Highest angle reached while returning from a crunch (for direction-reversal detection). */
  private returnPeak: number | null = null;
  private readonly minDrop: number;
  private readonly recover: number;
  private readonly recoverRatio: number;
  private readonly leak: number;
  private readonly smoothing: number;
  private readonly maxCurledFrames: number;
  /**
   * When the angle drops this far from the return peak, the person has started a new
   * crunch and the previous one counts as a completed rep.
   */
  private readonly reversalDrop: number;

  constructor(opts: CrunchOptions = {}) {
    this.minDrop = opts.minDrop ?? 12;
    // recover MUST be < minDrop, otherwise the absolute check fires on the
    // very first frame inside the curled state (the entry angle is already
    // above the recovery threshold), creating phantom reps that corrupt the
    // state machine and cause the ~6 s timeout delay.
    this.recover = Math.min(opts.recover ?? 10, this.minDrop - 2);
    this.recoverRatio = opts.recoverRatio ?? 0.35;
    this.leak = opts.leak ?? 0.04;
    this.smoothing = opts.smoothing ?? 5;
    this.maxCurledFrames = opts.maxCurledFrames ?? 150;
    this.reversalDrop = 5;
  }

  /** Shared bookkeeping when a rep is completed. */
  private countRep(): CrunchEvent {
    const totalDrop = (this.rest as number) - (this.low as number);
    this.curled = false;
    this.lastDepth = totalDrop;
    this.reps += 1;
    this.returnPeak = null;
    this.state = "down";
    return { depth: totalDrop, frame: this.frame };
  }

  update(raw: number | null): CrunchEvent | null {
    if (raw === null || Number.isNaN(raw)) return null;
    this.frame += 1;

    this.recent.push(raw);
    if (this.recent.length > this.smoothing) this.recent.shift();
    const a = this.recent.reduce((s, v) => s + v, 0) / this.recent.length;

    if (this.rest === null) this.rest = a;

    // ── Not currently in a crunch ───────────────────────────────────────
    if (!this.curled) {
      this.rest = Math.max(a, this.rest - this.leak);
      const drop = this.rest - a;
      if (drop >= this.minDrop) {
        this.curled = true;
        this.curledFrames = 0;
        this.low = a;
        this.returnPeak = null;
        this.state = "up";
      } else {
        this.state = drop >= this.minDrop / 3 ? "curling" : "down";
      }
      return null;
    }

    // ── A crunch is in progress ─────────────────────────────────────────
    this.curledFrames += 1;
    this.low = Math.min(this.low as number, a);

    // Track the peak of the return (highest angle since leaving the bottom).
    if (this.returnPeak === null || a > this.returnPeak) {
      this.returnPeak = a;
    }

    // ── Check 1: absolute recovery (angle is close enough to rest) ──────
    if (a >= (this.rest as number) - this.recover) {
      this.rest = Math.max(a, (this.rest as number) - this.leak);
      return this.countRep();
    }

    // ── Check 2: ratio recovery (recovered enough of the total drop) ────
    const totalDrop = (this.rest as number) - (this.low as number);
    const recovered = a - (this.low as number);
    if (totalDrop > 2 && recovered >= totalDrop * this.recoverRatio) {
      this.rest = Math.max(a, (this.rest as number) - this.leak);
      return this.countRep();
    }

    // ── Check 3: direction reversal ─────────────────────────────────────
    // The person was coming back up (angle rising) but started going down
    // again → they began the next crunch, so the previous one is complete.
    //
    // Quality gate: the return peak must be at least 30% of the total drop
    // above the lowest point AND the angle must have dropped at least
    // `reversalDrop` degrees from that peak. This prevents tiny oscillations
    // or partial movements from counting.
    const peakAboveLow = this.returnPeak - (this.low as number);
    const dropFromPeak = this.returnPeak - a;
    const minPeakRecovery = totalDrop * 0.3;
    if (
      peakAboveLow >= Math.max(this.reversalDrop, minPeakRecovery) &&
      dropFromPeak >= this.reversalDrop
    ) {
      // Update rest to the peak the person actually reached (they may not
      // have returned all the way, so this adapts to their range of motion).
      this.rest = this.returnPeak;
      return this.countRep();
    }

    // ── Timeout: stuck curled too long ───────────────────────────────────
    if (this.curledFrames > this.maxCurledFrames) {
      this.curled = false;
      this.rest = a;
      this.returnPeak = null;
      this.state = "down";
      return null;
    }

    this.state = a > (this.low as number) + 4 ? "lowering" : "up";
    return null;
  }

  reset(): void {
    this.reps = 0;
    this.state = "down";
    this.lastDepth = 0;
    this.rest = null;
    this.low = null;
    this.frame = 0;
    this.curledFrames = 0;
    this.curled = false;
    this.returnPeak = null;
    this.recent = [];
  }
}
