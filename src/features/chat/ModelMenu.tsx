// The model popover of D-Home / D-Chat ([[modelpop]]): up to three models of the provider in use, a way to the full
// picker, and the 思考 segments, under the header pill. A clear veil behind it closes it.
import React from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { AppIcon, Tap, Spinner, SegmentedControl, FloatingPopover, type FloatingPopoverProps } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { capabilitiesForModel, clampEffortToModel, supportedEffortsForModel } from './logic/effort';
import type { ReasoningLevel } from '../../storage/prefs-store';
import { effortLabels, shortModelName, toHermesEffort } from './logic/api';
import { useModelOptions } from './hooks/useModelOptions';
import { ChatIcon, PopRow } from './parts';

export interface ModelMenuProps {
  anchor?: FloatingPopoverProps['anchor'];
  visible: boolean;
  onClose(): void;
  value: { model: string | null; reasoning: ReasoningLevel };
  onPickModel(model: string, provider: string): void;
  onPickReasoning(effort: ReasoningLevel): void;
  sessionId?: string;
  onMore?(): void;
}

const useMenuWidth = () => Math.min(304, useWindowDimensions().width - 24);

export function useModelMenu() {
  const WIDTH = useMenuWidth();
  const pill = React.useRef<React.ComponentRef<typeof View>>(null);
  const [anchor, setAnchor] = React.useState<FloatingPopoverProps['anchor']>();
  const [visible, setVisible] = React.useState(false);
  const openMenu = React.useCallback(() => pill.current?.measureInWindow((x, y, width, height) => {
    setAnchor({ x: x + (width - WIDTH) / 2, y, width: WIDTH, height });
    setVisible(true);
  }), [WIDTH]);
  const closeMenu = React.useCallback(() => setVisible(false), []);
  return { pill, anchor, visible, openMenu, closeMenu };
}

export function ModelPill({ model, menu }: { model: string; menu: ReturnType<typeof useModelMenu> }) {
  const { theme } = useTheme();
  return (
    <View ref={menu.pill} collapsable={false}>
      <Tap accessibilityLabel={`モデルを選択: ${model}`} accessibilityState={{ expanded: menu.visible }} onPress={menu.openMenu}
        style={{ height: 44, paddingLeft: 18, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
          flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text numberOfLines={1} style={{ maxWidth: 200, ...fontStyle('600'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{model}</Text>
        <AppIcon name="chevron-down" size={16} strokeWidth={2.4} color={theme.fg2} />
      </Tap>
    </View>
  );
}

export function ModelMenu(props: ModelMenuProps) {
  return (
    <FloatingPopover visible={props.visible} onClose={props.onClose} anchor={props.anchor} align="left" width={useMenuWidth()} accessibilityLabel="モデルを選択">
      <Menu {...props} />
    </FloatingPopover>
  );
}

function Menu({ onClose, value, onPickModel, onPickReasoning, sessionId, onMore }: ModelMenuProps) {
  const { theme } = useTheme();
  const o = useModelOptions(sessionId);
  const model = value.model ?? o.model;
  const group =
    o.providers.find((p) => p.slug === o.provider && (!model || p.models?.includes(model))) ??
    o.providers.find((p) => model && p.models?.includes(model)) ??
    o.providers.find((p) => p.models?.length);
  const provider = model === o.model ? o.provider ?? group?.slug : group?.slug;
  const allowed = supportedEffortsForModel(model, provider, capabilitiesForModel(o, model, provider));
  const choices = [
    ...new Set([...(model && group?.models?.includes(model) ? [model] : []), ...(group?.models ?? [])]),
  ].slice(0, 3);
  return (
    <View style={{ padding: 6 }}>
      <View style={{ paddingTop: 8, paddingHorizontal: 12, paddingBottom: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 12, ...fontStyle('600'), lineHeight: 16, color: theme.fg2 }}>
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
      {allowed.length ? <>
        <View style={{ height: 1, marginVertical: 6, marginHorizontal: 12, backgroundColor: theme.line }} />
        <View style={{ gap: 4, paddingHorizontal: 4, paddingBottom: 6 }}>
          <Text style={{ paddingLeft: 8, fontSize: 15, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>思考</Text>
          <SegmentedControl label="思考" track="seg" stretch compact minWidth={0} value={clampEffortToModel(value.reasoning, allowed)}
            options={allowed.map(value => ({ value, label: effortLabels[toHermesEffort(value)] }))} onChange={onPickReasoning} />
        </View>
      </> : null}
    </View>
  );
}
