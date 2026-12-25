// The model popover of D-Home / D-Chat ([[modelpop]]): the ★ models in their saved order (else the newest models of the
// provider in use), the model in use when it is not among them, a way to the full picker, and the 思考の深さ pills
// above the model list, under the header pill. Rows never move when one is picked (logic/model-list.ts). A clear veil behind it closes it.
import React from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { AppIcon, BrandMark, Tap, Spinner, PillRow, FloatingPopover, type FloatingPopoverProps } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { clampEffortToModel, modelEfforts } from './logic/effort';
import { usePrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { effortLabels, shortModelName, toHermesEffort } from './logic/api';
import { buildPopoverModels, resolveProvider, type PopoverItem } from './logic/model-list';
import { useModelOptions } from './hooks/useModelOptions';
import { ChatIcon, PopRow, RoundRow } from './parts';

export interface ModelMenuProps {
  anchor?: FloatingPopoverProps['anchor'];
  visible: boolean;
  onClose(): void;
  /** `provider`: the one `model` runs on, when known (the same id can be under two providers). */
  value: { model: string | null; provider?: string | null; reasoning: ReasoningLevel };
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
    // shrinks (the name ellipsised) when the header also holds the context ring on a narrow screen
    <View ref={menu.pill} collapsable={false} style={{ flexShrink: 1 }}>
      <Tap accessibilityLabel={`モデルを選択: ${model}`} accessibilityState={{ expanded: menu.visible }} onPress={menu.openMenu}
        style={{ height: 44, paddingLeft: 18, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
          flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ maxWidth: 200, flexShrink: 1, ...fontStyle('600'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{model}</Text>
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
  const prefs = usePrefs();
  const o = useModelOptions(sessionId);
  const listHeight = Math.min(260, useWindowDimensions().height * 0.38);
  const model = value.model ?? o.model ?? null;
  const current = { model, provider: value.model ? value.provider : o.provider };
  const provider = resolveProvider(o, current);
  const allowed = modelEfforts(o, model, provider);
  const { activeOutsideFavorites: active, items, headerLabel } = buildPopoverModels(o, current, prefs);
  // the same id can sit under two providers: say whose each row is once they mix
  const mixed = new Set([...items, ...(active ? [active] : [])].map((i) => i.provider)).size > 1;
  // the model in use is shown, not offered: its provider may not be known yet (a stored default before the list loads)
  const row = (i: PopoverItem, pickable = true) => {
    const on = i.model === model && (!provider || i.provider === provider);
    const name = shortModelName(i.model);
    return (
      <RoundRow key={`${i.provider}\0${i.model}`} radius={16} accessibilityLabel={`${name}${mixed ? `、${i.providerName}` : ''}${on ? '、選択中' : ''}`}
        onPress={() => {
          if (pickable) onPickModel(i.model, i.provider);
          onClose();
        }}
        style={{ minHeight: 48, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {mixed ? <BrandMark slug={i.provider} name={i.providerName} size={16} /> : null}
        <View style={{ flex: 1, minWidth: 0, paddingVertical: 4 }}>
          <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>{name}</Text>
          {mixed ? <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 16, ...fontStyle(), color: theme.fg2 }}>{i.providerName}</Text> : null}
        </View>
        {on ? <ChatIcon name="check" size={18} strokeWidth={2.4} /> : null}
      </RoundRow>
    );
  };
  const label = (words: string) => (
    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('700'), lineHeight: 18, color: theme.fg2 }}>{words}</Text>
  );
  return (
    <View style={{ padding: 6 }}>
      {allowed.length ? <>
        <View style={{ paddingTop: 8, paddingHorizontal: 12, paddingBottom: 2 }}>{label('思考の深さ')}</View>
        <View style={{ marginHorizontal: -6, overflow: 'hidden' }}>
          <PillRow label="思考の深さ" style={{ marginHorizontal: -8 }}
            options={allowed.map((level) => ({ value: level, label: effortLabels[toHermesEffort(level)] }))}
            value={clampEffortToModel(value.reasoning, allowed, model)}
            onChange={(next) => onPickReasoning(next as ReasoningLevel)} />
        </View>
        <View style={{ height: 1, marginVertical: 6, marginHorizontal: 12, backgroundColor: theme.line }} />
      </> : null}
      {active ? <>
        <View style={{ paddingTop: 8, paddingHorizontal: 12, paddingBottom: 4 }}>{label('使用中')}</View>
        {row(active, false)}
        <View style={{ height: 1, marginVertical: 6, marginHorizontal: 12, backgroundColor: theme.line }} />
      </> : null}
      <View style={{ paddingTop: 8, paddingHorizontal: 12, paddingBottom: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {label(items.length ? headerLabel : o.loading ? 'モデルを読み込んでいます' : 'モデル')}
        {o.loading && !items.length ? <Spinner size={12} /> : null}
      </View>
      <ScrollView style={{ maxHeight: listHeight }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {items.map((i) => row(i))}
      </ScrollView>
      {o.error ? <PopRow icon="refresh-cw" label="モデルを再読み込み" onPress={() => void o.refresh()} /> : null}
      {onMore ? (
        <PopRow
          label="他のモデル"
          onPress={() => {
            onClose();
            onMore();
          }}
          trailing={<ChatIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />}
        />
      ) : null}
    </View>
  );
}
