import React, { useContext, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, Text, View, type AccessibilityActionEvent, type PressableProps } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { AppIcon, type IconName } from '../../components/AppIcon';
import { FloatingPopover, type FloatingPopoverProps } from '../../components/FloatingPopover';
import { hapticSelection, SPRING_SNAPPY } from '../../components/motion';
import { PressableRow } from '../../components/Tap';
import { cardMenu, moveItem, pinFeature, replacePinned, tabMenu, unpinFeature, type FeatureId } from '../../navigation/hub-layout';
import { LayoutEdit } from '../../navigation/hub-mode';
import { updatePrefs, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';

export const FEATURES = {
  agents: { label: 'Agents', rest: 'face', open: 'face-fill' },
  connectors: { label: 'Connectors', rest: 'plug', open: 'plug-fill' },
  rateLimits: { label: 'Rate Limits', rest: 'activity', open: 'activity' },
  settings: { label: 'Settings', rest: 'settings', open: 'settings' },
  kanban: { label: 'Kanban', rest: 'clipboard-list', open: 'clipboard-list' },
} as const;

export function AttentionDot({ border }: { border: string }) {
  const { theme } = useTheme();
  return <View style={{ position: 'absolute', top: -1, right: -3, width: 8, height: 8, borderRadius: 4,
    backgroundColor: theme.yellow, boxShadow: `0 0 0 2px ${border}` }} />;
}

export function moveLayout(key: 'pinnedTabs' | 'hubCardOrder', from: number, to: number) {
  return updatePrefs(p => {
    const list = p[key];
    if (!list[from] || !list[to] || from === to) return {};
    AccessibilityInfo.announceForAccessibility(`${FEATURES[list[from]].label}、${list.length}件中${to + 1}番目`);
    return { [key]: moveItem(list, from, to) };
  }).then(() => true, (error: unknown) => {
    console.warn('並べ替えを保存できませんでした', error);
    return false;
  });
}

export function moveActions(index: number, count: number, onMove: (from: number, to: number) => void): Pick<PressableProps, 'accessibilityActions' | 'onAccessibilityAction'> {
  const accessibilityActions = [];
  if (index > 0) accessibilityActions.push({ name: 'previous', label: '前へ移動' });
  if (index < count - 1) accessibilityActions.push({ name: 'next', label: '次へ移動' });
  return { accessibilityActions, onAccessibilityAction: ({ nativeEvent: { actionName } }) => {
    const to = actionName === 'previous' ? index - 1 : actionName === 'next' ? index + 1 : index;
    if (to === index || to < 0 || to >= count) return;
    hapticSelection();
    onMove(index, to);
  } };
}

type Anchor = NonNullable<FloatingPopoverProps['anchor']>;
type Menu = { id: FeatureId; anchor: Anchor; align: 'left' | 'right'; visible: boolean };

export function useLayoutMenu(kind: 'cards' | 'tabs') {
  const [menu, setMenu] = useState<Menu>();
  const close = () => setMenu(m => m && { ...m, visible: false });
  const cells = useRef(new Map<FeatureId, React.ComponentRef<typeof View>>()).current;
  function actions(id: FeatureId, right: boolean, notify?: () => void) {
    const open = () => {
      notify?.();
      cells.get(id)?.measureInWindow((x, y, width, height) => setMenu({ id, visible: true, align: right ? 'right' : 'left', anchor: { x, y, width, height } }));
    };
    return {
      ref: (view: React.ComponentRef<typeof View> | null) => { if (view) cells.set(id, view); else cells.delete(id); },
      delayLongPress: 400, onLongPress: open, accessibilityHint: '長押しでメニュー',
      accessibilityActions: [{ name: 'longpress', label: 'メニューを開く' }],
      onAccessibilityAction: (e: AccessibilityActionEvent) => { if (e.nativeEvent.actionName === 'longpress') open(); },
    };
  }
  return { actions, popover: menu && <LayoutMenu key={menu.id} {...menu} kind={kind} close={close} /> };
}

function Row({ icon, label, onPress, hint, disabled, expanded, accessibilityLabel }: {
  icon: IconName; label: string; onPress: () => void; hint?: string; disabled?: boolean; expanded?: boolean; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const color = disabled ? theme.fg2 : theme.fg;
  const rotation = useAnimatedStyle(() => ({ transform: [{ rotate: withSpring(expanded ? '180deg' : '0deg', SPRING_SNAPPY) }] }));
  return (
    <PressableRow onPress={onPress} disabled={disabled} accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled, expanded }}
      style={{ minHeight: 48, borderRadius: 16, flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 6, alignItems: 'center', gap: 12 }}>
      <AppIcon name={icon} size={20} color={theme.fg2} />
      <View style={{ flex: 1 }}>
        <Text style={{ color, fontSize: 15, lineHeight: 22, ...fontStyle('500') }}>{label}</Text>
        {hint && <Text style={{ color: theme.fg2, fontSize: 12, lineHeight: 18, ...fontStyle('400') }}>{hint}</Text>}
      </View>
      {expanded !== undefined && <Animated.View style={rotation}><AppIcon name="chevron-down" size={16} color={theme.fg2} /></Animated.View>}
    </PressableRow>
  );
}

function LayoutMenu({ id, anchor, align, visible, kind, close }: Menu & { kind: 'cards' | 'tabs'; close: () => void }) {
  const { theme } = useTheme();
  const { setMode } = useContext(LayoutEdit);
  const { pinnedTabs } = usePrefs();
  const [expanded, setExpanded] = useState(false);
  const card = cardMenu(pinnedTabs, id);
  const tab = tabMenu(pinnedTabs, id);
  const replacement = kind === 'tabs' && tab.replacement;
  const dismiss = () => { close(); setExpanded(false); };
  const change = (patch: (list: FeatureId[]) => FeatureId[]) => {
    dismiss();
    void updatePrefs(p => ({ pinnedTabs: patch(p.pinnedTabs) })).catch(() => {});
  };
  return (
    <FloatingPopover visible={visible} anchor={anchor} align={kind === 'tabs' ? 'center' : align} width={expanded ? 260 : 248}
      expandable={card.kind === 'replace' && card.candidates.length > 0} onClose={dismiss} accessibilityLabel={FEATURES[id].label}>
      <ScrollView style={expanded && { maxHeight: 288 }} contentContainerStyle={{ padding: 6 }}>
        {card.kind === 'pinned' ? (
          <Row icon="pin-off" label="タブバーから外す" disabled={!card.canUnpin} hint={card.canUnpin ? undefined : 'ピン留めは最低1つ必要です'}
            onPress={() => change(list => unpinFeature(list, id))} />
        ) : (
          <Row icon="pin" label="タブバーにピン留め" expanded={card.kind === 'replace' ? expanded : undefined}
            onPress={() => card.kind === 'replace' ? setExpanded(!expanded) : change(list => pinFeature(list, id))} />
        )}
        {card.kind === 'replace' && expanded && card.candidates.length > 0 && <>
          <Text style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4, color: theme.fg2, fontSize: 12, lineHeight: 16, ...fontStyle('600') }}>ピン留めしたタブを置き換える</Text>
          {card.candidates.map(target => <Row key={target} icon={FEATURES[target].rest} label={FEATURES[target].label}
            accessibilityLabel={`${FEATURES[target].label}を${FEATURES[id].label}に置き換える`}
            onPress={() => change(list => replacePinned(list, target, id))} />)}
          <View style={{ marginHorizontal: 12, marginVertical: 6, height: 1, backgroundColor: theme.line }} />
        </>}
        <Row icon="grip-horizontal" label="並べ替え" disabled={kind === 'tabs' && !tab.canReorder} onPress={() => { dismiss(); setMode(kind); }} />
        {replacement && <Row icon="arrow-left-right" label={`${FEATURES[replacement].label}に置き換える`}
          onPress={() => change(list => replacePinned(list, id, replacement))} />}
      </ScrollView>
    </FloatingPopover>
  );
}
