// Tiny external store for the timeline reveal (0 → 1), mirroring the desktop
// StarMap's `revealStore` atom: playback / scrubbing updates subscribers
// without re-rendering the whole StarMap.
export interface RevealSignal {
  get: () => number
  set: (value: number) => void
  subscribe: (listener: (value: number) => void) => () => void
}

export function createRevealSignal(initial = 1): RevealSignal {
  let value = initial
  const listeners = new Set<(value: number) => void>()

  return {
    get: () => value,
    set: (next: number) => {
      if (next === value) return
      value = next
      for (const listener of listeners) listener(next)
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
