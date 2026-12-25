// shapeFromStroke already computes the bounding-box centre and RMS radius on the full-screen pad.
import type { StrokeShape } from '../../components/face-shapes';

export type LookBirth = Pick<StrokeShape, 'cx' | 'cy' | 'R'>;
export interface LookBirthPose { x: number; y: number; radius: number }

export function lookBirthPath(stroke: LookBirth, stage: { x: number; y: number; width: number; height: number }, radius: number) {
  return {
    from: { x: stroke.cx - stage.x, y: stroke.cy - stage.y, radius: stroke.R },
    to: { x: stage.width / 2, y: stage.height / 2, radius },
  };
}

/**
 * Pose along the spring flight. `progress` is the spring value (0 = stroke origin, 1 = centre);
 * springs overshoot past 1 slightly, which carries the outline through the centre like the mock's
 * fly spring. Non-finite input settles at the destination (reduced motion / stopped animation).
 */
export function lookBirthPose(path: ReturnType<typeof lookBirthPath>, progress: number): LookBirthPose {
  'worklet';
  const t = Number.isFinite(progress) ? progress : 1;
  return {
    x: path.from.x + (path.to.x - path.from.x) * t,
    y: path.from.y + (path.to.y - path.from.y) * t,
    radius: path.from.radius + (path.to.radius - path.from.radius) * t,
  };
}

/**
 * Whether a tap at stage-local (x, y) lands on the centred face. The hit circle follows the
 * rendered outline radius (stage radius × broad) with a 22dp floor for touch targets.
 */
export function lookCenterFaceHit(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  broad = 1,
): boolean {
  if (![x, y, width, height, radius].every(Number.isFinite)) return false;
  if (!(width > 0) || !(height > 0) || !(radius > 0)) return false;
  const scale = Number.isFinite(broad) && broad > 0 ? broad : 1;
  const hit = Math.max(22, radius * scale);
  const dx = x - width / 2, dy = y - height / 2;
  return dx * dx + dy * dy <= hit * hit;
}
