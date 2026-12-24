// D-ApiKeys: the secrets skills and tools use (GET /api/env; provider keys live in D-Providers, channel credentials on
// their channel), by name with the server's masked preview. Following design/mock PAGES.keys: search once there are
// more than two keys, monospace key names with their use and masked preview, a safety note and the provider-keys link;
// a key opens a sheet to swap its value or delete it (confirmed inside the sheet), and + adds a new one by name
// (PUT / DELETE /api/env). HermesClient refuses these HTTP writes under TEST_PROFILE_ONLY, so the screen is read-only
// there; a dev-attach connection cannot read them at all. Typed values live only in this screen's state.
import React, { useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  FieldNote, HeaderBack, HeaderCircleButton, PressableRow, ScreenHeader, SecondaryButton, useHeaderPad,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import {
  apiKeyGroups, deleteEnvKey, envNameProblem, HTTP_WRITES_GUARDED, keyUse, saveEnvKey, secretValueProblem, type EnvKey,
} from '../../hermes/vault/providers-api';
import { describeError, NO_HTTP_TEXT } from '../../hermes/vault/secrets';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { invalidateRateLimits } from '../rate-limits/useRateLimits';
import { useStepUp } from '../lock/use-step-up';
import { Icon } from '../connectors/icons';
import {
  Blank, Field, Loading, MainButton, Note, Notice, PageHead, PageSlab, SearchField,
} from '../connectors/parts';
import { KeyboardSheet, SecretField, SheetConfirm, TestModeBanner, VaultIcon } from '../vault/parts';
import { useEnvKeys } from '../vault/use-vault';
import { apiKeySearchVisible, filterApiKeys } from '../vault/vault-ui-logic';
import { OutcomeLine, type Outcome } from './ProvidersScreen';

const TEST_BODY =
  'hermate-test の API キーを伏せ字で表示しています。テスト中はサーバー設定への書き込み（追加・入れ替え・削除）を止めています。本番モードに切り替えると使えます。';

type Sheet = { kind: 'edit'; key: EnvKey } | { kind: 'new' };

export function ApiKeysScreen({ navigation }: RootScreenProps<'ApiKeys'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const env = useEnvKeys();
  const { data, connected } = env;
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState<Sheet>({ kind: 'new' });
  const [open, setOpen] = useState(false);
  const [swap, setSwap] = useState(false);
  const [name, setName] = useState('');
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  // the key's sheet asks before a delete
  const [sure, setSure] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  // bumped on every open / close: a save that settles later leaves a newer sheet alone
  const sheetGen = useRef(0);

  const noHttp = env.error === NO_HTTP_TEXT;
  const writable = !HTTP_WRITES_GUARDED && !noHttp && connected;
  const why = HTTP_WRITES_GUARDED ? 'テスト中は、追加・入れ替え・削除を止めています。'
    : noHttp ? NO_HTTP_TEXT : !connected ? 'サーバーにつながっていません。' : null;
  const keys = data ? apiKeyGroups(data).set : null;
  const searchVisible = keys !== null && apiKeySearchVisible(keys.length);
  const activeQuery = searchVisible ? q : '';
  const filtered = keys ? filterApiKeys(keys, activeQuery) : [];
  const edited = sheet.kind === 'edit' ? data?.find((k) => k.name === sheet.key.name) ?? sheet.key : null;

  const show = (next: Sheet) => {
    sheetGen.current++;
    setSheet(next);
    setSwap(false);
    setSure(false);
    setName('');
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
  const authorize = useStepUp(open, sheet, sure, target, val, writable);
  const save = async () => {
    if (!canSave || busy) return;
    if (!await authorize('API キー・環境変数を保存する')) return;
    const value = val;
    const gen = sheetGen.current;
    const added = !edited;
    setVal('');
    setBusy(true);
    setSheetError(null);
    try {
      await saveEnvKey(client, target, value);
      invalidateRateLimits(client);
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
  const remove = async (k: EnvKey) => {
    if (!open) return; // a second press while the sheet fades out
    if (!await authorize('API キー・環境変数を削除する')) return;
    close();
    setOutcome({ tone: 'busy', text: '削除しています…' });
    try {
      await deleteEnvKey(client, k.name);
      invalidateRateLimits(client);
      setOutcome({ tone: 'done', text: `${k.name} を削除しました` });
    } catch (e) {
      setOutcome({ tone: 'error', text: describeError(e, '削除できませんでした') });
    }
    void env.reload();
  };

  // ---------------------------------------------------------------- rows
  const monoName = { ...fontStyle('500', true), fontSize: 15, lineHeight: 22 } as const;
  const monoSmall = { ...fontStyle('400', true), fontSize: 13, lineHeight: 20 } as const;
  const rowBase = { minHeight: 64, paddingVertical: 9, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };
  const hairline = { borderTopWidth: 1, borderTopColor: theme.line };
  const chevron = <Icon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />;

  const setRow = (k: EnvKey, i: number) => (
    <PressableRow key={k.name} onPress={() => show({ kind: 'edit', key: k })} accessibilityLabel={`${k.name}、${keyUse(k)}、設定済み`}
      style={[rowBase, i ? hairline : null]}>
      <VaultIcon name="key-round" size={23} strokeWidth={2} color={theme.fg} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={2} style={{ ...monoName, color: theme.fg }}>{k.name}</Text>
        <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{keyUse(k)}</Text>
      </View>
      <Text numberOfLines={1} style={{ flexShrink: 1, maxWidth: 96, ...monoSmall, color: theme.fg2 }}>{k.preview ?? '••••'}</Text>
      {chevron}
    </PressableRow>
  );

  // ---------------------------------------------------------------- sheets
  const editBody = (k: EnvKey) => (
    <>
      <View style={{ marginTop: 2, paddingHorizontal: 4, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{`${keyUse(k)}・設定済み`}</Text>
        <Text style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{k.preview ?? '••••'}</Text>
      </View>
      {swap ? (
        <>
          <Text style={{ marginTop: 10, paddingHorizontal: 4, ...fontStyle('400', true), fontSize: 15, lineHeight: 22, color: theme.fg }}>{k.name}</Text>
          <View style={{ marginTop: 10 }}>
            <SecretField flat mono label="新しい値" value={val} onChangeText={setVal} placeholder="キーを貼り付け" error={!!sheetError}
              onSubmitEditing={() => void save()}>
              {valProblem ? <FieldNote alert>{valProblem}</FieldNote> : null}
            </SecretField>
          </View>
          {sheetError ? <Notice tone="error" text={sheetError} style={{ marginTop: 10 }} /> : null}
          <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="キャンセル" onPress={close} style={{ flex: 1 }} />
            <MainButton label="保存" busy={busy} disabled={!canSave} height={48} onPress={() => void save()} style={{ flex: 1 }} />
          </View>
        </>
      ) : (
        <>
          <SheetConfirm sure={sure} label="削除する" icon="trash-2" onCancel={() => setSure(false)} onConfirm={() => void remove(k)}
            body={'このキーを使うスキルやツールは動作しなくなります。\n元に戻せません。'}>
            <View style={{ marginTop: 12 }}>
              <PressableRow accessibilityLabel={`${k.name} の値を入れ替える`} accessibilityState={{ disabled: !writable }} disabled={!writable}
                onPress={() => { setVal(''); setSheetError(null); setSwap(true); }}
                style={{ minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: writable ? 1 : 0.5 }}>
                <VaultIcon name="pencil" size={21} strokeWidth={2} color={theme.fg} />
                <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>値を入れ替える</Text>
              </PressableRow>
              <PressableRow accessibilityLabel={`${k.name} を削除`} accessibilityState={{ disabled: !writable }} disabled={!writable} onPress={() => setSure(true)}
                style={{ minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1,
                  borderTopColor: theme.line, opacity: writable ? 1 : 0.5 }}>
                <VaultIcon name="trash-2" size={21} strokeWidth={2} color={theme.warn} />
                <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.warn }}>削除</Text>
              </PressableRow>
            </View>
          </SheetConfirm>
        </>
      )}
      {why ? <Note icon="info" style={{ marginTop: 12 }}>{why}</Note> : null}
    </>
  );

  const exists = !edited && !!data?.some((k) => k.isSet && k.name === name.trim());
  const newBody = (
    <>
      {why ? <Note icon="info" style={{ marginTop: 2 }}>{why}</Note> : null}
      <View style={{ marginTop: 10 }}>
        <Field flat mono label="名前" value={name} onChangeText={(v) => setName(v.toUpperCase())} placeholder="EXAMPLE_API_KEY"
          autoCapitalize="characters" autoCorrect={false} autoComplete="off" spellCheck={false} error={!!nameProblem}>
          {nameProblem ? <FieldNote alert>{nameProblem}</FieldNote> : (
            <Note>{exists ? '同じ名前のキーがあります。\n追加すると値が入れ替わります。' : 'スキルやツールの説明に書かれている名前を、\nそのまま入れます。'}</Note>
          )}
        </Field>
      </View>
      <View style={{ marginTop: 14 }}>
        <SecretField flat mono label="値" value={val} onChangeText={setVal} placeholder="キーを貼り付け" error={!!sheetError}
          onSubmitEditing={() => void save()}>
          {valProblem ? <FieldNote alert>{valProblem}</FieldNote> : null}
        </SecretField>
      </View>
      {sheetError ? <Notice tone="error" text={sheetError} style={{ marginTop: 10 }} /> : null}
      <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="キャンセル" onPress={close} style={{ flex: 1 }} />
        <MainButton label="保存" busy={busy} disabled={!canSave} height={48} onPress={() => void save()} style={{ flex: 1 }} />
      </View>
    </>
  );

  // ---------------------------------------------------------------- page
  const refresh = (
    <RefreshControl refreshing={env.refreshing} onRefresh={() => void env.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const error = connected && !noHttp ? env.error : null;
  const banners = TEST_PROFILE_ONLY || !connected || noHttp || !!error || !!outcome;
  const query = activeQuery.trim();
  const sheetTitle = sheet.kind === 'new' ? 'キーを追加' : swap ? '値を入れ替える' : edited?.name ?? 'API キー';

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="API キー" subtitle="スキルとツールが使う環境変数" />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
          {banners ? (
            <View style={{ gap: 8, marginBottom: 12 }}>
              {TEST_PROFILE_ONLY ? <TestModeBanner title="テストモード: 表示のみ">{TEST_BODY}</TestModeBanner> : null}
              {!connected ? <Notice tone="offline" text={data ? 'サーバーにつながっていません。前回の内容を表示しています。' : 'サーバーにつながっていません。つながると表示します。'} /> : null}
              {noHttp ? <Notice tone="info" text={NO_HTTP_TEXT} /> : null}
              {error ? <Notice tone="error" text={error} action="再試行" onAction={() => void env.reload()} /> : null}
              <OutcomeLine value={outcome} onClose={() => setOutcome(null)} />
            </View>
          ) : null}

          {keys && searchVisible ? <SearchField flat height={50} value={q} onChangeText={setQ} placeholder="キーを検索" /> : null}

          {!keys ? (connected && !env.error ? <Loading /> : null) : keys.length === 0 ? (
            <Blank title="キーはまだありません">スキルやツールの説明に書かれている名前で、キーを追加します。</Blank>
          ) : filtered.length === 0 ? (
            <Blank title="見つかりませんでした">{`「${query}」に一致するキーはありません。`}</Blank>
          ) : (
            <View>{filtered.map(setRow)}</View>
          )}

          <Note icon="lock" style={{ marginTop: 14 }}>{'値は伏せ字で表示しています。保存したあとは、\nこのアプリからも読めません。'}</Note>

          <PressableRow onPress={() => navigation.navigate('Providers')} accessibilityLabel="AI モデルのキーは「AI プロバイダー」へ"
            style={[rowBase, { marginTop: 12 }]}>
            <VaultIcon name="cpu" size={22} strokeWidth={2} color={theme.fg} />
            <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>AI モデルのキーは「AI プロバイダー」へ</Text>
            {chevron}
          </PressableRow>
        </PageSlab>
      </ScrollView>

      <ScreenHeader
        left={<HeaderBack onPress={() => navigation.goBack()} />}
        right={<HeaderCircleButton icon="plus" variant="inv" strokeWidth={2.3} label="API キーを追加" onPress={() => show({ kind: 'new' })} />}
      />

      <KeyboardSheet visible={open} onClose={close} title={sheetTitle} titleMono={sheet.kind === 'edit' && !swap && !!edited}>
        {edited ? editBody(edited) : newBody}
      </KeyboardSheet>
    </View>
  );
}
