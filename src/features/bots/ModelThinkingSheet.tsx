import React from 'react';
import { Keyboard, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { BottomSheet, BrandMark, ConfirmDialog, PressableRow, SegmentedControl, Spinner, Tap } from '../../components';
import { modelRefKey } from '../../storage/model-ref';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotIcon, type BotIconName } from './bot-icons';
import type { ModelThinkingSheet as Sheet, ThinkingState } from './model-sheet';

/** Its own dock row: only the model name gives up space, never the input, thinking level or send controls. */
export function ModelThinkingTrigger({ sheet }: { sheet: Sheet }) {
  const { theme } = useTheme();
  const { triggerLabel, thinking } = sheet;
  const disabled = !sheet.available || sheet.pending;
  const level = thinking.supported && thinking.value ? thinking.labelOf(thinking.value) : null;
  return (
    <Tap accessibilityRole="button" accessibilityState={{ expanded: sheet.open, disabled }}
      accessibilityLabel={`モデルと思考の設定、${triggerLabel.model}${level ? `、思考レベル ${level}` : ''}`}
      disabled={disabled} haptic="light" onPress={disabled ? undefined : () => { Keyboard.dismiss(); sheet.setOpen(true); }}
      style={{ alignSelf: 'flex-start', marginHorizontal: 14, minHeight: 44, justifyContent: 'center', opacity: disabled ? 0.6 : 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 10, paddingVertical: 6,
        borderRadius: 18, backgroundColor: theme.surface, boxShadow: theme.elevSoft }}>
        <BotIcon name="sliders-horizontal" size={15} color={theme.fg2} />
        <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 13, lineHeight: 20, color: theme.fg }}>
          {triggerLabel.model}
        </Text>
        {triggerLabel.thinking ? <>
          <BotIcon name="brain" size={15} color={theme.fg2} />
          <Text style={{ ...fontStyle('500'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{triggerLabel.thinking}</Text>
        </> : null}
        <BotIcon name="chevron-down" size={14} strokeWidth={2.4} color={theme.fg2} />
      </View>
    </Tap>
  );
}

function ModelLabel({ label, providerName, scope }: { label: string; providerName?: string; scope?: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4 }}>
      <View style={{ flexBasis: '50%', flexGrow: 1, gap: 2 }}>
        <Text numberOfLines={2} style={{ ...fontStyle('600'), ...TABULAR_NUMS, fontSize: scope ? 16 : 15, lineHeight: 22, color: theme.fg }}>{label}</Text>
        {providerName ? <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 13, lineHeight: 18, color: scope ? theme.fg : theme.fg2 }}>{providerName}</Text> : null}
      </View>
      {scope ? <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, backgroundColor: theme.surface }}>
        <Text style={{ ...fontStyle('600'), fontSize: 12, lineHeight: 16, color: theme.fg }}>{scope}</Text>
      </View> : null}
    </View>
  );
}

function EffortSteps({ thinking, onChange, pending }: { thinking: ThinkingState; onChange: Sheet['actions']['selectEffort']; pending: boolean }) {
  const { width, fontScale } = useWindowDimensions();
  const options = thinking.levels.map((value) => ({ value, label: thinking.labelOf(value) }));
  // Balance long ladders across tracks, allowing a full em per Japanese glyph and at least 44 dp per hit.
  const cell = Math.max(44, ...options.map((o) => 6 + o.label.length * 13 * fontScale));
  const capacity = Math.max(1, Math.floor((width - 32 - 6) / cell)); // sheet and track padding
  const rows = Math.ceil(options.length / capacity);
  const columns = Math.ceil(options.length / rows);
  return <View style={{ gap: 6 }}>
    {Array.from({ length: rows }, (_, i) => (
      <SegmentedControl key={i} label="思考レベル" track="seg" stretch compact minWidth={0} disabled={pending}
        options={options.slice(i * columns, (i + 1) * columns)} value={thinking.value ?? ''} onChange={(v) => v && onChange(v)} />
    ))}
  </View>;
}

function QuickChip({ icon, title, label, state, on, onPress, pending, reason }: {
  icon: BotIconName; title: string; label: string; state: string; on: boolean; onPress(): void; pending: boolean;
  reason?: 'draft' | 'unsupported' | 'unknown';
}) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const checking = reason === 'unknown';
  const disabled = pending || !!reason;
  const detail = reason === 'draft' ? '送信後に設定' : reason === 'unsupported' ? '非対応' : state;
  const active = on && !reason;
  return (
    <Tap accessibilityRole={checking ? 'progressbar' : 'switch'} accessibilityLabel={`${label}、${detail}`}
      accessibilityState={{ busy: checking, checked: checking ? undefined : on, disabled }}
      disabled={disabled} haptic="selection" onPress={onPress}
      style={{ flexGrow: 1, flexShrink: 1, flexBasis: 90 * fontScale, minHeight: 64, padding: 8, gap: 4,
        alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: theme.fill }}>
      {active ? <View pointerEvents="none" style={{ position: 'absolute', inset: 0, borderRadius: 16,
        backgroundColor: theme.blue_t, borderColor: theme.blue, borderWidth: 1 }} /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {checking ? <Spinner size={16} /> : <BotIcon name={icon} size={16} color={active ? theme.blue : theme.fg2} />}
        <Text style={{ ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: reason && !checking ? theme.fg2 : theme.fg }}>{title}</Text>
      </View>
      <Text style={{ ...fontStyle(active ? '500' : '400'), fontSize: 12, lineHeight: 18, color: active ? theme.fg : theme.fg2, textAlign: 'center' }}>{detail}</Text>
    </Tap>
  );
}

function QuickChips({ sheet }: { sheet: Sheet }) {
  const { theme } = useTheme();
  const { thinking, fast, approve, actions, pending } = sheet;
  if (!thinking.canToggle && !fast && !approve) return null;
  const approved = !!approve?.known && approve.yolo;
  const approval = !approve?.known ? '確認中' : approve.yolo ? '自動承認' : approve.mode === 'manual' ? '手動' : approve.mode === 'smart' ? 'スマート' : approve.mode ?? 'オフ';
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {thinking.canToggle && <QuickChip icon="brain" title="思考" label="思考" state={thinking.on ? 'オン' : 'オフ'}
        on={thinking.on} pending={pending} onPress={actions.toggleThinking} />}
      {fast && <QuickChip icon="zap" title="Fast" label="この会話の高速処理" state={fast.on ? '優先' : 'オフ'}
        on={fast.on} reason={fast.available ? undefined : fast.reason ?? 'unsupported'} pending={pending} onPress={actions.toggleFast} />}
      {approve && <QuickChip icon={approved ? 'shield-alert' : 'shield-check'} title="Approve" label="この会話のツール承認" state={approval}
        on={approved} reason={approve.available ? undefined : approve.reason ?? 'unsupported'} pending={pending} onPress={actions.toggleYolo} />}
    </View>
    {sheet.scope === 'agent' && (fast || approve) ? <Text style={{ paddingHorizontal: 4, ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>
      {[fast && 'Fast', approve && 'Approve'].filter(Boolean).join(' と ')} はこの会話だけに適用されます。
    </Text> : null}
  </View>;
}

const PIN_NOTE = '現在の既定モデルに固定します。後で Agent の既定を変更しても、この会話には反映されません。';

function SheetContents({ sheet }: { sheet: Sheet }) {
  const { theme } = useTheme();
  const { current, thinking, actions, favorites, pending } = sheet;
  const heading = { ...fontStyle('600'), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const note = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const showPicker = () => { sheet.setOpen(false); actions.openAllModels(); };
  return (
    <ScrollView style={{ flexShrink: 1, opacity: pending ? 0.8 : 1 }}
      keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingTop: 8, paddingBottom: 4, gap: 16 }}>
      <Tap accessibilityLabel={[pending && '保存中', '現在のモデル', current.label, current.providerName, sheet.scopeLabel].filter(Boolean).join('、')}
        accessibilityHint="すべてのモデルを開きます" accessibilityState={{ disabled: pending }} disabled={pending} onPress={showPicker}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 18, backgroundColor: theme.blue_t }}>
        <BrandMark slug={current.provider} name={current.providerName ?? current.label} size={24} />
        <ModelLabel label={current.label} providerName={current.providerName} scope={sheet.scopeLabel} />
        {pending ? <Spinner size={18} /> : <BotIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.fg} />}
      </Tap>
      <View style={{ gap: 10 }}>
        <Text accessibilityRole="header" style={[heading, { paddingHorizontal: 4 }]}>思考レベル</Text>
        {thinking.supported ? <EffortSteps thinking={thinking} onChange={actions.selectEffort} pending={pending} />
          : <Text style={[note, { paddingHorizontal: 4 }]}>このモデルは思考レベルの変更に対応していません。</Text>}
        <QuickChips sheet={sheet} />
      </View>
      <View>
        <View style={{ paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 8 }}>
          <Text accessibilityRole="header" style={heading}>お気に入り</Text>
          <Tap accessibilityLabel="すべてのモデル" accessibilityState={{ disabled: pending }} disabled={pending} onPress={showPicker}
            style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: theme.fg }}>すべてのモデル</Text>
            <BotIcon name="chevron-right" size={15} strokeWidth={2.4} color={theme.fg2} />
          </Tap>
        </View>
        {favorites.length ? <View accessibilityRole="radiogroup" accessibilityLabel="お気に入りのモデル">
          {favorites.map(({ ref, label, providerName, selected }) => (
            <PressableRow key={modelRefKey(ref)} accessibilityRole="radio" accessibilityLabel={`${label}、${providerName}`}
              accessibilityState={{ checked: selected, disabled: pending }} disabled={pending} haptic={selected ? undefined : 'selection'}
              onPress={() => actions.selectModel(ref)}
              style={{ minHeight: 56, paddingVertical: 8, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 16 }}>
              <View style={{ width: 22, alignItems: 'center' }}><BrandMark slug={ref.provider} name={providerName} size={22} /></View>
              <ModelLabel label={label} providerName={providerName} />
              {selected && <BotIcon name="check" size={20} strokeWidth={2.6} color={theme.blue} />}
            </PressableRow>
          ))}
        </View> : <Text style={[note, { padding: 12, textAlign: 'center' }]}>モデル一覧で ★ を付けるとここに表示されます</Text>}
        {sheet.canResetToAgentDefault && <PressableRow accessibilityLabel="Agent 既定に戻す" accessibilityState={{ disabled: pending }}
          accessibilityHint={sheet.resetPinsAgentDefault ? PIN_NOTE : undefined} disabled={pending} haptic="selection" onPress={actions.resetToAgentDefault}
          style={{ minHeight: 52, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', gap: 12, alignItems: 'center', borderRadius: 16 }}>
          <BotIcon name="history" size={22} color={theme.fg2} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ ...fontStyle('500'), fontSize: 15, lineHeight: 22, color: theme.fg }}>Agent 既定に戻す</Text>
            {sheet.resetPinsAgentDefault && <Text style={note}>{PIN_NOTE}</Text>}
          </View>
        </PressableRow>}
      </View>
    </ScrollView>
  );
}

export function ModelThinkingSheet({ sheet, toast }: { sheet: Sheet; toast?: React.ReactNode }) {
  const { confirm } = sheet;
  // Keep the copy (not active callbacks) through the dialog's exit animation, so it doesn't collapse to a blank card.
  const last = React.useRef(confirm);
  if (confirm || !sheet.open) last.current = confirm;
  const dialog = last.current;
  return (
    <BottomSheet visible={sheet.open} title="モデルと思考" onClose={() => sheet.setOpen(false)}>
      <SheetContents sheet={sheet} />
      {toast}
      {dialog && <ConfirmDialog visible={!!confirm} title={dialog.title} body={dialog.message} confirmLabel={dialog.confirmLabel}
        confirmIcon={dialog.destructive ? 'triangle-alert' : 'check'} onConfirm={() => confirm?.onConfirm()} onCancel={() => confirm?.onCancel()} />}
    </BottomSheet>
  );
}
