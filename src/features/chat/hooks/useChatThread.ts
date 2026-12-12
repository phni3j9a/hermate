import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import type { GatewayEvent } from '../../../hermes/vendor/gateway-events';
import { jsonRpcErrorReason } from '../../../hermes/vendor/json-rpc-channel';
import { loadPrefs, reasoningLevelOf, type ReasoningLevel } from '../../../storage/prefs-store';
import * as api from '../logic/api';
import { promptText, stageAttachments, type Attachment } from '../logic/attachments';
import { branchError, branchTarget } from '../logic/branch';
import { compactNote } from '../logic/context';
import { refusal } from '../logic/queue';
import { directiveStep, routeSlash, slashErrorText, type NativeAction } from '../logic/slash';
import { confirmSubmission, payloadFor, submitPayload, type Ledger } from '../logic/submission';
import {
  canStop,
  initialThread,
  threadReducer,
  visibleItems,
  type ThreadItem,
  type ChatSnapshot,
  type CommandTone,
  type PendingPrompt,
  type ThreadAction,
} from '../logic/thread';
import { deviceIO } from '../thread/pickers';
import { useBusyQueue } from './useBusyQueue';

type Scope = {
  active: boolean;
  draft?: { model?: string; provider?: string; reasoning?: api.HermesEffort };
  snap?: ChatSnapshot;
  opening?: Promise<ChatSnapshot>;
  buffer: GatewayEvent[] | null;
  sendLock: boolean;
  older: boolean;
  dirty: boolean;
  compacting?: boolean;
};
/** What a slash command leaves the screen to do: its own UI (`new` / `model`), or text to put back in the input. */
export type SlashUi = { ui?: Extract<NativeAction, 'new' | 'model'>; arg?: string; prefill?: string };
/** How long a running turn may go without a frame before the live owner is asked whether it still runs. */
const STALL_MS = 20000;
// shortcut: an image or file known only from a stored row (no local copy) cannot be sent again, so the screens
// offer no regenerate for that turn; fetch it back (GET /api/fs/read-data-url) if that ever matters.
const resendable = (list?: Attachment[]) => (list ?? []).filter((a) => /^file:/.test(a.uri));
export function useChatThread({
  storedSessionId,
  initialPrompt,
  edited,
  initialAttachments,
  cwd,
  onSlash,
}: {
  storedSessionId?: string;
  initialPrompt?: string;
  edited?: boolean;
  initialAttachments?: Attachment[];
  cwd?: string | null;
  /** What an initial prompt that is a slash command (typed on Home) leaves the screen to do. */
  onSlash?: (r: SlashUi) => void;
} = {}) {
  const client = useHermesClient(),
    auth = useAuthState();
  const [thread, dispatch] = useReducer(threadReducer, initialThread),
    [sending, setSending] = useState(false),
    [resuming, setResuming] = useState(false),
    [error, setError] = useState<string | null>(null),
    // a /compact in flight (typed or the context sheet's button): the sheet shows it and offers no second one
    [compacting, setCompacting] = useState(false);
  const items = useMemo(() => visibleItems(thread.items), [thread.items]);
  const state = { ...thread, items };
  const scope = useRef<Scope | null>(null),
    latest = useRef(state);
  latest.current = state;
  const initialSent = useRef(false);
  const prompt = useRef(initialPrompt);
  prompt.current = initialPrompt;
  const firstAttachments = useRef(initialAttachments ?? []);
  const slashDone = useRef(onSlash);
  slashDone.current = onSlash;
  // the project folder picked for a new chat, read when it is created (its first send)
  const folder = useRef(cwd);
  folder.current = cwd;
  // what each submission id was sent with (an uncertain replay must be byte-identical) and the admission it got
  const submitted = useRef<Ledger>(new Map());
  function refreshPending() {
    const s = scope.current;
    if (!s?.active || !s.snap || s.opening) return;
    const previous = latest.current.pending;
    void api.readChatSnapshot(client, s.snap.session_id).then((snapshot) => {
      apply(s, { type: 'refreshPending', snapshot, previous });
    }, (e) => fail(s, e));
  }
  const queue = useBusyQueue({
    transport: client, sessionId: state.sessionId, pending: state.pending, ledger: submitted.current,
    runningGeneration: state.running ? state.generation : null, refresh: refreshPending,
    disabled: auth.state !== 'connected' || !!state.banner || compacting || resuming,
  });
  // a row whose bubble is not what was sent (a skill shows `/work …`, sends the skill body): its sent text, by row id
  const wires = useRef(new Map<string, string>());
  function apply(s: Scope, a: ThreadAction) {
    if (s.active) dispatch(a);
  }
  function fail(s: Scope, e: unknown) {
    if (s.active) setError(String(e));
  }
  const detach = (v: ChatSnapshot) => {
    if (v.subscription_id) void api.detachChat(client, v.session_id, v.subscription_id).catch(() => {});
  };
  function open(s: Scope, refresh = false): Promise<ChatSnapshot> {
    if (s.opening) return s.opening;
    if (s.snap && !refresh) return Promise.resolve(s.snap);
    // A start may already be buffered while the snapshot and transcript are loading.
    setResuming(true);
    s.buffer = [];
    const work = async () => {
      const id = s.snap?.stored_session_id || s.snap?.session_id || storedSessionId;
      let v: ChatSnapshot;
      if (id) v = await api.resumeChat(client, id);
      else {
        const prefs = await loadPrefs();
        if (!s.active) throw Error('チャットを閉じました');
        // no model unless one was picked here: the server starts it on its default model (set from the app, profiles.configure)
        v = await api.createChat(client, { reasoning: api.toHermesEffort(reasoningLevelOf(prefs)), cwd: folder.current, ...s.draft });
      }
      if (!s.active) {
        detach(v);
        throw Error('チャットを閉じました');
      }
      if (s.snap) detach(s.snap);
      s.snap = v;
      // S-6: a prompt left uncertain whose admission is known is asked about first, so the snapshot drops it
      // once its receipt says the server has it (a pending one comes back from pending[] by its input_id)
      await Promise.all(latest.current.items.map(async (i) => {
        const admission = i.type === 'user' && i.status === 'uncertain' && i.submissionId ? submitted.current.get(i.submissionId)?.admission : undefined;
        if (!admission || i.type !== 'user' || !i.submissionId) return;
        const c = await confirmSubmission(client, v.session_id, i.submissionId, admission, v.pending);
        if (c.result && c.outcome !== 'uncertain') apply(s, { type: 'receipt', id: i.submissionId, result: c.result });
      }));
      apply(s, { type: 'snapshot', snapshot: v });
      if (id)
        try {
          const page = await api.loadTranscript(client, v.stored_session_id || v.session_id);
          apply(s, { type: 'transcriptPage', page, replace: true });
        } catch (e) {
          fail(s, e);
        }
      return v;
    };
    s.opening = work().finally(() => {
      const frames = s.buffer || [];
      s.buffer = null;
      s.opening = undefined;
      for (const event of frames) {
        if (event.session_id === s.snap?.session_id) {
          if (event.type === 'session.replay_gap') s.dirty = true;
          else apply(s, { type: 'event', event, at: Date.now() });
        }
      }
      if (s.active) setResuming(false);
      if (s.active && s.snap && s.dirty && client.getSnapshot().state === 'connected') {
        s.dirty = false;
        void open(s, true).catch((e) => fail(s, e));
      }
    });
    return s.opening;
  }
  /** `row` resends an existing user row: under its own submission id (an idempotent replay) or a new one.
   *  Attachments are staged on the session first (image.attach_bytes / file.attach), each time it is sent.
   *  `wire`: what is sent when it is not the shown `text` (a skill command's body). */
  async function send(text: string, row?: { id: string; submissionId: string }, attachments: Attachment[] = [], wire?: string) {
    const s = scope.current;
    if (!s?.active || s.sendLock || !(text.trim() || attachments.length)) return;
    const busy = latest.current.running;
    s.sendLock = true;
    setSending(true);
    setError(null);
    const id = row?.submissionId ?? api.uuid();
    if (wire !== undefined) wires.current.set(row?.id ?? id, wire);
    else wire = row ? wires.current.get(row.id) : undefined;
    apply(s, { type: 'submitLocal', id: row?.id ?? id, text, submissionId: id, attachments, at: Date.now() });
    try {
      const v = await open(s);
      if (!s.active) return;
      const payload = await payloadFor(submitted.current, id, async () => {
        const staged = await stageAttachments(client, api.chatProfile(), v.session_id, attachments, deviceIO);
        return { text: promptText(wire ?? text, staged), attachments: staged.attachments };
      });
      if (!s.active) return;
      const r = await submitPayload(client, v.session_id, id, payload, submitted.current);
      apply(s, { type: 'submitResult', id, result: r.result });
    } catch (e) {
      const reason = jsonRpcErrorReason(e);
      const problem = busy && typeof reason === 'string' ? refusal(reason) : null;
      fail(s, problem?.message ?? e);
      if (s.active && problem?.stale) refreshPending();
      apply(s, { type: 'submitResult', id, result: { status: 'terminal', outcome: 'rejected' } });
    } finally {
      s.sendLock = false;
      if (s.active) setSending(false);
    }
  }
  useEffect(() => {
    const s: Scope = { active: true, buffer: null, sendLock: false, older: false, dirty: false };
    scope.current = s;
    dispatch({ type: 'reset' });
    setError(null);
    setCompacting(false);
    setSending(false);
    setResuming(false);
    const off = client.onEvent((event) => {
      if (event.profile && event.profile !== api.chatProfile()) return;
      if (s.buffer) {
        if (!s.snap || event.session_id === s.snap.session_id) s.buffer.push(event);
        return;
      }
      if (!s.snap || event.session_id !== s.snap.session_id) return;
      if (event.type === 'session.replay_gap') void open(s, true).catch((e) => fail(s, e));
      else apply(s, { type: 'event', event, at: Date.now() });
    });
    let started = false;
    const connect = () => {
      const status = client.getSnapshot().state;
      apply(s, { type: 'connection', state: status });
      if (status !== 'connected') {
        if (s.snap || s.opening) s.dirty = true;
        return;
      }
      if (!started) {
        started = true;
        if ((prompt.current || firstAttachments.current.length) && !initialSent.current) {
          initialSent.current = true;
          const first = prompt.current ?? '';
          if (!edited && routeSlash(first) && !firstAttachments.current.length) void runSlash(first.trim()).then((r) => slashDone.current?.(r));
          else void send(first, undefined, firstAttachments.current);
        } else if (storedSessionId) void open(s).catch((e) => fail(s, e));
      } else if (s.dirty && !s.opening && (s.snap || storedSessionId)) {
        s.dirty = false;
        void open(s, true).catch((e) => fail(s, e));
      }
    };
    const unsub = client.subscribe(connect);
    void Promise.resolve().then(() => {
      if (s.active) connect();
    });
    return () => {
      s.active = false;
      off();
      unsub();
      if (s.snap) detach(s.snap);
    };
  }, [client, storedSessionId, auth.origin, auth.username]);
  // safety net: a turn shown running with no frame for STALL_MS is checked against the live owner, and the
  // thread resyncs (session.resume) only when the owner says it is idle; a long tool call stays untouched.
  // A frame arriving meanwhile re-runs this effect, so an answer read before it is ignored.
  useEffect(() => {
    if (!state.running) return;
    let gone = false,
      asking = false;
    const timer = setInterval(() => {
      const s = scope.current,
        id = s?.snap?.session_id;
      if (asking || !s?.active || !id || s.opening || client.getSnapshot().state !== 'connected') return;
      asking = true;
      void api
        .liveRunning(client)
        .then((live) => {
          // shortcut: only a listed idle row resyncs; tool / oneshot / kanban sessions and those past the 200 newest
          // live rows are never listed, so they get no safety net (a per-session state read would cover them)
          if (!gone && live.get(id) === false && s.active && s.snap?.session_id === id && !s.opening && latest.current.running)
            return open(s, true);
        })
        .catch(() => {}) // the next tick asks again
        .finally(() => {
          asking = false;
        });
    }, STALL_MS);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [client, state.running, state.lastSeq, state.items]);
  /** Runs `fn` on the open session; false when it could not run or failed (the error is shown). */
  async function act(fn: (s: Scope, id: string) => Promise<void>): Promise<boolean> {
    const s = scope.current;
    if (!s?.active || !s.snap || s.opening) return false;
    setError(null);
    try {
      await fn(s, s.snap.session_id);
      return true;
    } catch (e) {
      fail(s, e);
      return false;
    }
  }
  async function targetFor(item: Extract<ThreadItem, { type: 'user' }>) {
    const s = scope.current;
    if (item.skill || wires.current.has(item.id)) return { reason: 'この発言は分岐できません' };
    if (item.status !== 'sent' || (!item.id.startsWith('row:') && !item.submissionId)) return { reason: '未保存の発言' };
    if (!s?.active || !s.snap || s.opening || s.sendLock || latest.current.running || latest.current.banner)
      return { reason: '履歴を確認できません' };
    const snap = s.snap;
    const fresh = await api.readChatSnapshot(client, snap.session_id);
    if (!s.active || s.snap !== snap) throw Error('セッションが更新されました');
    return branchTarget(latest.current.items, item.id, fresh, wires.current);
  }
  async function branch(through: number, generation: number) {
    const s = scope.current;
    if (!s?.active || !s.snap || s.sendLock || s.opening || s.compacting || latest.current.running || latest.current.banner) return;
    s.sendLock = true;
    setError(null);
    try {
      const child = await api.branchSession(client, s.snap.session_id, through, { generation });
      if (child === s.snap.stored_session_id) throw Error('分岐先の会話を取得できません');
      if (s.active) return child;
    } catch (e) {
      fail(s, branchError(e));
    } finally {
      s.sendLock = false;
    }
  }
  const stop = () =>
    act(async (_, id) => {
      const v = latest.current;
      if (canStop(v)) await api.interrupt(client, id, v.generation!);
    });
  const loadOlder = () =>
    act(async (s, id) => {
      const cursor = latest.current.olderCursor;
      if (!cursor || s.older || s.opening) return;
      const token = s.snap;
      s.older = true;
      try {
        const page = await api.loadTranscript(client, s.snap?.stored_session_id || id, cursor);
        if (s.snap === token && !s.opening) apply(s, { type: 'transcriptPage', page, cursor });
      } finally {
        s.older = false;
      }
    });
  // uncertain: replay the same submission id, so a prompt the server did admit is not run twice
  const retry = (id: string) => {
    const i = state.items.find((x) => x.id === id);
    if (i?.type !== 'user' || !['uncertain', 'failed'].includes(i.status)) return Promise.resolve();
    return send(
      i.text,
      { id: i.id, submissionId: i.status === 'uncertain' && i.submissionId ? i.submissionId : api.uuid() },
      resendable(i.attachments),
    );
  };
  const regenerate = async () => {
    const i = state.items.filter((x) => x.type === 'user').at(-1);
    if (i?.type !== 'user') return;
    const wire = wires.current.get(i.id);
    // a skill turn read back from the transcript shows its invocation (`/work …`): run it again, never send it as is
    if (wire === undefined && i.skill) slashDone.current?.(await runSlash(i.text));
    else await send(i.text, undefined, resendable(i.attachments), wire);
  };
  function answer(p: PendingPrompt, value: string, approval: boolean) {
    return act(async (s, id) => {
      if (
        !latest.current.prompts.some(
          (x) => x.prompt_id === p.prompt_id && x.execution_generation === p.execution_generation,
        )
      )
        return;
      const r = approval
        ? await api.respondApproval(client, id, p.execution_generation, p.prompt_id, value as api.ApprovalChoice)
        : await api.respondClarify(client, id, p.execution_generation, p.prompt_id, value);
      if (r.status === 'already_resolved') apply(s, { type: 'promptClosed', id: p.prompt_id });
      else if (r.status === 'resolved')
        apply(s, {
          type: 'promptAnswered',
          id: p.prompt_id,
          note: !approval ? '質問に回答しました' : value === 'deny' ? '実行を拒否しました' : '実行を許可しました',
        });
    });
  }
  const change = (op: 'model' | 'reasoning', payload: Record<string, unknown>) =>
    act(async (s, id) => {
      const v = latest.current;
      await api.mutateSession(client, id, op, payload, { revision: v.revision, generation: v.generation });
      if (s.active) await open(s, true);
    });
  /** Adds or replaces the command row `id` (`text` null: removes it). */
  function note(s: Scope, id: string, command: string, text: string | null, tone: CommandTone = 'ok') {
    apply(s, text === null ? { type: 'discard', id } : { type: 'command', id, command, text, tone });
  }
  /** /compact: the server summarises the conversation (session.compress), then the thread reloads. Also the context
   *  sheet's button (#57). A fresh chat has nothing to compress and is not created for it. */
  async function compact(focus = '', id = 'cmd:' + api.uuid()): Promise<boolean> {
    const s = scope.current,
      line = '/compact' + (focus ? ' ' + focus : '');
    if (!s?.active || s.compacting) return false;
    if (!s.snap && !s.opening && !storedSessionId) {
      note(s, id, line, 'まだ圧縮する会話がありません');
      return false;
    }
    s.compacting = true;
    setCompacting(true);
    note(s, id, line, '会話を圧縮しています…', 'pending');
    try {
      const v = await open(s),
        t = latest.current;
      const r = await api.compressSession(client, v.session_id, focus, { revision: t.revision, generation: t.generation });
      if (!s.active) return false;
      // `--preview`: a read-only report, nothing changed
      if (r.status === 'preview') {
        note(s, id, line, Array.isArray(r.lines) ? r.lines.join('\n') : '（出力はありません）');
        return true;
      }
      // the conversation goes on in a new stored segment (_mutation_publish.py); only a reload shows the shorter
      // transcript (and the context figures after it)
      if (r.status !== 'noop') {
        if (typeof r.target_session_id === 'string' && s.snap) s.snap = { ...s.snap, stored_session_id: r.target_session_id };
        await open(s, true).catch((e) => fail(s, e));
      }
      const done = compactNote(r);
      note(s, id, line, done.text, done.ok ? 'ok' : 'error');
      return done.ok;
    } catch (e) {
      note(s, id, line, slashErrorText(e), 'error');
      return false;
    } finally {
      s.compacting = false;
      if (s.active) setCompacting(false);
    }
  }
  /** Runs a typed `/command` line instead of sending it: the app's own commands here or on the screen (SlashUi),
   *  the rest on the server (slash.exec, else command.dispatch as Desktop does), its answer as a command row. */
  async function runSlash(line: string, depth = 0, id = 'cmd:' + api.uuid()): Promise<SlashUi> {
    const s = scope.current,
      route = routeSlash(line);
    if (!s?.active || !route) return {};
    if (route.kind === 'native') {
      if (depth) note(s, id, line, null); // an alias that landed here leaves no pending row
      if (route.action === 'compact') await compact(route.arg, id);
      else if (route.action === 'stop') {
        if (canStop(latest.current)) await stop();
        else note(s, id, line, '止める応答はありません');
      } else return { ui: route.action, arg: route.arg };
      return {};
    }
    note(s, id, line, '実行しています…', 'pending');
    try {
      const v = await open(s);
      const step = directiveStep(await api.runCommand(client, v.session_id, route.name, route.arg), line, route.arg);
      if (!s.active) return {};
      if (step.kind === 'show') {
        note(s, id, line, step.text, step.tone);
        return {};
      }
      if (step.kind === 'alias') {
        if (depth >= 4) throw Error('コマンドの別名が循環しています');
        return runSlash(step.line, depth + 1, id);
      }
      note(s, id, line, step.notice || null);
      if (step.kind === 'prefill') return { prefill: step.text };
      // A slash command's expanded prompt is not a plain-text reservation.
      if (latest.current.running || s.sendLock) {
        note(s, id, line, '応答の実行中は送れません。終わってからもう一度送ってください', 'error');
        return { prefill: line };
      }
      await send(step.display, undefined, [], step.message);
      return {};
    } catch (e) {
      note(s, id, line, slashErrorText(e), 'error');
      return {};
    }
  }
  return {
    state,
    queue,
    resuming,
    sending,
    targetFor,
    branch,
    send,
    runSlash,
    compact,
    compacting,
    stop,
    retry,
    regenerate,
    loadOlder,
    error,
    answerApproval: (p: PendingPrompt, c: api.ApprovalChoice) => answer(p, c, true),
    answerClarify: (p: PendingPrompt, a: string) => answer(p, a, false),
    setModel: async (model: string, provider: string) => {
      const s = scope.current;
      if (s?.active && !s.snap && !storedSessionId && !s.opening) { s.draft = { ...s.draft, model, provider }; return true; }
      return change('model', { model, provider });
    },
    setReasoning: async (e: ReasoningLevel | api.HermesEffort) => {
      const s = scope.current,
        effort = e === 'off' ? 'none' : e;
      if (s?.active && !s.snap && !storedSessionId && !s.opening) s.draft = { ...s.draft, reasoning: effort };
      else await change('reasoning', { effort });
    },
    reconnect: () => client.reconnect(),
    discard: (id: string) => dispatch({ type: 'discard', id }),
  };
}
