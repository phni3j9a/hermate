// Bot Logs (#293): Agent / Gateway log tail with 100 / 200 / 500 lines, a level threshold, debounced keyword
// search, manual refresh and optional foreground-only auto refresh. API lines are masked by default; revealing
// requires useStepUp(profile) and is discarded back to masked lines on hide, background, blur, account change or
// unmount. Request tokens are generation-gated so an older (possibly unmasked) response can never overwrite a
// newer masked one or restore a reveal after it was cancelled.
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Keyboard, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import {
  EmptyState, MockPage, PillButton, PillRow, PrimaryButton, SegmentedControl, Spinner, SwitchRow, Tap, TextField,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import {
  configLogsErrorMessage, createConfigLogsApi, maskLogLines,
  type ConfigLogFile, type ConfigLogLevel, type ConfigLogLines, type LogQuery,
} from '../../hermes/config/config-logs-api';
import type { RootScreenProps } from '../../navigation/types';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { BotIcon } from './bot-icons';
import { NoticeBar } from './bot-parts';
import {
  createLatestGate, formatLogClock, joinLogLines, LOG_AUTO_REFRESH_MS, LOG_FILE_OPTIONS, LOG_LEVEL_OPTIONS,
  LOG_LINE_OPTIONS, LOG_SEARCH_DEBOUNCE_MS, logsAutoRefreshActive, normalizeLogSearch,
} from './config-logs-ui';
import { useBot } from './use-bot';

export function BotLogsScreen({ navigation, route }: RootScreenProps<'BotLogs'>) {
  const { theme } = useTheme();
  const focused = useIsFocused();
  const account = useSyncExternalStore(onAccountChange, currentAccount);
  const { profile, botName } = route.params;
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {focused ? (
        <LogsBody
          key={`${profile}:${account.scope ?? ''}:${account.epoch}`}
          navigation={navigation}
          profile={profile}
          botName={botName}
        />
      ) : null}
    </View>
  );
}

function LogsBody({ navigation, profile, botName }: {
  navigation: RootScreenProps<'BotLogs'>['navigation'];
  profile: string;
  botName?: string;
}) {
  const { theme } = useTheme();
  const client = useHermesClient();
  const bot = useBot(profile);
  const authorize = useStepUp(profile, 'logs');
  const displayName = botName?.trim() || bot.name || profile;
  const focused = useIsFocused();
  const aliveRef = useRef(true);
  const focusedRef = useRef(true);
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const gate = useRef(createLatestGate()).current;
  const stillHere = useCallback(
    () => aliveRef.current && focusedRef.current && profileRef.current === profile,
    [profile],
  );
  const api = useMemo(
    () => createConfigLogsApi(client, { isAlive: () => stillHere() }),
    [client, stillHere],
  );

  const [file, setFile] = useState<ConfigLogFile>('agent');
  const [lineCount, setLineCount] = useState<ConfigLogLines>(200);
  const [level, setLevel] = useState<ConfigLogLevel>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState<string | undefined>(undefined);
  const [logLines, setLogLines] = useState<string[] | null>(null);
  const logLinesRef = useRef<string[] | null>(null);
  logLinesRef.current = logLines;
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [revealed, setRevealed] = useState(false);
  const revealedRef = useRef(false);
  const [revealBusy, setRevealBusy] = useState(false);
  const revealBusyRef = useRef(false);
  const authBusyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [appActive, setAppActive] = useState(() => AppState.currentState == null || AppState.currentState === 'active');

  const query = useMemo<LogQuery>(() => ({
    file,
    lines: lineCount,
    level,
    ...(search ? { search } : {}),
  }), [file, lineCount, level, search]);
  const queryRef = useRef<LogQuery>(query);
  queryRef.current = query;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      gate.invalidate();
    };
  }, [gate]);
  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    return () => {
      focusedRef.current = false;
      gate.invalidate();
    };
  }, [gate]));

  const remaskLocal = useCallback(() => {
    if (revealedRef.current || revealBusyRef.current) {
      gate.invalidate();
      loadingRef.current = false;
      setLoading(false);
    }
    if (revealedRef.current) {
      const raw = logLinesRef.current;
      const masked = raw ? maskLogLines(raw) : [];
      logLinesRef.current = masked;
      setLogLines(masked);
    }
    revealedRef.current = false;
    setRevealed(false);
    revealBusyRef.current = false;
    setRevealBusy(false);
  }, [gate]);
  const remaskRef = useRef(remaskLocal);
  remaskRef.current = remaskLocal;

  // Background always re-masks. `inactive` during the OS authentication prompt leaves the temporary view alone.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      const active = next === 'active';
      setAppActive(active);
      if (next === 'background' && !authBusyRef.current) remaskRef.current();
    });
    return () => sub.remove();
  }, []);

  const runFetch = useCallback(async (unmasked: boolean, keepLines: boolean, token: number) => {
    try {
      const result = await api.fetchLogs(profile, queryRef.current, unmasked);
      if (!stillHere() || !gate.isCurrent(token)) return;
      // If the app left the foreground while this request was in flight, never show the unmasked result.
      const showRaw = unmasked && AppState.currentState === 'active';
      const next = unmasked && !showRaw ? maskLogLines(result.lines) : result.lines;
      logLinesRef.current = next;
      setLogLines(next);
      revealedRef.current = showRaw;
      setRevealed(showRaw);
      setUpdatedAt(Date.now());
      setError(null);
    } catch (failure) {
      if (!stillHere() || !gate.isCurrent(token)) return;
      setError(configLogsErrorMessage(failure));
      if (!keepLines) {
        logLinesRef.current = null;
        setLogLines(null);
      }
    } finally {
      if (gate.isCurrent(token)) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [api, gate, profile, stillHere]);

  const loadMasked = useCallback(async (keepLines: boolean) => {
    if (!stillHere()) return;
    const token = gate.next();
    loadingRef.current = true;
    setLoading(true);
    await runFetch(false, keepLines, token);
  }, [gate, runFetch, stillHere]);

  // Any filter or committed search change discards an unlocked view and replaces the list with the new result
  // (including an empty result — old lines are never left behind as if they matched the new query).
  useEffect(() => {
    gate.invalidate();
    loadingRef.current = false;
    setLoading(false);
    revealedRef.current = false;
    setRevealed(false);
    revealBusyRef.current = false;
    setRevealBusy(false);
    logLinesRef.current = null;
    setLogLines(null);
    setError(null);
    void loadMasked(false);
  }, [file, lineCount, level, search, gate, loadMasked]);

  useEffect(() => {
    const next = normalizeLogSearch(searchInput);
    if (next === search) return;
    const timer = setTimeout(() => setSearch(next), LOG_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  const submitSearch = () => {
    setSearch(normalizeLogSearch(searchInput));
    Keyboard.dismiss();
  };

  const clearSearch = () => {
    setSearchInput('');
    setSearch(undefined);
  };

  const revealLogs = async () => {
    if (!stillHere() || revealBusyRef.current || loadingRef.current) return;
    gate.invalidate();
    loadingRef.current = false;
    setLoading(false);
    const token = gate.next();
    revealBusyRef.current = true;
    setRevealBusy(true);
    try {
      authBusyRef.current = true;
      const ok = await authorize('ログの秘密情報を表示する', stillHere);
      authBusyRef.current = false;
      if (!ok || !stillHere() || !gate.isCurrent(token)) return;
      loadingRef.current = true;
      setLoading(true);
      await runFetch(true, true, token);
    } finally {
      authBusyRef.current = false;
      if (gate.isCurrent(token)) {
        revealBusyRef.current = false;
        setRevealBusy(false);
      }
    }
  };

  const hideReveal = () => {
    remaskLocal();
  };

  const refreshNow = () => {
    if (!stillHere() || loadingRef.current || revealBusyRef.current) return;
    if (revealedRef.current) {
      const token = gate.next();
      loadingRef.current = true;
      setLoading(true);
      void runFetch(true, true, token);
      return;
    }
    void loadMasked(true);
  };

  const retry = () => {
    if (loadingRef.current || revealBusyRef.current) return;
    void loadMasked(true);
  };

  // Optional auto refresh only while enabled, focused and the app is in the foreground. It skips while an
  // unlocked view or another request is active; backgrounding stops the timer and re-masks.
  useEffect(() => {
    if (!logsAutoRefreshActive({ autoRefresh, appActive, focused })) return;
    const timer = setInterval(() => {
      if (!aliveRef.current || !focusedRef.current || AppState.currentState !== 'active') return;
      if (!logsAutoRefreshActive({ autoRefresh, appActive: AppState.currentState === 'active', focused: focusedRef.current })) return;
      if (loadingRef.current || revealBusyRef.current || revealedRef.current) return;
      void loadMasked(true);
    }, LOG_AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [autoRefresh, appActive, focused, loadMasked]);

  const logText = useMemo(() => joinLogLines(logLines ?? []), [logLines]);
  const hasLines = logLines !== null && logLines.length > 0;
  const maskText = revealBusy
    ? '本人確認しています…'
    : revealed
      ? '秘密情報の伏せ字を解除しています。画面を離れるかアプリを背景にすると元に戻ります。'
      : 'パスワードやトークンは伏せ字で表示しています。表示するには本人確認が必要です。';

  return (
    <MockPage
      title="ログ"
      subtitle={`${displayName}のログ・プロファイル ${profile}`}
      onBack={() => navigation.goBack()}
      backLabel="戻る"
    >
      <View style={{ gap: 12 }}>
        <View style={{ gap: 6 }}>
          <Text style={{ paddingHorizontal: 4, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>ファイル</Text>
          <SegmentedControl<ConfigLogFile>
            label="ログファイル"
            track="seg"
            stretch
            compact
            options={LOG_FILE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
            value={file}
            onChange={setFile}
          />
        </View>

        <View style={{ gap: 6 }}>
          <Text style={{ paddingHorizontal: 4, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>行数</Text>
          <SegmentedControl<string>
            label="ログの行数"
            track="seg"
            stretch
            compact
            options={LOG_LINE_OPTIONS.map((option) => ({ value: String(option.value), label: option.label }))}
            value={String(lineCount)}
            onChange={(value) => {
              const next = Number(value);
              if (next === 100 || next === 200 || next === 500) setLineCount(next as ConfigLogLines);
            }}
          />
        </View>

        <View style={{ gap: 2 }}>
          <Text style={{ paddingHorizontal: 4, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>レベル（このレベル以上）</Text>
          <PillRow
            label="ログレベル"
            options={LOG_LEVEL_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
            value={level}
            onChange={(value) => setLevel(value as ConfigLogLevel)}
          />
        </View>

        <TextField
          label="キーワード検索"
          placeholder="語句を含む行に絞り込む"
          value={searchInput}
          onChangeText={setSearchInput}
          onSubmitEditing={submitSearch}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          right={searchInput ? (
            <Tap accessibilityLabel="検索を消す" onPress={clearSearch}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="circle-x" size={18} strokeWidth={2} color={theme.fg2} />
            </Tap>
          ) : undefined}
        />

        <NoticeBar
          icon={revealed ? 'shield-alert' : 'shield'}
          tone={revealed ? 'warn' : undefined}
          text={maskText}
          action={revealBusy ? undefined : revealed ? '伏せ字に戻す' : undefined}
          onAction={revealed && !revealBusy ? hideReveal : undefined}
        />
        {!revealed && !revealBusy ? (
          <View style={{ alignItems: 'flex-start' }}>
            <PillButton label="秘密情報を表示する" icon="eye" disabled={loading || revealBusy}
              onPress={() => void revealLogs()} />
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <PillButton
            label={loading ? '更新中…' : '更新'}
            icon={loading ? undefined : 'refresh-cw'}
            leading={loading ? <Spinner size={14} /> : undefined}
            disabled={loading || revealBusy}
            onPress={refreshNow}
          />
          <Text style={{ marginLeft: 'auto', ...TABULAR_NUMS, ...fontStyle(), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
            {`${updatedAt ? `更新 ${formatLogClock(updatedAt)}` : '未取得'}${logLines ? `・${logLines.length}行` : ''}`}
          </Text>
        </View>

        <View style={{ borderTopWidth: 1, borderTopColor: theme.line, borderBottomWidth: 1, borderBottomColor: theme.line }}>
          <SwitchRow
            label="自動更新"
            description={`表示中かつアプリが前面のときだけ${Math.round(LOG_AUTO_REFRESH_MS / 1000)}秒ごとに更新します`}
            value={autoRefresh}
            onValueChange={setAutoRefresh}
          />
          <View style={{ borderTopWidth: 1, borderTopColor: theme.line }}>
            <SwitchRow
              label="行を折り返す"
              description={wrap ? '画面の幅に合わせて折り返します' : '折り返さず横にスクロールして読みます'}
              value={wrap}
              onValueChange={setWrap}
            />
          </View>
        </View>

        {error && hasLines ? (
          <NoticeBar icon="circle-alert" tone="warn" text={error} action="再試行" onAction={retry} />
        ) : null}

        {!hasLines && loading ? (
          <View accessible accessibilityLabel="ログを読み込んでいます" accessibilityState={{ busy: true }}
            style={{ minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <Spinner size={24} />
            <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>読み込んでいます</Text>
          </View>
        ) : null}

        {!hasLines && !loading && error ? (
          <EmptyState icon="circle-alert" title="ログを読み込めませんでした" body={error} style={{ paddingVertical: 30 }}>
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={retry} style={{ marginTop: 12 }} />
          </EmptyState>
        ) : null}

        {!hasLines && !loading && !error && logLines !== null ? (
          <EmptyState icon="info" title="ログがありません"
            body={search || level !== 'ALL' ? '条件に一致する行はありません。条件を変えてお試しください。' : 'このログファイルは空です。'}
            style={{ paddingVertical: 30 }} />
        ) : null}

        {hasLines ? (
          <View style={{ gap: 6 }}>
            <View style={{ borderRadius: 18, backgroundColor: theme.codebg, overflow: 'hidden' }}>
              {wrap ? (
                <Text selectable accessibilityLabel="ログの内容"
                  style={{ padding: 14, ...fontStyle('400', true), fontSize: 12.5, lineHeight: 19, color: theme.fg }}>
                  {logText}
                </Text>
              ) : (
                <ScrollView horizontal showsHorizontalScrollIndicator keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ padding: 14 }}>
                  <Text selectable accessibilityLabel="ログの内容"
                    style={{ ...fontStyle('400', true), fontSize: 12.5, lineHeight: 19, color: theme.fg }}>
                    {logText}
                  </Text>
                </ScrollView>
              )}
            </View>
            <Text style={{ paddingHorizontal: 4, ...fontStyle(), fontSize: 12.5, lineHeight: 19, color: theme.fg2 }}>
              {`${logLines.length}行を表示しています。${revealed ? '伏せ字の解除中です。' : ''}`}
            </Text>
          </View>
        ) : null}
      </View>
    </MockPage>
  );
}
