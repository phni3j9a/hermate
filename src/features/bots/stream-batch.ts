// Batch high-frequency streaming deltas for BotChat: coalesce text deltas into one
// React update every 33–50 ms, while terminal / approval / tool frames apply immediately.
import { frameTail, type Tail } from './chat-tail';
import type { Loose } from './live-turn';

export const STREAM_BATCH_MS = 40;

export function isStreamDelta(type: string): boolean {
  return type === 'message.delta' || type === 'reasoning.delta' || type === 'thinking.delta';
}

export interface StreamFrame {
  id: string;
  type: string;
  payload: Loose;
  ts: number;
}

/** Apply queued delta frames in arrival order to the tail (no frame dropped or reordered). */
export function applyStreamFrames(tail: Tail[], frames: readonly StreamFrame[]): Tail[] {
  let next = tail;
  for (const frame of frames) next = frameTail(next, frame.id, frame.type, frame.payload, frame.ts);
  return next;
}

/** Timer-backed coalescer; `clear()` drops pending work without applying it (conversation switch/unmount). */
export class DeltaBatcher<T> {
  private pending: T[] = [];
  private timer: unknown = null;

  constructor(
    private readonly apply: (items: T[]) => void,
    private readonly delayMs = STREAM_BATCH_MS,
    private readonly schedule: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
    private readonly cancel: (id: unknown) => void = (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  ) {}

  get pendingCount(): number { return this.pending.length; }

  push(item: T): void {
    this.pending.push(item);
    if (this.timer === null) {
      this.timer = this.schedule(() => {
        this.timer = null;
        this.flush();
      }, this.delayMs);
    }
  }

  flush(): void {
    if (this.timer !== null) {
      this.cancel(this.timer);
      this.timer = null;
    }
    if (!this.pending.length) return;
    const items = this.pending;
    this.pending = [];
    this.apply(items);
  }

  clear(): void {
    if (this.timer !== null) {
      this.cancel(this.timer);
      this.timer = null;
    }
    this.pending = [];
  }
}
