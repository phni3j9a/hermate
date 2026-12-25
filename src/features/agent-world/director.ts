import type { AgentWorld } from './world';

// Only focused screens register. The Android lock window is a separate, fail-closed
// destination: neither a late focus nor a stale cleanup may route app pixels there.
export class SceneStack<T extends { lock?: boolean }> {
  private entries: T[] = [];

  register(entry: T): () => void {
    this.entries.push(entry);
    return () => { this.entries = this.entries.filter(item => item !== entry); };
  }

  current(active: boolean, covered: boolean, browser: boolean): T | null {
    if (!active || (browser && !covered)) return null;
    for (let i = this.entries.length - 1; i >= 0; i--) {
      if (!!this.entries[i].lock === covered) return this.entries[i];
    }
    return null;
  }
}

/** A delay in seconds is a one-shot wake, not a continuous animation. */
export type FramePace = 'active' | 'idle' | number | false;

function moving(s: { x: number; t: number; v: number }, epsilon = 0.002) {
  return Math.abs(s.x - s.t) > epsilon || Math.abs(s.v) > epsilon * 10;
}

export function nextFrame(world: AgentWorld, movingAnchor = false): FramePace | 'clear' {
  const scene = world.scene;
  if (!scene || scene.covers || scene.resting?.(world)) return 'clear';
  if (world.reducedMotion) return false;
  const activity = scene.activity?.(world);
  if (activity === 'active' || movingAnchor) return 'active';
  let idle = activity === 'idle';
  let wake = Infinity;
  for (const m of world.mates) {
    if (m.R.t < 3 && m.R.x < 3 && m.e.t < 0.01 && m.e.x < 0.01) continue;
    // Check translation *before* culling: a scroll may have just pulled an
    // owner back towards a visible card from several screen lengths away.
    if (Math.abs(m.vx) + Math.abs(m.vy) > 1 || moving(m.R, 0.08) || moving(m.e, 0.0005)) return 'active';
    if (m.offstage) continue;
    if (moving(world.press) || moving(world.dark) || moving(m.eyeUp, 0.006) || moving(m.eyeK)
      || moving(m.rot) || moving(m.sleep) || moving(m.happy) || moving(m.worry) || moving(m.wide)
      || moving(m.mouth) || m.mouth.t > 0 || m.deforming) return 'active';
    // A fully expanded chat face covers the viewport. Its breathing contour
    // is invisible, but the eyes still need to finish a glance and blink.
    if (m.e.t !== 1 || (m.state === 'work' && !m.look)) idle = true;
    else {
      if (moving(m.gx) || moving(m.gy) || world.t - m.blink < 0.16) return 'active';
      wake = Math.min(wake, m.nextBlink);
      if (!m.look && m.state !== 'sleep') wake = Math.min(wake, m.glance.t);
      if (m.happyUntil > world.t) wake = Math.min(wake, m.happyUntil);
    }
  }
  if (idle) return 'idle';
  return Number.isFinite(wake) ? Math.max(0, wake - world.t) : false;
}

/** One pending frame or wake timer. Input bypasses both idle throttling and sleep. */
export function frameLoop(draw: (dt: number, elapsed: number) => FramePace) {
  let raf: number | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: number | null = null;
  let idle = false;
  let stopped = false;
  function schedule() {
    if (!stopped && raf === null) raf = requestAnimationFrame(frame);
  }
  function wake() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    idle = false;
    schedule();
  }
  function frame(ts: number) {
    if (stopped) return;
    raf = null;
    if (idle && last !== null && ts - last < 1000 / 30 - 1) return schedule();
    const elapsed = last === null ? 1 / 60 : Math.max(0, (ts - last) / 1000);
    last = ts;
    const pace = draw(Math.min(0.034, Math.max(0.001, elapsed)), elapsed);
    if (stopped || raf !== null) return; // blur or a new invalidation during draw
    if (typeof pace === 'number') timer = setTimeout(wake, Math.ceil(pace * 1000));
    else if (pace) {
      idle = pace === 'idle';
      schedule();
    } else last = null;
  }
  function stop() {
    stopped = true;
    if (raf !== null) cancelAnimationFrame(raf);
    if (timer !== null) clearTimeout(timer);
    raf = timer = null;
  }
  return { wake, stop };
}
