import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, ConfirmDialog, HeaderBack, ScreenHeader, Spinner, StatusDot, useHeaderPad,
  type IconName, type StatusTone,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import {
  canApplyUpdate, createSystemApi, gatewayRestartConfirmation, gatewayTrackingView,
  serverSystemSupport, systemErrorMessage, toSystemError, updateCheckState, updateConfirmation,
  updateTrackingView,
  type ActiveProfiles, type ActiveWork, type ConfirmCopy, type GatewaySnapshot, type HostStats, type ServerSystemStatus,
  type SystemApiError, type SystemErrorKind, type SystemSupport, type SystemView, type UpdateCheck, type UpdateCheckState,
  type UpdateSnapshot,
} from '../../hermes/system/system-api';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { authMethod } from '../connection';
import { Loading, MainButton, Note, Notice, PageHead, PageSlab } from '../connectors/parts';
import { KVList } from './rows';

/** How often the focused foreground screen refreshes active update / gateway tracking. */
const POLL_MS = 1000;

type Busy = 'dashboard' | 'gateway-prepare' | 'gateway-start' | 'gateway-recheck' | 'update-prepare' | 'update-start' | 'cancel' | null;
type Pending =
  | { kind: 'gateway'; copy: ConfirmCopy }
  | { kind: 'update'; copy: ConfirmCopy; check: UpdateCheck };
type DashboardResult =
  | { kind: 'done'; text: string }
  | { kind: 'error'; text: string; tone: 'error' | 'offline' | 'warn' };

// ---------------------------------------------------------------- safe formatting (missing psutil / odd payloads)
function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
    : [];
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function formatBytes(value: unknown): string | null {
  const n = finiteNumber(value);
  if (n === null || n < 0) return null;
  if (n >= 1024 ** 4) return `${(n / 1024 ** 4).toFixed(1)} TB`;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${Math.round(n / 1024 ** 2)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${Math.round(n)} B`;
}

function formatPercent(value: unknown): string | null {
  const n = finiteNumber(value);
  if (n === null) return null;
  return `${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

function formatUptime(value: unknown): string | null {
  const n = finiteNumber(value);
  if (n === null || n < 0) return null;
  const total = Math.floor(n);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  if (days > 0) return `${days}日 ${hours}時間 ${minutes}分`;
  if (hours > 0) return `${hours}時間 ${minutes}分`;
  if (minutes > 0) return `${minutes}分`;
  return `${total % 60}秒`;
}

function usageLabel(usage: unknown, kind: 'memory' | 'disk'): string {
  const rec = recordOf(usage);
  if (!rec) return '—';
  const percent = formatPercent(rec.percent);
  const total = formatBytes(rec.total);
  let used = formatBytes(rec.used);
  if (!used && kind === 'memory') {
    const totalBytes = finiteNumber(rec.total);
    const available = finiteNumber(rec.available);
    if (totalBytes !== null && available !== null && totalBytes >= available) used = formatBytes(totalBytes - available);
  }
  if (!used && kind === 'disk') {
    const totalBytes = finiteNumber(rec.total);
    const free = finiteNumber(rec.free);
    if (totalBytes !== null && free !== null && totalBytes >= free) used = formatBytes(totalBytes - free);
  }
  if (percent && used && total) return `${percent}（${used} / ${total}）`;
  if (percent) return percent;
  if (used && total) return `${used} / ${total}`;
  return used ?? total ?? percent ?? '—';
}

function osLabel(stats: HostStats | null): string {
  const os = nonEmptyText(stats?.os) ?? nonEmptyText(stats?.platform);
  const release = nonEmptyText(stats?.os_release);
  const arch = nonEmptyText(stats?.arch);
  const name = [os, release].filter(Boolean).join(' ');
  const value = [name, arch].filter(Boolean).join(' / ');
  return value || '—';
}

function cpuLabel(stats: HostStats | null): string {
  const parts: string[] = [];
  const cores = finiteNumber(stats?.cpu_count);
  if (cores !== null && cores > 0) parts.push(`${cores} コア`);
  const percent = formatPercent(stats?.cpu_percent);
  if (percent) parts.push(`使用率 ${percent}`);
  if (Array.isArray(stats?.load_avg)) {
    const loads = stats.load_avg
      .map((value) => finiteNumber(value))
      .filter((value): value is number => value !== null)
      .slice(0, 3)
      .map((value) => value.toFixed(2));
    if (loads.length) parts.push(`負荷 ${loads.join(' / ')}`);
  }
  return parts.join(' · ') || '—';
}

function countLabel(value: unknown): string {
  const n = finiteNumber(value);
  return n === null ? '—' : `${Math.max(0, Math.trunc(n))} 件`;
}

function healthLabel(status: ServerSystemStatus | null): string {
  const overall = nonEmptyText(status?.overall);
  if (overall) {
    const lowered = overall.toLowerCase();
    if (lowered === 'ok') return 'OK';
    if (lowered === 'degraded') return 'Degraded';
    return overall;
  }
  return '—';
}

function authRequiredLabel(status: ServerSystemStatus | null): string {
  if (status?.auth_required === true) return '必要';
  if (status?.auth_required === false) return '不要';
  return '—';
}

function gatewayStateLabel(status: ServerSystemStatus | null): string {
  const state = nonEmptyText(status?.gateway_state);
  if (state) {
    switch (state.toLowerCase()) {
      case 'running': return '実行中';
      case 'starting': return '起動中';
      case 'stopped': return '停止';
      case 'degraded': return '低下';
      default: return state;
    }
  }
  if (status?.gateway_running === true) return '実行中';
  if (status?.gateway_running === false) return '停止';
  return '—';
}

function sharedProfilesLabel(status: ServerSystemStatus | null): string {
  const shared = stringList(status?.gateway_shared_with);
  if (shared.length) return shared.join('、');
  if (Array.isArray(status?.gateway_shared_with)) return 'なし';
  return '—';
}

function profilesLabel(status: ServerSystemStatus | null, fallback: string[]): string {
  const list = stringList(status?.profiles);
  const names = list.length ? list : fallback;
  return names.length ? names.join('、') : '—';
}

function overviewOf(status: ServerSystemStatus | null, support: SystemSupport | null): { title: string; badge: string; tone: StatusTone } {
  if (!status) return { title: 'Hermes', badge: '—', tone: 'idle' };
  if (support?.nano) return { title: 'nanoHermes', badge: '基本情報のみ', tone: 'idle' };
  if (support?.old) return { title: 'Hermes', badge: '旧版', tone: 'attention' };
  const overall = nonEmptyText(status.overall)?.toLowerCase();
  if (overall === 'ok') return { title: 'Hermes は利用可能', badge: 'OK', tone: 'ok' };
  if (overall === 'degraded') return { title: 'Hermes は利用可能（一部低下）', badge: 'Degraded', tone: 'attention' };
  if (overall) return { title: 'Hermes の状態に注意が必要です', badge: status.overall as string, tone: 'attention' };
  return { title: 'Hermes', badge: '状態不明', tone: 'idle' };
}

function updateSummaryText(
  check: UpdateCheck | null,
  state: UpdateCheckState | null,
  status: ServerSystemStatus | null,
): string | null {
  if (!check) return null;
  const current = nonEmptyText(check.current_version) ?? nonEmptyText(status?.version) ?? '不明';
  const target = nonEmptyText(check.rollback_to) ?? nonEmptyText(check.source_version);
  const commits = typeof check.behind === 'number' && check.behind > 0 ? check.behind : null;
  const parts: string[] = [];
  switch (state) {
    case 'available':
      parts.push(`更新できます（${current}${target ? ` → ${target}` : ''}）。`);
      break;
    case 'rollback':
      parts.push(`現在 ${current}${target ? ` → ${target}` : ''}。配布版へ戻します。`);
      break;
    case 'up-to-date':
      parts.push(`最新のバージョンです（${current}）。`);
      break;
    case 'held':
      parts.push(`更新は保留されています（${current}）。`);
      break;
    case 'not-applicable':
      parts.push('この環境ではアプリから更新できません。');
      break;
    case 'unreachable':
      parts.push('更新元の情報を取得できませんでした。');
      break;
    default:
      parts.push('更新情報を確認できませんでした。');
      break;
  }
  if (commits && (state === 'available' || state === 'rollback')) parts.push(`取り込まれる変更: ${commits} 件`);
  const message = nonEmptyText(check.message);
  if (message && (state === 'not-applicable' || state === 'unreachable' || state === 'held' || state === 'unknown')) {
    parts.push(message);
  }
  return parts.join(' ');
}

function errorTone(kind: SystemErrorKind): 'error' | 'offline' | 'warn' {
  if (kind === 'temporary') return 'offline';
  if (kind === 'unsupported' || kind === 'read-only' || kind === 'stale' || kind === 'conflict') return 'warn';
  return 'error';
}

// ---------------------------------------------------------------- shared pieces
function Badge({ label, tone }: { label: string; tone: StatusTone }) {
  const { theme } = useTheme();
  const background = tone === 'ok' ? theme.green_t
    : tone === 'attention' ? theme.yellow_t
      : tone === 'error' ? theme.warnbg
        : theme.surface;
  return (
    <View accessible accessibilityLabel={label}
      style={{ minHeight: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: background, flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 }}>
      <StatusDot tone={tone} />
      <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg }}>{label}</Text>
    </View>
  );
}

function SectionCard({ icon, title, badge, children }: {
  icon: IconName; title: string; badge?: React.ReactNode; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 14, borderRadius: 24, backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.line, paddingHorizontal: 16, paddingVertical: 15 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <AppIcon name={icon} size={20} strokeWidth={2} color={theme.fg} />
        </View>
        <Text accessibilityRole="header" style={{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 18, lineHeight: 25, color: theme.fg }}>{title}</Text>
        {badge}
      </View>
      <View style={{ marginTop: 8 }}>{children}</View>
    </View>
  );
}

function TrackingPanel({ view }: { view: SystemView }) {
  const { theme } = useTheme();
  const tone: StatusTone = view.tone === 'ok' ? 'ok'
    : view.tone === 'busy' ? 'busy'
      : view.tone === 'warn' ? 'attention'
        : view.tone === 'error' ? 'error' : 'idle';
  return (
    <View accessibilityLiveRegion="polite"
      style={{ marginTop: 12, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 18, backgroundColor: theme.fill, gap: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {tone === 'busy' ? <Spinner size={14} /> : <StatusDot tone={tone} />}
        <Text style={{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{view.title}</Text>
      </View>
      {view.detail ? (
        <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{view.detail}</Text>
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------- screen
export function ServerSystemScreen({ navigation }: RootScreenProps<'ServerSystem'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const snap = useAuthState();
  const focused = useIsFocused();
  const api = useMemo(() => createSystemApi(client), [client]);

  const [status, setStatus] = useState<ServerSystemStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<SystemApiError | null>(null);
  const [stats, setStats] = useState<HostStats | null>(null);
  const [statsError, setStatsError] = useState<SystemApiError | null>(null);
  const [activeProfiles, setActiveProfiles] = useState<ActiveProfiles | null>(null);
  const [profilesError, setProfilesError] = useState<SystemApiError | null>(null);
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [checkError, setCheckError] = useState<SystemApiError | null>(null);
  const [checking, setChecking] = useState(false);
  const [extLoading, setExtLoading] = useState(false);
  const [updateSnap, setUpdateSnap] = useState<UpdateSnapshot>(() => api.getUpdateTracking());
  const [gatewaySnap, setGatewaySnap] = useState<GatewaySnapshot>(() => api.getGatewayTracking());
  const [busy, setBusy] = useState<Busy>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const lastPending = useRef<Pending | null>(null);
  const [gatewayError, setGatewayError] = useState<string | null>(null);
  const [alreadyRunning, setAlreadyRunning] = useState(false);
  const [updateActionError, setUpdateActionError] = useState<string | null>(null);
  const [dashboardResult, setDashboardResult] = useState<DashboardResult | null>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState == null || AppState.currentState === 'active');

  const alive = useRef(true);
  const busyRef = useRef(false);
  const statusBusy = useRef(false);
  const checkSeq = useRef(0);
  const statusSeq = useRef(0);
  const refreshStatus = useCallback(async () => {
    const request = ++statusSeq.current;
    const next = await api.fetchStatus();
    if (alive.current && request === statusSeq.current) { setStatus(next); setStatusError(null); }
    return next;
  }, [api]);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);

  const syncTracking = useCallback(() => {
    setUpdateSnap(api.getUpdateTracking());
    setGatewaySnap(api.getGatewayTracking());
  }, [api]);

  const checkUpdates = useCallback(async () => {
    const request = ++checkSeq.current;
    setChecking(true);
    setCheckError(null);
    setCheck(null);
    try {
      const next = await api.fetchUpdateCheck();
      if (request === checkSeq.current) setCheck(next);
    } catch (error) {
      if (request === checkSeq.current) setCheckError(toSystemError(error));
    } finally {
      if (request === checkSeq.current) setChecking(false);
    }
  }, [api]);

  const loadExtended = useCallback(async (current: ServerSystemStatus) => {
    const support = serverSystemSupport(current, snap.kind);
    if (support.nano || support.old) {
      setStats(null); setStatsError(null);
      setActiveProfiles(null); setProfilesError(null);
      setCheck(null); setCheckError(null);
      setChecking(false); setExtLoading(false);
      return;
    }
    setExtLoading(true);
    if (!api.getUpdateTracking().active) void checkUpdates();
    try {
      const [statsResult, profilesResult] = await Promise.allSettled([
        api.fetchStats(), api.fetchActiveProfiles(),
      ]);
      if (!alive.current) return;
      if (statsResult.status === 'fulfilled') { setStats(statsResult.value); setStatsError(null); }
      else setStatsError(toSystemError(statsResult.reason));
      if (profilesResult.status === 'fulfilled') { setActiveProfiles(profilesResult.value); setProfilesError(null); }
      else setProfilesError(toSystemError(profilesResult.reason));
    } finally {
      if (alive.current) setExtLoading(false);
    }
  }, [api, checkUpdates, snap.kind]);

  const reloadStatus = useCallback(async () => {
    if (statusBusy.current) return;
    statusBusy.current = true;
    setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await refreshStatus();
      if (!alive.current) return;
      setStatusLoading(false);
      await loadExtended(next);
    } catch (error) {
      if (!alive.current) return;
      setStatusError(toSystemError(error));
    } finally {
      statusBusy.current = false;
      if (alive.current) setStatusLoading(false);
    }
  }, [refreshStatus, loadExtended]);

  // Initial load (and retry): status first; unsupported old / nano servers never call extended endpoints.
  useEffect(() => {
    void reloadStatus();
  }, [reloadStatus]);

  // Re-entry / foreground: pick up the synchronous tracker snapshots at once (and the poll effect below restarts).
  useEffect(() => {
    if (!focused || !appActive) return;
    syncTracking();
  }, [focused, appActive, syncTracking]);

  // One poll loop owns progress, including the first result after POST and resume.
  useEffect(() => {
    if (!focused || !appActive || busy || (!updateSnap.active && !gatewaySnap.active)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const updating = updateSnap.active;
        if (updating) await api.refreshUpdateTracking();
        else await api.refreshGatewayTracking();
        if (cancelled) return;
        const update = api.getUpdateTracking();
        const gateway = api.getGatewayTracking();
        syncTracking();
        if (!updating && gateway.systemStatus) setStatus(gateway.systemStatus);
        if (update.active || gateway.active) {
          timer = setTimeout(tick, POLL_MS);
        } else if (updating) {
          // Invalidate the old offer before enabling another update, even if the read fails.
          void checkUpdates();
          void refreshStatus().catch(error => { if (alive.current) setStatusError(toSystemError(error)); });
        }
      } catch (error) {
        if (cancelled || !alive.current) return;
        if (updateSnap.active) setUpdateActionError(systemErrorMessage(error));
        else setGatewayError(systemErrorMessage(error));
      }
    };
    void tick();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [focused, appActive, busy, updateSnap.active, updateSnap.phase === 'cancelling', gatewaySnap.active, api, syncTracking, checkUpdates, refreshStatus]);

  // ---------------------------------------------------------------- guards / actions
  const begin = (kind: Exclude<Busy, null>): boolean => {
    if (!alive.current || busyRef.current) return false;
    busyRef.current = true;
    setBusy(kind);
    return true;
  };
  const end = () => {
    busyRef.current = false;
    if (alive.current) setBusy(null);
  };
  const showPending = (next: Pending) => {
    lastPending.current = next;
    setPending(next);
  };

  const checkAfterRestart = async () => {
    if (!begin('dashboard')) return;
    setDashboardResult(null);
    try {
      if (snap.state === 'offline' || snap.state === 'reconnecting') {
        await client.reconnect().catch(() => {});
      }
      await refreshStatus();
      if (!alive.current) return;
      setDashboardResult({ kind: 'done', text: '接続を確認しました' });
    } catch (error) {
      if (!alive.current) return;
      const err = toSystemError(error);
      setDashboardResult({ kind: 'error', text: systemErrorMessage(err), tone: errorTone(err.kind) });
    } finally {
      end();
    }
  };

  const prepare = async (kind: Pending['kind']) => {
    if (pending || !begin(kind === 'gateway' ? 'gateway-prepare' : 'update-prepare')) return;
    const setError = kind === 'gateway' ? setGatewayError : setUpdateActionError;
    setError(null);
    try {
      const fresh = await refreshStatus();
      if (!alive.current) return;
      if (!serverSystemSupport(fresh, client.getSnapshot().kind).writable) return;
      let work: ActiveWork | null = null;
      try { work = await api.fetchActiveWork(); }
      catch (error) {
        // Older servers may omit this probe. Never ignore an auth or connection failure.
        if (toSystemError(error).kind !== 'unsupported') throw error;
      }
      if (!alive.current) return;
      if (api.getUpdateTracking().active || api.getGatewayTracking().active) {
        syncTracking();
        setError('別の操作を実行中です。完了してからもう一度お試しください。');
      } else if (kind === 'gateway') {
        showPending({ kind, copy: gatewayRestartConfirmation(fresh, work) });
      } else if (check && canApplyUpdate(fresh, check)) {
        showPending({ kind, copy: updateConfirmation(check, fresh, work), check });
      } else {
        setError('更新を適用できません。もう一度更新を確認してください。');
      }
    } catch (error) {
      if (alive.current) setError(systemErrorMessage(error));
    } finally { end(); }
  };

  const confirm = async () => {
    if (!pending || !begin(pending.kind === 'gateway' ? 'gateway-start' : 'update-start')) return;
    const setError = pending.kind === 'gateway' ? setGatewayError : setUpdateActionError;
    setPending(null);
    setError(null);
    try {
      // No profile argument targets the dashboard whose sharing scope was just confirmed.
      const result = pending.kind === 'gateway' ? await api.restartGateway() : await api.startUpdate(pending.check);
      if (result.kind === 'blocked') setError('別の操作が実行中です。');
      if (pending.kind === 'update') setAlreadyRunning('alreadyRunning' in result && result.alreadyRunning);
    } catch (error) {
      if (alive.current) setError(systemErrorMessage(error));
    } finally {
      if (alive.current) syncTracking();
      end();
    }
  };

  const cancelRunningUpdate = async () => {
    if (!begin('cancel')) return;
    setUpdateActionError(null);
    try {
      const result = await api.cancelUpdate();
      if (result.kind === 'refused') setUpdateActionError(result.message);
    } catch (error) {
      if (alive.current) setUpdateActionError(systemErrorMessage(error));
    } finally {
      if (alive.current) syncTracking();
      end();
    }
  };

  const recheckGateway = async () => {
    if (!begin('gateway-recheck')) return;
    setGatewayError(null);
    try {
      const latest = await api.recheckGatewayTracking();
      if (alive.current && latest.systemStatus) setStatus(latest.systemStatus);
    } catch (error) {
      if (alive.current) setGatewayError(systemErrorMessage(error));
    } finally {
      if (alive.current) syncTracking();
      end();
    }
  };

  // ---------------------------------------------------------------- derived view values
  const support = serverSystemSupport(status, snap.kind);
  const { nano, old: oldHermes } = support;
  const unsupported = nano || oldHermes;
  const testMode = !api.writesAllowed;
  const overview = overviewOf(status, support);
  const updateState = check ? updateCheckState(check) : null;
  const canUpdate = canApplyUpdate(status, check);
  const hasUpdateBadge = !unsupported && !!check && check.update_available === true
    && (updateState === 'available' || updateState === 'rollback' || updateState === 'not-applicable');
  const updateView = updateTrackingView(updateSnap);
  const gatewayView = gatewayTrackingView(gatewaySnap);
  const summary = updateSnap.active ? null : updateSummaryText(check, updateState, status);
  const externalCommand = updateState === 'not-applicable' ? nonEmptyText(check?.update_command)
    : updateSnap.phase === 'refused' ? nonEmptyText(updateSnap.refusal?.update_command) : null;
  const profilesFallback = snap.profiles.map((row) => row.name);
  const appSignIn = snap.demo ? 'デモモード' : authMethod(snap) || '—';
  const blockedByModal = pending !== null;

  const gatewayDisabled = busy !== null || blockedByModal || !status || !support?.writable || !gatewaySnap.canRestart || updateSnap.active;
  const updateDisabled = checking || busy !== null || blockedByModal || !status || !canUpdate || !updateSnap.canStart || gatewaySnap.active;
  const checkDisabled = busy !== null || blockedByModal || checking || extLoading || !status || unsupported || updateSnap.active || gatewaySnap.active;
  const dashboardDisabled = busy !== null || statusLoading;

  const gatewayBlockedReason = !status || unsupported ? null
    : testMode || !support?.writable ? 'テストモード中は Gateway を再起動できません。'
      : updateSnap.active ? '更新の実行中は Gateway を再起動できません。'
        : null;
  const updateBlockedReason = !status || unsupported ? null
    : testMode ? 'テストモード中は更新できません。'
      : updateSnap.active ? null
        : gatewaySnap.active ? 'Gateway の再起動中は更新できません。'
          : check && (updateState === 'available' || updateState === 'rollback') && !canUpdate
            ? 'このサーバーではアプリから更新できません。'
            : null;

  const statsPending = extLoading && !stats;
  const profilesPending = extLoading && !activeProfiles;
  const dialog = pending ?? lastPending.current;
  const dashboardCard = (
    <SectionCard icon="layout-grid-circles" title="Dashboard">
      <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 23, color: theme.fg }}>手動での再起動が必要です</Text>
      <Text style={{ marginTop: 6, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
        {'インストール・更新したプラグインを反映するには、ホスティングアプリ・ターミナル・サービスから Hermes Dashboard を再起動し、Gateway も再起動します。そのあと、下のボタンで接続を確認してください。'}
      </Text>
      <MainButton label="再起動後に接続を確認" icon="check" tone="secondary" height={48}
        busy={busy === 'dashboard'} disabled={dashboardDisabled}
        onPress={() => { void checkAfterRestart(); }} style={{ marginTop: 14 }} />
      {dashboardResult?.kind === 'done' ? (
        <View accessibilityLiveRegion="polite" style={{ marginTop: 8, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <AppIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />
          <Text style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{dashboardResult.text}</Text>
        </View>
      ) : dashboardResult?.kind === 'error' ? (
        <Notice tone={dashboardResult.tone} text={dashboardResult.text} style={{ marginTop: 10 }} />
      ) : null}
    </SectionCard>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="システム管理" style={{ paddingLeft: 22 + insets.left, paddingRight: 22 + insets.right }} />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom, paddingLeft: 20 + insets.left, paddingRight: 20 + insets.right }}>
          {statusError && !status ? (
            <Notice tone={errorTone(statusError.kind)} text={systemErrorMessage(statusError)}
              action={statusLoading ? undefined : '再読み込み'} onAction={statusLoading ? undefined : () => { void reloadStatus(); }} />
          ) : null}
          {statusLoading && !status ? <Loading /> : null}
          {status && statusError ? (
            <Notice tone={errorTone(statusError.kind)} text={systemErrorMessage(statusError)}
              action={statusLoading ? undefined : '再読み込み'} onAction={statusLoading ? undefined : () => { void reloadStatus(); }} style={{ marginBottom: 10 }} />
          ) : null}
          {!status && !statusLoading && !statusError ? (
            <Notice tone="offline" text="サーバーの状態を取得できませんでした。" action="再読み込み" onAction={() => { void reloadStatus(); }} />
          ) : null}

          {status ? (
            <>
              {unsupported ? (
                <Notice tone="warn" text={nano
                  ? 'nanoHermes ではシステム管理を利用できません。基本情報のみ表示しています。'
                  : 'このサーバーはシステム管理に対応していない旧版の Hermes です。Hermes Agent を更新すると利用できます。'} style={{ marginTop: 10 }} />
              ) : null}
              {!unsupported && testMode ? (
                <Notice tone="info" text="テストモード中は再起動や更新を実行できません。状態の確認のみ行えます。" style={{ marginTop: 10 }} />
              ) : null}

              <View style={{ marginTop: 12, borderRadius: 24, backgroundColor: theme.fill, paddingHorizontal: 18, paddingVertical: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  <Text accessibilityRole="header" style={{ flex: 1, minWidth: 0, ...fontStyle('700'), fontSize: 20, lineHeight: 28, color: theme.fg }}>{overview.title}</Text>
                  <Badge label={overview.badge} tone={overview.tone} />
                </View>
                <Text style={{ marginTop: 4, ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
                  {`バージョン ${nonEmptyText(status.version) ?? snap.server?.version ?? '—'}`}
                </Text>
                <Text selectable accessibilityLabel={`URL ${snap.origin ?? '不明'}`}
                  style={{ marginTop: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
                  {snap.origin ?? '—'}
                </Text>
              </View>

              <SectionCard icon="server" title="Host"
                badge={hasUpdateBadge ? <Badge label="更新あり" tone="attention" /> : undefined}>
                <KVList rows={[
                  { label: 'アドレス', value: snap.origin ?? '—' },
                  { label: 'バージョン', value: nonEmptyText(status.version) ?? snap.server?.version ?? '—' },
                  { label: 'リリース日', value: nonEmptyText(status.release_date) ?? '—' },
                  { label: 'ヘルス', value: healthLabel(status) },
                  { label: '認証要否', value: authRequiredLabel(status) },
                ]} />
                {!nano ? (
                  <>
                    <Text style={{ marginTop: 14, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>システム</Text>
                    <KVList rows={[
                      { label: 'OS', value: statsPending ? '…' : osLabel(stats) },
                      { label: 'CPU', value: statsPending ? '…' : cpuLabel(stats) },
                      { label: 'メモリ', value: statsPending ? '…' : usageLabel(stats?.memory, 'memory') },
                      { label: 'ディスク', value: statsPending ? '…' : usageLabel(stats?.disk, 'disk') },
                      { label: '稼働時間', value: statsPending ? '…' : formatUptime(stats?.uptime_seconds) ?? '—' },
                    ]} />
                    {statsError ? (
                      <Notice tone={errorTone(statsError.kind)} text={systemErrorMessage(statsError)} style={{ marginTop: 10 }} />
                    ) : null}
                    {stats?.psutil === false ? (
                      <Note style={{ marginTop: 8 }}>psutil が利用できないため、CPU 使用率やメモリなど一部の値を取得できません。</Note>
                    ) : null}
                  </>
                ) : null}
              </SectionCard>
            </>
          ) : null}

          {status && !nano ? (
            <>
              {dashboardCard}

              <SectionCard icon="power" title="Gateway">
                <KVList rows={[
                  { label: '状態', value: gatewayStateLabel(status) },
                  { label: 'モード', value: nonEmptyText(status.gateway_mode) ?? '—' },
                  { label: '稼働セッション', value: countLabel(status.active_sessions) },
                  { label: '稼働エージェント', value: countLabel(status.active_agents) },
                  { label: '共有プロファイル', value: sharedProfilesLabel(status) },
                ]} />
                <MainButton label="Gateway を再起動" icon="refresh-cw" tone="secondary" height={48}
                  busy={busy === 'gateway-start' || busy === 'gateway-prepare'} disabled={gatewayDisabled}
                  onPress={() => { void prepare('gateway'); }} style={{ marginTop: 14 }} />
                {gatewayBlockedReason ? <Note style={{ marginTop: 8 }}>{gatewayBlockedReason}</Note> : null}
                {gatewaySnap.phase !== 'idle' ? <TrackingPanel view={gatewayView} /> : null}
                {gatewaySnap.phase === 'unconfirmed' ? (
                  <>
                    <MainButton label="Gateway の状態を再確認" icon="refresh-cw" tone="secondary" height={48}
                      busy={busy === 'gateway-recheck'} disabled={busy !== null || blockedByModal || updateSnap.active}
                      onPress={() => { void recheckGateway(); }} style={{ marginTop: 10 }} />
                    <Note style={{ marginTop: 8 }}>再起動は送信せず、現在の状態だけを再確認します。</Note>
                  </>
                ) : null}
                {gatewayError ? <Notice tone="error" text={gatewayError} style={{ marginTop: 10 }} /> : null}
              </SectionCard>

              <SectionCard icon="user-round" title="Runtime">
                <KVList rows={[
                  { label: 'CLI の既定', value: profilesPending ? '…' : nonEmptyText(activeProfiles?.active) ?? '—' },
                  { label: 'Dashboard の現在', value: profilesPending ? '…' : nonEmptyText(activeProfiles?.current) ?? '—' },
                  { label: 'プロファイル一覧', value: profilesLabel(status, profilesFallback) },
                  { label: 'サインイン方式', value: appSignIn },
                ]} />
                {profilesError ? (
                  <Notice tone={errorTone(profilesError.kind)} text={systemErrorMessage(profilesError)} style={{ marginTop: 10 }} />
                ) : null}
              </SectionCard>

              <SectionCard icon="settings" title="Maintenance">
                {oldHermes ? (
                  <Notice tone="warn" text="このサーバーは更新に対応していない旧版です。" />
                ) : (
                  <>
                    {!updateSnap.active && nonEmptyText(check?.rollback_to) ? (
                      <Notice tone="warn" text={`このビルドは配布版より新しいため、更新すると ${nonEmptyText(check?.rollback_to)} に戻ります。`}
                        style={{ marginBottom: 10 }} />
                    ) : null}
                    {summary ? (
                      <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg }}>{summary}</Text>
                    ) : !check && !checkError && !checking && !extLoading && !updateSnap.active ? (
                      <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                        更新情報はまだ確認していません。下の「更新を確認」で取得できます。
                      </Text>
                    ) : null}
                    {checkError ? (
                      <Notice tone={errorTone(checkError.kind)} text={systemErrorMessage(checkError)} style={{ marginTop: 10 }} />
                    ) : null}
                    {externalCommand ? (
                      <View style={{ marginTop: 10 }}>
                        <Text style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>サーバー上での更新コマンド</Text>
                        <Text selectable style={{ marginTop: 5, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 14, backgroundColor: theme.fill,
                          ...fontStyle('400', true), fontSize: 14, lineHeight: 22, color: theme.fg }}>{externalCommand}</Text>
                      </View>
                    ) : null}
                    {updateSnap.phase !== 'idle' ? (
                      <>
                        {alreadyRunning && updateSnap.active ? <Note>すでに実行中の更新を確認しています。</Note> : null}
                        <TrackingPanel view={updateView} />
                        {updateSnap.canCancel ? (
                          <MainButton label="更新をキャンセル" icon="x" tone="secondary" height={48}
                            busy={busy === 'cancel'} disabled={busy !== null || blockedByModal}
                            onPress={() => { void cancelRunningUpdate(); }} style={{ marginTop: 10 }} />
                        ) : null}
                      </>
                    ) : null}
                    {updateActionError ? <Notice tone="error" text={updateActionError} style={{ marginTop: 10 }} /> : null}
                    <MainButton label="更新を確認" icon="refresh-cw" tone="secondary" height={48}
                      busy={checking} disabled={checkDisabled}
                      onPress={() => { void checkUpdates(); }} style={{ marginTop: 14 }} />
                    <MainButton label="Hermes を更新" icon="arrow-down" tone={canUpdate ? 'primary' : 'secondary'}
                      height={48}
                      busy={busy === 'update-start' || busy === 'update-prepare'} disabled={updateDisabled}
                      onPress={() => { void prepare('update'); }} style={{ marginTop: 10 }} />
                    {updateBlockedReason ? <Note style={{ marginTop: 8 }}>{updateBlockedReason}</Note> : null}
                  </>
                )}
              </SectionCard>
            </>
          ) : null}

          {/* Without status, Dashboard still lets the person reconnect if needed and re-fetch /api/status. */}
          {!status && !statusLoading && !nano ? dashboardCard : null}
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <ConfirmDialog
        visible={blockedByModal && !nano}
        title={dialog?.copy.title ?? ''}
        body={dialog?.copy.body ?? ''}
        confirmLabel={dialog?.copy.confirmLabel ?? ''}
        confirmIcon={dialog?.kind === 'gateway' ? 'power' : 'arrow-down'}
        onCancel={() => {
          if (busyRef.current) return;
          setPending(null);
        }}
        onConfirm={() => { void confirm(); }}
      />
    </View>
  );
}
