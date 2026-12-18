// React hooks for the individual Agent chat Execution sheet (Issue #178).
// Four sections load independently (one failing RPC never breaks the others); results are guarded by
// connection identity + profile + session id and a request generation gate, and discarded when stale
// or unmounted. No background polling while the sheet is closed.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { currentAccount, onAccountChange } from '../../storage/account-data';
import {
  fetchAutomation, fetchDelegationStatus, fetchProcessList, fetchSubagentList, fetchSubagentTail,
  interruptSubagent, killProcess as killProcessRpc, pauseDelegation, steerSubagent, stopProcesses,
  type ExecutionClient,
} from './api';
import {
  EXECUTION_POLL_MS, NO_SESSION_MESSAGE, SUBAGENT_TAIL_POLL_MS, anyExecutionRunning, applySectionOutcome,
  beginSection, captureSection, createRequestGate, delegationPauseResultMessage, executionConnectionKey,
  executionErrorMessage, idleSection, interruptResultMessage, isExecutionUnavailable, killResultMessage,
  mergeSubagentList, steerResultMessage, stopResultMessage,
} from './logic';
import type {
  ActionResult, AutomationRow, DelegationView, ExecutionOptions, ProcessView, SectionState, SectionStatus,
  SubagentTailOptions, SubagentView,
} from './types';

export interface UseExecutionResult {
  /** Live children + recently failed delegations + retained ended rows. */
  subagents: SectionState<SubagentView[]>;
  /** Background processes of the session (running and exited). */
  processes: SectionState<ProcessView[]>;
  /** Read-only goal / loop / heartbeat rows from `session.control.read`. */
  automation: SectionState<AutomationRow[]>;
  /** Global new-spawn gate (`delegation.status`); `unavailable` hides the toggle. */
  delegation: SectionState<DelegationView>;
  /** True when any queued/running subagent or running background process is present. */
  running: boolean;
  /** True while a section refresh is in flight (initial or polling). */
  refreshing: boolean;
  /** Manual refresh of all four sections. */
  refresh: () => Promise<void>;
  /** Queue steering text into a running child; empty text / missing session fail before RPC. */
  steer: (subagentId: string, text: string) => Promise<ActionResult>;
  /** Hard-interrupt one live child; `found:false` resolves to an "already finished" result. */
  interrupt: (subagentId: string) => Promise<ActionResult>;
  /** Kill one background process (pass `ProcessView.id`). */
  killProcess: (processId: string) => Promise<ActionResult>;
  /** Session-scoped stop-all: kills running processes and interrupts delegations of this session. */
  stopAll: () => Promise<ActionResult>;
  /** Toggle the global new-spawn gate (active children keep running). */
  setDelegationPaused: (paused: boolean) => Promise<ActionResult>;
  pendingSteer: ReadonlySet<string>;
  pendingInterrupt: ReadonlySet<string>;
  pendingKill: ReadonlySet<string>;
  pendingStop: boolean;
  pendingDelegation: boolean;
}

interface ExecutionState {
  key: string;
  subagents: SectionState<SubagentView[]>;
  processes: SectionState<ProcessView[]>;
  automation: SectionState<AutomationRow[]>;
  delegation: SectionState<DelegationView>;
  refreshing: boolean;
}

const emptyExecutionState = (key: string): ExecutionState => ({
  key,
  subagents: idleSection(),
  processes: idleSection(),
  automation: idleSection(),
  delegation: idleSection(),
  refreshing: false,
});

interface PendingState {
  key: string;
  steer: string[];
  interrupt: string[];
  kill: string[];
  stop: boolean;
  delegation: boolean;
}

const emptyPending = (key: string): PendingState => ({
  key, steer: [], interrupt: [], kill: [], stop: false, delegation: false,
});

export function useExecution({ profile, sessionId, active, busy = false }: ExecutionOptions): UseExecutionResult {
  const client = useHermesClient();
  const auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const connected = auth.state === 'connected';
  const key = executionConnectionKey(auth, owner, profile, sessionId);
  const gate = useRef(createRequestGate()).current;
  const mounted = useRef(true);
  const keyRef = useRef(key);
  keyRef.current = key;

  const [raw, setRaw] = useState<ExecutionState>(() => emptyExecutionState(key));
  const state = raw.key === key ? raw : emptyExecutionState(key);
  const stateRef = useRef(state);
  stateRef.current = state;

  const [rawPending, setRawPending] = useState<PendingState>(() => emptyPending(key));
  const pending = rawPending.key === key ? rawPending : emptyPending(key);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      gate.invalidate();
    };
  }, [gate]);

  useEffect(() => {
    setRaw((prev) => (prev.key === key ? prev : emptyExecutionState(key)));
    setRawPending((prev) => (prev.key === key ? prev : emptyPending(key)));
  }, [key]);

  const updatePending = useCallback((myKey: string, fn: (prev: PendingState) => PendingState) => {
    if (!mounted.current || keyRef.current !== myKey) return;
    setRawPending((prev) => fn(prev.key === myKey ? prev : emptyPending(myKey)));
  }, []);

  const load = useCallback(async (): Promise<void> => {
    if (!connected || !sessionId || !profile) return;
    const myKey = keyRef.current;
    const myOwner = owner;
    const myRequest = gate.begin();
    const myClient: ExecutionClient = client;
    const mySession = sessionId;
    const myProfile = profile;
    const isCurrent = () => mounted.current && gate.isCurrent(myRequest)
      && currentAccount() === myOwner && keyRef.current === myKey;

    setRaw((prev) => {
      const base = prev.key === myKey ? prev : emptyExecutionState(myKey);
      return {
        ...base,
        refreshing: true,
        subagents: beginSection(base.subagents),
        processes: beginSection(base.processes),
        automation: beginSection(base.automation),
        delegation: beginSection(base.delegation),
      };
    });

    const [subagents, processes, automation, delegation] = await Promise.all([
      captureSection(() => fetchSubagentList(myClient, myProfile, mySession)),
      captureSection(() => fetchProcessList(myClient, myProfile, mySession)),
      captureSection(() => fetchAutomation(myClient, myProfile, mySession)),
      captureSection(() => fetchDelegationStatus(myClient, myProfile)),
    ]);
    if (!isCurrent()) return;
    const nowSeconds = Math.floor(Date.now() / 1000);
    setRaw((prev) => {
      const base = prev.key === myKey ? prev : emptyExecutionState(myKey);
      return {
        ...base,
        refreshing: false,
        subagents: applySectionOutcome(base.subagents, subagents,
          (old, fresh) => mergeSubagentList(old, fresh, { nowSeconds })),
        processes: applySectionOutcome(base.processes, processes),
        automation: applySectionOutcome(base.automation, automation),
        delegation: applySectionOutcome(base.delegation, delegation, (_old, fresh) => fresh),
      };
    });
  }, [client, connected, gate, key, owner, profile, sessionId]);

  // Mount / session or profile change / sheet opening / turn start-end all refresh without background polling.
  useEffect(() => {
    if (!connected || !sessionId) {
      gate.invalidate();
      setRaw((prev) => (prev.key === keyRef.current && prev.refreshing ? { ...prev, refreshing: false } : prev));
      return;
    }
    void load();
    return () => {
      gate.invalidate();
    };
  }, [active, busy, connected, gate, load, sessionId]);

  const running = anyExecutionRunning(state.subagents.data, state.processes.data);

  // Auto-refresh only while the sheet is visible AND something is running.
  useEffect(() => {
    if (!active || !connected || !sessionId || !running) return;
    const timer = setInterval(() => {
      if (!stateRef.current.refreshing) void load();
    }, EXECUTION_POLL_MS);
    return () => clearInterval(timer);
  }, [active, connected, load, running, sessionId]);

  const refresh = useCallback(() => load(), [load]);

  const refreshAfterAction = useCallback(async (myKey: string, myOwner: typeof owner) => {
    if (mounted.current && keyRef.current === myKey && currentAccount() === myOwner) await load();
  }, [load]);

  const steer = useCallback(async (subagentId: string, textValue: string): Promise<ActionResult> => {
    const sid = sessionId;
    if (!sid) return { ok: false, message: NO_SESSION_MESSAGE };
    const id = typeof subagentId === 'string' ? subagentId.trim() : '';
    if (!id) return { ok: false, message: 'サブエージェントが見つかりませんでした' };
    const text = typeof textValue === 'string' ? textValue.trim() : '';
    if (!text) return { ok: false, message: '送信する内容を入力してください' };
    const myKey = key;
    const myOwner = owner;
    updatePending(myKey, (p) => ({ ...p, steer: p.steer.includes(id) ? p.steer : [...p.steer, id] }));
    let result: ActionResult;
    try {
      result = steerResultMessage((await steerSubagent(client, profile, sid, id, text)).status);
    } catch (error) {
      result = { ok: false, message: executionErrorMessage(error) };
    } finally {
      updatePending(myKey, (p) => ({ ...p, steer: p.steer.filter((value) => value !== id) }));
    }
    await refreshAfterAction(myKey, myOwner);
    return result;
  }, [client, key, owner, profile, refreshAfterAction, sessionId, updatePending]);

  const interrupt = useCallback(async (subagentId: string): Promise<ActionResult> => {
    const sid = sessionId;
    if (!sid) return { ok: false, message: NO_SESSION_MESSAGE };
    const id = typeof subagentId === 'string' ? subagentId.trim() : '';
    if (!id) return { ok: false, message: 'サブエージェントが見つかりませんでした' };
    const myKey = key;
    const myOwner = owner;
    updatePending(myKey, (p) => ({ ...p, interrupt: p.interrupt.includes(id) ? p.interrupt : [...p.interrupt, id] }));
    let result: ActionResult;
    try {
      result = interruptResultMessage((await interruptSubagent(client, profile, sid, id)).found);
    } catch (error) {
      result = { ok: false, message: executionErrorMessage(error) };
    } finally {
      updatePending(myKey, (p) => ({ ...p, interrupt: p.interrupt.filter((value) => value !== id) }));
    }
    await refreshAfterAction(myKey, myOwner);
    return result;
  }, [client, key, owner, profile, refreshAfterAction, sessionId, updatePending]);

  const killProcess = useCallback(async (processId: string): Promise<ActionResult> => {
    const sid = sessionId;
    if (!sid) return { ok: false, message: NO_SESSION_MESSAGE };
    const id = typeof processId === 'string' ? processId.trim() : '';
    if (!id) return { ok: false, message: 'プロセスが見つかりませんでした' };
    const myKey = key;
    const myOwner = owner;
    updatePending(myKey, (p) => ({ ...p, kill: p.kill.includes(id) ? p.kill : [...p.kill, id] }));
    let result: ActionResult;
    try {
      const outcome = await killProcessRpc(client, profile, sid, id);
      result = killResultMessage(outcome.status, outcome.error);
    } catch (error) {
      result = { ok: false, message: executionErrorMessage(error) };
    } finally {
      updatePending(myKey, (p) => ({ ...p, kill: p.kill.filter((value) => value !== id) }));
    }
    await refreshAfterAction(myKey, myOwner);
    return result;
  }, [client, key, owner, profile, refreshAfterAction, sessionId, updatePending]);

  const stopAll = useCallback(async (): Promise<ActionResult> => {
    const sid = sessionId;
    if (!sid) return { ok: false, message: NO_SESSION_MESSAGE };
    const myKey = key;
    const myOwner = owner;
    updatePending(myKey, (p) => ({ ...p, stop: true }));
    let result: ActionResult;
    try {
      const outcome = await stopProcesses(client, profile, sid);
      result = stopResultMessage(outcome.killed, outcome.delegations);
    } catch (error) {
      result = { ok: false, message: executionErrorMessage(error) };
    } finally {
      updatePending(myKey, (p) => ({ ...p, stop: false }));
    }
    await refreshAfterAction(myKey, myOwner);
    return result;
  }, [client, key, owner, profile, refreshAfterAction, sessionId, updatePending]);

  const setDelegationPaused = useCallback(async (paused: boolean): Promise<ActionResult> => {
    if (typeof paused !== 'boolean') return { ok: false, message: '入力内容を確認してください' };
    const myKey = key;
    const myOwner = owner;
    updatePending(myKey, (p) => ({ ...p, delegation: true }));
    let result: ActionResult;
    try {
      const outcome = await pauseDelegation(client, profile, paused);
      result = delegationPauseResultMessage(outcome.paused);
    } catch (error) {
      result = { ok: false, message: executionErrorMessage(error) };
    } finally {
      updatePending(myKey, (p) => ({ ...p, delegation: false }));
    }
    await refreshAfterAction(myKey, myOwner);
    return result;
  }, [client, key, owner, profile, refreshAfterAction, updatePending]);

  const pendingSteer = useMemo(() => new Set(pending.steer), [pending.steer]);
  const pendingInterrupt = useMemo(() => new Set(pending.interrupt), [pending.interrupt]);
  const pendingKill = useMemo(() => new Set(pending.kill), [pending.kill]);

  return {
    subagents: state.subagents,
    processes: state.processes,
    automation: state.automation,
    delegation: state.delegation,
    running,
    refreshing: state.refreshing,
    refresh,
    steer,
    interrupt,
    killProcess,
    stopAll,
    setDelegationPaused,
    pendingSteer,
    pendingInterrupt,
    pendingKill,
    pendingStop: pending.stop,
    pendingDelegation: pending.delegation,
  };
}

export interface UseSubagentTailResult {
  status: SectionStatus;
  text: string;
  available: boolean;
  truncated: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

interface TailState {
  key: string;
  status: SectionStatus;
  text: string;
  available: boolean;
  truncated: boolean;
  error: string | null;
}

const emptyTail = (key: string): TailState => ({
  key, status: 'idle', text: '', available: false, truncated: false, error: null,
});

/** Tail of one subagent's live transcript (`subagent.tail`); polls ~2.5s only while active AND running. */
export function useSubagentTail({
  profile, sessionId, subagentId, active, running,
}: SubagentTailOptions): UseSubagentTailResult {
  const client = useHermesClient();
  const auth = useAuthState();
  const owner = useSyncExternalStore(onAccountChange, currentAccount);
  const connected = auth.state === 'connected';
  const key = [executionConnectionKey(auth, owner, profile, sessionId), subagentId ?? ''].join('\n');
  const gate = useRef(createRequestGate()).current;
  const mounted = useRef(true);
  const keyRef = useRef(key);
  keyRef.current = key;

  const [raw, setRaw] = useState<TailState>(() => emptyTail(key));
  const state = raw.key === key ? raw : emptyTail(key);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      gate.invalidate();
    };
  }, [gate]);

  useEffect(() => {
    setRaw((prev) => (prev.key === key ? prev : emptyTail(key)));
  }, [key]);

  const load = useCallback(async (): Promise<void> => {
    if (!connected || !sessionId || !subagentId || !profile) return;
    const myKey = keyRef.current;
    const myOwner = owner;
    const myRequest = gate.begin();
    const myClient: ExecutionClient = client;
    const mySession = sessionId;
    const mySubagent = subagentId;
    const isCurrent = () => mounted.current && gate.isCurrent(myRequest)
      && currentAccount() === myOwner && keyRef.current === myKey;

    setRaw((prev) => {
      const base = prev.key === myKey ? prev : emptyTail(myKey);
      return base.status === 'idle' ? { ...base, status: 'loading', error: null } : base;
    });

    try {
      const tail = await fetchSubagentTail(myClient, profile, mySession, mySubagent);
      if (!isCurrent()) return;
      setRaw({
        key: myKey, status: 'ready', text: tail.text, available: tail.available,
        truncated: tail.truncated, error: null,
      });
    } catch (error) {
      if (!isCurrent()) return;
      if (isExecutionUnavailable(error)) {
        setRaw((prev) => {
          const base = prev.key === myKey ? prev : emptyTail(myKey);
          return { ...base, status: 'unavailable', text: '', available: false, truncated: false, error: null };
        });
      } else {
        const message = executionErrorMessage(error);
        setRaw((prev) => {
          const base = prev.key === myKey ? prev : emptyTail(myKey);
          return { ...base, status: 'error', error: message };
        });
      }
    }
  }, [client, connected, gate, key, owner, profile, sessionId, subagentId]);

  useEffect(() => {
    if (!active || !connected || !sessionId || !subagentId) return;
    void load();
    return () => {
      gate.invalidate();
    };
  }, [active, connected, load, running, sessionId, subagentId]);

  useEffect(() => {
    if (!active || !running || !connected || !sessionId || !subagentId) return;
    const timer = setInterval(() => {
      void load();
    }, SUBAGENT_TAIL_POLL_MS);
    return () => clearInterval(timer);
  }, [active, connected, load, running, sessionId, subagentId]);

  return {
    status: state.status,
    text: state.text,
    available: state.available,
    truncated: state.truncated,
    error: state.error,
    refresh: load,
  };
}
