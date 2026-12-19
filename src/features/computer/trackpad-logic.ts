// Coordinates are in device-independent points. Only the viewer knows the remote scale.
type Touch = { absoluteX: number; absoluteY: number };
type Send = (dx: number, dy: number, mask: number) => void;
const WHEEL_STEP = 24;
const TAP_SLOP = 4;

export function createTrackpad(send: Send) {
  let mode: 'idle' | 'tap' | 'move' | 'drag' | 'scroll' = 'idle';
  let x = 0, y = 0, remainder = 0;

  function pulse(mask: 1 | 4 | 8 | 16) {
    send(0, 0, mask);
    send(0, 0, 0);
  }
  function end(cancel = false) {
    if (mode === 'drag') send(0, 0, 0);
    if (mode === 'tap' && !cancel) pulse(1);
    mode = 'idle';
  }
  function down(touches: Touch[]) {
    end(true);
    if (touches.length === 1) {
      mode = 'tap';
      x = touches[0].absoluteX;
      y = touches[0].absoluteY;
    } else if (touches.length === 2) {
      mode = 'scroll';
      y = (touches[0].absoluteY + touches[1].absoluteY) / 2;
      remainder = 0;
    }
  }
  function hold() {
    if (mode !== 'tap') return false;
    mode = 'drag';
    send(0, 0, 1);
    return true;
  }
  function move(touches: Touch[]) {
    if (mode === 'idle') return;
    if (mode === 'scroll') {
      if (touches.length !== 2) return end(true);
      const next = (touches[0].absoluteY + touches[1].absoluteY) / 2;
      remainder += next - y;
      y = next;
      // Same natural scroll direction as the two-finger gesture on the desktop.
      const steps = Math.trunc(remainder / WHEEL_STEP);
      for (let i = 0; i < Math.min(Math.abs(steps), 8); i++) pulse(steps > 0 ? 8 : 16);
      remainder %= WHEEL_STEP;
      return;
    }
    if (touches.length !== 1) return end(true);
    let dx = touches[0].absoluteX - x, dy = touches[0].absoluteY - y;
    if (mode === 'tap') {
      const distance = Math.hypot(dx, dy);
      if (distance < TAP_SLOP) return;
      // Discard only the initial dead zone, preserving direction and subpixel motion.
      const fraction = (distance - TAP_SLOP) / distance;
      dx *= fraction;
      dy *= fraction;
      mode = 'move';
    }
    x = touches[0].absoluteX;
    y = touches[0].absoluteY;
    if (dx || dy) send(dx, dy, mode === 'drag' ? 1 : 0);
  }
  function click(mask: 1 | 4 | 8 | 16) {
    if (mode === 'idle') pulse(mask);
  }
  return { down, hold, move, end, click };
}
