// D-RoutineNew: a routine for one Bot — name, instruction, who owns it (faces from the profile list), when it runs
// (8 kinds, each with only the rows it needs; times and counts are picked from chip sheets), where the result goes,
// and a collapsible 詳細設定 (previous result, failure delivery, missed runs, grace, zone, model, provider, run limit).
// With `jobId` it edits that job instead (HTTP only): the same form filled from the server, delivery as a check list
// that keeps targets it does not know, and only changed fields saved after checking the job is unchanged.
// With `duplicateId` it copies that job as a NEW routine, filled from the source and named "〜のコピー"; only saving
// creates the copy, through the paused-create route so it is never armed by accident.
import React, { useCallback, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { randomUUID } from 'expo-crypto';
import {
  AppSwitch, BottomSheet, Card, EmptyState, HeaderCircleButton, ListRow, PressableRow, PrimaryButton, ScreenHeader, Separator,
  Tap, TextField, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import {
  composeSchedule, defaultDraft, draftFromSchedule, draftSummary, FREQS, hm, HOURLY_MINUTES, REPEAT_OPTIONS,
  repeatableFreq, repeatOptionLabel, timedFreq, UNIT_WORD, WEEK, WEEK_ORDER, type Freq, type ScheduleDraft, type Unit,
} from '../../hermes/routines/routine-format';
import {
  CopyUnsupported, CronRefused, CreateUnsupported, createRoutine, createRoutineAdvanced, duplicateRoutine,
  editedKind, HttpRequired, isCronSchedule, keepInternalDelivery, needsHttpCreate, PausedCreateUnsupported,
  repeatableSchedule, RoutineBusy, RoutineChanged, RoutineCreatePartial, RoutineGone, RoutinePartlySaved,
  RoutinePausedConflict, routineScope, updateRoutine, type NewRoutine, type NewRoutineAdvanced, type Routine,
} from '../../hermes/routines/routines-api';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { Fill } from '../chat/thread/Fill';
import { CheckRow, deliverParts, InputRow, partLabel } from './edit-parts';
import { Icon } from './icons';
import { AlertLine, Code, Loading, nextText, useBotName, WideButton } from './parts';
import { useRoutineEdit } from './use-routine-edit';

type RoutineNewParams = { profile?: string; jobId?: string; duplicateId?: string };
type SheetKind = 'time' | 'hminute' | 'dom' | 'once' | 'every' | 'repeat' | 'failure' | 'catchup';
const SHEET_TITLE: Record<SheetKind, string> = {
  time: '時刻', hminute: '分', dom: '日付', once: '実行まで', every: '間隔', repeat: '回数の上限', failure: '失敗時の送信先', catchup: '取りこぼした実行',
};
const CATCH_UP: [boolean | null, string][] = [[null, '既定'], [true, '1 回だけ実行'], [false, '実行しない']];
const catchUpLabel = (v: boolean | null) => CATCH_UP.find(([x]) => x === v)?.[1] ?? '既定';
/** 詳細設定: kept as typed until saved (edit) or sent with the create (new / duplicate). */
interface Extra {
  deliver: string;
  failureDeliver: string | null;
  timezone: string;
  catchUp: boolean | null;
  grace: string;
  model: string;
  provider: string;
  contextFrom: string[];
}
const NO_EXTRA: Extra = {
  deliver: '', failureDeliver: null, timezone: '', catchUp: null, grace: '', model: '', provider: '', contextFrom: [],
};
const graceOf = (s: string) => (s.trim() ? Number(s.trim()) : null);
const graceOk = (s: string) => !s.trim() || (/^\d+$/.test(s.trim()) && Number(s.trim()) <= 1440);
const ONCE: [number, Unit][] = [[10, 'm'], [30, 'm'], [1, 'h'], [2, 'h'], [6, 'h'], [12, 'h'], [1, 'd'], [3, 'd']];
const EVERY: [number, Unit][] = [[15, 'm'], [30, 'm'], [1, 'h'], [2, 'h'], [3, 'h'], [6, 'h'], [12, 'h'], [1, 'd']];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const PICKABLE_HOUR_MINUTES: readonly number[] = HOURLY_MINUTES;

function saveFailureText(e: unknown): string {
  if (e instanceof RoutineChanged) return 'ほかの場所で変更されています。再読込してから編集し直してください';
  if (e instanceof RoutineGone) return 'このルーティンは見つかりません。削除されたか、完了しています';
  if (e instanceof RoutinePartlySaved) return '回数の上限のほかは保存しました。回数の上限は保存できませんでした。再読込して確かめてください';
  if (e instanceof CronRefused) return '保存できませんでした。スケジュール・タイムゾーン・猶予などの入力を確かめてください';
  if (e instanceof RoutineBusy) return '保存できませんでした。このプロファイルはほかの場所で動いています';
  if (e instanceof HttpRequired) return 'この接続では編集できません';
  return '保存できませんでした。接続を確かめてください';
}

function partialCreateText(e: RoutineCreatePartial, copying: boolean): string {
  const verb = copying ? '複製' : '作成';
  switch (e.stage) {
    case 'failure_deliver':
      return `ルーティンは${verb}しましたが、失敗時の送信先を保存できませんでした。ルーティン一覧で確認してください`;
    case 'enabled_toolsets':
      return `ルーティンは${verb}しましたが、ツールの制限を引き継げたか確認できませんでした。ルーティン一覧で確認してください`;
    case 'resume':
      return 'ルーティンは作成しましたが、有効になったか確認できませんでした。ルーティン一覧で確認してください';
    case 'pause':
      return 'ルーティンは複製しましたが、停止状態にできませんでした。ルーティン一覧で確認してください';
    case 'unconfirmed':
      return 'ルーティンは保存しましたが、停止状態を確認できませんでした。ルーティン一覧で確認してください';
    case 'unknown':
      return 'ルーティンを保存したか確認できませんでした。ルーティン一覧で確認してください';
    default:
      return 'ルーティンは保存しましたが、スケジューラーの登録に失敗しました。ルーティン一覧で確認してください';
  }
}

export function RoutineNewScreen({ navigation, route }: RootScreenProps<'RoutineNew'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const snap = useAuthState();
  const profiles = useProfiles();
  const params = (route.params ?? {}) as RoutineNewParams;
  const jobId = params.jobId;
  const duplicateId = !jobId && params.duplicateId ? params.duplicateId : undefined;
  const editing = !!jobId;
  const copying = !!duplicateId;
  const testMode = TEST_PROFILE_ONLY && !snap.demo;
  const demo = snap.demo;
  const devAttach = snap.devAttach;
  const routeProfile = routineScope(params.profile);
  const nameOf = useBotName();
  const [pickedProfile, setPickedProfile] = useState<string | undefined>(routeProfile);
  const visibleProfiles = testMode ? profiles.filter((p) => p.name === TEST_PROFILE) : profiles;
  const profile = editing || copying ? routeProfile : routineScope(pickedProfile ?? visibleProfiles[0]?.name);
  const bot = nameOf(profile);
  const rowOf = (name?: string | null) => profiles.find((p) => p.name === name) ?? { name: name ?? '', path: '' };

  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [draft, setDraft] = useState<ScheduleDraft>(defaultDraft);
  const [repeat, setRepeat] = useState<number | null>(null);
  const [continuity, setContinuity] = useState(false);
  const [extra, setExtra] = useState<Extra>({ ...NO_EXTRA, deliver: 'bot-chat' });
  const [advOpen, setAdvOpen] = useState(false);
  const [sheet, setSheet] = useState<{ kind: SheetKind; open: boolean }>({ kind: 'time', open: false });
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [partial, setPartial] = useState<string | null>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const pausedDraftId = useRef<string | null>(null);
  const fill = useCallback((job: Routine) => {
    setName(copying ? `${job.title}のコピー` : job.title);
    setPrompt(job.prompt);
    setDraft(draftFromSchedule(job.schedule));
    setRepeat(job.repeat?.times ?? null);
    setContinuity(job.continuity);
    setExtra({
      deliver: job.deliver ?? '', failureDeliver: job.failureDeliver, timezone: job.timezone ?? '', catchUp: job.catchUp,
      grace: job.graceMinutes === null ? '' : String(job.graceMinutes), model: job.model ?? '', provider: job.provider ?? '',
      contextFrom: copying ? job.contextFrom.filter((ref) => ref !== job.id && ref.toLowerCase() !== 'self') : [],
    });
    setFailure(null);
    setPartial(null);
  }, [copying]);
  const { base, source, load, stale, setStale, targets, reload } = useRoutineEdit({
    jobId: editing ? jobId : undefined,
    duplicateId: copying ? duplicateId : undefined,
    profile,
    fill,
  });
  const more = (patch: Partial<Extra>) => setExtra((x) => ({ ...x, ...patch }));

  const set = (patch: Partial<ScheduleDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const pickFreq = (freq: Freq) => {
    setDraft((d) => {
      if (freq !== 'hourly') return { ...d, freq };
      if (d.freq === 'hourly') return { ...d, freq };
      const current = d.hourlyMinute ?? d.minute;
      const minute = PICKABLE_HOUR_MINUTES.includes(current) ? current : 0;
      return { ...d, freq, hourlyMinute: minute };
    });
    // leaving a one-off's own limit of 1 for a recurring schedule: no limit (Hermes re-derives it the same way)
    const original = base ?? source;
    if (original?.kind === 'once' && !repeatableFreq(f) && repeat === 1 && repeatableFreq(freq)) setRepeat(null);
  };
  const open = (kind: SheetKind) => setSheet({ kind, open: true });
  const close = () => setSheet((s) => ({ ...s, open: false }));
  const f = draft.freq;
  const time = hm(draft.hour, draft.minute);
  const schedule = composeSchedule(draft);
  // Hermes takes a grace only for a cron schedule (a wall clock that can be missed)
  const graceShown = editing && base ? editedKind(base, schedule) === 'cron'
    : copying && source ? editedKind(source, schedule) === 'cron'
    : isCronSchedule(schedule);
  // advanced cron expressions take a run limit too (a one-off or non-cron advanced string does not)
  const canRepeat = repeatableSchedule(f, schedule);
  const copyBlock = copying && source
    ? source.copyBlocked ?? (demo && source.enabledToolsets != null ? 'ツールの制限' : null)
    : null;
  // an existing job may run a script or skill with no instruction: an edit keeps that empty instruction
  const promptOk = !!prompt.trim() || (editing && !!base && !base.prompt);
  const canSave = snap.state === 'connected' && !testMode && !partial && !copyBlock && !!profile && !!name.trim() && promptOk && !!schedule && !saving
    && (!graceShown || graceOk(extra.grace))
    && (!editing || (!!base && load === 'ready' && stale !== 'gone'))
    && (!copying || load === 'ready');
  const lab = { paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 } as const;
  const sub = { ...fontStyle(), fontSize: 12.5, lineHeight: 18, color: theme.fg2 };
  const note = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const httpAdvanced = !demo && !devAttach;

  const failed = (text: string, block = false) => {
    setSaving(false);
    setFailure(block ? null : text);
    setPartial(block ? text : null);
    scroll.current?.scrollTo({ y: 0, animated: true });
  };
  const draftIdForPaused = () => {
    if (!pausedDraftId.current) pausedDraftId.current = randomUUID();
    return pausedDraftId.current;
  };
  const chooseProfile = (next: string) => {
    if (next === profile) return;
    setPickedProfile(next);
    // a platform target selected for the old Bot does not carry over: make the person pick again
    setExtra((x) => ({
      ...x,
      deliver: keepInternalDelivery(x.deliver) ?? '',
      failureDeliver: keepInternalDelivery(x.failureDeliver),
    }));
    pausedDraftId.current = null;
  };
  const createFailed = (e: unknown) => {
    if (e instanceof RoutineCreatePartial) return failed(partialCreateText(e, copying), true);
    if (e instanceof CopyUnsupported) {
      return failed(`このルーティンは複製できません（${e.reason}は複製で引き継げません）。新規作成から作り直してください`);
    }
    if (e instanceof RoutinePausedConflict) {
      return failed('ルーティンは保存されたか、このプロファイルがほかの場所で動いています。ルーティン一覧で確認してください', true);
    }
    if (e instanceof PausedCreateUnsupported) {
      const what = copying ? '停止した状態での複製' : '失敗時の送信先を安全に保存するための停止作成';
      return failed(`このサーバーでは、${what}に対応していません。ルーティンは作成していません。サーバーを更新してからお試しください`);
    }
    if (e instanceof CreateUnsupported) {
      return failed('このサーバーでは詳細設定を保存できません。詳細設定を空にして、もう一度お試しください');
    }
    if (e instanceof HttpRequired) return failed(copying ? 'この接続では複製できません' : 'この接続では詳細設定を保存できません');
    if (e instanceof CronRefused) {
      const msg = e.message.trim();
      const baseText = copying ? '複製できませんでした' : '作成できませんでした';
      return failed(msg ? `${baseText}: ${msg}` : baseText);
    }
    if (e instanceof RoutineBusy) return failed('保存できませんでした。このプロファイルはほかの場所で動いています');
    failed(copying ? '複製できませんでした。接続を確かめてください' : '作成できませんでした。接続を確かめてください');
  };
  const save = () => {
    if (!profile || !canSave) return;
    setSaving(true);
    setFailure(null);
    setPartial(null);
    if (editing) {
      if (!base) return;
      updateRoutine(client, base, {
        title: name, prompt, schedule,
        // the 回数の上限 row is hidden for a one-off and a non-cron 詳細 expression: Hermes keeps that limit
        repeat: canRepeat ? repeat : undefined,
        deliver: extra.deliver, failureDeliver: extra.failureDeliver, continuity, timezone: extra.timezone,
        catchUp: extra.catchUp, graceMinutes: graceOf(extra.grace), model: extra.model, provider: extra.provider,
      }).then(
        () => navigation.goBack(),
        (e: unknown) => {
          if (e instanceof RoutineChanged) setStale('changed');
          if (e instanceof RoutinePartlySaved) setStale('partial');
          if (e instanceof RoutineGone) setStale('gone');
          failed(saveFailureText(e));
        },
      );
      return;
    }
    const deliver = extra.deliver.trim() || 'local';
    const repeatValue = canRepeat || (copying && f === 'advanced' && source?.schedule === schedule) ? repeat : null;
    const baseNew: NewRoutine = { profile, title: name, prompt, schedule, repeat: repeatValue, deliver, continuity };
    const full: NewRoutineAdvanced = {
      ...baseNew,
      failureDeliver: extra.failureDeliver,
      timezone: extra.timezone.trim(),
      catchUp: extra.catchUp,
      graceMinutes: graceShown && extra.grace.trim() ? Number(extra.grace.trim()) : null,
      model: extra.model.trim(),
      provider: extra.provider.trim(),
      contextFrom: extra.contextFrom,
    };
    const done = () => navigation.goBack();
    if (copying) {
      duplicateRoutine(client, full, draftIdForPaused(), source ?? undefined).then(done, createFailed);
      return;
    }
    if (demo || devAttach || !needsHttpCreate(full)) {
      createRoutine(client, baseNew).then(done, createFailed);
      return;
    }
    createRoutineAdvanced(client, full, draftIdForPaused()).then(done, createFailed);
  };

  const rows: React.ReactElement[] = [];
  if (f === 'hourly') {
    rows.push(
      <ListRow key="hminute" label="分" onPress={() => open('hminute')}
        value={draft.hourlyMinute === null ? '1時間ごと' : `${draft.hourlyMinute} 分`} />,
    );
  }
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
    rows.push(<InputRow key="raw" label="式" value={draft.raw} onChangeText={(raw) => set({ raw })} placeholder="every 2h · 0 9 * * *" mono a11y="スケジュールの式" />);
  }

  const pickThen = (fn: () => void) => () => { fn(); close(); };

  // delivery as a check list (Bot chat, inbox, the profile's platforms, and any target the job / copy already has)
  const platforms = (targets ?? []).filter((t) => !t.id.startsWith('bot-chat'));
  const known = ['bot-chat', 'inbox', ...platforms.map((t) => t.id)];
  const delivered = [extra.deliver, base?.deliver, source?.deliver].flatMap((v) => deliverParts(v));
  const extras = [...new Set(delivered)].filter((p) => !known.includes(p));
  const picked = deliverParts(extra.deliver);
  const external = picked.some((p) => p !== 'inbox' && !p.startsWith('bot-chat'));
  const label = (p: string) => partLabel(p, bot, nameOf, targets ?? []);
  function deliverText(v: string | null) {
    return deliverParts(v).map(label).join('・') || '実行履歴のみ';
  }
  const togglePart = (p: string) => {
    const next = picked.includes(p) ? picked.filter((q) => q !== p) : [...picked, p];
    more({ deliver: next.join(',') });
  };
  const checks: { part: string; title: string; note: string; disabled?: boolean }[] = [
    { part: 'bot-chat', title: `${bot}のチャット`, note: `${bot}がメッセージで知らせます` },
    { part: 'inbox', title: '受信トレイ', note: 'あとから受信トレイで確認します' },
    // listed is not the same as deliverable: a platform without a home channel cannot be picked
    ...platforms.map((t) => ({
      part: t.id, title: t.name, note: t.ready ? 'ホームチャンネルに結果を送ります' : 'ホームチャンネルが未設定です',
      disabled: !t.ready && !picked.includes(t.id),
    })),
    ...extras.map((p) => ({ part: p, title: label(p), note: 'いま設定されている送信先です' })),
  ];
  const ready = platforms.filter((t) => t.ready).map((t) => t.id);
  // `local`: report a failure nowhere but the run history
  const failureOptions: (string | null)[] = [null, 'bot-chat', 'inbox', ...ready, 'local'];
  for (const v of [extra.failureDeliver, base?.failureDeliver, source?.failureDeliver]) {
    if (v && !failureOptions.includes(v)) failureOptions.push(v);
  }
  const advancedRows: React.ReactElement[] = [
    ...(demo ? [] : [
      <View key="cont" style={{ minHeight: 64, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>前回の結果を参照する</Text>
          <Text style={sub}>毎回、前回の出力を参照します</Text>
        </View>
        <AppSwitch label="前回の結果を参照する" value={continuity} onValueChange={setContinuity} disabled={saving} />
      </View>,
    ]),
    ...(httpAdvanced ? [
      <ListRow key="failure" label="失敗時の送信先" value={extra.failureDeliver ? deliverText(extra.failureDeliver) : '成功時と同じ'} onPress={() => open('failure')} />,
      <ListRow key="catchup" label="取りこぼした実行" value={catchUpLabel(extra.catchUp)} onPress={() => open('catchup')} />,
      ...(graceShown
        ? [<InputRow key="grace" label="猶予（分）" value={extra.grace} onChangeText={(grace) => more({ grace })} placeholder="自動" keyboardType="number-pad" />]
        : []),
      <InputRow key="tz" label="タイムゾーン" value={extra.timezone} onChangeText={(timezone) => more({ timezone })} placeholder="プロファイルの設定" />,
      <InputRow key="model" label="モデル" value={extra.model} onChangeText={(model) => more({ model })} placeholder="プロファイルの設定" />,
      <InputRow key="provider" label="プロバイダー" value={extra.provider} onChangeText={(provider) => more({ provider })} placeholder="プロファイルの設定" />,
    ] : []),
    ...(canRepeat
      ? [<ListRow key="repeat" label="回数の上限" value={repeatOptionLabel(repeat)} onPress={() => open('repeat')} />]
      : []),
  ];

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
      case 'hminute':
        return <Choices label="分" columns={4}
          items={HOURLY_MINUTES.map((m) => ({
            key: m, text: `${m} 分`, a11y: `${m}分`, on: draft.hourlyMinute === m,
            pick: pickThen(() => set({ hourlyMinute: m })),
          }))} />;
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
        // an edited job's own limit stays pickable when it is none of the presets
        return <Choices label="回数の上限" columns={3}
          items={[...REPEAT_OPTIONS, ...(repeat && !REPEAT_OPTIONS.includes(repeat) ? [repeat] : [])]
            .map((n) => ({ key: String(n), text: repeatOptionLabel(n), on: repeat === n, pick: pickThen(() => setRepeat(n)) }))} />;
      case 'failure':
        return <Choices label="失敗時の送信先" columns={2}
          items={failureOptions.map((v) => ({ key: v ?? '', text: v ? deliverText(v) : '成功時と同じ', on: extra.failureDeliver === v, pick: pickThen(() => more({ failureDeliver: v })) }))} />;
      case 'catchup':
        return <Choices label="取りこぼした実行" columns={3}
          items={CATCH_UP.map(([v, text]) => ({ key: String(v), text, on: extra.catchUp === v, pick: pickThen(() => more({ catchUp: v })) }))} />;
    }
  };

  const modeTitle = editing ? 'ルーティンを編集' : copying ? 'ルーティンを複製' : 'ルーティンを作成';
  const actionLabel = editing ? '保存' : copying ? '複製' : '作成';
  const fixedProfile = editing || copying;
  const showForm = !(editing || copying) || load === 'ready';

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} ref={scroll} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: top, paddingBottom: 28 + insets.bottom }}>
        {!showForm ? (
          load === 'loading' ? <Loading /> : (
            <EmptyState icon="cloud-off" style={{ paddingHorizontal: 24, paddingBottom: 40 }}
              title={load === 'nohttp' ? (editing ? 'この接続では編集できません' : 'この接続では複製できません')
                : load === 'gone' ? 'ルーティンが見つかりません' : '読み込めませんでした'}
              body={load === 'nohttp' ? (editing ? 'サインインして接続すると編集できます。' : 'サインインして接続すると複製できます。新規作成はこの接続でもできます。')
                : load === 'gone' ? '削除されたか、完了しています。' : undefined}>
              {load === 'error' ? (
                <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void reload()} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
              ) : null}
            </EmptyState>
          )
        ) : <>
        {failure ? <View style={{ marginBottom: 12 }}><AlertLine>{failure}</AlertLine></View> : null}
        {copyBlock ? (
          <View style={{ marginBottom: 12 }}>
            <AlertLine>{`このルーティンは複製できません（${copyBlock}は複製で引き継げません）。新規作成から作り直してください`}</AlertLine>
          </View>
        ) : null}
        {partial ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            <AlertLine>{partial}</AlertLine>
            <WideButton label="ルーティン一覧に戻る" icon="chevron-left" onPress={() => navigation.goBack()} />
          </View>
        ) : null}
        {snap.state !== 'connected' ? <AlertLine>接続が戻るまで保存できません</AlertLine> : null}
        {testMode ? <View style={{ marginBottom: 12 }}><AlertLine>テストモードでは書き込めません</AlertLine></View> : null}
        {copying && !copyBlock ? (
          <Text style={[note, { marginBottom: 12 }]}>コピーは停止した状態で保存します。確認してから有効にしてください。</Text>
        ) : null}
        {copying && demo ? (
          <View style={{ marginBottom: 12 }}>
            <Text style={[note, { paddingHorizontal: 4 }]}>デモでは基本設定と回数の上限だけを複製します。詳細設定の一部は保存されません。</Text>
          </View>
        ) : null}
        {stale ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {stale === 'partial' ? null : (
              <AlertLine>{stale === 'gone' ? 'このルーティンは見つかりません。削除されたか、完了しています' : 'ほかの場所で変更されました。再読込すると、編集中の内容は破棄されます'}</AlertLine>
            )}
            {stale === 'gone' ? null : <WideButton label="再読込" icon="refresh-cw" onPress={() => void reload()} />}
          </View>
        ) : null}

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

        <View style={{ marginTop: 16, gap: 8 }}>
          <Text accessibilityRole="header" style={lab}>担当</Text>
          <Card>
            {fixedProfile ? (
              <View style={{ minHeight: 56, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <BotAvatar row={rowOf(profile)} size={38} box={36} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{nameOf(profile)}</Text>
                  <Text style={sub}>{copying ? '複製元と同じ担当です' : '担当は編集で変えられません'}</Text>
                </View>
              </View>
            ) : (
              <View accessibilityRole="radiogroup" accessibilityLabel="担当" style={{ padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {visibleProfiles.map((p) => {
                  const on = p.name === profile;
                  return (
                    <Tap key={p.name} haptic="selection" accessibilityRole="radio" accessibilityLabel={`${nameOf(p.name)}、担当`}
                      accessibilityState={{ checked: on, disabled: saving || testMode }} disabled={saving || testMode}
                      onPress={() => chooseProfile(p.name)}
                      style={{ height: 48, paddingLeft: 6, paddingRight: 14, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: on ? theme.inv : theme.fill2 }}>
                      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center' }}>
                        <BotAvatar row={p} size={30} box={30} />
                      </View>
                      <Text numberOfLines={1} style={{ fontSize: 14, ...fontStyle('600'), color: on ? theme.invfg : theme.fg }}>{nameOf(p.name)}</Text>
                    </Tap>
                  );
                })}
                {!visibleProfiles.length ? <Text style={[note, { padding: 4 }]}>担当のエージェントが見つかりません</Text> : null}
              </View>
            )}
          </Card>
        </View>

        <View style={{ marginTop: 20, gap: 8 }}>
          <Text accessibilityRole="header" style={lab}>実行するタイミング</Text>
          <Choices label="実行するタイミング" columns={4} raised
            items={FREQS.map((x) => ({ key: x.value, text: x.label, on: f === x.value, pick: () => pickFreq(x.value) }))} />
          <Card>{rows.flatMap((r, i) => (i ? [<Separator key={`s${i}`} />, r] : [r]))}</Card>
          <View style={{ paddingHorizontal: 4, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4 }}>
            <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{draftSummary(draft, repeat)}</Text>
            <Code>{schedule || '—'}</Code>
          </View>
          {base ? (
            <Text style={[note, { paddingHorizontal: 4 }]}>
              {`${nextText(base) || '次回の予定はありません'}（この端末の時刻）。保存すると、スケジュールとタイムゾーンから計算し直します。`}
            </Text>
          ) : null}
        </View>

        <View style={{ marginTop: 20, gap: 8 }}>
          <Text accessibilityRole="header" style={lab}>結果の送信先</Text>
          <Card>
            {checks.map((c, i) => (
              <React.Fragment key={c.part}>
                {i ? <Separator left={50} /> : null}
                <CheckRow title={c.title} note={c.note} on={picked.includes(c.part)} disabled={c.disabled} onPress={() => togglePart(c.part)} />
              </React.Fragment>
            ))}
          </Card>
          {external || !picked.length ? (
            <Text style={[note, { paddingHorizontal: 4 }]}>
              {external ? '外部のサービスには、結果をそのまま送ります。送信先の設定を確かめてから選んでください。' : '選ばないときは、実行履歴にだけ残ります。'}
            </Text>
          ) : null}
        </View>

        <PressableRow accessibilityRole="button" accessibilityLabel="詳細設定" accessibilityState={{ expanded: advOpen }}
          onPress={() => setAdvOpen((v) => !v)}
          style={{ marginTop: 20, minHeight: 48, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: theme.line }}>
          <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>詳細設定</Text>
          <Icon name={advOpen ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.4} color={theme.fg2} />
        </PressableRow>
        {advOpen ? (
          <View style={{ marginTop: 8, gap: 8 }}>
            {advancedRows.length ? (
              <Card>
                {advancedRows.flatMap((r, i) => (i ? [<Separator key={`s${i}`} />, r] : [r]))}
              </Card>
            ) : null}
            {demo ? (
              <Text style={[note, { paddingHorizontal: 4 }]}>デモでは、回数の上限だけを設定できます。前回の結果の参照・失敗時の送信先・取りこぼし・猶予・タイムゾーン・モデル・プロバイダーは保存されません。</Text>
            ) : devAttach ? (
              <Text style={[note, { paddingHorizontal: 4 }]}>この接続では、前回の結果の参照と回数の上限だけを設定できます。失敗時の送信先・取りこぼし・猶予・タイムゾーン・モデル・プロバイダーは HTTP 接続で使えます。</Text>
            ) : (
              <Text style={[note, { paddingHorizontal: 4 }]}>
                {'実行する時刻は、このタイムゾーン（空欄ならプロファイルの設定）で読みます。猶予は、止まっていて逃した実行をどれだけ遅れても行うかです。空欄は Hermes の既定に従います。'}
              </Text>
            )}
          </View>
        ) : null}
        {httpAdvanced && graceShown && !graceOk(extra.grace) ? (
          <View style={{ marginTop: 8 }}><AlertLine>猶予は 0〜1440 分の整数で入力してください</AlertLine></View>
        ) : null}
        </>}
      </ScrollView>

      <ScreenHeader
        title={modeTitle}
        left={<HeaderCircleButton icon="x" label={editing ? '編集をやめる' : copying ? '複製をやめる' : '作成をやめる'} onPress={() => navigation.goBack()} />}
        right={
          <Tap haptic="light" accessibilityLabel={actionLabel} accessibilityState={{ disabled: !canSave, busy: saving }} disabled={!canSave} onPress={save}
            style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, justifyContent: 'center', backgroundColor: theme.fill, boxShadow: canSave ? theme.elev : undefined }}>
            {canSave ? <Fill radius={22} color={theme.inv} /> : null}
            <Text style={{ fontSize: 15, ...fontStyle('600'), color: canSave ? theme.invfg : theme.fg2 }}>{actionLabel}</Text>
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
