import { clamp01, lerp, smoothstep } from '../core/math.js';

/** Seconds the digits take to cross an instantaneous speed change. */
export const SPEED_SWEEP = 0.24;

/** A single frame delta above this is a teleport, not acceleration. */
const TELEPORT = 6;

/**
 * Display-only follower for the speedometer.
 *
 * The controller reaches 105 instantly on a dash and drops to 81 instantly on
 * a dash jump. Reading that raw makes the number teleport, so:
 *
 *  • continuous acceleration (0 → 35, easing into a slide, friction) is
 *    followed exactly — the readout hits each speed at the same moment the
 *    physics does;
 *  • instantaneous changes are swept across in `SPEED_SWEEP` seconds so the
 *    digits count through them.
 *
 * Nothing here touches the simulation.
 */
export class Speedometer {
  constructor() {
    this.display = 0;
    this.prevTarget = 0;
    this.sweeping = false;
    this.sweepT = 0;
    this.sweepFrom = 0;
  }

  /** Jump straight to a value (respawn, level start). */
  snap(value) {
    this.display = value;
    this.prevTarget = value;
    this.sweeping = false;
    this.sweepT = 0;
    this.sweepFrom = value;
  }

  /** True while a teleport is being counted through. */
  get settling() {
    return this.sweeping;
  }

  update(dt, target) {
    if (!Number.isFinite(target)) target = 0;
    if (dt > 0.1) dt = 0.1;

    const delta = target - this.prevTarget;
    this.prevTarget = target;

    // Above the controller's own acceleration (slide is the fastest at 340
    // u/s²) a single-frame delta can only be a teleport.
    const threshold = Math.max(TELEPORT, 400 * dt);
    if (!this.sweeping && Math.abs(delta) > threshold) {
      this.sweeping = true;
      this.sweepT = 0;
      this.sweepFrom = this.display;
    }

    if (this.sweeping) {
      this.sweepT += dt;
      const k = clamp01(this.sweepT / SPEED_SWEEP);
      this.display = lerp(this.sweepFrom, target, smoothstep(k));
      if (k >= 1) {
        this.sweeping = false;
        this.display = target;
      }
      return this.display;
    }

    // Continuous motion is followed exactly, so the readout reaches 35 / 91
    // at the same instant the controller does.
    this.display = target;
    return this.display;
  }
}
