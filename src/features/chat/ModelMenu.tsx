// The model popover of D-Home / D-Chat ([[modelpop]]): up to three models of the provider in use, a way to the full
// picker, and the 思考 segments, under the header pill. A clear veil behind it closes it.
import React from 'react';
import { Animated, BackHandler, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Spinner, SegmentedControl, useHeaderPad, usePresence } from '../../components';
import { useTheme } from '../../theme';
import type { ReasoningEffort } from '../../storage/prefs-store';
import { effortLabels, shortModelName, toHermesEffort } from './logic/api';
import { useModelOptions } from './hooks/useModelOptions';
import { ChatIcon, PopRow } from './parts';

export interface ModelMenuProps {
  visible: boolean;
  onClose(): void;
  value: { model: string | null; reasoning: ReasoningEffort };
  onPickModel(model: string, provider: string): void;
  onPickReasoning(effort: ReasoningEffort): void;
  sessionId?: string;
  onMore?(): void;
}

const efforts = (['off', 'low', 'medium', 'high'] as const).map((value) => ({
  value,
  label: effortLabels[toHermesEffort(value)],
}));

/** The mock's popover: 268 wide, 8 under the 44 dp pill (top 86 under a 28 px status bar). */
const WIDTH = 268;
const GAP = 58;

export function ModelMenu(props: ModelMenuProps) {
  const { mounted, progress } = usePresence(props.visible, 140);
  return mounted ? <Menu {...props} progress={progress} /> : null;
}

function Menu({
  visible,
  onClose,
  value,
  onPickModel,
  onPickReasoning,
  sessionId,
  onMore,
  progress,
}: ModelMenuProps & { progress: Animated.Value }) {
  const { theme } = useTheme();
  const top = useHeaderPad(GAP);
  const { width } = useWindowDimensions();
  const o = useModelOptions(sessionId);
  React.useEffect(() => {
    if (!visible) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [visible, onClose]);
  const model = value.model ?? o.model;
  const group =
    o.providers.find((p) => p.slug === o.provider && (!model || p.models?.includes(model))) ??
    o.providers.find((p) => model && p.models?.includes(model)) ??
    o.providers.find((p) => p.models?.length);
  const choices = [
    ...new Set([...(model && group?.models?.includes(model) ? [model] : []), ...(group?.models ?? [])]),
  ].slice(0, 3);
  const w = Math.min(WIDTH, width - 16);
  return (
    <Animated.View pointerEvents={visible ? 'box-none' : 'none'} style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="モデルの一覧を閉じる" onPress={onClose} style={StyleSheet.absoluteFill} />
      <Animated.View
        accessibilityViewIsModal
        style={{
          position: 'absolute',
          top,
          left: (width - w) / 2,
          width: w,
          padding: 6,
          borderRadius: 22,
          backgroundColor: theme.surface,
          boxShadow: theme.elev2,
          opacity: progress,
          transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
        }}
      >
        <View style={{ paddingTop: 8, paddingHorizontal: 12, paddingBottom: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, fontWeight: '600', lineHeight: 16, color: theme.fg2 }}>
            {group?.name ?? (o.loading ? 'モデルを読み込んでいます' : 'モデル')}
          </Text>
          {o.loading && !group ? <Spinner size={12} /> : null}
        </View>
        {choices.map((m) => (
          <PopRow
            key={m}
            label={shortModelName(m)}
            accessibilityLabel={shortModelName(m) + (m === model ? '、選択中' : '')}
            onPress={() => {
              onPickModel(m, group!.slug);
              onClose();
            }}
            trailing={m === model ? <ChatIcon name="check" size={18} strokeWidth={2.4} /> : null}
          />
        ))}
        {o.error ? <PopRow icon="refresh-cw" label="モデルを再読み込み" onPress={() => void o.refresh()} /> : null}
        {onMore ? (
          <PopRow
            label="ほかのモデル"
            onPress={() => {
              onClose();
              onMore();
            }}
            trailing={<ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />}
          />
        ) : null}
        <View style={{ height: 1, marginVertical: 6, marginHorizontal: 12, backgroundColor: theme.line }} />
        <View style={{ paddingTop: 4, paddingRight: 6, paddingBottom: 6, paddingLeft: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ fontSize: 15, fontWeight: '500', color: theme.fg }}>思考</Text>
          <SegmentedControl label="思考" track="seg" value={value.reasoning} options={efforts} onChange={onPickReasoning} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}
