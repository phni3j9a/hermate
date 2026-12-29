import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Keyboard, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import {
  AppSwitch, EmptyState, MockPage, PillButton, PillRow, PrimaryButton, SegmentedControl, Spinner, Tap, TextField,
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
  const gate = useRef(createLatestGate()).current;
  const active = useRef(true);
  const api = useMemo(() => createConfigLogsApi(client, { isAlive: () => active.current }), [client]);

  const [file, setFile] = useState<ConfigLogFile>('agent');
  const [lineCount, setLineCount] = useState<ConfigLogLines>(200);
  const [level, setLevel] = useState<ConfigLogLevel>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState<string | undefined>(undefined);
  const [logLines, setLogLines] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [revealBusy, setRevealBusy] = useState(false);
  const busy = useRef(false);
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
  useFocusEffect(useCallback(() => {
    active.current = true;
    return () => {
      active.current = false;
      gate.invalidate();
    };
  }, [gate]));

  const hideReveal = useCallback(() => {
    gate.invalidate();
    busy.current = false;
    setLoading(false);
    setRevealBusy(false);
    setRevealed(false);
    setLogLines(lines => lines && maskLogLines(lines));
  }, [gate]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      setAppActive(next === 'active');
      if (next === 'background') hideReveal();
    });
    return () => sub.remove();
  }, [hideReveal]);

  // A reveal applies only to this fetch. Refreshing or changing filters returns to a masked view.
  const fetchLines = useCallback(async (reveal = false) => {
    if (!active.current || busy.current || AppState.currentState === 'background') return;
    busy.current = true;
    const token = gate.next();
    const current = () => active.current && gate.isCurrent(token);
    try {
      if (reveal) {
        setRevealBusy(true);
        if (!await authorize('ログの秘密情報を表示する', current) || !current() || AppState.currentState !== 'active') return;
      }
      setLoading(true);
      const result = await api.fetchLogs(profile, query, reveal);
      if (!current()) return;
      const show = reveal && AppState.currentState === 'active';
      setLogLines(reveal && !show ? maskLogLines(result.lines) : result.lines);
      setRevealed(show);
      setUpdatedAt(Date.now());
      setError(null);
    } catch (failure) {
      if (current()) setError(configLogsErrorMessage(failure));
    } finally {
      if (current()) {
        busy.current = false;
        setRevealBusy(false);
        setLoading(false);
      }
    }
  }, [api, authorize, gate, profile, query]);

  const refreshNow = () => {
    if (busy.current) return;
    if (revealed) hideReveal();
    void fetchLines();
  };

  // Do not label old lines with a new filter, even if the new request fails or returns no data.
  useEffect(() => {
    hideReveal();
    setLogLines(null);
    setUpdatedAt(null);
    setError(null);
  }, [query, hideReveal]);

  useEffect(() => {
    if (appActive && logLines === null && !error) void fetchLines();
  }, [appActive, logLines, error, fetchLines]);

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

  useEffect(() => {
    if (revealed || !logsAutoRefreshActive({ autoRefresh, appActive, focused })) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void fetchLines();
    }, LOG_AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [autoRefresh, appActive, focused, revealed, fetchLines]);

  const logText = useMemo(() => joinLogLines(logLines ?? []), [logLines]);
  const hasLines = logLines !== null && logLines.length > 0;
  return (
    <MockPage
      title="ログ"
      subtitle={`${displayName}（プロファイル ${profile}）`}
      onBack={() => navigation.goBack()}
      backLabel="戻る"
    >
      <View style={{ gap: 12 }}>
        <SegmentedControl<ConfigLogFile> label="ログファイル" track="seg" stretch
          options={LOG_FILE_OPTIONS} value={file} onChange={setFile} />
        <SegmentedControl label="ログの行数" track="seg" stretch compact
          options={LOG_LINE_OPTIONS.map(({ value, label }) => ({ value: String(value), label }))}
          value={String(lineCount)} onChange={value => setLineCount(Number(value) as ConfigLogLines)} />
        <View>
          <Text style={{ paddingHorizontal: 4, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>最低ログレベル</Text>
          <PillRow label="ログレベル" options={LOG_LEVEL_OPTIONS} value={level}
            onChange={value => setLevel(value as ConfigLogLevel)} />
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
          autoComplete="off"
          importantForAutofill="no"
          right={searchInput ? (
            <Tap accessibilityLabel="検索を消す" onPress={clearSearch}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="circle-x" size={18} strokeWidth={2} color={theme.fg2} />
            </Tap>
          ) : undefined}
        />

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flexGrow: 1, gap: 8 }}>
            <Text style={{ ...fontStyle(), fontSize: 14, color: theme.fg }}>自動更新（5秒）</Text>
            <AppSwitch label="5秒ごとに自動更新" value={autoRefresh} onValueChange={setAutoRefresh} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={{ ...fontStyle(), fontSize: 14, color: theme.fg }}>折り返し</Text>
            <AppSwitch label="行を折り返す" value={wrap} onValueChange={setWrap} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <PillButton label={loading ? '更新中…' : '更新'} icon={loading ? undefined : 'refresh-cw'}
            leading={loading ? <Spinner size={14} /> : undefined} disabled={loading || revealBusy} onPress={refreshNow} />
          {hasLines && !revealed ? (
            <PillButton label={revealBusy ? '確認中…' : '秘密情報を表示する'} icon="eye" disabled={loading || revealBusy}
              onPress={() => void fetchLines(true)} />
          ) : null}
        </View>
        {revealed ? (
          <NoticeBar icon="shield-alert" tone="warn" action="隠す" onAction={hideReveal}
            text="秘密情報を表示中です。自動更新は一時停止しています。" />
        ) : null}
        {updatedAt !== null && logLines ? (
          <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            {`${formatLogClock(updatedAt)} 更新・${logLines.length}行${revealed ? '' : '・マスクあり'}`}
          </Text>
        ) : null}

        {error && hasLines ? (
          <NoticeBar icon="circle-alert" tone="warn" text={error} action="再試行" onAction={refreshNow} />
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
            <PrimaryButton label="再試行" icon="refresh-cw" onPress={refreshNow} style={{ marginTop: 12 }} />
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
          </View>
        ) : null}
      </View>
    </MockPage>
  );
}
