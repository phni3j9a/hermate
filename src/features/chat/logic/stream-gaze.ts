// Throttle the streaming reply's measureInWindow gaze probes: measure only when the
// rendered height or line count changes, or at a fixed refresh interval; otherwise reuse the bottom.
export const GAZE_PROBE_INTERVAL_MS = 300;
export const GAZE_HEIGHT_EPS = 0.5;

export interface GazeProbe {
  measured: boolean;
  height: number;
  lines: number;
  at: number;
  bottom: number;
}

export function emptyGazeProbe(): GazeProbe {
  return { measured: false, height: 0, lines: 0, at: 0, bottom: NaN };
}

export function gazeLineCount(text: string): number {
  if (!text) return 0;
  let lines = 1;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++;
  return lines;
}

export function gazeProbeNeeded(
  probe: GazeProbe,
  input: { height: number; lines: number; now: number },
  intervalMs = GAZE_PROBE_INTERVAL_MS,
): boolean {
  if (!probe.measured || !Number.isFinite(probe.bottom)) return true;
  if (!Number.isFinite(input.height) || Math.abs(input.height - probe.height) >= GAZE_HEIGHT_EPS) return true;
  if (input.lines !== probe.lines) return true;
  return input.now - probe.at >= intervalMs;
}
