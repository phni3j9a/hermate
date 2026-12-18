// Pure scroll metrics / show-hide policy for the chat's floating "jump to latest" button (#165). No React Native
// imports so `poc/test-sidebar-jump.ts` can run it under bun.

/** Visual distance thresholds: show once clearly scrolled up, hide again near the newest message. */
export const JUMP_SHOW_DISTANCE = 320;
export const JUMP_HIDE_DISTANCE = 120;

export interface ScrollDistanceInput {
  /** An inverted FlatList: offset 0 is the newest message at the visual bottom. */
  inverted: boolean;
  contentOffsetY: number;
  contentHeight: number;
  layoutHeight: number;
}

/** How far (in dp) the viewport is scrolled away from the newest message. */
export function distanceFromLatest(input: ScrollDistanceInput): number {
  const { inverted, contentOffsetY, contentHeight, layoutHeight } = input;
  const distance = inverted
    ? contentOffsetY
    : contentHeight - layoutHeight - contentOffsetY;
  return Number.isFinite(distance) ? Math.max(0, distance) : 0;
}

/** Next visibility, holding the current state within the hysteresis band between the hide and show thresholds. */
export function nextJumpToLatestVisible(visible: boolean, distance: number): boolean {
  if (!Number.isFinite(distance)) return visible;
  return visible ? distance > JUMP_HIDE_DISTANCE : distance > JUMP_SHOW_DISTANCE;
}
