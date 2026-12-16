// D-BotChat: a Bot's one canonical conversation, live against the gateway. History comes from session.transcript
// (newest page first, older pages when the list reaches its top); turns stream in keyed by admission_id and are
// swapped for the stored rows once message.complete says they are persisted, which is also how other surfaces'
// turns (Desktop, routine deliveries) appear. Approval / clarify prompts are answered from cards in the list.
// The + attaches photos and files (D-ChatRich) and the mic dictates into the box (D-ChatDictate, no voice chat).
// S-6: a prompt whose answer was lost stays on screen as uncertain and is only ever retried by hand, as the same
// submission (logic/submission.ts, shared with the normal chat). S-7: the reasoning as delivered folds under its
// turn, and the header's context ring opens the normal chat's context sheet (breakdown, compaction).
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, EmptyState, hapticLight, HeaderCircleButton, PrimaryButton, ScreenHeader, Spinner, TAB_ROW, Tap, useDockFoot, useKeyboardHeight } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { buildChatItems, openCanonicalChat, type ChatItem } from '../../hermes/bots/canonical-chat';
import { markSeen } from '../../hermes/bots/local-state';
import { canonicalIds } from '../../hermes/bots/roster';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { CanonicalPendingAdmission, StoredTranscriptResult, TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import { jsonRpcErrorReason } from '../../hermes/vendor/json-rpc-channel';
import type { BotsStackScreenProps } from '../../navigation/types';
import { useDraft, useReading } from '../../storage/use-drafts';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { useStepUp } from '../lock/use-step-up';
import { promptText, stageAttachments, type Attachment } from '../chat/logic/attachments';
import { compressSession, runCommand, uuid } from '../chat/logic/api';
import { carriedUsage, compactNote, eventUsage, type ContextUsage } from '../chat/logic/context';
import { useBusyQueue } from '../chat/hooks/useBusyQueue';
import { refusal } from '../chat/logic/queue';
import { BusyQueue } from '../chat/thread/BusyQueue';
import { useSlashCompletions } from '../chat/hooks/useSlashCompletions';
import { botCompletions, chatOnly, directiveStep, routeSlash, slashErrorText } from '../chat/logic/slash';
import { confirmSubmission, payloadFor, pendingFor, replayable, submitPayload, type Confirmation, type Ledger } from '../chat/logic/submission';
import { AttachMenu } from '../chat/thread/Attachments';
import { useRestoredContext } from '../chat/hooks/useRestoredContext';
import { ContextIndicator } from '../chat/thread/ContextIndicator';
import { ContextSheet } from '../chat/thread/ContextSheet';
import { isQuotaError } from '../rate-limits/logic';
import { useRateLimits } from '../rate-limits/useRateLimits';
import { DictationStatus } from '../chat/thread/DictateBar';
import { InputBar, useComposerDraft } from '../chat/thread/InputBar';
import { deviceIO } from '../chat/thread/pickers';
import { CommandRow } from '../chat/thread/Messages';
import { SlashCompletions } from '../chat/thread/SlashCompletions';
import { claimPending, queueCompletion, type CommandItem, type ToolPart } from '../chat/logic/thread';
import { ArtifactHost } from '../artifacts/Artifacts';
import { ToolDetailSheet } from '../chat/thread/ToolDetailSheet';
import { completeTail, markFrame, pendingTail, resumeState, resumeTail, settleTail, tailKey, type Mine, type ResumeMark, type Tail } from './chat-tail';
import { takeQuickSend } from './quick-send';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { guardMessage } from './bot-actions';
import { currentAccount } from '../../storage/account-data';
import { reportAttention, updateBotsLocal } from './bots-store';
import { ApprovalCard, BotTurn, ClarifyCard, DayMark, Notice, UserBubble, type Prompt, type Who } from './chat-parts';
import { useToast } from './Toast';
import { liveBotSession, useBot } from './use-bot';
import { liveFrame, newLive, type DetailTool, type Live, type Loose } from './live-turn';
import { toggleToolKeys } from './tool-summary';

const SEARCH_HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
const PAGE = 50;
/** Our own turn: `gen` (execution_generation) arrives with the submit answer or the turn's first frame. */
interface Own { submission: string; text: string; admission?: string; gen?: number; stopping?: boolean }
type UserRow = Extract<ChatItem, { kind: 'user' }> & { problem?: Mine['problem']; sub?: string; wire?: string };
type Row = Exclude<ChatItem, { kind: 'user' }> | UserRow | { kind: 'card'; key: string; card: Prompt }
  | { kind: 'command'; key: string; item: CommandItem };

const Gap = () => <View style={{ height: 20 }} />;
const sendError = (e: unknown) => (e instanceof Error && e.message === 'Test authority required' ? guardMessage(e)
  : e instanceof Error && /[\u3040-\u30ff]/.test(e.message) ? e.message : '送信できませんでした');
const resendable = (list?: Attachment[]) => (list ?? []).filter((a) => /^file:/.test(a.uri));

export function BotChatScreen({ navigation, route }: BotsStackScreenProps<'BotChat'>) {
  const { profile } = route.params;
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const dockBottom = keyboard || TAB_ROW + foot;
  const client = useHermesClient();
  const auth = useAuthState();
  const online = auth.state === 'connected';
  const bot = useBot(profile);
  const who: Who = useMemo(() => ({ row: bot.row, meta: bot.meta, name: bot.name }), [bot.row, bot.name]); // meta derives from row
  const { show: toast, node: toastNode } = useToast();
  // Under the test guard only the test Bot is opened for real; others are a read of their stored transcript.
  const canWrite = !TEST_PROFILE_ONLY || profile === TEST_PROFILE;

  const [phase, setPhase] = useState<'loading' | 'error' | 'ready'>('loading');
  const [history, setHistory] = useState<{
    rows: TranscriptMessage[]; cursor: string | null; sessionId: string | null;
  }>({ rows: [], cursor: null, sessionId: null });
  const { rows, cursor } = history;
  const [expandedTools, setExpandedTools] = useState(() => new Set<string>());
  const toggleTools = useCallback((keys: string[]) => setExpandedTools((old) => toggleToolKeys(old, keys)), []);
  const [liveStoredId, setLiveStoredId] = useState<string | null>(null);
  const [older, setOlder] = useState(false);
  const [tail, setTail] = useState<Tail[]>([]);
  const [cards, setCards] = useState<Prompt[]>([]);
  const [own, setOwnState] = useState<Own | null>(null);
  // S-7: the context window's fill, a turn the server reports running (any surface's), a compaction in flight,
  // and the lines a compaction leaves in the list (local, like the normal chat's command rows)
  const [usage, setUsage] = useState<ContextUsage | null>(null);
  const [contextEpoch, setContextEpoch] = useState(0);
  const [{ busy, generation }, setBusyState] = useState<{ busy: boolean; generation: number | null }>({ busy: false, generation: null });
  const [pending, setPending] = useState<CanonicalPendingAdmission[]>([]);
  const [sending, setSending] = useState(false);
  const sendLock = useRef(false);
  const [compacting, setCompacting] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [notes, setNotes] = useState<{ key: string; text: string }[]>([]);
  const { text, setText, entry } = useDraft(`bot:${profile}`);
  const [dockH, setDockH] = useState(72);
  const draft = useComposerDraft(toast);
  const textRef = useRef(text), draftItems = useRef(draft.items), draftPicking = useRef(draft.preparing);
  textRef.current = text; draftItems.current = draft.items; draftPicking.current = draft.preparing;

  const sid = useRef<string | undefined>(undefined);
  const [provider, setProvider] = useState<string | null>(null);
  const limits = useRateLimits({ profile, provider });
  const storedSid = useRef<string | null>(null);
  const sub = useRef<{ sid: string; id: string } | undefined>(undefined);
  const ownRef = useRef<Own | null>(null);
  const busyRef = useRef(false), compactingRef = useRef(false);
  // the session's CAS fences a compaction presents (snapshot, then session.info and the turns' frames)
  const fence = useRef<{ revision: number | null; generation: number | null }>({ revision: null, generation: null });
  // S-6: each submission id's exact payload (a retry replays it) and the admission it got
  const ledger = useRef<Ledger>(new Map());
  // the newest frame sequence seen per session (and its replay epoch: a restarted gateway counts from zero again).
  // A resume snapshot older than it does not undo what those frames told.
  const marks = useRef(new Map<string, ResumeMark>());
  const tailRef = useRef(tail), rowsRef = useRef(rows), cardsRef = useRef(cards), phaseRef = useRef(phase);
  tailRef.current = tail; rowsRef.current = rows; cardsRef.current = cards; phaseRef.current = phase;
  const gens = useRef(new Map<string, number>()); // admission → generation seen on its frames (they can beat the submit answer)
  const ended = useRef(new Set<string>()); // admissions whose message.complete arrived
  const stuck = useRef(new Set<string>()); // admissions published `unknown`: no message.complete will come
  const openSeq = useRef(0), alive = useRef(true), snapped = useRef(false);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const setOwn = useCallback((o: Own | null) => { ownRef.current = o; setOwnState(o); }, []);
  const setBusy = useCallback((v: boolean) => {
    busyRef.current = v;
    setBusyState({ busy: v, generation: v ? fence.current.generation : null });
  }, []);
  const markMine = useCallback((key: string, problem: Mine['problem']) =>
    setTail((t) => t.map((x) => (x.t === 'mine' && x.key === key ? { ...x, problem, held: false, reserved: false } : x))), []);
  const detach = useCallback((s: { sid: string; id: string }) => {
    void client.writeRpc('session.detach', { session_id: s.sid, subscription_id: s.id, profile }).catch(() => {});
  }, [client, profile]);
  const markRead = useCallback(() => {
    const owner = currentAccount();
    void client.refreshProfiles().catch(() => client.getSnapshot().profiles).then((all) => {
      if (owner !== currentAccount()) return;
      const row = all.find((r) => r.name === profile);
      if (row) return updateBotsLocal((s) => markSeen(s, profile, row.canonical_session?.message_count ?? 0, Date.now()));
    }).catch(() => {});
  }, [client, profile]);

  const finish = useCallback((o: Own) => {
    setOwn(null);
    setTail((t) => t.map((x) => (x.t === 'mine' && x.key === o.submission ? { ...x, done: true } : x)));
  }, [setOwn]);
  /** The newest page. An open replaces the list; a reload merges it over the loaded rows (or replaces them when
   *  they no longer meet) and drops the live turns that had ended before the read: their rows are in it now. */
  const load = useCallback(async (id: string, fresh: boolean) => {
    const owner = storedSid.current;
    const settled = new Set(tailRef.current.filter((x) => 'done' in x && x.done).map(tailKey));
    const res = await client.readRpc<StoredTranscriptResult>('session.transcript', { session_id: id, limit: PAGE, order: 'latest', profile });
    if (id !== sid.current || owner !== storedSid.current) return;
    const page = res.rows as TranscriptMessage[];
    const first = page.find((r) => r.row_id != null)?.row_id;
    setHistory((old) => {
      if (!fresh && old.sessionId === owner && first != null && old.rows.some((r) => r.row_id != null && r.row_id >= first))
        return { ...old, rows: [...old.rows.filter((r) => r.row_id != null && r.row_id < first), ...page] };
      return { rows: page, cursor: res.next_cursor, sessionId: owner };
    });
    setTail((t) => settleTail(t, page, settled, fresh));
    // under the tab bar this chat stays mounted behind other tabs: what arrives there is not read until it shows
    if (navigation.isFocused()) markRead();
  }, [client, profile, markRead, navigation]);
  // back in view: what loaded meanwhile is read now (the first open reads from load, once the transcript is in)
  useFocusEffect(useCallback(() => { if (phaseRef.current === 'ready') markRead(); }, [markRead]));

  const loadOlder = useCallback(async () => {
    const id = sid.current;
    if (!id || !cursor || older || history.sessionId !== storedSid.current) return;
    setOlder(true);
    try {
      const res = await client.readRpc<StoredTranscriptResult>('session.transcript', { session_id: id, cursor, limit: PAGE, order: 'latest', profile });
      if (id !== sid.current || history.sessionId !== storedSid.current) return;
      setHistory((old) => {
        const have = new Set(old.rows.map((r) => r.row_id));
        const earlier = (res.rows as TranscriptMessage[]).filter((r) => r.row_id == null || !have.has(r.row_id));
        return { ...old, rows: [...earlier, ...old.rows], cursor: res.next_cursor };
      });
    } catch { /* reaching the top again retries */ } finally { setOlder(false); }
  }, [client, profile, cursor, older, history.sessionId]);

  // A reservation never owns the stop button. Only a started input in this session's ledger can take it.
  const publishPending = useCallback((session: string, list: CanonicalPendingAdmission[], running: boolean) => {
    setPending(list);
    const stored = rowsRef.current;
    setTail((t) => pendingTail(t, list, stored));
    for (const p of list) {
      const key = p?.input_id;
      if (typeof key !== 'string' || p.automation) continue;
      const entry = ledger.current.get(key);
      if (entry?.session !== session) continue;
      const admission = p.admission_id;
      if (admission) entry.admission = admission;
      const cur = ownRef.current;
      if (admission && p.status === 'unknown') {
        stuck.current.add(admission);
        if (cur?.submission === key) {
          setOwn(null);
          setTail((t) => t.map((x) => x.t === 'live' && x.id === admission ? { ...x, done: true } : x));
        }
        markMine(key, 'uncertain');
      } else if (p.status === 'queued' || p.steering) {
        if (cur?.submission === key) setOwn(null);
      } else if (running && p.status === 'started' && admission && !ended.current.has(admission) && !stuck.current.has(admission)) {
        setOwn({ ...(cur?.submission === key && cur), submission: key, text: entry.payload.text, admission,
          gen: p.execution_generation ?? gens.current.get(admission) });
      }
    }
  }, [markMine, setOwn]);

  const open = useCallback(async () => {
    const g = ++openSeq.current;
    // what this open's snapshot may judge: a send started while it reads keeps its own bubble and turn
    const seen = new Set(tailRef.current.map(tailKey)), o = ownRef.current;
    try {
      let id: string | undefined, storedId: string | undefined;
      if (canWrite) {
        const snap = await openCanonicalChat({ listProfiles: () => client.refreshProfiles(),
          write: <T,>(m: string, p: Record<string, unknown>) => client.writeRpc<T>(m, p) }, profile);
        const next = { sid: snap.session_id, id: snap.subscription_id };
        if (!alive.current) return detach(next);
        // A re-open (replay gap, reconnect) replaces the subscription; the old one goes (best-effort: a dropped
        // socket took it already).
        if (sub.current && sub.current.id !== next.id) detach(sub.current);
        sub.current = next;
        liveBotSession.set(profile, next.sid);
        if (g !== openSeq.current) return;
        // S-6: prompts of ours whose answer was lost, and our own turn when it had no answer yet or ended while we
        // were away, are matched by pending[].input_id, else asked about by admission (prompt.receipt). Never resent.
        const ask = tailRef.current.filter((x): x is Mine => x.t === 'mine' && seen.has(tailKey(x))
          && (x.problem === 'uncertain' || (x.key === o?.submission && (!snap.running || !o.admission || !pendingFor(snap.pending, x.key)))));
        const checked = new Map<string, Confirmation>(await Promise.all(ask.map(async (x) => [x.key, await confirmSubmission(client,
          snap.session_id, x.key, ledger.current.get(x.key)?.admission ?? (x.key === o?.submission ? o.admission : undefined),
          snap.pending, profile)] as const)));
        if (g !== openSeq.current) return;
        for (const [key, c] of checked) {
          const entry = ledger.current.get(key);
          if (entry && c.admission && entry.session === snap.session_id) entry.admission = c.admission;
        }
        // The gateway streams the session before it answers the resume: frames newer than the snapshot
        // (last_sequence) already told what ran or ended since, so its running / pending do not undo them.
        const { idle, list, started, revision, generation } = resumeState(snap, marks.current.get(snap.session_id));
        const over = (admission?: string) => !!admission && (ended.current.has(admission) || stuck.current.has(admission));
        id = snap.session_id;
        storedId = snap.stored_session_id;
        snapped.current = true;
        setCards(snap.prompts ?? []);
        fence.current = { revision: revision ?? null, generation: generation ?? null };
        setBusy(!idle);
        setProvider(snap.info?.provider ?? null);
        // a resume without usage keeps this session's last reading; another session's never carries over
        const carried = carriedUsage(snap.info?.usage);
        if (carried !== undefined) setUsage(carried); else if (sid.current !== snap.session_id) setUsage(null);
        setTail((t) => resumeTail(t, seen, idle, started, list, checked));
        const cur = ownRef.current;
        if (cur && cur.submission !== o?.submission) { /* sent during this open: its own answer settles it */ }
        else if (idle) setOwn(null);
        else if (cur) {
          const c = checked.get(cur.submission), admission = cur.admission ?? c?.admission;
          const gen = cur.gen ?? c?.generation ?? list?.find((a) => a.admission_id === admission)?.execution_generation;
          if (c?.outcome === 'failed') setOwn(null);
          else if (over(admission) || c?.result?.status === 'terminal' || (started && admission && started !== admission))
            finish({ ...cur, admission });
          else if (admission !== cur.admission || gen !== cur.gen) setOwn({ ...cur, admission, gen: typeof gen === 'number' ? gen : undefined });
        } else {
          // a prompt of ours confirmed pending is our turn again (stop, and its message.complete settles it)
          const mine = [...checked].find(([, c]) => c.result?.status === 'started' && !c.result.steering && !over(c.admission));
          const x = mine && tailRef.current.find((v) => v.t === 'mine' && v.key === mine[0]);
          if (mine && x?.t === 'mine') setOwn({ submission: x.key, text: x.text, admission: mine[1].admission, gen: mine[1].generation ?? undefined });
        }
        publishPending(id, list, !idle);
      } else {
        const row = (await client.refreshProfiles()).find((r) => r.name === profile);
        if (g !== openSeq.current) return;
        id = row ? canonicalIds(row)[0] : undefined;
      }
      const owner = storedId || id || null;
      if (sid.current !== id || storedSid.current !== owner) {
        // Keep the old transcript visible but inert until a page for the new session arrives.
        sid.current = id;
        storedSid.current = owner;
        setExpandedTools(new Set());
        setHistory((old) => ({ rows: id ? old.rows : [], cursor: null, sessionId: null }));
        setLiveStoredId(owner);
        setTail((t) => t.filter((x) => x.t !== 'live' && x.t !== 'sent'));
      }
      if (id) await load(id, true);
      if (g === openSeq.current) setPhase('ready');
    } catch {
      if (g !== openSeq.current || !alive.current) return;
      if (phaseRef.current === 'ready') toast('Bot Chat を開けませんでした'); else setPhase('error');
    }
  }, [canWrite, client, profile, detach, load, setOwn, setBusy, finish, toast, publishPending]);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    alive.current = true;
    void open();
    return () => {
      alive.current = false;
      openSeq.current++;
      clearTimeout(reloadTimer.current);
      if (sub.current) detach(sub.current);
      if (liveBotSession.get(profile) === sub.current?.sid) liveBotSession.delete(profile);
      sub.current = undefined;
      markRead();
      if (!cardsRef.current.length) reportAttention(profile, false);
    };
  }, [open, detach, markRead, profile]);

  // Back from a dropped connection: the subscription went with the socket, so resume and reload.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) void open();
    wasOnline.current = online;
  }, [online, open]);

  useEffect(() => {
    if (snapped.current) {
      const c = cards[0];
      reportAttention(profile, cards.length > 0, c ? c.question || c.description || c.command || '' : '', c?.kind === 'clarify');
    }
  }, [cards, profile]);

  const live = useCallback((id: string, fn: (l: Live) => Live) => setTail((t) => {
    const i = t.findIndex((x) => x.t === 'live' && x.id === id);
    if (i < 0) return [...t, { ...fn(newLive(id, Date.now() / 1000)), t: 'live' }];
    const next = t.slice();
    next[i] = { ...fn(t[i] as Live), t: 'live' };
    return next;
  }), []);

  useEffect(() => client.onEvent((e) => {
    if (e.profile && e.profile !== profile) return;
    const p = (e.payload ?? {}) as Loose, id = e.admission_id, o = ownRef.current, type: string = e.type;
    if (queueCompletion(e)) return;
    // Mark before the session check: the first open's frames may beat the answer naming its session.
    if (e.session_id) {
      const mark = markFrame(marks.current.get(e.session_id), e);
      if (mark) marks.current.set(e.session_id, mark);
    }
    if (!sid.current || e.session_id !== sid.current) return;
    if (id && typeof e.execution_generation === 'number') {
      gens.current.set(id, e.execution_generation);
      if (fence.current.generation !== e.execution_generation) {
        fence.current.generation = e.execution_generation;
        if (busyRef.current) setBusy(true);
      }
      if (o?.admission === id && o.gen !== e.execution_generation) setOwn({ ...o, gen: e.execution_generation });
    }
    // a turn's late (replayed) complete must not put back what a newer reading replaced
    const u = e.type === 'message.complete' && id && ended.current.has(id) ? undefined : eventUsage(e.type, p);
    if (u !== undefined) setUsage(u);
    if (type === 'session.usage' && u === null) setContextEpoch(epoch => epoch + 1);
    if (type === 'session.info' && p.provider !== undefined) setProvider(p.provider);
    // a mutation elsewhere (session.updated) or a turn's pending publish (session.info) moves the CAS fences
    if (type === 'session.info' || type === 'session.updated') {
      if (typeof p.revision === 'number') fence.current.revision = p.revision;
      if (typeof p.execution_generation === 'number') fence.current.generation = p.execution_generation;
      // an unsequenced (stale) info cannot start a turn again
      if (typeof p.running === 'boolean' && !(p.running && e.seq === undefined)) setBusy(p.running);
      else if (busyRef.current && typeof p.execution_generation === 'number') setBusy(true);
      if (Array.isArray(p.pending)) publishPending(sid.current, p.pending, e.seq !== undefined && p.running !== false);
    }
    switch (e.type) {
      case 'message.start': case 'message.delta': case 'reasoning.delta':
      case 'tool.start': case 'tool.progress': case 'tool.complete':
        if (id && (!e.type.startsWith('tool.') || p.tool_id)) {
          if (e.type === 'message.start' && !ended.current.has(id)) {
            setPending((list) => claimPending(list, id, e.execution_generation));
            setBusy(true);
          }
          const at = Date.now(), type = e.type;
          live(id, (l) => liveFrame(l, type, p, at));
        }
        break;
      case 'message.complete':
        setBusy(false);
        if (id) { ended.current.add(id); setTail((t) => completeTail(t, id)); }
        if (o && (!id || o.admission === id)) {
          finish(o);
          if (p.status === 'error') toast('応答を作れませんでした');
        }
        clearTimeout(reloadTimer.current);
        reloadTimer.current = setTimeout(() => { if (sid.current) load(sid.current, false).catch(() => {}); }, 150);
        break;
      case 'approval.request': case 'clarify.request':
        if (p.prompt_id) {
          const card: Prompt = { kind: e.type === 'approval.request' ? 'approval' : 'clarify', prompt_id: p.prompt_id,
            execution_generation: p.execution_generation ?? e.execution_generation ?? 0, choices: Array.isArray(p.choices) ? p.choices : [],
            command: p.command, description: p.description, question: p.question, multi_select: p.multi_select };
          setCards((cs) => [...cs.filter((c) => c.prompt_id !== card.prompt_id), card]);
        }
        break;
      case 'approval.settled': case 'clarify.settled':
        setCards((cs) => cs.filter((c) => c.prompt_id !== p.prompt_id));
        break;
      case 'session.replay_gap':
        void openRef.current();
        break;
    }
  }), [client, profile, live, finish, load, setOwn, setBusy, publishPending, toast]);

  /** `retry`: an unsent bubble sent again. `same` (uncertain): its submission id replayed with exactly what it was
   *  sent with into the session it went to (S-6: the server dedupes it to the admission it may already have; nothing
   *  is staged or uploaded again). Otherwise (failed) the bubble goes as a new submission. */
  const send = useCallback(async (value: string, fromInput: boolean, attachments: Attachment[] = [], retry?: { key: string; same: boolean }, wire?: string) => {
    const id = sid.current, current = (): Own | null => ownRef.current; // read afresh after each await
    const again = retry?.same ? retry.key : undefined;
    const reserve = !!current() || busyRef.current || tailRef.current.some((x) => x.t === 'live' && !x.done);
    if (!canWrite || !(value || attachments.length) || !id || sendLock.current || (current() && !fromInput) || compactingRef.current
      || (again && !(ledger.current.has(again) && replayable(ledger.current, again, id)))) return;
    const submission = again ?? `hermate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const o: Own = { submission, text: value };
    sendLock.current = true;
    setSending(true);
    if (!reserve) setOwn(o);
    if (again) setTail((t) => t.map((x) => (x.t === 'mine' && x.key === again ? { ...x, problem: undefined, held: true, reserved: reserve } : x)));
    else {
      // a refused bubble sent again is a new prompt: it moves to the end, after what was sent meanwhile
      const after = rowsRef.current.reduce((m, r) => Math.max(m, r.row_id ?? -1), -1);
      setTail((t) => [...(retry ? t.filter((x) => !(x.t === 'mine' && x.key === retry.key)) : t),
        { t: 'mine', key: submission, text: value, wire, done: false, after, held: true, reserved: reserve, ...(attachments.length && { attachments }) }]);
    }
    if (fromInput) { setText(''); draft.clear(); }
    try {
      // D-ChatRich: staged on the canonical session first (image.attach_bytes / file-upload + file.attach)
      const payload = await payloadFor(ledger.current, submission, async () => {
        const staged = await stageAttachments(client, profile, id, attachments, deviceIO);
        return { text: promptText(wire ?? value, staged), attachments: staged.attachments };
      });
      const r = await submitPayload(client, id, submission, payload, ledger.current, profile);
      // A pending update may have already confirmed this submission (or even started a queued turn).
      if (r.outcome === 'uncertain' && !r.admission && current()?.submission === submission && current()?.admission) return;
      // uncertain: the answer was lost and it may have been admitted, so it is never sent again by itself.
      // A replay the server answers as refused leaves the bubble failed (retried as a new prompt).
      if (r.outcome === 'uncertain' || (r.outcome === 'failed' && again)) {
        if (current()?.submission === submission) setOwn(null);
        const problem = r.outcome;
        setTail((t) => t.map((x) => x.t === 'mine' && x.key === submission && x.held
          ? { ...x, problem, held: false, reserved: false } : x));
        return;
      }
      if (r.outcome === 'failed') throw Error('送信できませんでした');
      // admitted: from now on its stored row may settle it
      const queued = r.result.status === 'queued';
      setTail((t) => t.map((x) => (x.t === 'mine' && x.key === submission && x.held ? { ...x, held: false, reserved: queued } : x)));
      if (queued) {
        if (current()?.submission === submission && !current()?.admission) setOwn(null);
        return;
      }
      if (sid.current !== id || (current()?.submission !== submission && (!reserve || current()))) return;
      const admission = r.admission;
      const next: Own = { ...o, admission, gen: r.generation ?? (admission ? gens.current.get(admission) : undefined) };
      // a replay of a turn that already ended answers terminal: its rows are stored, no frame will come
      if (!admission || ended.current.has(admission) || r.result.status === 'terminal') {
        finish(next);
        if (r.result.status === 'terminal') {
          clearTimeout(reloadTimer.current);
          reloadTimer.current = setTimeout(() => { if (sid.current) load(sid.current, false).catch(() => {}); }, 150);
        }
      } else setOwn(next);
    } catch (e) {
      if (isQuotaError(e)) limits.refreshOnQuota();
      if (current()?.submission === submission) setOwn(null);
      const reason = jsonRpcErrorReason(e);
      const problem = reserve && typeof reason === 'string' ? refusal(reason) : null;
      toast(problem?.message ?? sendError(e));
      if (problem?.stale) void openRef.current();
      // Keep retries and command prompts (the input cannot restore a skill body) on their bubbles.
      if (retry || wire != null) return markMine(submission, again ? 'uncertain' : 'failed');
      ledger.current.delete(submission);
      setTail((t) => t.filter((x) => !(x.t === 'mine' && x.key === submission)));
      // the failed words and attachments go back together, and only into an untouched box
      if (fromInput && !textRef.current.trim() && !draftItems.current.length && !draftPicking.current) { setText(value); draft.restore(attachments); }
    } finally {
      sendLock.current = false;
      setSending(false);
    }
  }, [canWrite, client, profile, finish, load, setOwn, markMine, toast, draft.clear, draft.restore, limits.refreshOnQuota]);
  /** S-6's 再送信: an uncertain prompt replays its own submission; a refused one goes as a new prompt (its local
   *  attachments staged again). */
  const retryMine = useCallback((key: string) => {
    const x = tailRef.current.find((v): v is Mine => v.t === 'mine' && v.key === key);
    if (!x?.problem || ownRef.current || compactingRef.current || !sid.current) return;
    if (x.problem === 'uncertain') void send(x.text, false, x.attachments ?? [], { key, same: true });
    else {
      ledger.current.delete(key);
      void send(x.text, false, resendable(x.attachments), { key, same: false }, x.wire);
    }
  }, [send]);
  const dropMine = useCallback((key: string) => {
    ledger.current.delete(key);
    setTail((t) => t.filter((v) => !(v.t === 'mine' && v.key === key)));
  }, []);

  const stop = useCallback(async () => {
    const o = ownRef.current, id = sid.current;
    if (!o || o.gen == null || o.stopping || !id) return;
    setOwn({ ...o, stopping: true });
    try { await client.writeRpc('session.interrupt', { session_id: id, profile, execution_generation: o.gen }); } catch (e) {
      const cur = ownRef.current;
      if (cur?.submission === o.submission) setOwn({ ...cur, stopping: false });
      toast(e instanceof Error && e.message === 'Test authority required' ? guardMessage(e) : '停止できませんでした');
    }
  }, [client, profile, setOwn, toast]);

  const authorize = useStepUp(profile, client);
  const respond = useCallback(async (card: Prompt, value: string) => {
    const id = sid.current;
    if (!id) return;
    const approval = card.kind === 'approval';
    if (approval && value === 'always' && !await authorize('ツールの実行を常に許可する', () =>
      alive.current && id === sid.current && cardsRef.current.includes(card))) return;
    try {
      await client.writeRpc(approval ? 'approval.respond' : 'clarify.respond', { session_id: id, profile,
        execution_generation: card.execution_generation, prompt_id: card.prompt_id, [approval ? 'choice' : 'answer']: value });
      setCards((cs) => cs.filter((c) => c.prompt_id !== card.prompt_id));
    } catch (e) { toast(sendError(e)); }
  }, [client, profile, toast, authorize]);

  // A turn running anywhere (ours, another surface's, or one the server reports) makes the server refuse a compaction.
  const running = !!own || busy || tail.some((x) => x.t === 'live' && !x.done);
  const contextSession = canWrite && phase === 'ready' ? sid.current ?? null : null;
  const { displayUsage, breakdown, loading: contextLoading } = useRestoredContext({
    sessionId: contextSession, profile, connected: online, running, compacting, contextEpoch, liveUsage: usage, visible: contextOpen,
  });
  const queue = useBusyQueue({
    transport: client, sessionId: sid.current ?? null, profile, ledger: ledger.current, pending,
    runningGeneration: running ? generation ?? own?.gen ?? null : null,
    disabled: !canWrite || !online || phase !== 'ready' || compacting, refresh: () => void openRef.current(),
  });
  /** S-7: session.mutate compress against the session's revision and generation (no retry: the paid summary ran
   *  before a conflict is found), as the context sheet's button. The conversation goes on in a new stored segment,
   *  so the canonical session, its transcript and the unread mark (its message count) are read again after it. */
  const compact = useCallback(async (focus = '', report?: (text: string, tone: CommandItem['tone']) => void): Promise<boolean> => {
    const id = sid.current;
    if (!id || !canWrite || compactingRef.current || sendLock.current || ownRef.current || busyRef.current
      || tailRef.current.some((x) => x.t === 'live' && !x.done)) {
      report?.('応答または圧縮の実行中は圧縮できません', 'error');
      return false;
    }
    compactingRef.current = true;
    setCompacting(true);
    const note = report ?? ((text: string) => setNotes((n) => [...n, { key: 'note:' + Date.now().toString(36) + n.length, text }]));
    try {
      const r = await compressSession(client, id, focus, { ...fence.current }, profile);
      if (!alive.current) return false;
      // `--preview`: a read-only report, nothing changed
      if (r.status === 'preview') {
        note((Array.isArray(r.lines) && r.lines.join('\n')) || '（出力はありません）', 'ok');
        return true;
      }
      const done = compactNote(r);
      note(done.text, done.ok ? 'ok' : 'error');
      if (r.status !== 'noop') await openRef.current();
      markRead();
      return done.ok;
    } catch (e) {
      if (alive.current) {
        note(slashErrorText(e), 'error');
        // a refused compaction (another surface moved the session) takes the resume's fresh fences
        void openRef.current();
      }
      return false;
    } finally {
      compactingRef.current = false;
      if (alive.current) setCompacting(false);
    }
  }, [client, profile, canWrite, markRead]);

  const dismissCommand = useCallback((id: string) => setTail((t) => t.filter((x) => x.t !== 'command' || x.item.id !== id)), []);
  const runSlash = useCallback(async function run(line: string, depth = 0, id = 'cmd:' + uuid()): Promise<void> {
    const session = sid.current, route = routeSlash(line);
    if (!canWrite || !session || !route) return dismissCommand(id);
    const note = (text: string, tone: CommandItem['tone'] = 'ok') => {
      const item: CommandItem = { type: 'command', id, command: line, text, tone };
      setTail((t) => t.some((x) => x.t === 'command' && x.item.id === id)
        ? t.map((x) => x.t === 'command' && x.item.id === id ? { ...x, item } : x)
        : [...t, { t: 'command', item }]);
    };
    if (chatOnly(route)) return note('Bot Chat では新しい会話を始められません', 'error');
    if (route.kind === 'native') {
      if (route.action === 'compact') {
        note('実行しています…', 'pending');
        await compact(route.arg, note);
        return;
      }
      if (route.action === 'stop' && !ownRef.current) return note('止める応答はありません');
      if (depth) dismissCommand(id);
      if (route.action === 'model') navigation.navigate('ModelPicker', { scope: 'bot', profile });
      else if (route.action === 'stop') await stop();
      return;
    }
    note('実行しています…', 'pending');
    try {
      const step = directiveStep(await runCommand(client, session, route.name, route.arg, profile), line, route.arg);
      if (!alive.current || sid.current !== session) return dismissCommand(id);
      if (step.kind === 'show') return note(step.text, step.tone);
      if (step.kind === 'alias') {
        if (depth >= 4) throw Error('コマンドの別名が循環しています');
        return run(step.line, depth + 1, id);
      }
      if (step.kind === 'send' && (sendLock.current || ownRef.current || busyRef.current || compactingRef.current)) {
        note('応答または圧縮の実行中は送れません。終わってからもう一度送ってください', 'error');
        return setText((v) => v || line);
      }
      if (step.notice) note(step.notice); else dismissCommand(id);
      if (step.kind === 'prefill') setText((v) => v || step.text);
      else await send(step.display, false, [], undefined, step.message);
    } catch (e) {
      note(slashErrorText(e), 'error');
    }
  }, [canWrite, client, profile, navigation, compact, stop, send, dismissCommand]);

  const held = useRef<string | undefined>(undefined);
  useEffect(() => { held.current ??= takeQuickSend(profile); }, [profile]);
  useEffect(() => {
    const value = held.current;
    if (!value || (canWrite && phase === 'loading')) return;
    held.current = undefined;
    const ready = phase === 'ready' && sid.current && canWrite && online;
    // A restored draft counts as typed words: the quick send goes in front of it instead of clearing it.
    if (ready && routeSlash(value.trimStart())) void runSlash(value.trim());
    else if (ready && !ownRef.current && !busyRef.current && !textRef.current && !draftItems.current.length && !draftPicking.current) void send(value, true, []);
    else setText((v) => v ? `${value}\n${v}` : value);
  }, [phase, canWrite, online, send, runSlash]);

  const base = useMemo(() => buildChatItems(rows, new Date()), [rows]);
  const data = useMemo(() => {
    const list: Row[] = [...base];
    let olderCommands = 0;
    for (const x of tail) {
      if (x.t === 'mine' && x.reserved) continue;
      if (x.t === 'sent') {
        const i = list.findIndex((v) => v.kind === 'user' && v.key === x.key);
        const row = list[i];
        if (row?.kind === 'user' && x.wire != null) list[i] = { ...row, text: x.text, wire: x.wire };
        continue;
      }
      if (x.t === 'command') {
        // An anchor outside the newest page (or before compaction) predates the visible transcript.
        const i = x.before ? list.findIndex((v) => v.key === x.before) : list.length;
        list.splice(i < 0 ? olderCommands++ : i, 0, { kind: 'command', key: x.item.id, item: x.item });
        continue;
      }
      list.push(x.t === 'mine' ? { kind: 'user', key: 'mine:' + x.key, text: x.text, wire: x.wire, attachments: x.attachments, ...(x.problem && { problem: x.problem, sub: x.key }) }
        : { kind: 'bot', key: 'live:' + x.id, ts: x.ts, text: x.started ? x.text : '', tools: x.tools, live: !x.done,
          thinking: x.thinking, thinkingDone: x.thinkingDone || x.done });
    }
    for (const n of notes) list.push({ kind: 'notice', key: n.key, text: n.text });
    for (const card of cards) list.push({ kind: 'card', key: 'card:' + card.prompt_id, card });
    return list.reverse(); // newest first for the inverted list
  }, [base, tail, notes, cards]);
  const [toolKey, setToolKey] = useState<string | null>(null);
  const detail = useMemo((): ToolPart | null => {
    if (toolKey) for (const row of data) {
      const t: DetailTool | undefined = row.kind === 'bot' ? row.tools.find((v) => v.key === toolKey) : undefined;
      if (t) return { type: 'tool', toolId: t.key, name: t.name, args: t.args, preview: t.label, progress: t.progress ?? '',
        output: t.output ?? '', exitCode: t.exitCode, startedAt: t.startedAt ?? null, endedAt: t.endedAt ?? null, status: !t.done ? 'running' : t.failed ? 'error' : 'done' };
    }
    return null;
  }, [data, toolKey]);
  // Persisting a turn replaces live tool IDs with transcript row IDs; keep its open detail until dismissed.
  const lastDetail = useRef<ToolPart | null>(null);
  useEffect(() => { if (detail || !toolKey) lastDetail.current = detail; }, [detail, toolKey]);
  const list = useRef<FlatList<Row>>(null);
  const [search, setSearch] = useState(false), [query, setQuery] = useState(''), [hit, setHit] = useState(0);
  const reading = useReading(entry, list, data, phase === 'ready', search);
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? data.flatMap((r, i) => (r.kind === 'user' || r.kind === 'bot') && r.text.toLowerCase().includes(q) ? [i] : []) : [];
  }, [query, data]);
  const pos = Math.min(hit, hits.length - 1), index = hits[pos], highlight = data[index]?.key;
  const retryScroll = useRef<ReturnType<typeof setTimeout>>(undefined), retries = useRef(0);
  useEffect(() => {
    retries.current = 0;
    if (index !== undefined) list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    return () => clearTimeout(retryScroll.current);
  }, [index, highlight]);
  const closeSearch = useCallback(() => { setSearch(false); setQuery(''); setHit(0); }, []);
  useEffect(() => {
    if (!search) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) return false;
      closeSearch(); return true;
    });
    return () => sub.remove();
  }, [search, closeSearch, navigation]);
  // The copy / regenerate row goes under the newest Bot turn once it has finished. A routine's result has no
  // prompt of the person's to send again.
  const { lastBot, regenFrom } = useMemo(() => {
    const i = data.findIndex((x) => x.kind === 'bot');
    const botItem = data[i], before = data.slice(i + 1).find((x) => x.kind === 'user' || x.kind === 'bot');
    return { lastBot: botItem?.kind === 'bot' && !botItem.live ? botItem.key : undefined,
      regenFrom: botItem?.kind === 'bot' && !botItem.routine && before?.kind === 'user' ? before : undefined };
  }, [data]);
  // shortcut: "regenerate" re-submits the previous user text (and its local attachments) as a new turn; the
  // transcript keeps the earlier reply. A prompt whose attachments are only on the server is not offered again.
  const regenAttachments = useMemo(() => resendable(regenFrom?.attachments), [regenFrom]);
  const regen = useCallback(() => {
    // a skill turn read back from the transcript shows its invocation (`/work …`): run it again, never send it as is
    if (regenFrom?.skill && regenFrom.wire == null) void runSlash(regenFrom.text);
    else if (regenFrom) void send(regenFrom.text, false, regenAttachments, undefined, regenFrom.wire);
  }, [regenFrom, regenAttachments, send, runSlash]);
  const canRegen = canWrite && online && !running && !sending && !!regenFrom && regenAttachments.length === (regenFrom.attachments?.length ?? 0)
    && !!(regenFrom.text || regenAttachments.length);
  const openRoutines = useCallback(() => navigation.navigate('Routines', { profile }), [navigation, profile]);
  const canResend = canWrite && online && phase === 'ready' && !own && !sending && !compacting;

  const renderItem = useCallback(({ item }: { item: Row }) => {
    switch (item.kind) {
      case 'day': return <DayMark label={item.label} />;
      case 'user': {
        const sub = item.sub, problem = item.problem;
        if (!sub || !problem) return <UserBubble highlighted={item.key === highlight} text={item.text} attachments={item.attachments} />;
        // an uncertain one is replayed only into the session it went to; after a switch it can only be dismissed
        const here = ledger.current.has(sub) && !!sid.current && replayable(ledger.current, sub, sid.current);
        const canRetry = canResend && (problem === 'uncertain' ? here : resendable(item.attachments).length === (item.attachments?.length ?? 0));
        return <UserBubble highlighted={item.key === highlight} text={item.text} attachments={item.attachments} problem={problem}
          canRetry={canRetry} onRetry={() => retryMine(sub)} onDelete={problem === 'failed' || !here ? () => dropMine(sub) : undefined} />;
      }
      case 'notice': return <Notice text={item.text} />;
      case 'command': return <CommandRow item={item.item} onDismiss={dismissCommand} />;
      case 'card': return item.card.kind === 'approval'
        ? <ApprovalCard card={item.card} onAnswer={(v) => respond(item.card, v)} />
        : <ClarifyCard card={item.card} who={who} onAnswer={(v) => respond(item.card, v)} />;
      default: {
        const actions = item.key === lastBot;
        // A completed live turn still has live=false until its transcript row replaces it.
        const sessionId = item.live !== undefined ? liveStoredId : history.sessionId;
        return <BotTurn profile={profile} sessionId={sessionId} expanded={item.tools.some((tool) => expandedTools.has(tool.key))} onToggleTools={toggleTools}
          highlighted={item.key === highlight} onTool={setToolKey} item={item} who={who} actions={actions} onRegen={actions && canRegen ? regen : undefined} onRoutine={openRoutines} />;
      }
    }
  }, [who, profile, liveStoredId, history.sessionId, expandedTools, toggleTools, dismissCommand, lastBot, canRegen, regen, openRoutines, respond, highlight, canResend, retryMine, dropMine]);

  const room = dockH + 8 + dockBottom;
  const typed = text.trim() !== '';
  const slashLine = routeSlash(text.trimStart()) ? text.trim() : null;
  // Completion uses the canonical live session, not its current stored transcript segment.
  const slash = useSlashCompletions(canWrite && sid.current ? text : '', sid.current, profile);
  const completions = botCompletions(slash.items, slash.replaceFrom);
  const canSend = online && phase === 'ready' && !!sid.current && canWrite
    && (!!slashLine || ((typed || draft.items.length > 0) && !draft.preparing && !compacting && !sending));
  const submit = () => { if (canSend) void send(text.trim(), true, draft.items); };
  const stoppable = online && own?.gen != null && !own.stopping;
  const reconnecting = auth.state === 'connecting' || auth.state === 'reconnecting';
  const retry = () => {
    if (auth.state === 'offline') return void client.reconnect().catch(() => {});
    setPhase('loading');
    void open();
  };

  return (
    <ArtifactHost><View style={{ flex: 1, backgroundColor: theme.bg }}>
      {phase === 'ready' && data.length ? (
        <FlatList
          ref={list} inverted showsVerticalScrollIndicator={false}
          {...reading.props}
          onScrollToIndexFailed={({ index: missed, averageItemLength }) => {
            if (reading.onFailed({ index: missed, averageItemLength })) return;
            if (missed !== index || retries.current++ >= 4) return;
            list.current?.scrollToOffset({ offset: missed * averageItemLength, animated: false });
            clearTimeout(retryScroll.current);
            retryScroll.current = setTimeout(() => list.current?.scrollToIndex({ index: missed, viewPosition: 0.5, animated: false }), 100);
          }}
          data={data}
          keyExtractor={(x) => x.key}
          renderItem={renderItem}
          ItemSeparatorComponent={Gap}
          onEndReached={() => void loadOlder()}
          onEndReachedThreshold={0.6}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          // inverted: paddingTop is the room above the dock, paddingBottom the room under the header
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: room, paddingBottom: top + (search ? 116 : 72) }}
          ListFooterComponent={older ? <View style={{ height: 44, alignItems: 'center', justifyContent: 'center' }}><Spinner size={20} /></View> : undefined}
        />
      ) : phase === 'ready' ? (
        <EmptyState
          mark={<View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ marginBottom: 4 }}><BotAvatar row={bot.row} meta={bot.meta} size={96} /></View>}
          title={bot.name} body={bot.tag || undefined} style={{ paddingTop: top + 64, paddingBottom: room }} />
      ) : phase === 'error' ? (
        <EmptyState icon="circle-alert" title="Bot Chat を開けませんでした" style={{ paddingTop: top + 64, paddingBottom: room }}>
          <PrimaryButton label="再試行" icon="refresh-cw" onPress={retry} style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
        </EmptyState>
      ) : (
        <View accessible accessibilityLabel="読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Spinner size={24} /></View>
      )}

      {draft.dictation ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: room + 4, alignItems: 'center' }}>
          <DictationStatus phase={draft.dictation} />
        </View>
      ) : null}

      {!keyboard ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: dockBottom + 2, backgroundColor: theme.bg }} /> : null}
      <View pointerEvents="box-none" onLayout={(e) => setDockH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', left: 0, right: 0, bottom: dockBottom, paddingBottom: keyboard ? 8 : 0,
          backgroundImage: `linear-gradient(${theme.bg0} 0px, ${theme.bg} 34px)` }}>
        {canWrite && <BusyQueue queue={queue} text={text.trim()} hasAttachments={!!draft.items.length} canSend={canSend}
          onReserve={submit} onSteered={() => { setText(''); toast('実行中の依頼に補足しました'); }} />}
        {canWrite ? (
          <InputBar draft={draft} profile={profile} value={text} onChangeText={setText}
            placeholder={`${bot.name}にメッセージ`} inputLabel={`${bot.name}にメッセージ`}
            onSend={() => {
              hapticLight();
              if (slashLine) { setText(''); void runSlash(slashLine); }
              else if (running) queue.choose();
              else submit();
            }} canSend={canSend} busySend
            running={running && !slashLine} canStop={stoppable} onStop={() => void stop()} />
        ) : (
          <View style={{ minHeight: 52, marginTop: 8, marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 18, paddingVertical: 8, borderRadius: 26,
            backgroundColor: theme.warnbg, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <AppIcon name="flask-conical" size={16} strokeWidth={2.2} color={theme.warnfg} />
            <View style={{ flex: 1 }}>
              {text ? <TextInput accessibilityLabel="未送信のメッセージ" value={text} onChangeText={setText}
                style={{ ...fontStyle(), fontSize: 16, color: theme.warnfg }} /> : null}
              <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.warnfg }}>{`テストモード:\n送信できるのは ${TEST_PROFILE} だけです`}</Text>
            </View>
          </View>
        )}
      </View>

      {canWrite && completions.length > 0 ? (
        <SlashCompletions items={completions} bottom={dockBottom + dockH} onPick={(item) => setText(slash.accept(item))} />
      ) : null}

      {phase !== 'error' && !online && !search ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', zIndex: 4, top: top + 60, left: 0, right: 0, alignItems: 'center' }}>
          <Tap accessibilityRole={reconnecting ? 'text' : 'button'} accessibilityLiveRegion="polite" disabled={reconnecting}
            onPress={() => navigation.navigate('Offline', { reason: auth.state === 'auth_expired' ? 'auth' : 'down' })}
            style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {reconnecting ? <Spinner size={14} /> : <AppIcon name="cloud-off" size={16} strokeWidth={2.2} color={theme.yellow} />}
            <Text style={{ fontSize: 14, ...fontStyle('500'), lineHeight: 20, color: theme.fg }}>{reconnecting ? '再接続しています…' : '接続が切れました'}</Text>
          </Tap>
        </View>
      ) : null}

      <ScreenHeader
        left={<HeaderCircleButton icon="arrow-left" label={search ? '検索を閉じる' : 'Bot の一覧に戻る'} onPress={search ? closeSearch : () => navigation.goBack()} />}
        center={
          // S-7: the context ring beside the Bot, as beside the normal chat's model (only once a reading names the window)
          <View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 8 }}>
            <Tap accessibilityLabel={`${bot.name}の詳細を開く`} onPress={() => navigation.navigate('BotDetail', { profile })}
              style={{ flexShrink: 1, height: 44, paddingLeft: 7, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface,
                boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <BotAvatar row={bot.row} meta={bot.meta} size={40} box={30} />
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, ...fontStyle('600'), color: theme.fg }}>{bot.name}</Text>
              <BotIcon name="chevron-right" size={15} strokeWidth={2.4} color={theme.fg2} />
            </Tap>
            {canWrite && !search ? <ContextIndicator usage={displayUsage} onPress={() => setContextOpen(true)} /> : null}
          </View>
        }
        right={<HeaderCircleButton icon="search" label="この会話を検索" iconSize={21} onPress={() => search ? closeSearch() : setSearch(true)} />}
      />
      {search && <View style={{ position: 'absolute', top: top + 60, left: 12, right: 12, zIndex: 5, height: 44, borderRadius: 22,
        backgroundColor: theme.surface, boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', paddingLeft: 14 }}>
        <AppIcon name="search" size={17} color={theme.fg2} />
        <TextInput autoFocus accessibilityLabel="この会話を検索" placeholder="この会話を検索" placeholderTextColor={theme.fg2} value={query}
          onChangeText={(v) => { setQuery(v); setHit(0); }} style={{ ...fontStyle(), flex: 1, minWidth: 0, paddingHorizontal: 7, fontSize: 15, color: theme.fg }} />
        <Text style={{ ...fontStyle(), ...TABULAR_NUMS, fontSize: 12, color: theme.fg2 }}>{pos + 1} / {hits.length}</Text>
        {[-1, 1].map((step) => <Tap key={step} disabled={hits.length < 2} accessibilityLabel={step < 0 ? '前の一致' : '次の一致'}
          onPress={() => setHit((pos + step + hits.length) % hits.length)} style={SEARCH_HIT}>
          <View style={{ transform: [{ rotate: step < 0 ? '0deg' : '180deg' }] }}><AppIcon name="chevron-down" size={16} color={theme.fg2} /></View>
        </Tap>)}
        <Tap accessibilityLabel="検索を閉じる" onPress={closeSearch} style={SEARCH_HIT}><AppIcon name="x" size={17} color={theme.fg2} /></Tap>
      </View>}
      <ToolDetailSheet tool={detail ?? (toolKey === lastDetail.current?.toolId ? lastDetail.current : null)} onClose={() => setToolKey(null)} />
      <ContextSheet limits={limits} visible={contextOpen} onClose={() => setContextOpen(false)} usage={displayUsage}
        breakdown={breakdown} loading={contextLoading} sessionId={contextSession}
        running={running} offline={!online} compacting={compacting} onCompact={() => compact()} />
      <AttachMenu anchor={draft.anchor} visible={draft.menu} bottom={dockBottom + dockH - 2} onClose={draft.closeMenu} onPick={(src) => void draft.pick(src)} />
      {toastNode}
    </View></ArtifactHost>
  );
}
