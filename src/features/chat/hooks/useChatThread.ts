import { useEffect, useReducer, useRef, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import type { GatewayEvent } from '../../../hermes/vendor/gateway-events';
import { loadPrefs, reasoningLevelOf, type ReasoningLevel } from '../../../storage/prefs-store';
import * as api from '../logic/api';
import { promptText, stageAttachments, type Attachment } from '../logic/attachments';
import {
  canStop,
  initialThread,
  threadReducer,
  type ChatSnapshot,
  type PendingPrompt,
  type ThreadAction,
} from '../logic/thread';
import { deviceIO } from '../thread/pickers';

type Scope = {
  active: boolean;
  draft?: { model?: string; provider?: string; reasoning?: api.HermesEffort };
  snap?: ChatSnapshot;
  opening?: Promise<ChatSnapshot>;
  buffer: GatewayEvent[] | null;
  sendLock: boolean;
  older: boolean;
  dirty: boolean;
};
/** How long a running turn may go without a frame before the live owner is asked whether it still runs. */
const STALL_MS = 20000;
// shortcut: an image or file known only from a stored row (no local copy) cannot be sent again, so the screens
// offer no regenerate for that turn; fetch it back (GET /api/fs/read-data-url) if that ever matters.
const resendable = (list?: Attachment[]) => (list ?? []).filter((a) => /^file:/.test(a.uri));
export function useChatThread({
  storedSessionId,
  initialPrompt,
  initialAttachments,
  cwd,
}: { storedSessionId?: string; initialPrompt?: string; initialAttachments?: Attachment[]; cwd?: string | null } = {}) {
  const client = useHermesClient(),
    auth = useAuthState();
  const [state, dispatch] = useReducer(threadReducer, initialThread),
    [error, setError] = useState<string | null>(null);
  const scope = useRef<Scope | null>(null),
    latest = useRef(state);
  latest.current = state;
  const initialSent = useRef(false);
  const prompt = useRef(initialPrompt);
  prompt.current = initialPrompt;
  const firstAttachments = useRef(initialAttachments ?? []);
  // the project folder picked for a new chat, read when it is created (its first send)
  const folder = useRef(cwd);
  folder.current = cwd;
  // what each submission id was sent with: an uncertain replay must be byte-identical (file.attach names a new copy)
  const submitted = useRef(new Map<string, { text: string; attachments: { path: string; mime: string }[] }>());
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
      if (s.active && s.snap && s.dirty && client.getSnapshot().state === 'connected') {
        s.dirty = false;
        void open(s, true).catch((e) => fail(s, e));
      }
    });
    return s.opening;
  }
  /** `row` resends an existing user row: under its own submission id (an idempotent replay) or a new one.
   *  Attachments are staged on the session first (image.attach_bytes / file.attach), each time it is sent. */
  async function send(text: string, row?: { id: string; submissionId: string }, attachments: Attachment[] = []) {
    const s = scope.current;
    if (!s?.active || s.sendLock || !(text.trim() || attachments.length)) return;
    s.sendLock = true;
    setError(null);
    const id = row?.submissionId ?? api.uuid();
    apply(s, { type: 'submitLocal', id: row?.id ?? id, text, submissionId: id, attachments, at: Date.now() });
    try {
      const v = await open(s);
      if (!s.active) return;
      let payload = row ? submitted.current.get(id) : undefined;
      if (!payload) {
        const staged = await stageAttachments(client, api.chatProfile(), v.session_id, attachments, deviceIO);
        if (!s.active) return;
        payload = { text: promptText(text, staged), attachments: staged.attachments };
        if (attachments.length) submitted.current.set(id, payload);
      }
      const r = await api.submitPrompt(client, v.session_id, payload.text, id, payload.attachments);
      apply(s, { type: 'submitResult', id, result: r.result });
    } catch (e) {
      fail(s, e);
      apply(s, { type: 'submitResult', id, result: { status: 'terminal', outcome: 'rejected' } });
    } finally {
      s.sendLock = false;
    }
  }
  useEffect(() => {
    const s: Scope = { active: true, buffer: null, sendLock: false, older: false, dirty: false };
    scope.current = s;
    dispatch({ type: 'reset' });
    setError(null);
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
          void send(prompt.current ?? '', undefined, firstAttachments.current);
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
  const regenerate = () => {
    const i = state.items.filter((x) => x.type === 'user').at(-1);
    return i?.type === 'user' ? send(i.text, undefined, resendable(i.attachments)) : Promise.resolve();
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
  return {
    state,
    send,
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
