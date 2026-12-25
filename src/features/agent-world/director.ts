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

export function needsNextFrame(world: AgentWorld): boolean {
  const scene = world.scene;
  return !!scene && !scene.covers && !world.reducedMotion && !scene.resting?.(world)
    && world.mates.some(m => m.R.t >= 3 || m.R.x >= 3 || m.e.t >= 0.01 || m.e.x >= 0.01);
}

/** One pending frame at most, even if multiple gestures or data changes wake a still scene. */
export function frameLoop(draw: (dt: number) => boolean) {
  let raf: number | null = null;
  let last = 0;
  let stopped = false;
  function wake() {
    if (!stopped && raf === null) raf = requestAnimationFrame(frame);
  }
  function frame(ts: number) {
    if (stopped) return;
    raf = null;
    const dt = last ? Math.min(0.034, Math.max(0.001, (ts - last) / 1000)) : 1 / 60;
    last = ts;
    if (draw(dt)) wake();
    else last = 0;
  }
  function stop() {
    stopped = true;
    if (raf !== null) cancelAnimationFrame(raf);
    raf = null;
    last = 0;
  }
  return { wake, stop };
}
