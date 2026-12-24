import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import MouseLeft from 'lucide-react-native/icons/mouse-left';
import MouseRight from 'lucide-react-native/icons/mouse-right';
import Touchpad from 'lucide-react-native/icons/touchpad';
import { Tap } from '../../components';
import { hapticLight } from '../../components/motion';
import { fontStyle, useTheme } from '../../theme';
import { createTrackpad } from './trackpad-logic';
import type { DisplayViewer } from './use-display-viewer';

const buttons = [[1, MouseLeft, '左クリック'], [4, MouseRight, '右クリック']] as const;

export function Trackpad({ viewer, height }: { viewer: DisplayViewer; height: number }) {
  const { theme } = useTheme();
  const enabled = viewer.live && viewer.mode === 'you';
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inject = useRef(viewer.inject);
  useLayoutEffect(() => { inject.current = viewer.inject; });
  const pad = useMemo(() => createTrackpad((dx, dy, mask) => {
    if (enabled) inject.current(`screenPad?.(${dx},${dy},${mask})`);
  }), [enabled, viewer.url]);
  function finish(cancel: boolean) {
    clearTimeout(timer.current);
    pad.end(cancel);
  }
  useLayoutEffect(() => () => finish(true), [pad]);

  // Claim the first movement before a parent ScrollView. Raw touches also include
  // stationary taps which never activate the native pan recognizer on Android.
  const pan = usePanGesture({
    enabled, runOnJS: true, minDistance: 0, shouldCancelWhenOutside: false,
    onTouchesDown: e => {
      clearTimeout(timer.current);
      pad.down(e.allTouches);
      if (e.allTouches.length === 1) {
        timer.current = setTimeout(() => { if (pad.hold()) hapticLight(); }, 400);
      }
    },
    onTouchesMove: e => pad.move(e.allTouches),
    // End a scroll as soon as either finger lifts, without moving the pointer.
    onTouchesUp: () => finish(false),
    onTouchesCancel: () => finish(true),
    onFinalize: () => finish(true),
  });
  if (!enabled) return null;
  const padText = theme.dark ? theme.fg : theme.invfg;
  return <View style={{ height, borderRadius: 26, backgroundColor: theme.dark ? theme.fill2 : theme.inv, overflow: 'hidden', boxShadow: theme.elevSoft }}>
    <GestureDetector gesture={pan}>
      <View accessible accessibilityLabel="トラックパッド" accessibilityHint="指で移動、タップで左クリック、長押しでドラッグ、2本指でスクロール"
        accessibilityActions={[{ name: 'scrollUp', label: '上にスクロール' }, { name: 'scrollDown', label: '下にスクロール' }]}
        onAccessibilityAction={({ nativeEvent: { actionName } }) => {
          if (actionName === 'scrollUp' || actionName === 'scrollDown') pad.click(actionName === 'scrollUp' ? 8 : 16);
        }}
        style={{ height: height - 44, justifyContent: 'center', alignItems: 'center', gap: 4 }}>
        <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Touchpad size={18} color={padText} />
          <Text style={{ ...fontStyle('600'), fontSize: 14, color: padText }}>ドラッグでカーソルを移動</Text>
        </View>
        <Text pointerEvents="none" numberOfLines={1} adjustsFontSizeToFit style={{ ...fontStyle(), fontSize: 12, color: padText }}>
          タップで左クリック · 長押しでドラッグ · 2本指でスクロール
        </Text>
      </View>
    </GestureDetector>
    <View style={{ flexDirection: 'row', backgroundColor: theme.surface }}>
      {buttons.map(([mask, Icon, label]) => <Tap key={mask} accessibilityLabel={label} haptic="selection" onPress={() => pad.click(mask)}
        style={{ flex: 1, height: 44, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center',
          borderTopWidth: 1, borderLeftWidth: mask === 4 ? 1 : 0, borderColor: theme.line }}>
        <Icon size={16} color={theme.fg} />
        <Text style={{ ...fontStyle('500'), fontSize: 13, color: theme.fg }}>{label}</Text>
      </Tap>)}
    </View>
  </View>;
}
