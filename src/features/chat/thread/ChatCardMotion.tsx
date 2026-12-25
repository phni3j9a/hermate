// The RPC may remove the row immediately. Keep a non-interactive copy above the inverted list.
import React, { useEffect } from 'react';
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  CARD_SHRINK_MS, EAT_MS, EAT_MOUTH_OPEN_MS, TOSS_MS, eatMotionAt, tossMotionAt, type Point, type Rect,
} from '../logic/chat-motion';
import { ApprovalCardView, type ApprovalCardVisual } from './ConversationCards';

export interface CardMotionItem {
  id: number;
  kind: 'eat' | 'toss';
  visual: ApprovalCardVisual;
  rect: Rect;
  mouth: Point;
  at: number;
}

export function ChatCardMotion({ item, onOpen, onLand, onDone }: {
  item: CardMotionItem;
  onOpen: (id: number) => void;
  onLand: (id: number) => void;
  onDone: (id: number) => void;
}) {
  const progress = useSharedValue(0);
  const { id, kind, mouth, rect, visual } = item;
  const eat = kind === 'eat';
  useEffect(() => {
    const open = eat ? setTimeout(() => onOpen(id), EAT_MOUTH_OPEN_MS) : undefined;
    progress.value = withTiming(1, {
      duration: eat ? EAT_MS : TOSS_MS,
      easing: eat ? Easing.bezier(0.55, 0, 0.6, 1) : Easing.bezier(0.5, 0, 0.7, 1),
    }, (finished) => {
      if (finished) scheduleOnRN(onLand, id);
    });
    // Do not depend on a virtualized row staying mounted to clear the placeholder.
    const done = setTimeout(() => onDone(id), eat ? EAT_MS + CARD_SHRINK_MS + 40 : TOSS_MS + 40);
    return () => {
      clearTimeout(open);
      clearTimeout(done);
      cancelAnimation(progress);
    };
  }, [id, eat, onOpen, onLand, onDone, progress]);
  const frameStyle = useAnimatedStyle(() => {
    const f = eat ? eatMotionAt(progress.value, rect, mouth) : tossMotionAt(progress.value, rect);
    return {
      opacity: progress.value >= 1 ? 0 : f.opacity,
      transform: [{ translateX: f.x }, { translateY: f.y }, { scale: f.scale }, { rotate: `${f.rotate}deg` }],
    };
  });
  return (
    <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[{ position: 'absolute', zIndex: 30, left: rect.x, top: rect.y, width: rect.width }, frameStyle]}>
      <ApprovalCardView {...visual} holdProgress={visual.hold} clone />
    </Animated.View>
  );
}

export function CardCollapseGhost({ height }: { height: number }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withDelay(EAT_MS, withTiming(1, { duration: CARD_SHRINK_MS, easing: Easing.out(Easing.quad) }));
    return () => cancelAnimation(progress);
  }, [progress]);
  const style = useAnimatedStyle(() => ({ height: height * (1 - progress.value), marginBottom: -16 * progress.value }));
  return <Animated.View pointerEvents="none" style={style} />;
}
