// D-RoutineNew: one routine for one Bot, laid out as the mock's single paper page (design/mock/js/daily.js:43-57):
// a large heading with ×, the assignee's face, name / instruction, the assignee faces (fixed when editing or copying),
// the inline clock and schedule pills, the natural-language summary, delivery switches, and a collapsible 詳細設定.
// With `jobId` it edits that job instead (HTTP only): the same form filled from the server, delivery as switches
// that keep targets it does not know, and only changed fields saved after checking the job is unchanged.
// With `duplicateId` it copies that job as a NEW routine, filled from the source and named "〜のコピー"; only saving
// creates the copy, through the paused-create route so it is never armed by accident.
import React, { useCallback, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { CrewPicker, EmptyState, MockPage, PillRow, PrimaryButton, SwitchRow } from '../../components';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import {
  composeSchedule, defaultDraft, draftFromSchedule, draftSummary, FREQS, HOURLY_MINUTES, INTERVAL_PRESETS,
  MONTHDAY_PRESETS, ONCE_PRESETS, onceTimes, REPEAT_OPTIONS, repeatableFreq, repeatOptionLabel, stepHour, stepMinute, timedFreq,
  UNIT_WORD, type Freq, type ScheduleDraft, type Unit,
} from '../../hermes/routines/routine-format';
import {
  CopyUnsupported, CronRefused, CreateUnsupported, createRoutine, createRoutineAdvanced, duplicateRoutine,
  editedKind, HttpRequired, isCronSchedule, keepInternalDelivery, needsHttpCreate, PausedCreateUnsupported,
  repeatableSchedule, RoutineBusy, RoutineChanged, RoutineCreatePartial, RoutineGone, RoutinePartlySaved,
  RoutinePausedConflict, routineScope, updateRoutine, type NewRoutine, type NewRoutineAdvanced, type Routine,
} from '../../hermes/routines/routines-api';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { shortModelName } from '../chat/logic/api';
import { buildPopoverModels } from '../chat/logic/model-list';
import { FormLabel, deliverParts, EditField, InlineClock, NumberField, NumberUnitField, partLabel, SchedulePills, SmallField, WeekdayRow, FormNote } from './edit-parts';
import { AlertLine, DetailFold, Loading, nextText, useBotName, WideButton } from './parts';
import { useRoutineEdit } from './use-routine-edit';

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
const CATCH_UP: readonly { value: string; label: string; v: boolean | null }[] = [
  { value: 'default', label: '既定', v: null },
  { value: 'run', label: '1回だけ実行', v: true },
  { value: 'skip', label: '実行しない', v: false },
];
const TZ_PRESETS: readonly { value: string; label: string }[] = [
  { value: '', label: 'サーバーと同じ' },
  { value: 'Asia/Tokyo', label: '東京' },
  { value: 'Europe/London', label: 'ロンドン' },
  { value: 'UTC', label: 'UTC' },
];
const PICKABLE_HOUR_MINUTES: readonly number[] = HOURLY_MINUTES;
const graceOf = (s: string) => (s.trim() ? Number(s.trim()) : null);
const graceOk = (s: string) => !s.trim() || (/^\d+$/.test(s.trim()) && Number(s.trim()) <= 1440);
const parseUnitOption = (v: string): { n: number; unit: Unit } | null => {
  const m = /^(\d+)([mhd])$/.exec(v);
  return m ? { n: Math.max(1, Number(m[1])), unit: m[2] as Unit } : null;
};
const unitKey = (n: number, unit: Unit) => `${n}${unit}`;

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
  const client = useHermesClient();
  const snap = useAuthState();
  const profiles = useProfiles();
  const prefs = usePrefs();
  const params = route.params ?? {};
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
  const models = useModelOptions(undefined, profile);
  const owner = profile ? profiles.find((p) => p.name === profile) ?? { name: profile, path: '' } : undefined;

  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [draft, setDraft] = useState<ScheduleDraft>(defaultDraft);
  const [repeat, setRepeat] = useState<number | null>(null);
  const [continuity, setContinuity] = useState(false);
  const [extra, setExtra] = useState<Extra>({ ...NO_EXTRA, deliver: 'bot-chat' });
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

  const set = (patch: Partial<ScheduleDraft> | ((d: ScheduleDraft) => Partial<ScheduleDraft>)) =>
    setDraft((d) => ({ ...d, ...(typeof patch === 'function' ? patch(d) : patch) }));
  const pickFreq = (freq: Freq) => {
    setDraft((d) => {
      if (freq !== 'hourly' || d.freq === 'hourly') return { ...d, freq };
      const minute = d.hourlyMinute ?? (PICKABLE_HOUR_MINUTES.includes(d.minute) ? d.minute : 0);
      return { ...d, freq, hourlyMinute: minute };
    });
    // leaving a one-off's own limit of 1 for a recurring schedule: no limit (Hermes re-derives it the same way)
    if (original?.kind === 'once' && !repeatableFreq(f) && repeat === 1 && repeatableFreq(freq)) setRepeat(null);
  };
  const f = draft.freq;
  const schedule = composeSchedule(draft);
  // Hermes takes a grace only for a cron schedule (a wall clock that can be missed)
  const original = base ?? source;
  const cron = original ? editedKind(original, schedule) === 'cron' : isCronSchedule(schedule);
  const graceShown = cron && extra.catchUp !== false;
  const graceMinutes = graceShown ? graceOf(extra.grace) : cron ? original?.graceMinutes ?? null : null;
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
    if (f === 'once' && draft.onceAt != null && draft.onceAt <= Date.now()) {
      return failed('指定した時刻を過ぎました。これからの時刻を選び直してください');
    }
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
        catchUp: extra.catchUp, graceMinutes, model: extra.model, provider: extra.provider,
      }).then(
        () => { if (navigation.isFocused()) navigation.goBack(); },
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
      graceMinutes,
      model: extra.model.trim(),
      provider: extra.provider.trim(),
      contextFrom: extra.contextFrom,
    };
    const done = () => { if (navigation.isFocused()) navigation.goBack(); };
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

  // delivery as switches (Bot chat, inbox, the profile's platforms, and any target the job / copy already has)
  const platforms = (targets ?? []).filter((t) => t.id !== 'inbox' && !t.id.startsWith('bot-chat'));
  const known = ['bot-chat', 'inbox', ...platforms.map((t) => t.id)];
  const delivered = [extra.deliver, base?.deliver, source?.deliver].flatMap((v) => deliverParts(v));
  const extras = [...new Set(delivered)].filter((p) => !known.includes(p));
  const picked = deliverParts(extra.deliver);
  const external = picked.some((p) => p !== 'inbox' && !p.startsWith('bot-chat'));
  const label = (p: string) => partLabel(p, bot, nameOf, targets ?? []);
  function deliverText(v: string | null) {
    return deliverParts(v).map(label).join('・') || '実行履歴のみ';
  }
  const setPart = (p: string, on: boolean) => {
    const next = on ? [...picked.filter((q) => q !== p), p] : picked.filter((q) => q !== p);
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
  const failLabel = (v: string | null) => {
    if (v === null) return '成功時と同じ';
    if (v === 'bot-chat') return 'チャット';
    if (v === 'inbox') return '受信トレイ';
    if (v === 'local') return '送信しない';
    return deliverText(v);
  };
  const failureItems = failureOptions.map((v) => ({ value: v ?? '', label: failLabel(v) }));

  const tzItems = extra.timezone && !TZ_PRESETS.some((o) => o.value === extra.timezone)
    ? [TZ_PRESETS[0], { value: extra.timezone, label: extra.timezone }, ...TZ_PRESETS.slice(1)]
    : [...TZ_PRESETS];
  // the newest models of the provider this agent uses; anything else goes in the field below
  const modelList = buildPopoverModels(models, models, prefs).items.map((m) => ({ value: m.model, label: shortModelName(m.model) }));
  const modelItems = [
    { value: '', label: '担当のまま' },
    ...(extra.model && !modelList.some((o) => o.value === extra.model) ? [{ value: extra.model, label: extra.model }] : []),
    ...modelList,
  ];
  const repeatList = REPEAT_OPTIONS.map((n) => ({ value: n === null ? 'none' : String(n), label: repeatOptionLabel(n) }));
  const repeatItems = repeat !== null && !REPEAT_OPTIONS.includes(repeat)
    ? [{ value: String(repeat), label: repeatOptionLabel(repeat) }, ...repeatList] : repeatList;
  const catchUpValue = CATCH_UP.find((x) => x.v === extra.catchUp)?.value ?? 'default';

  const presetItems = (presets: readonly { n: number; unit: Unit }[], n: number, unit: Unit, suffix: string) => {
    const list = presets.map((p) => ({ value: unitKey(p.n, p.unit), label: `${p.n}${UNIT_WORD[p.unit]}${suffix}` }));
    const current = unitKey(n, unit);
    // an edited job's own value stays selected (and on screen) even when it is none of the mock's candidates
    return list.some((o) => o.value === current) ? list : [{ value: current, label: `${n}${UNIT_WORD[unit]}${suffix}` }, ...list];
  };
  const monthdayList = MONTHDAY_PRESETS.map((n) => ({ value: String(n), label: `${n}日` }));
  const monthdayItems = monthdayList.some((o) => o.value === String(draft.monthday))
    ? monthdayList : [{ value: String(draft.monthday), label: `${draft.monthday}日` }, ...monthdayList];
  const hourlyList = HOURLY_MINUTES.map((m) => ({ value: String(m), label: `${m}分` }));
  const hourlyItems = draft.hourlyMinute === null ? [{ value: '', label: '1時間ごと' }, ...hourlyList]
    : hourlyList.some((o) => o.value === String(draft.hourlyMinute)) ? hourlyList
      : [{ value: String(draft.hourlyMinute), label: `${draft.hourlyMinute}分` }, ...hourlyList];
  const intervalItems = presetItems(INTERVAL_PRESETS, draft.intervalN, draft.intervalUnit, 'ごと');
  const onceItems = f === 'once' ? [...presetItems(ONCE_PRESETS, draft.onceN, draft.onceUnit, '後'), ...onceTimes()] : [];

  const modeTitle = editing ? 'ルーティンを編集' : copying ? 'ルーティンを複製' : 'ルーティンを作成';
  const actionLabel = editing ? '保存' : copying ? '複製' : '作成';
  const fixedProfile = editing || copying;
  const showForm = !(editing || copying) || load === 'ready';

  return (
    <MockPage
      title={modeTitle}
      who={owner}
      close
      onBack={() => navigation.goBack()}
      backLabel={editing ? '編集をやめる' : copying ? '複製をやめる' : '作成をやめる'}
      act={showForm ? { label: actionLabel, onPress: save, disabled: !canSave, busy: saving } : null}
      scrollRef={scroll}
    >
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
      ) : (<>
        {failure ? <View style={{ marginBottom: 12 }}><AlertLine>{failure}</AlertLine></View> : null}
        {copyBlock ? (
          <View style={{ marginBottom: 12 }}>
            <AlertLine>{`このルーティンは複製できません（${copyBlock}は複製で引き継げません）。新規作成から作り直してください`}</AlertLine>
          </View>
        ) : null}
        {partial ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            <AlertLine>{partial}</AlertLine>
            <WideButton label="戻る" icon="chevron-left" onPress={() => navigation.goBack()} />
          </View>
        ) : null}
        {snap.state !== 'connected' ? <View style={{ marginBottom: 12 }}><AlertLine>接続が戻るまで保存できません</AlertLine></View> : null}
        {testMode ? <View style={{ marginBottom: 12 }}><AlertLine>テストモードでは書き込めません</AlertLine></View> : null}
        {copying && !copyBlock ? (
          <FormNote>コピーは停止した状態で保存します。確認してから有効にしてください。</FormNote>
        ) : null}
        {copying && demo ? (
          <FormNote>デモでは基本設定と回数の上限だけを複製します。詳細設定の一部は保存されません。</FormNote>
        ) : null}
        {stale ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {stale === 'partial' ? null : (
              <AlertLine>{stale === 'gone' ? 'このルーティンは見つかりません。削除されたか、完了しています' : 'ほかの場所で変更されました。再読込すると、編集中の内容は破棄されます'}</AlertLine>
            )}
            {stale === 'gone' ? null : <WideButton label="再読込" icon="refresh-cw" onPress={() => void reload()} />}
          </View>
        ) : null}

        <EditField label="名前" value={name} onChangeText={setName} disabled={saving} placeholder="例: 朝のブリーフィング" />
        <EditField label="指示" value={prompt} onChangeText={setPrompt} disabled={saving} multiline accessibilityLabel="指示"
          placeholder="例: 今日の予定と天気を、時刻の早い順に短くまとめて" />

        <View style={{ marginTop: 20 }}>
          <FormLabel>担当</FormLabel>
          {fixedProfile ? (
            <>
              <CrewPicker profiles={owner ? [owner] : []} value={profile} label="担当" />
              <FormNote>{editing ? '担当は編集で変えられません' : '複製元と同じ担当です'}</FormNote>
            </>
          ) : (
            <CrewPicker profiles={visibleProfiles} value={profile} onChange={chooseProfile} label="担当" disabled={saving || testMode} />
          )}
          {!fixedProfile && !visibleProfiles.length ? <FormNote>担当のエージェントが見つかりません</FormNote> : null}
        </View>

        <View style={{ marginTop: 20 }}>
          <FormLabel>日時</FormLabel>
          <PillRow label="繰り返し" options={FREQS} value={f}
            onChange={(v) => pickFreq(v as Freq)} disabled={saving} />
          {timedFreq(f) ? (
            <InlineClock hour={draft.hour} minute={draft.minute} disabled={saving}
              onHour={(delta) => set((d) => ({ hour: stepHour(d.hour, delta) }))}
              onMinute={(delta) => set((d) => ({ minute: stepMinute(d.minute, delta) }))} />
          ) : null}
          {f === 'weekly' ? (
            <WeekdayRow days={draft.weekdays} onChange={(weekdays) => set({ weekdays })} disabled={saving} />
          ) : null}
          {f === 'monthly' ? (
            <SchedulePills label="日付" options={monthdayItems} value={String(draft.monthday)} onChange={(v) => set({ monthday: Number(v) })} disabled={saving}>
              <NumberField value={draft.monthday} onChangeValue={(monthday) => set({ monthday })} min={1} max={31}
                placeholder="その他（1〜31）" accessibilityLabel="日付を直接入力" disabled={saving} />
            </SchedulePills>
          ) : null}
          {f === 'hourly' ? (
            <SchedulePills label="分" options={hourlyItems} value={draft.hourlyMinute === null ? '' : String(draft.hourlyMinute)}
              onChange={(v) => set({ hourlyMinute: v === '' ? null : Number(v) })} disabled={saving}>
              <NumberField value={draft.hourlyMinute} onChangeValue={(m) => set({ hourlyMinute: m })} min={0} max={59}
                placeholder="その他（0〜59）" accessibilityLabel="分を直接入力" disabled={saving} />
            </SchedulePills>
          ) : null}
          {f === 'interval' ? (
            <SchedulePills label="間隔" options={intervalItems} value={unitKey(draft.intervalN, draft.intervalUnit)}
              onChange={(v) => { const p = parseUnitOption(v); if (p) set({ intervalN: p.n, intervalUnit: p.unit }); }} disabled={saving}>
              <NumberUnitField value={draft.intervalN} onChangeValue={(intervalN) => set({ intervalN })} min={1} max={9999}
                unit={draft.intervalUnit} onUnitChange={(intervalUnit) => set({ intervalUnit })}
                label="間隔を直接入力" placeholder="その他" disabled={saving} />
            </SchedulePills>
          ) : null}
          {f === 'once' ? (
            <SchedulePills label="実行まで" options={onceItems} value={draft.onceAt != null ? String(draft.onceAt) : unitKey(draft.onceN, draft.onceUnit)}
              onCustom={() => set({ onceAt: undefined })}
              onChange={(v) => {
                const p = parseUnitOption(v);
                set(p ? { onceN: p.n, onceUnit: p.unit, onceAt: undefined } : { onceAt: Number(v) });
              }} disabled={saving}>
              <NumberUnitField value={draft.onceN} onChangeValue={(onceN) => set({ onceN })} min={1} max={9999}
                unit={draft.onceUnit} onUnitChange={(onceUnit) => set({ onceUnit })}
                label="実行までを直接入力" placeholder="その他" disabled={saving} />
            </SchedulePills>
          ) : null}
          {f === 'advanced' ? (
            <EditField label="式" value={draft.raw} disabled={saving} onChangeText={(raw) => set({ raw })} placeholder="every 2h · 0 9 * * *" mono
              accessibilityLabel="スケジュールの式" hint="左から、分・時・日・月・曜日です。" />
          ) : null}
          <View style={{ marginTop: 12, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 18, backgroundColor: theme.fill }}>
            <Text accessibilityLiveRegion="polite" style={{ ...fontStyle('800'), fontSize: 15, lineHeight: 22, color: theme.fg }}>
              {draftSummary(draft, repeat)}
            </Text>
          </View>
          {base ? (
            <FormNote>
              {`${nextText(base) || '次回の予定はありません'}（この端末の時刻）。保存すると、スケジュールとタイムゾーンから計算し直します。`}
            </FormNote>
          ) : null}
        </View>

        <View style={{ marginTop: 20 }}>
          <FormLabel>結果の送信先</FormLabel>
          {checks.map((c) => (
            <SwitchRow key={c.part} label={c.title} description={c.note} value={picked.includes(c.part)}
              onValueChange={(on) => setPart(c.part, on)} disabled={saving || c.disabled} />
          ))}
          {external ? (
            <FormNote>外部のサービスには、結果をそのまま送ります。送信先の設定を確かめてから選んでください。</FormNote>
          ) : null}
          {!picked.length ? (
            <FormNote>送信先がないときは、実行履歴だけに残ります。</FormNote>
          ) : null}
        </View>

        <DetailFold title="詳細設定">
          {httpAdvanced ? (
            <View style={{ marginTop: 20 }}>
              <FormLabel>失敗したときの送信先</FormLabel>
              <PillRow label="失敗時の送信先" options={failureItems} value={extra.failureDeliver ?? ''}
                onChange={(v) => more({ failureDeliver: v || null })} disabled={saving} />
            </View>
          ) : null}
          {!demo ? (
            <View style={{ marginTop: httpAdvanced ? 4 : 20 }}>
              <SwitchRow label="前回の結果を参照する" description="継続的な報告や差分の検出に使います"
                value={continuity} onValueChange={setContinuity} disabled={saving} />
            </View>
          ) : null}
          {httpAdvanced ? (
            <>
              <View style={{ marginTop: 20 }}>
                <FormLabel>取りこぼした実行</FormLabel>
                <PillRow label="取りこぼした実行" options={CATCH_UP.map((x) => ({ value: x.value, label: x.label }))} value={catchUpValue}
                  onChange={(v) => more({ catchUp: CATCH_UP.find((x) => x.value === v)?.v ?? null })} disabled={saving} />
              </View>
              {graceShown ? (
                <EditField label="猶予（分）" value={extra.grace} disabled={saving} onChangeText={(grace) => more({ grace })} placeholder="自動" keyboardType="number-pad"
                  accessibilityLabel="猶予（分）" hint="停止中に逃した実行を、何分遅れまで実行するか。0〜1440分。" />
              ) : null}
              <View style={{ marginTop: 20 }}>
                <FormLabel>タイムゾーン</FormLabel>
                <PillRow label="タイムゾーン" options={tzItems} value={extra.timezone}
                  onChange={(timezone) => more({ timezone })} disabled={saving} />
                <SmallField value={extra.timezone} onChangeText={(timezone) => more({ timezone })}
                  placeholder="その他のタイムゾーン（例: Europe/Paris）" accessibilityLabel="タイムゾーンを直接入力" mono disabled={saving} />
              </View>
              <View style={{ marginTop: 20 }}>
                <FormLabel>モデル</FormLabel>
                <PillRow label="モデル" options={modelItems} value={extra.model}
                  onChange={(model) => more({ model })} disabled={saving} />
                <SmallField value={extra.model} onChangeText={(model) => more({ model })}
                  placeholder="その他のモデル" accessibilityLabel="モデルを直接入力" mono disabled={saving} />
              </View>
              <EditField label="プロバイダー" value={extra.provider} onChangeText={(provider) => more({ provider })}
                placeholder="プロファイルの設定のまま" mono disabled={saving} />
            </>
          ) : null}
          {canRepeat ? (
            <View style={{ marginTop: 20 }}>
              <FormLabel>回数の上限</FormLabel>
              <PillRow label="回数の上限" options={repeatItems} value={repeat === null ? 'none' : String(repeat)}
                onChange={(v) => setRepeat(v === 'none' ? null : Number(v))} disabled={saving} />
            </View>
          ) : null}
          {demo ? (
            <FormNote>デモでは、回数の上限だけを設定できます。前回の結果の参照・失敗時の送信先・取りこぼし・猶予・タイムゾーン・モデル・プロバイダーは保存されません。</FormNote>
          ) : devAttach ? (
            <FormNote>この接続では、前回の結果の参照と回数の上限だけを設定できます。失敗時の送信先・取りこぼし・猶予・タイムゾーン・モデル・プロバイダーは HTTP 接続で使えます。</FormNote>
          ) : (
            <FormNote>実行する時刻は、このタイムゾーン（空欄ならプロファイルの設定）で読みます。猶予は、止まっていて逃した実行をどれだけ遅れても行うかです。空欄は Hermes の既定に従います。</FormNote>
          )}
        </DetailFold>
        {httpAdvanced && graceShown && !graceOk(extra.grace) ? (
          <View style={{ marginTop: 8 }}><AlertLine>猶予は 0〜1440 分の整数で入力してください</AlertLine></View>
        ) : null}
      </>)}
    </MockPage>
  );
}
