import React, { useLayoutEffect, useMemo } from 'react';
import { View, type ViewProps } from 'react-native';
import { GestureDetector, usePanGesture, type useNativeGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { hapticLight, hapticSelection, SPRING_GENTLE, SPRING_PILL, SPRING_SNAPPY } from '../../components/motion';
import { dragSlotAt, moveItem, type FeatureId } from '../../navigation/hub-layout';
import { useTheme } from '../../theme';
import { moveActions } from './HubControls';

export function useReorder(editing: boolean, order: FeatureId[], stepX: number, stepY: number,
  onMove: (from: number, to: number) => Promise<boolean>, onDragging?: (active: boolean) => void) {
  const held = useSharedValue<FeatureId | null>(null);
  const target = useSharedValue(0);
  const preview = useSharedValue<FeatureId[] | null>(null);
  // Ignore queued callbacks from a closed edit session or a superseded order.
  const session = useMemo(() => ({ live: false }), [editing, order]);
  useLayoutEffect(() => {
    session.live = editing;
    held.value = null;
    preview.value = null;
    onDragging?.(false);
    return () => { session.live = false; };
  }, [editing, session, held, preview, onDragging]);
  const begin = () => {
    if (!session.live) return;
    onDragging?.(true);
    hapticLight();
  };
  const finish = (from: number, to: number) => {
    if (!session.live) return;
    onDragging?.(false);
    if (from !== to) void onMove(from, to).then(saved => {
      if (!saved && session.live && !held.value) preview.value = null;
    });
  };
  return { order, held, target, preview, stepX, stepY, begin, finish, onMove };
}

type Drag = ReturnType<typeof useReorder>;

export function CardPlaceholder({ drag: { held, target, stepX, stepY }, gap }: { drag: Drag; gap: number }) {
  const { theme } = useTheme();
  const position = useAnimatedStyle(() => ({
    opacity: held.value ? 1 : 0,
    transform: [{ translateX: (target.value % 2) * stepX }, { translateY: Math.floor(target.value / 2) * stepY }],
  }));
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: stepX - gap, height: stepY - gap,
    borderRadius: 22, backgroundColor: theme.fill, borderColor: theme.line, borderWidth: 1 }, position]} />;
}

// All edit cells share an origin. Committing a preview changes React's order, not the cells' physical offsets.
export function ReorderCell({ drag, index, width, height, scroll, pillWidth, children, ...accessibility }: {
  drag: Drag; index: number; width: number; height: number; scroll?: ReturnType<typeof useNativeGesture>;
  pillWidth?: number; children: React.ReactNode;
} & Pick<ViewProps, 'accessibilityRole' | 'accessibilityLabel' | 'accessibilityState'>) {
  const { theme } = useTheme();
  const { order, held, target, preview, stepX, stepY, begin, finish, onMove } = drag;
  const id = order[index], grid = stepY > 0, selected = !!accessibility.accessibilityState?.selected;
  const originX = (grid ? index % 2 : index) * stepX, originY = Math.floor(index / 2) * stepY;
  const x = useSharedValue(0), y = useSharedValue(0);
  const pan = usePanGesture({
    minDistance: grid ? 6 : undefined,
    activeOffsetX: grid ? undefined : [-6, 6],
    block: scroll,
    maxPointers: 1,
    onActivate: () => {
      'worklet';
      if (held.value) return;
      held.value = id;
      target.value = index;
      x.value = originX;
      y.value = originY;
      scheduleOnRN(begin);
    },
    onUpdate: e => {
      'worklet';
      if (held.value !== id) return;
      x.value = grid ? originX + e.translationX : Math.max(0, Math.min((order.length - 1) * stepX, originX + e.translationX));
      y.value = grid ? originY + e.translationY : 0;
      const slot = dragSlotAt(x.value, y.value, stepX, stepY, order.length);
      if (target.value === slot) return;
      target.value = slot;
      preview.value = moveItem(order, index, slot);
      scheduleOnRN(hapticSelection);
    },
    onDeactivate: e => {
      'worklet';
      if (held.value !== id) return;
      held.value = null;
      if (e.canceled) preview.value = null;
      scheduleOnRN(finish, index, e.canceled ? index : target.value);
    },
  });
  const position = useAnimatedStyle(() => {
    const lifted = held.value === id;
    const slot = preview.value?.indexOf(id) ?? index;
    const spring = grid ? SPRING_GENTLE : SPRING_PILL;
    return { zIndex: lifted ? 1 : 0, transform: [
      { translateX: lifted ? x.value : withSpring((grid ? slot % 2 : slot) * stepX, spring) },
      { translateY: lifted ? y.value : withSpring(Math.floor(slot / 2) * stepY, spring) },
      { scale: withSpring(lifted ? grid ? 1.03 : 1.04 : 1, SPRING_SNAPPY) },
    ] };
  });
  const lift = useAnimatedStyle(() => grid
    ? { boxShadow: held.value === id ? theme.elev2 : theme.elevSoft }
    : { opacity: held.value === id ? 1 : 0 });
  const pill = { position: 'absolute', alignSelf: 'center', top: 6, width: pillWidth, height: 40, borderRadius: 20,
    backgroundColor: selected ? theme.navpill : theme.surface } as const;
  return (
    <GestureDetector gesture={pan}>
      <Animated.View style={[{ position: 'absolute', top: 0, left: 0, width, height }, position]}>
        {selected && <View pointerEvents="none" style={pill} />}
        <Animated.View pointerEvents="none" style={[grid
          ? { position: 'absolute', width, height, borderRadius: 22, backgroundColor: theme.surface }
          : { ...pill, boxShadow: theme.elev }, lift]} />
        <View accessible {...accessibility} {...moveActions(index, order.length, onMove)}
          style={{ flex: 1, alignItems: grid ? 'stretch' : 'center', justifyContent: 'center' }}>{children}</View>
      </Animated.View>
    </GestureDetector>
  );
}
