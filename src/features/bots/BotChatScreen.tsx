// D-BotChat: a Bot's one canonical conversation, live against the gateway. History comes from session.transcript
// (newest page first, older pages when the list reaches its top); turns stream in keyed by admission_id and are
// swapped for the stored rows once message.complete says they are persisted, which is also how other surfaces'
// turns (Desktop, routine deliveries) appear. Approval / clarify prompts are answered from cards in the list.
// The + attaches photos and files (D-ChatRich) and the mic dictates into the box (D-ChatDictate, no voice chat).
import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, EmptyState, hapticLight, HeaderCircleButton, PrimaryButton, ScreenHeader, Spinner, TAB_ROW, Tap, useDockFoot, useKeyboardHeight } from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { buildChatItems, openCanonicalChat, type ChatItem, type ToolItem } from '../../hermes/bots/canonical-chat';
import { markSeen } from '../../hermes/bots/local-state';
import { canonicalIds } from '../../hermes/bots/roster';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { StoredTranscriptResult, TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';
import type { BotsStackScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { promptText, splitAttachments, stageAttachments, type Attachment } from '../chat/logic/attachments';
import { AttachMenu } from '../chat/thread/Attachments';
import { DictationStatus } from '../chat/thread/DictateBar';
import { InputBar, useComposerDraft } from '../chat/thread/InputBar';
import { deviceIO } from '../chat/thread/pickers';
import type { ToolPart } from '../chat/logic/thread';
import { ToolDetailSheet } from '../chat/thread/ToolDetailSheet';
import { takeQuickSend } from './quick-send';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';
import { guardMessage } from './bot-actions';
import { reportAttention, updateBotsLocal } from './bots-store';
import { ApprovalCard, BotTurn, ClarifyCard, DayMark, Notice, UserBubble, type Prompt, type Who } from './chat-parts';
import { useToast } from './Toast';
import { liveBotSession, useBot } from './use-bot';

const SEARCH_HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
const PAGE = 50;
/** A turn streaming in (ours or another surface's), keyed by its admission_id. */
type DetailTool = ToolItem & Partial<Pick<ToolPart, 'args' | 'output' | 'progress' | 'startedAt' | 'endedAt'>>;
interface Live { id: string; text: string; tools: DetailTool[]; started: boolean; done: boolean; ts: number }
/** An optimistic bubble of ours; `after` is the newest row_id loaded when it was sent. */
type Tail = ({ t: 'live' } & Live) | { t: 'mine'; key: string; text: string; done: boolean; after: number; attachments?: Attachment[] };
/** Our own turn: `gen` (execution_generation) arrives with the submit answer or the turn's first frame. */
interface Own { submission: string; text: string; admission?: string; gen?: number; stopping?: boolean }
type Row = ChatItem | { kind: 'card'; key: string; card: Prompt };
/** The event payload fields this screen reads (the union of the turn / tool / prompt payloads). */
interface Loose {
  text?: unknown; tool_id?: string; name?: string; context?: string | null; labels?: { text?: string }[] | null; status?: string | null;
  args?: unknown; input?: unknown; preview?: string; args_text?: string; result_text?: string; summary?: string; result?: unknown; output?: unknown;
  message?: string; percent?: number; progress?: number; error?: string;
  prompt_id?: string; execution_generation?: number; choices?: string[]; command?: string; description?: string; question?: string; multi_select?: boolean;
}

const tailKey = (x: Tail) => (x.t === 'mine' ? 'm:' + x.key : 'l:' + x.id);
const Gap = () => <View style={{ height: 20 }} />;
const sendError = (e: unknown) => (e instanceof Error && e.message === 'Test authority required' ? guardMessage(e)
  : e instanceof Error && /[\u3040-\u30ff]/.test(e.message) ? e.message : '送信できませんでした');
const resendable = (list?: Attachment[]) => (list ?? []).filter((a) => /^file:/.test(a.uri));

function upsertTool(tools: DetailTool[], p: Loose, type: string, at: number): DetailTool[] {
  const key = p.tool_id!, i = tools.findIndex((t) => t.key === key), prev = tools[i];
  const name = p.name || prev?.name || 'tool';
  const next: DetailTool = { ...prev, key, name, label: p.labels?.[0]?.text || p.context || p.preview || p.args_text || prev?.label || name,
    args: p.args ?? p.input ?? p.args_text ?? prev?.args, done: !!prev?.done };
  if (type === 'tool.start') next.startedAt = at;
  if (type === 'tool.progress') next.progress = p.message || String(p.percent ?? p.progress ?? '');
  if (type === 'tool.complete') {
    const result = p.result as { error?: unknown; status?: string } | null;
    const output = p.output ?? p.result;
    next.done = true; next.endedAt = at;
    next.failed = !!(p.error || result?.error) || ['error', 'failed', 'failure', 'timeout'].includes(result?.status ?? p.status ?? '');
    next.output = p.result_text || p.summary || (typeof output === 'string' ? output : output != null ? JSON.stringify(output, null, 2) : '') || p.error || '';
  }
  return i < 0 ? [...tools, next] : tools.map((t, j) => j === i ? next : t);
}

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
  const [rows, setRows] = useState<TranscriptMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [older, setOlder] = useState(false);
  const [tail, setTail] = useState<Tail[]>([]);
  const [cards, setCards] = useState<Prompt[]>([]);
  const [own, setOwnState] = useState<Own | null>(null);
  const [text, setText] = useState('');
  const [dockH, setDockH] = useState(72);
  const draft = useComposerDraft(toast);
  const textRef = useRef(text), draftItems = useRef(draft.items), draftPicking = useRef(draft.preparing);
  textRef.current = text; draftItems.current = draft.items; draftPicking.current = draft.preparing;

  const sid = useRef<string | undefined>(undefined);
  const sub = useRef<{ sid: string; id: string } | undefined>(undefined);
  const ownRef = useRef<Own | null>(null);
  const tailRef = useRef(tail), rowsRef = useRef(rows), cardsRef = useRef(cards), phaseRef = useRef(phase);
  tailRef.current = tail; rowsRef.current = rows; cardsRef.current = cards; phaseRef.current = phase;
  const gens = useRef(new Map<string, number>()); // admission → generation seen on its frames (they can beat the submit answer)
  const ended = useRef(new Set<string>()); // admissions whose message.complete arrived
  const openSeq = useRef(0), alive = useRef(true), snapped = useRef(false);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const setOwn = useCallback((o: Own | null) => { ownRef.current = o; setOwnState(o); }, []);
  const detach = useCallback((s: { sid: string; id: string }) => {
    void client.writeRpc('session.detach', { session_id: s.sid, subscription_id: s.id, profile }).catch(() => {});
  }, [client, profile]);
  const markRead = useCallback(() => {
    void client.refreshProfiles().catch(() => client.getSnapshot().profiles).then((all) => {
      const row = all.find((r) => r.name === profile);
      if (row) return updateBotsLocal((s) => markSeen(s, profile, row.canonical_session?.message_count ?? 0, Date.now()));
    }).catch(() => {});
  }, [client, profile]);

  /** The newest page. An open replaces the list; a reload merges it over the loaded rows (or replaces them when
   *  they no longer meet) and drops the live turns that had ended before the read: their rows are in it now. */
  const load = useCallback(async (id: string, fresh: boolean) => {
    const settled = new Set(tailRef.current.filter((x) => x.done).map(tailKey));
    const res = await client.readRpc<StoredTranscriptResult>('session.transcript', { session_id: id, limit: PAGE, order: 'latest', profile });
    if (id !== sid.current) return;
    const page = res.rows as TranscriptMessage[];
    const first = page.find((r) => r.row_id != null)?.row_id;
    const meets = !fresh && first != null && rowsRef.current.some((r) => r.row_id != null && r.row_id >= first);
    if (meets) setRows((old) => [...old.filter((r) => r.row_id != null && r.row_id < first), ...page]);
    else { setRows(page); setCursor(res.next_cursor); }
    // A bubble of ours also goes once its row is stored (another turn's reload can bring it before ours ends).
    const stored = (x: Tail) => x.t === 'mine' && page.some((r) => r.role === 'user' && splitAttachments(r.text ?? '').text === x.text && (r.row_id ?? -1) > x.after);
    setTail((t) => t.filter((x) => (fresh ? !x.done : !settled.has(tailKey(x))) && !stored(x)));
    // under the tab bar this chat stays mounted behind other tabs: what arrives there is not read until it shows
    if (navigation.isFocused()) markRead();
  }, [client, profile, markRead, navigation]);
  // back in view: what loaded meanwhile is read now (the first open reads from load, once the transcript is in)
  useFocusEffect(useCallback(() => { if (phaseRef.current === 'ready') markRead(); }, [markRead]));

  const loadOlder = useCallback(async () => {
    const id = sid.current;
    if (!id || !cursor || older) return;
    setOlder(true);
    try {
      const res = await client.readRpc<StoredTranscriptResult>('session.transcript', { session_id: id, cursor, limit: PAGE, order: 'latest', profile });
      if (id !== sid.current) return;
      setRows((old) => {
        const have = new Set(old.map((r) => r.row_id));
        return [...(res.rows as TranscriptMessage[]).filter((r) => r.row_id == null || !have.has(r.row_id)), ...old];
      });
      setCursor(res.next_cursor);
    } catch { /* reaching the top again retries */ } finally { setOlder(false); }
  }, [client, profile, cursor, older]);

  const open = useCallback(async () => {
    const g = ++openSeq.current;
    try {
      let id: string | undefined;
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
        id = snap.session_id;
        snapped.current = true;
        setCards(snap.prompts ?? []);
        const o = ownRef.current;
        if (!snap.running) { setOwn(null); setTail([]); } // whatever streamed has ended while we were away
        else if (o?.admission && o.gen == null) {
          const gen = snap.pending?.find((a) => a.admission_id === o.admission)?.execution_generation;
          if (typeof gen === 'number') setOwn({ ...o, gen });
        }
      } else {
        const row = (await client.refreshProfiles()).find((r) => r.name === profile);
        if (g !== openSeq.current) return;
        id = row ? canonicalIds(row)[0] : undefined;
      }
      sid.current = id;
      if (id) await load(id, true); else setRows([]);
      if (g === openSeq.current) setPhase('ready');
    } catch {
      if (g !== openSeq.current || !alive.current) return;
      if (phaseRef.current === 'ready') toast('Bot Chat を開けませんでした'); else setPhase('error');
    }
  }, [canWrite, client, profile, detach, load, setOwn, toast]);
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

  const live = useCallback((id: string, fn: (l: Live) => Live, create = true) => setTail((t) => {
    const i = t.findIndex((x) => x.t === 'live' && x.id === id);
    if (i < 0) return create ? [...t, { ...fn({ id, text: '', tools: [], started: false, done: false, ts: Date.now() / 1000 }), t: 'live' }] : t;
    const next = t.slice();
    next[i] = { ...fn(t[i] as Live), t: 'live' };
    return next;
  }), []);
  const finish = useCallback((o: Own) => {
    setOwn(null);
    setTail((t) => t.map((x) => (x.t === 'mine' && x.key === o.submission ? { ...x, done: true } : x)));
  }, [setOwn]);

  useEffect(() => client.onEvent((e) => {
    if (!sid.current || e.session_id !== sid.current) return;
    const p = (e.payload ?? {}) as Loose, id = e.admission_id, o = ownRef.current;
    if (id && typeof e.execution_generation === 'number') {
      gens.current.set(id, e.execution_generation);
      if (o?.admission === id && o.gen !== e.execution_generation) setOwn({ ...o, gen: e.execution_generation });
    }
    switch (e.type) {
      case 'message.start': // a turn may stream in segments: keep a paragraph break between them
        if (id) live(id, (l) => ({ ...l, started: true, text: l.text && !l.text.endsWith('\n\n') ? l.text + '\n\n' : l.text }));
        break;
      case 'message.delta': // a turn joined midway (no start seen) shows only its pulse and tools: no half sentence
        if (id && typeof p.text === 'string') { const d = p.text; live(id, (l) => (l.started ? { ...l, text: l.text + d } : l)); }
        break;
      case 'tool.start': case 'tool.progress': case 'tool.complete':
        if (id && p.tool_id) {
          const at = Date.now();
          live(id, (l) => ({ ...l, tools: upsertTool(l.tools, p, e.type, at) }));
        }
        break;
      case 'message.complete':
        if (id) { ended.current.add(id); live(id, (l) => ({ ...l, done: true }), false); }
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
  }), [client, live, finish, load, setOwn, toast]);

  const send = useCallback(async (value: string, fromInput: boolean, attachments: Attachment[] = []) => {
    const id = sid.current, current = (): Own | null => ownRef.current; // read afresh after each await
    if (!(value || attachments.length) || !id || current()) return;
    const submission = `hermate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const o: Own = { submission, text: value };
    setOwn(o);
    const after = rowsRef.current.reduce((m, r) => Math.max(m, r.row_id ?? -1), -1);
    setTail((t) => [...t, { t: 'mine', key: submission, text: value, done: false, after, ...(attachments.length && { attachments }) }]);
    if (fromInput) { setText(''); draft.clear(); }
    try {
      // D-ChatRich: staged on the canonical session first (image.attach_bytes / file-upload + file.attach)
      const staged = await stageAttachments(client, profile, id, attachments, deviceIO);
      const r = await client.writeRpc<{ admission_id?: string; execution_generation?: number | null }>('prompt.submit',
        { session_id: id, profile, text: promptText(value, staged), submission_id: submission,
          ...(staged.attachments.length && { attachments: staged.attachments }) });
      if (current()?.submission !== submission) return; // a re-open settled it meanwhile
      const admission = r.admission_id;
      const next: Own = { ...o, admission, gen: typeof r.execution_generation === 'number' ? r.execution_generation : admission ? gens.current.get(admission) : undefined };
      if (!admission || ended.current.has(admission)) finish(next); else setOwn(next);
    } catch (e) {
      if (current()?.submission === submission) setOwn(null);
      setTail((t) => t.filter((x) => !(x.t === 'mine' && x.key === submission)));
      // the failed words and attachments go back together, and only into an untouched box
      if (fromInput && !textRef.current.trim() && !draftItems.current.length && !draftPicking.current) { setText(value); draft.restore(attachments); }
      toast(sendError(e));
    }
  }, [client, profile, finish, setOwn, toast, draft.clear, draft.restore]);

  const held = useRef<string | undefined>(undefined);
  useEffect(() => { held.current ??= takeQuickSend(profile); }, [profile]);
  useEffect(() => {
    const value = held.current;
    if (!value || (canWrite && phase === 'loading')) return;
    held.current = undefined;
    if (phase === 'ready' && sid.current && canWrite && !ownRef.current && !textRef.current && !draftItems.current.length && !draftPicking.current) void send(value, true, []);
    else setText((v) => v ? `${value}\n${v}` : value);
  }, [phase, canWrite, send]);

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

  const respond = useCallback(async (card: Prompt, value: string) => {
    const id = sid.current;
    if (!id) return;
    const approval = card.kind === 'approval';
    try {
      await client.writeRpc(approval ? 'approval.respond' : 'clarify.respond', { session_id: id, profile,
        execution_generation: card.execution_generation, prompt_id: card.prompt_id, [approval ? 'choice' : 'answer']: value });
      setCards((cs) => cs.filter((c) => c.prompt_id !== card.prompt_id));
    } catch (e) { toast(sendError(e)); }
  }, [client, profile, toast]);

  const base = useMemo(() => buildChatItems(rows, new Date()), [rows]);
  const data = useMemo(() => {
    const list: Row[] = [...base];
    for (const x of tail) {
      list.push(x.t === 'mine' ? { kind: 'user', key: 'mine:' + x.key, text: x.text, attachments: x.attachments }
        : { kind: 'bot', key: 'live:' + x.id, ts: x.ts, text: x.started ? x.text : '', tools: x.tools, live: !x.done });
    }
    for (const card of cards) list.push({ kind: 'card', key: 'card:' + card.prompt_id, card });
    return list.reverse(); // newest first for the inverted list
  }, [base, tail, cards]);
  const [toolKey, setToolKey] = useState<string | null>(null);
  const detail = useMemo((): ToolPart | null => {
    if (toolKey) for (const row of data) {
      const t: DetailTool | undefined = row.kind === 'bot' ? row.tools.find((v) => v.key === toolKey) : undefined;
      if (t) return { type: 'tool', toolId: t.key, name: t.name, args: t.args, preview: t.label, progress: t.progress ?? '',
        output: t.output ?? '', startedAt: t.startedAt ?? null, endedAt: t.endedAt ?? null, status: !t.done ? 'running' : t.failed ? 'error' : 'done' };
    }
    return null;
  }, [data, toolKey]);
  // Persisting a turn replaces live tool IDs with transcript row IDs; keep its open detail until dismissed.
  const lastDetail = useRef<ToolPart | null>(null);
  useEffect(() => { if (detail || !toolKey) lastDetail.current = detail; }, [detail, toolKey]);
  const list = useRef<FlatList<Row>>(null);
  const [search, setSearch] = useState(false), [query, setQuery] = useState(''), [hit, setHit] = useState(0);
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
    if (regenFrom) void send(regenFrom.text, false, regenAttachments);
  }, [regenFrom, regenAttachments, send]);
  const canRegen = canWrite && online && !own && !!regenFrom && regenAttachments.length === (regenFrom.attachments?.length ?? 0)
    && !!(regenFrom.text || regenAttachments.length);
  const openRoutines = useCallback(() => navigation.navigate('Routines', { profile }), [navigation, profile]);

  const renderItem = useCallback(({ item }: { item: Row }) => {
    switch (item.kind) {
      case 'day': return <DayMark label={item.label} />;
      case 'user': return <UserBubble highlighted={item.key === highlight} text={item.text} attachments={item.attachments} />;
      case 'notice': return <Notice text={item.text} />;
      case 'card': return item.card.kind === 'approval'
        ? <ApprovalCard card={item.card} onAnswer={(v) => respond(item.card, v)} />
        : <ClarifyCard card={item.card} who={who} onAnswer={(v) => respond(item.card, v)} />;
      default: {
        const actions = item.key === lastBot;
        return <BotTurn highlighted={item.key === highlight} onTool={setToolKey} item={item} who={who} actions={actions} onRegen={actions && canRegen ? regen : undefined} onRoutine={openRoutines} />;
      }
    }
  }, [who, lastBot, canRegen, regen, openRoutines, respond, highlight]);

  const room = dockH + 8 + dockBottom;
  const typed = text.trim() !== '';
  const canSend = (typed || draft.items.length > 0) && !draft.preparing && online && phase === 'ready' && !!sid.current && canWrite;
  const stoppable = online && own?.gen != null && !own.stopping;
  const reconnecting = auth.state === 'connecting' || auth.state === 'reconnecting';
  const retry = () => {
    if (auth.state === 'offline') return void client.reconnect().catch(() => {});
    setPhase('loading');
    void open();
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      {phase === 'ready' && data.length ? (
        <FlatList
          ref={list} inverted showsVerticalScrollIndicator={false}
          onScrollToIndexFailed={({ index: missed, averageItemLength }) => {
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
        {canWrite ? (
          <InputBar draft={draft} profile={profile} value={text} onChangeText={setText}
            placeholder={`${bot.name}にメッセージ`} inputLabel={`${bot.name}にメッセージ`}
            onSend={() => { hapticLight(); void send(text.trim(), true, draft.items); }} canSend={canSend}
            running={!!own} canStop={stoppable} onStop={() => void stop()} />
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
          <Tap accessibilityLabel={`${bot.name}の詳細を開く`} onPress={() => navigation.navigate('BotDetail', { profile })}
            style={{ flexShrink: 1, marginHorizontal: 8, height: 44, paddingLeft: 7, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface,
              boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <BotAvatar row={bot.row} meta={bot.meta} size={40} box={30} />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, ...fontStyle('600'), color: theme.fg }}>{bot.name}</Text>
            <BotIcon name="chevron-right" size={15} strokeWidth={2.4} color={theme.fg2} />
          </Tap>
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
      <AttachMenu anchor={draft.anchor} visible={draft.menu} bottom={dockBottom + dockH - 2} onClose={draft.closeMenu} onPick={(src) => void draft.pick(src)} />
      {toastNode}
    </View>
  );
}
