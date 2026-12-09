import React from 'react';
import { Animated, BackHandler, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { AppIcon, Tap, SegmentedControl, useHeaderPad, usePresence } from '../../components';
import { useTheme } from '../../theme';
import type { ReasoningEffort } from '../../storage/prefs-store';
import { effortLabels, shortModelName, toHermesEffort } from './logic/api';
import { useModelOptions } from './hooks/useModelOptions';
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
export function ModelMenu(props: ModelMenuProps) {
  const { mounted, progress } = usePresence(props.visible, 150);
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
  const { theme } = useTheme(),
    top = useHeaderPad(),
    { width } = useWindowDimensions(),
    o = useModelOptions(sessionId);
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
  return (
    <Animated.View
      pointerEvents={visible ? 'auto' : 'none'}
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { zIndex: 50, opacity: progress }]}
    >
      <Tap
        accessibilityLabel="モデルの一覧を閉じる"
        onPress={onClose}
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]}
      />
      <View
        style={{
          position: 'absolute',
          top,
          left: Math.min(62, Math.max(8, width - 278)),
          width: Math.min(268, width - 16),
          padding: 8,
          borderRadius: 20,
          backgroundColor: theme.surface,
          boxShadow: theme.elev2,
        }}
      >
        <Text
          style={{ paddingHorizontal: 12, paddingVertical: 6, color: theme.fg2, fontSize: 12, fontWeight: '600' }}
        >
          {group?.name ?? (o.loading ? '読み込み中…' : 'モデル')}
        </Text>
        {choices.map((m) => (
          <Tap
            key={m}
            accessibilityState={{ selected: model === m }}
            onPress={() => {
              onPickModel(m, group!.slug);
              onClose();
            }}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text numberOfLines={1} style={{ flex: 1, color: theme.fg }}>
              {shortModelName(m)}
            </Text>
            {m === model && <AppIcon name="check" size={18} color={theme.fg} />}
          </Tap>
        ))}
        {o.error && (
          <Tap onPress={o.refresh} style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: theme.fg2 }}>モデルを再読み込み</Text>
          </Tap>
        )}
        {onMore && (
          <Tap
            onPress={() => {
              onClose();
              onMore();
            }}
            style={{ minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' }}
          >
            <Text style={{ color: theme.fg }}>すべてのモデル</Text>
          </Tap>
        )}
        <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.line, margin: 6 }} />
        <View
          style={{
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 4,
          }}
        >
          <Text style={{ color: theme.fg }}>思考</Text>
          <SegmentedControl
            label="思考"
            track="seg"
            value={value.reasoning}
            options={efforts}
            onChange={onPickReasoning}
          />
        </View>
      </View>
    </Animated.View>
  );
}
