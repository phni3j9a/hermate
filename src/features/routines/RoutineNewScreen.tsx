// D-RoutineNew: a new routine for one Bot — name, instruction, when it runs (8 kinds, each with only the rows it
// needs; times and counts are picked from chip sheets), where the result goes and whether it reads its last output.
import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, BottomSheet, Card, HeaderCircleButton, ListRow, PressableRow, ScreenHeader, Separator, Tap, TextField,
  useHeaderPad,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  composeSchedule, defaultDraft, deliverValue, draftSummary, FREQS, hm, REPEAT_OPTIONS, repeatableFreq, repeatOptionLabel,
  timedFreq, UNIT_WORD, WEEK, WEEK_ORDER, type DeliverChoice, type ScheduleDraft, type Unit,
} from '../../hermes/routines/routine-format';
import { CronRefused, createRoutine, routineScope } from '../../hermes/routines/routines-api';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Fill } from '../chat/thread/Fill';
import { AlertLine, Code, useBotName } from './parts';

type SheetKind = 'time' | 'dom' | 'once' | 'every' | 'repeat';
const SHEET_TITLE: Record<SheetKind, string> = { time: '時刻', dom: '日付', once: '実行まで', every: '間隔', repeat: '回数の上限' };
const ONCE: [number, Unit][] = [[10, 'm'], [30, 'm'], [1, 'h'], [2, 'h'], [6, 'h'], [12, 'h'], [1, 'd'], [3, 'd']];
const EVERY: [number, Unit][] = [[15, 'm'], [30, 'm'], [1, 'h'], [2, 'h'], [3, 'h'], [6, 'h'], [12, 'h'], [1, 'd']];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
// only the cron tool's own refusal says something a person can act on; anything else is the connection
function failureText(e: unknown): string {
  if (!(e instanceof CronRefused)) return '作成できませんでした。接続を確かめてください';
  return e.message.trim() ? `作成できませんでした: ${e.message.trim()}` : '作成できませんでした';
}

export function RoutineNewScreen({ navigation, route }: RootScreenProps<'RoutineNew'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const profile = routineScope(route.params?.profile);
  const bot = useBotName()(profile);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [draft, setDraft] = useState<ScheduleDraft>(defaultDraft);
  const [repeat, setRepeat] = useState<number | null>(null);
  const [choice, setChoice] = useState<DeliverChoice>('bot-chat');
  const [continuity, setContinuity] = useState(false);
  const [sheet, setSheet] = useState<{ kind: SheetKind; open: boolean }>({ kind: 'time', open: false });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const set = (patch: Partial<ScheduleDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const open = (kind: SheetKind) => setSheet({ kind, open: true });
  const close = () => setSheet((s) => ({ ...s, open: false }));
  const f = draft.freq;
  const time = hm(draft.hour, draft.minute);
  const schedule = composeSchedule(draft);
  const canSave = !!profile && !!name.trim() && !!prompt.trim() && !!schedule && !saving;
  const lab = { paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 } as const;
  const sub = { ...fontStyle(), fontSize: 12.5, lineHeight: 18, color: theme.fg2 };

  const save = () => {
    if (!profile || !canSave) return;
    setSaving(true);
    setFailure(null);
    createRoutine(client, {
      profile, title: name, prompt, schedule,
      repeat: repeatableFreq(f) ? repeat : null,
      deliver: deliverValue(choice),
      continuity,
    }).then(
      () => navigation.goBack(),
      (e: unknown) => {
        setSaving(false);
        setFailure(failureText(e));
        scroll.current?.scrollTo({ y: 0, animated: true });
      },
    );
  };

  const rows: React.ReactElement[] = [];
  if (timedFreq(f)) {
    rows.push(
      <ListRow key="time" label="時刻" accessibilityLabel={`時刻、${time}`} onPress={() => open('time')}
        accessory={<Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2, ...TABULAR_NUMS }}>{time}</Text>} />,
    );
  }
  if (f === 'weekly') {
    rows.push(
      <View key="week" style={{ height: 56, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {WEEK_ORDER.map((d) => {
          const on = draft.weekdays.includes(d);
          // at least one day stays chosen
          const next = on ? (draft.weekdays.length > 1 ? draft.weekdays.filter((x) => x !== d) : draft.weekdays) : [...draft.weekdays, d];
          return (
            <Tap haptic="selection" key={d} accessibilityRole="checkbox" accessibilityLabel={`${WEEK[d]}曜日`} accessibilityState={{ checked: on }}
              onPress={() => set({ weekdays: next })} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
                {on ? <Fill radius={18} color={theme.inv} /> : null}
                <Text style={{ fontSize: 14, ...fontStyle('600'), color: on ? theme.invfg : theme.fg }}>{WEEK[d]}</Text>
              </View>
            </Tap>
          );
        })}
      </View>,
    );
  }
  if (f === 'monthly') rows.push(<ListRow key="dom" label="日付" value={`${draft.monthday} 日`} onPress={() => open('dom')} />);
  if (f === 'once') rows.push(<ListRow key="once" label="実行まで" value={`${draft.onceN} ${UNIT_WORD[draft.onceUnit]}後`} onPress={() => open('once')} />);
  if (f === 'interval') rows.push(<ListRow key="every" label="間隔" value={`${draft.intervalN} ${UNIT_WORD[draft.intervalUnit]}ごと`} onPress={() => open('every')} />);
  if (f === 'advanced') {
    rows.push(
      <View key="raw" style={{ minHeight: 52, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={{ ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }}>式</Text>
        <TextInput value={draft.raw} onChangeText={(raw) => set({ raw })} accessibilityLabel="スケジュールの式"
          placeholder="every 2h · 0 9 * * *" placeholderTextColor={theme.fg2} autoCapitalize="none" autoCorrect={false}
          cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ flex: 1, height: 52, padding: 0, textAlign: 'right', ...fontStyle('400', true), fontSize: 14, color: theme.fg }} />
      </View>,
    );
  }
  if (repeatableFreq(f)) rows.push(<ListRow key="repeat" label="回数の上限" value={repeatOptionLabel(repeat)} onPress={() => open('repeat')} />);

  const pickThen = (fn: () => void) => () => { fn(); close(); };
  const sheetBody = () => {
    switch (sheet.kind) {
      case 'time':
        return (
          <>
            <Text style={lab}>時</Text>
            <Choices label="時" columns={6} items={HOURS.map((h) => ({ key: h, text: String(h), a11y: `${h}時`, on: draft.hour === h, pick: () => set({ hour: h }) }))} />
            <Text style={[lab, { marginTop: 8 }]}>分</Text>
            <Choices label="分" columns={6}
              items={MINUTES.map((m) => ({ key: m, text: String(m).padStart(2, '0'), a11y: `${m}分`, on: draft.minute === m, pick: () => set({ minute: m }) }))} />
          </>
        );
      case 'dom':
        return <Choices label="日付" columns={7}
          items={MONTH_DAYS.map((n) => ({ key: n, text: String(n), a11y: `${n}日`, on: draft.monthday === n, pick: pickThen(() => set({ monthday: n })) }))} />;
      case 'once':
        return <Choices label="実行まで" columns={4}
          items={ONCE.map(([n, u]) => ({ key: n + u, text: `${n} ${UNIT_WORD[u]}後`, on: draft.onceN === n && draft.onceUnit === u, pick: pickThen(() => set({ onceN: n, onceUnit: u })) }))} />;
      case 'every':
        return <Choices label="間隔" columns={4}
          items={EVERY.map(([n, u]) => ({ key: n + u, text: `${n} ${UNIT_WORD[u]}ごと`, on: draft.intervalN === n && draft.intervalUnit === u, pick: pickThen(() => set({ intervalN: n, intervalUnit: u })) }))} />;
      case 'repeat':
        return <Choices label="回数の上限" columns={3}
          items={REPEAT_OPTIONS.map((n) => ({ key: String(n), text: repeatOptionLabel(n), on: repeat === n, pick: pickThen(() => setRepeat(n)) }))} />;
    }
  };

  const targets: [DeliverChoice, string, string][] = [
    ['bot-chat', `${bot}のチャットに届ける`, `${bot}がメッセージで知らせます`],
    ['inbox', '受信トレイに届ける', 'あとから受信トレイで確認します'],
    ['both', '両方に届ける', 'チャットと受信トレイの両方に届きます'],
  ];

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} ref={scroll} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom }}>
        {failure ? <View style={{ marginBottom: 12 }}><AlertLine>{failure}</AlertLine></View> : null}

        <TextField label="名前" value={name} onChangeText={setName} placeholder="例: 日次サマリー" />

        <View style={{ marginTop: 16, gap: 6 }}>
          <Text style={lab}>指示</Text>
          <View style={{ paddingVertical: 14, paddingHorizontal: 16, borderRadius: 16, backgroundColor: theme.surface, boxShadow: theme.elev }}>
            <TextInput multiline value={prompt} onChangeText={setPrompt} accessibilityLabel="指示"
              placeholder={`実行のたびに、${bot}にやってほしいことは？`} placeholderTextColor={theme.fg2}
              cursorColor={theme.fg} selectionColor={theme.badge}
              style={{ minHeight: 72, maxHeight: 192, padding: 0, ...fontStyle(), fontSize: 15, lineHeight: 24, color: theme.fg, textAlignVertical: 'top' }} />
          </View>
        </View>

        <View style={{ marginTop: 20, gap: 8 }}>
          <Text accessibilityRole="header" style={lab}>実行するタイミング</Text>
          <Choices label="実行するタイミング" columns={4} raised
            items={FREQS.map((x) => ({ key: x.value, text: x.label, on: f === x.value, pick: () => set({ freq: x.value }) }))} />
          <Card>{rows.flatMap((r, i) => (i ? [<Separator key={`s${i}`} />, r] : [r]))}</Card>
          <View style={{ paddingHorizontal: 4, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4 }}>
            <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{draftSummary(draft, repeat)}</Text>
            <Code>{schedule || '—'}</Code>
          </View>
        </View>

        <View style={{ marginTop: 20, gap: 8 }}>
          <Text accessibilityRole="header" style={lab}>結果の送信先</Text>
          <Card>
            <View accessibilityRole="radiogroup" accessibilityLabel="結果の送信先">
              {targets.map(([value, title, note], i) => {
                const on = choice === value;
                return (
                  <React.Fragment key={value}>
                    {i ? <Separator left={50} /> : null}
                    <PressableRow haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`${title}、${note}`}
                      onPress={() => setChoice(value)}
                      style={{ minHeight: 64, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2, alignItems: 'center', justifyContent: 'center' }}>
                        {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.inv }} /> : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>{title}</Text>
                        <Text style={sub}>{note}</Text>
                      </View>
                    </PressableRow>
                  </React.Fragment>
                );
              })}
            </View>
          </Card>
        </View>

        <Card style={{ marginTop: 16 }}>
          <View style={{ minHeight: 64, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>前回の続きから実行</Text>
              <Text style={sub}>毎回、前回の出力を参照します</Text>
            </View>
            <AppSwitch label="前回の続きから実行" value={continuity} onValueChange={setContinuity} />
          </View>
        </Card>
      </ScrollView>

      <ScreenHeader
        title="新しいルーティン"
        left={<HeaderCircleButton icon="x" label="作成をやめる" onPress={() => navigation.goBack()} />}
        right={
          <Tap haptic="light" accessibilityLabel="作成" accessibilityState={{ disabled: !canSave, busy: saving }} disabled={!canSave} onPress={save}
            style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, justifyContent: 'center', backgroundColor: theme.fill, boxShadow: canSave ? theme.elev : undefined }}>
            {canSave ? <Fill radius={22} color={theme.inv} /> : null}
            <Text style={{ fontSize: 15, ...fontStyle('600'), color: canSave ? theme.invfg : theme.fg2 }}>作成</Text>
          </Tap>
        }
      />

      <BottomSheet visible={sheet.open} onClose={close} title={SHEET_TITLE[sheet.kind]}>
        <View style={{ marginTop: 8, paddingHorizontal: 4, gap: 8 }}>{sheetBody()}</View>
      </BottomSheet>
    </KeyboardAvoidingView>
  );
}

/** A grid of chips, one chosen: inv when chosen; `raised` on the page (surface + elev), else on a sheet (fill2). */
function Choices({ label, columns, items, raised }: {
  label: string;
  columns: number;
  raised?: boolean;
  items: { key: string | number; text: string; a11y?: string; on: boolean; pick: () => void }[];
}) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -4 }}>
      {items.map((it) => (
        <View key={it.key} style={{ width: `${100 / columns}%`, padding: 4 }}>
          <Tap haptic="selection" accessibilityRole="radio" accessibilityLabel={it.a11y ?? it.text} accessibilityState={{ checked: it.on }} onPress={it.pick}
            style={{
              height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
              backgroundColor: raised ? theme.surface : theme.fill2,
              boxShadow: raised && !it.on ? theme.elev : undefined,
            }}>
            {it.on ? <Fill radius={14} color={theme.inv} /> : null}
            <Text numberOfLines={1} style={{ fontSize: 14, ...fontStyle('600'), color: it.on ? theme.invfg : theme.fg, ...TABULAR_NUMS }}>{it.text}</Text>
          </Tap>
        </View>
      ))}
    </View>
  );
}
