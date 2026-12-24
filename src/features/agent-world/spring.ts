// Damped spring ported from design/mock/js/engine.js. Pure TS.

/** Two-step integrated spring; `step(dt, true)` snaps to target and drops velocity. */
export class Spring {
  x: number; t: number; v = 0; k: number; c: number;

  constructor(x = 0, k = 180, c = 22) {
    this.x = this.t = x;
    this.k = k;
    this.c = c;
  }

  step(dt: number, reducedMotion = false): number {
    if (reducedMotion) {
      this.x = this.t; this.v = 0;
      return this.x;
    }
    if (!(dt > 0) || !Number.isFinite(dt)) return this.x;
    const h = dt / 2;
    for (let i = 0; i < 2; i++) {
      this.v += ((this.t - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }

  /** Set current value and target at once (the mock's set()). */
  set(x: number): this {
    this.x = this.t = x; this.v = 0;
    return this;
  }

  /** Jump to the current target and stop. */
  snap(): this {
    this.x = this.t; this.v = 0;
    return this;
  }
}
