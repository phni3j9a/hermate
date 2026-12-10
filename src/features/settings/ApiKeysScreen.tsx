// D-ApiKeys: the secrets skills and tools use (GET /api/env; provider keys live in D-Providers, channel credentials on
// their channel), by name with the server's masked preview. A key can be swapped or deleted and a new one added by name
// (PUT / DELETE /api/env). HermesClient refuses these HTTP writes under TEST_PROFILE_ONLY, so the screen is read-only
// there; a dev-attach connection cannot read them at all. Typed values live only in this screen's state.
import React, { useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ConfirmDialog, HeaderBack, HeaderCircleButton, KeyValue, PressableRow, ScreenHeader, SecondaryButton, StatusDot, useHeaderPad,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import {
  apiKeyGroups, deleteEnvKey, envNameProblem, HTTP_WRITES_GUARDED, keyUse, saveEnvKey, secretValueProblem, type EnvKey,
} from '../../hermes/vault/providers-api';
import { describeError, NO_HTTP_TEXT } from '../../hermes/vault/secrets';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { Icon } from '../connectors/icons';
import { Field, IconTile, LayerPress, Loading, MainButton, MONO, Note, Notice, Section, StatusLine, TwoLine } from '../connectors/parts';
import { KeyboardSheet, SecretField, TestModeBanner, VaultIcon } from '../vault/parts';
import { useEnvKeys } from '../vault/use-vault';
import { DangerPill, OutcomeLine, type Outcome } from './ProvidersScreen';

const TEST_BODY =
  'hermate-test の API キーを伏せ字で表示しています。テスト中はサーバー設定への書き込み（追加・入れ替え・削除）を止めています。本番モードに切り替えると使えます。';

type Sheet = { kind: 'edit'; key: EnvKey } | { kind: 'new' };

export function ApiKeysScreen({ navigation }: RootScreenProps<'ApiKeys'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const env = useEnvKeys();
  const { data, connected } = env;
  const [sheet, setSheet] = useState<Sheet>({ kind: 'new' });
  const [open, setOpen] = useState(false);
  const [swap, setSwap] = useState(false);
  const [name, setName] = useState('');
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  // the dialog keeps its last target while it fades out
  const [doomed, setDoomed] = useState<EnvKey | null>(null);
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  // bumped on every open / close: a save that settles later leaves a newer sheet alone
  const sheetGen = useRef(0);

  const noHttp = env.error === NO_HTTP_TEXT;
  const writable = !HTTP_WRITES_GUARDED && !noHttp && connected;
  const why = HTTP_WRITES_GUARDED ? 'テスト中は、追加・入れ替え・削除を止めています。'
    : noHttp ? NO_HTTP_TEXT : !connected ? 'サーバーにつながっていません。' : null;
  const groups = data ? apiKeyGroups(data) : null;
  const edited = sheet.kind === 'edit' ? data?.find((k) => k.name === sheet.key.name) ?? sheet.key : null;

  const show = (next: Sheet, prefill = '') => {
    sheetGen.current++;
    setSheet(next);
    setSwap(false);
    setName(prefill);
    setVal('');
    setSheetError(null);
    setOutcome(null);
    setOpen(true);
  };
  const close = () => {
    sheetGen.current++;
    setOpen(false);
    setVal('');
    setSheetError(null);
  };

  // ---------------------------------------------------------------- writes (PUT / DELETE /api/env), then reload
  const target = edited ? edited.name : name.trim();
  const nameProblem = name.trim().length >= 3 ? envNameProblem(name) : null;
  const valProblem = val.trim() ? secretValueProblem(val) : null;
  const canSave = writable && val.trim().length >= 4 && secretValueProblem(val) === null && (!!edited || envNameProblem(name) === null);
  const save = async () => {
    if (!canSave || busy) return;
    const value = val;
    const gen = sheetGen.current;
    const added = !edited;
    setVal('');
    setBusy(true);
    setSheetError(null);
    try {
      await saveEnvKey(client, target, value);
      if (gen === sheetGen.current) close();
      setOutcome({ tone: 'done', text: added ? `${target} を追加しました` : '保存しました' });
    } catch (e) {
      const text = describeError(e, '保存できませんでした');
      if (gen === sheetGen.current) setSheetError(text);
      else setOutcome({ tone: 'error', text });
    } finally {
      setBusy(false);
    }
    void env.reload();
  };
  const askDelete = (k: EnvKey) => {
    close();
    setDoomed(k);
    setAsking(true);
  };
  const remove = async () => {
    if (!doomed || !asking) return;
    const k = doomed;
    setAsking(false);
    setOutcome({ tone: 'busy', text: '削除しています…' });
    try {
      await deleteEnvKey(client, k.name);
      setOutcome({ tone: 'done', text: `${k.name} を削除しました` });
    } catch (e) {
      setOutcome({ tone: 'error', text: describeError(e, '削除できませんでした') });
    }
    void env.reload();
  };

  // ---------------------------------------------------------------- rows
  const mono = { fontFamily: MONO, fontSize: 14 } as const;
  const setRow = (k: EnvKey) => (
    <PressableRow key={k.name} onPress={() => show({ kind: 'edit', key: k })} accessibilityLabel={`${k.name}、${keyUse(k)}、設定済み`}
      style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <IconTile icon="key-square" />
      <TwoLine title={k.name} titleStyle={mono}>
        <StatusLine badge={{ tone: 'ok', label: `${keyUse(k)} · 設定済み`, attention: false }} />
      </TwoLine>
      <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
    </PressableRow>
  );
  const availableRow = (k: EnvKey) => (
    <PressableRow key={k.name} onPress={() => show({ kind: 'new' }, k.name)} accessibilityLabel={`${k.name}、${keyUse(k)}、未設定`}
      style={{ height: 68, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <IconTile icon="key-square" />
      <TwoLine title={k.name} titleStyle={mono}>{keyUse(k)}</TwoLine>
      {/* visual only: the whole row is the button */}
      <View style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.fill, justifyContent: 'center' }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: theme.fg }}>追加</Text>
      </View>
    </PressableRow>
  );

  // ---------------------------------------------------------------- sheets
  const errorLines = (
    <>
      {valProblem ? <Note style={{ marginTop: 8 }}>{valProblem}</Note> : null}
      {sheetError ? <Notice tone="error" text={sheetError} style={{ marginTop: 10 }} /> : null}
    </>
  );

  const editBody = (k: EnvKey) => (
    <>
      <View style={{ marginTop: 2, paddingHorizontal: 4 }}>
        <KeyValue label="名前" first>
          <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: MONO, fontSize: 13, lineHeight: 22, color: theme.fg }}>{k.name}</Text>
        </KeyValue>
        <KeyValue label="状態">
          <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StatusDot tone="ok" />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, lineHeight: 22, color: theme.fg }}>
              {`設定済み · ${k.preview ?? '••••'}`}
            </Text>
          </View>
        </KeyValue>
      </View>
      {swap ? (
        <View style={{ marginTop: 8 }}>
          <SecretField flat mono label="新しい値" value={val} onChangeText={setVal} placeholder="キーを貼り付け" error={!!sheetError}
            onSubmitEditing={() => void save()} />
          {errorLines}
          <MainButton label="保存" busy={busy} disabled={!canSave} onPress={() => void save()} style={{ marginTop: 14 }} />
        </View>
      ) : (
        <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="値を入れ替える" icon="refresh-cw" disabled={!writable} onPress={() => { setVal(''); setSwap(true); }} />
          <DangerPill label="削除" icon="trash-2" disabled={!writable} onPress={() => askDelete(k)} />
        </View>
      )}
      {why ? <Note icon="info" style={{ marginTop: 12 }}>{why}</Note> : null}
    </>
  );

  const exists = !edited && !!data?.some((k) => k.isSet && k.name === name.trim());
  const newBody = (
    <>
      {why ? <Note icon="info" style={{ marginTop: 4 }}>{why}</Note> : null}
      <View style={{ marginTop: 6 }}>
        <Field flat mono label="名前" value={name} onChangeText={(v) => setName(v.toUpperCase())} placeholder="WEATHER_API_KEY"
          autoCapitalize="characters" autoCorrect={false} autoComplete="off" spellCheck={false} error={!!nameProblem}>
          <Note>
            {nameProblem ?? (exists ? '同じ名前のキーがあります。\n追加すると値が入れ替わります。' : 'スキルやツールの説明に書かれている名前を、\nそのまま入れます。')}
          </Note>
        </Field>
      </View>
      <View style={{ marginTop: 14 }}>
        <SecretField flat mono label="値" value={val} onChangeText={setVal} placeholder="キーを貼り付け" error={!!sheetError}
          onSubmitEditing={() => void save()} />
      </View>
      {errorLines}
      <MainButton label="追加" busy={busy} disabled={!canSave} onPress={() => void save()} style={{ marginTop: 16 }} />
    </>
  );

  // ---------------------------------------------------------------- page
  const refresh = (
    <RefreshControl refreshing={env.refreshing} onRefresh={() => void env.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const error = connected && !noHttp ? env.error : null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 28 + insets.bottom }}>
        <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
          {TEST_PROFILE_ONLY ? <TestModeBanner title="テストモード: 表示のみ">{TEST_BODY}</TestModeBanner> : null}
          {!connected ? <Notice tone="offline" text={data ? 'サーバーにつながっていません。前回の内容を表示しています。' : 'サーバーにつながっていません。つながると表示します。'} /> : null}
          {noHttp ? <Notice tone="info" text={NO_HTTP_TEXT} /> : null}
          {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void env.reload()} /> : null}
          <OutcomeLine value={outcome} onClose={() => setOutcome(null)} />
        </View>

        {!groups ? (connected && !env.error ? <Loading /> : null) : (
          <>
            {groups.set.length ? <Section title="設定済み" /> : null}
            {groups.set.map(setRow)}
            {!groups.set.length ? (
              <Text style={{ marginTop: 40, marginBottom: 16, paddingHorizontal: 40, textAlign: 'center', fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                {'API キーはまだありません。\nスキルやツールが外のサービスを\n使うときに追加します。'}
              </Text>
            ) : null}
            {groups.available.length ? <Section title="追加できる" /> : null}
            {groups.available.map(availableRow)}
          </>
        )}

        <View style={{ marginTop: 12, marginHorizontal: 16, paddingVertical: 12, paddingHorizontal: 14, borderRadius: 18,
          backgroundColor: theme.fill, flexDirection: 'row', gap: 10 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <Icon name="lock" size={15} strokeWidth={2.2} color={theme.fg2} />
          </View>
          <Text style={{ flex: 1, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {'値はサーバーの設定ファイルに保存されます。\n保存したあとは、\nこのアプリにも表示されません。'}
          </Text>
        </View>
        <LayerPress radius={18} accessibilityLabel="AI モデルのキーは「AI プロバイダー」へ" onPress={() => navigation.navigate('Providers')}
          style={{ marginTop: 8, marginHorizontal: 16, minHeight: 52, paddingHorizontal: 14, borderRadius: 18,
            flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <VaultIcon name="cpu" size={18} strokeWidth={2} color={theme.fg2} />
          <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, color: theme.fg }}>AI モデルのキーは「AI プロバイダー」へ</Text>
          <Icon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
        </LayerPress>
      </ScrollView>

      <ScreenHeader
        title="API キー"
        left={<HeaderBack onPress={() => navigation.goBack()} />}
        right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="API キーを追加" onPress={() => show({ kind: 'new' })} />}
      />

      <KeyboardSheet visible={open} onClose={close} title={edited ? keyUse(edited) : 'API キーを追加'}>
        {edited ? editBody(edited) : newBody}
      </KeyboardSheet>

      <ConfirmDialog
        visible={asking}
        title={doomed ? `${doomed.name} を削除しますか？` : ''}
        body={'このキーを使うスキルやツールは\n動かなくなります。\n元に戻せません。'}
        confirmLabel="削除する"
        confirmIcon="x"
        onCancel={() => setAsking(false)}
        onConfirm={() => void remove()}
      />
    </View>
  );
}
