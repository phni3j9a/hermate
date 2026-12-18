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
  mergeSubagentList, shouldPollExecution, shouldStartExecutionPollTick, steerResultMessage, stopResultMessage,
  type SectionOutcome,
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
  const loadRequest = useRef<number | null>(null);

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
    loadRequest.current = myRequest;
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

    // Apply each section as soon as it settles; refreshing stays true until all four have settled.
    let remaining = 4;
    const applyOutcome = <T,>(
      task: () => Promise<T>,
      update: (base: ExecutionState, outcome: SectionOutcome<T>) => ExecutionState,
    ): Promise<void> => captureSection(task).then((outcome) => {
      if (!isCurrent()) return;
      remaining -= 1;
      const last = remaining === 0;
      if (last && loadRequest.current === myRequest) loadRequest.current = null;
      setRaw((prev) => {
        const base = prev.key === myKey ? prev : emptyExecutionState(myKey);
        const next = update(base, outcome);
        return last ? { ...next, refreshing: false } : next;
      });
    });

    await Promise.all([
      applyOutcome(() => fetchSubagentList(myClient, myProfile, mySession),
        (base, outcome) => ({
          ...base,
          subagents: applySectionOutcome(base.subagents, outcome,
            (old, fresh) => mergeSubagentList(old, fresh, { nowSeconds: Math.floor(Date.now() / 1000) })),
        })),
      applyOutcome(() => fetchProcessList(myClient, myProfile, mySession),
        (base, outcome) => ({ ...base, processes: applySectionOutcome(base.processes, outcome) })),
      applyOutcome(() => fetchAutomation(myClient, myProfile, mySession),
        (base, outcome) => ({ ...base, automation: applySectionOutcome(base.automation, outcome) })),
      applyOutcome(() => fetchDelegationStatus(myClient, myProfile),
        (base, outcome) => ({
          ...base,
          delegation: applySectionOutcome(base.delegation, outcome, (_old, fresh) => fresh),
        })),
    ]);
  }, [client, connected, gate, key, owner, profile, sessionId]);

  // Mount / session or profile change / connection change refresh; stale requests are invalidated.
  useEffect(() => {
    if (!connected || !sessionId) {
      gate.invalidate();
      loadRequest.current = null;
      setRaw((prev) => (prev.key === keyRef.current && prev.refreshing ? { ...prev, refreshing: false } : prev));
      return;
    }
    void load();
    return () => {
      gate.invalidate();
    };
  }, [connected, gate, load, sessionId]);

  // Opening the sheet (false -> true) and chat-turn start/end refresh; closing the sheet does not.
  const triggers = useRef({ key, active, busy });
  useEffect(() => {
    const previous = triggers.current;
    triggers.current = { key, active, busy };
    if (!connected || !sessionId) return;
    const keyChanged = key !== previous.key;
    const opened = active && !previous.active;
    const busyChanged = busy !== previous.busy;
    if ((opened || busyChanged) && !keyChanged) void load();
  }, [active, busy, connected, key, load, sessionId]);

  const running = anyExecutionRunning(state.subagents.data, state.processes.data);

  // Auto-refresh while the sheet is visible and something is running or a chat turn is in progress.
  const pollConditions = { active, connected, sessionId, running, busy };
  const pollConditionsRef = useRef(pollConditions);
  pollConditionsRef.current = pollConditions;
  useEffect(() => {
    if (!shouldPollExecution(pollConditions)) return;
    const timer = setInterval(() => {
      const current = pollConditionsRef.current;
      const refreshing = loadRequest.current !== null && gate.isCurrent(loadRequest.current);
      if (shouldStartExecutionPollTick({ ...current, refreshing })) void load();
    }, EXECUTION_POLL_MS);
    return () => clearInterval(timer);
  }, [active, busy, connected, gate, load, running, sessionId]);

  const refresh = useCallback(() => load(), [load]);

  const refreshAfterAction = useCallback((myKey: string, myOwner: typeof owner) => {
    if (mounted.current && keyRef.current === myKey && currentAccount() === myOwner) void load();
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
    refreshAfterAction(myKey, myOwner);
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
    refreshAfterAction(myKey, myOwner);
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
    refreshAfterAction(myKey, myOwner);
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
    refreshAfterAction(myKey, myOwner);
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
    refreshAfterAction(myKey, myOwner);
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
  const inFlight = useRef<number | null>(null);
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
    inFlight.current = myRequest;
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
    } finally {
      if (inFlight.current === myRequest) inFlight.current = null;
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
      // Skip ticks while a request is in flight so slow responses are not invalidated forever.
      if (inFlight.current === null || !gate.isCurrent(inFlight.current)) void load();
    }, SUBAGENT_TAIL_POLL_MS);
    return () => clearInterval(timer);
  }, [active, connected, gate, load, running, sessionId, subagentId]);

  return {
    status: state.status,
    text: state.text,
    available: state.available,
    truncated: state.truncated,
    error: state.error,
    refresh: load,
  };
}
