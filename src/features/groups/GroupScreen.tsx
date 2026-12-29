// D-Group (#258): a group conversation on the neutral pale ground, with the same header structure as the personal
// conversation (back at the left, the group's face disc, centred name and sub line, right action), the group detail
// reached from the face / name / sub line, and the recipient selection in a radio-style bottom sheet (指名しない /
// 全員 / each member with a face). The composer stays the single bottom dock: ink bubbles and the ink input come
// from ConversationMessages / InputBar, with the recipient pill parked in its top row. Approval, continue, retry
// and discard requests are white paper cards. Sending, roster guard, idempotent retry, uploads, search, reading
// position, draft persistence, live member activity and tool details keep their existing behaviour.
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon,
  BottomSheet,
  ConfirmDialog,
  FieldNote,
  SecondaryButton,
  Spinner,
  Tap,
  hapticLight,
  hapticSelection,
  useDockFoot,
  useKeyboardHeight,
} from '../../components';
import { memberName, isLead, pausedActions, pendingAction, timeline, type Action } from '../../hermes/groups/group-format';
import { attachmentKind, checkGroupAttachments, type ManifestEntry, rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { uuid } from '../chat/logic/api';
import type { BotsStackScreenProps } from '../../navigation/types';
import { useDraft, useReading } from '../../storage/use-drafts';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { DayMark } from '../bots/chat-parts';
import { ArtifactChips, ArtifactHost } from '../artifacts/Artifacts';
import { safeName } from '../../hermes/artifacts/refs';
import { ApprovalBody } from '../chat/thread/ApprovalBody';
import { ToolRow } from '../chat/thread/TurnParts';
import { ToolDetailSheet } from '../chat/thread/ToolDetailSheet';
import { friendlyError, toolTitle } from '../chat/thread/format';
import { Markdown } from '../chat/thread/Markdown';
import { AttachMenu } from '../chat/thread/Attachments';
import { FlashNote, InputBar, useComposerDraft, useFlash } from '../chat/thread/InputBar';
import { InkUserBubble } from '../chat/thread/ConversationMessages';
import { FindBar } from '../chat/thread/FindBar';
import { JumpToLatest } from '../chat/thread/JumpToLatest';
import {
  CHAT_FACE_HEIGHT, CHAT_NAME_HEIGHT, CHAT_SUB_ROW, CHAT_SUB_TARGET, CHAT_TITLE_HEIGHT, CHAT_TITLE_WIDTH, chatHeaderLayout, findCountLabel,
} from '../chat/logic/chat-shell';
import { deviceIO, discard as discardFile } from '../chat/thread/pickers';
import type { ToolPart } from '../chat/logic/thread';
import { Fill } from '../chat/thread/Fill';
import { FaceCluster, GroupIcon, LeadChip, MemberFace, RadioRow, useMemberTag, useRowOf } from './group-parts';
import { actionCardCopy, groupSubtitle, mentionPrefix, recipientTargets, routingSummary, type RecipientTarget } from './group-view';
import { useRoom } from './use-room';
import { noteFirstRealSend } from '../notifications/first-push-offer';
import { useAuthState } from '../../hermes/client-context';
import { supportsFeature } from '../backend-features';
import { FeatureUnavailable } from '../FeatureUnavailable';
import { currentAccount } from '../../storage/account-data';

export function GroupScreen({ route, navigation }: BotsStackScreenProps<'Group'>) {
  const snap = useAuthState();
  const groupsSupported = supportsFeature(snap, 'groups');
  const { groupId, profile } = route.params,
    { state, events, error, api, refresh, loaded } = useRoom(groupId, profile, groupsSupported);
  const room = state?.room,
    driver = state?.driver_status,
    { theme } = useTheme();
  const chatProfile = profile || (TEST_PROFILE_ONLY ? TEST_PROFILE : 'default');
  const focused = useIsFocused();
  const { text, setText, entry } = useDraft(`group:${groupId}`);
  const [to, setTo] = useState(''),
    [picker, setPicker] = useState(false),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  const [destinationLost, setDestinationLost] = useState(false);
  const [discard, setDiscard] = useState<Extract<Action, { attempt: unknown }> | null>(null);
  const held = useRef({ key: '', id: '', uploads: [] as string[] });
  const { top } = useSafeAreaInsets(), foot = useDockFoot(), keyboard = useKeyboardHeight();
  const layout = useMemo(() => chatHeaderLayout(top), [top]);
  const dockBottom = keyboard || foot;
  const [dockH, setDockH] = useState(72);
  const [selectedTool, setSelectedTool] = useState<{ row: string; member?: string | null; toolId: string } | null>(null);
  const [search, setSearch] = useState(false), [query, setQuery] = useState(''), [hit, setHit] = useState(0);
  // Search hides the composer and the picker / discard dialog / tool sheet cover it: none may leave the mic live.
  const { note, flash } = useFlash(), draft = useComposerDraft(flash, search || picker || !!discard || !!selectedTool);
  const items = useMemo(() => timeline(events, room?.members ?? []).reverse(), [events, room?.members]);
  const detail = useMemo(() => {
    if (!selectedTool) return null;
    // A trailing tools-only turn becomes its member's message when the reply arrives.
    const row = items.find((i) => i.key === selectedTool.row) ?? items.find((i) =>
      i.member?.member_id === selectedTool.member && i.tools.some((t) => t.toolId === selectedTool.toolId));
    return row?.tools.find((t) => t.toolId === selectedTool.toolId);
  }, [selectedTool, items]);
  const lastDetail = useRef<ToolPart | null>(null);
  useEffect(() => { if (detail) lastDetail.current = detail; }, [detail]);
  const list = useRef<FlatList<(typeof items)[number]>>(null);
  const reading = useReading(entry, list, items, loaded, search);
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.flatMap((r, i) => (r.kind === 'user' || r.kind === 'bot') && r.body.toLowerCase().includes(q) ? [i] : []) : [];
  }, [query, items]);
  const pos = Math.min(hit, hits.length - 1), index = hits[pos], highlight = items[index]?.key;
  const retryScroll = useRef<ReturnType<typeof setTimeout>>(undefined), retries = useRef(0);
  useEffect(() => {
    retries.current = 0;
    if (index !== undefined) list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    return () => clearTimeout(retryScroll.current);
  }, [index, highlight]);
  const closeSearch = useCallback(() => { setSearch(false); setQuery(''); setHit(0); }, []);
  useEffect(() => {
    if (!search) return;
    setPicker(false);
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) return false;
      closeSearch(); return true;
    });
    return () => sub.remove();
  }, [search, closeSearch, navigation]);
  const blocked = room && rosterBlocked(room.members);
  const showJump = reading.awayFromLatest && loaded && !search && !picker && !discard && !selectedTool
    && !draft.menu && !draft.dictating && !note;
  const actions = (driver?.pending_actions ?? []).map(pendingAction).filter((a) => !!a);
  const pauses = useMemo(() => pausedActions(events, driver?.max_continues ?? 0), [events, driver?.max_continues]);
  const targets = useMemo(() => recipientTargets(room?.members ?? []), [room?.members]);
  // While the room reloads, targets briefly lacks a chosen member; only correct once the room is loaded.
  const staleDestination = !!room && to !== '' && !targets.some((t) => t.handle === to);
  const activeTarget = targets.find((t) => t.handle === to) ?? targets[0]!;
  const activeHandle = activeTarget.handle;
  useEffect(() => {
    if (!staleDestination) return;
    setTo('');
    if (text.trim() || draft.items.length || draft.preparing) setDestinationLost(true);
  }, [staleDestination, text, draft.items.length, draft.preparing]);
  function chooseTarget(handle: string) {
    hapticSelection();
    setTo(handle);
    setDestinationLost(false);
    setPicker(false);
  }
  const tagOf = useMemberTag();
  const rowOf = useRowOf();
  if (!groupsSupported) return <FeatureUnavailable feature="groups" onBack={() => navigation.goBack()} />;
  const sendable = !!room && !blocked && !staleDestination && !destinationLost
    && !!(text.trim() || draft.items.length) && !draft.preparing && !busy;
  const canStop = !!room && !blocked && !busy;
  /** at-sign for 指名しない, users for 全員, else the member's face. */
  function mark(handle: string, big: boolean) {
    const color = big ? theme.fg : theme.invfg;
    if (!handle) return <GroupIcon name="at-sign" size={big ? 21 : 15} strokeWidth={big ? 2 : 2.2} color={color} />;
    if (handle === 'all') return <GroupIcon name="users" size={big ? 21 : 15} strokeWidth={big ? 2 : 2.2} color={color} />;
    const member = room?.members.find((m) => m.handle === handle);
    return <MemberFace member={member} size={big ? 36 : 20} box={big ? 36 : 20} />;
  }
  function targetTitle(target: RecipientTarget) {
    return target.kind === 'member' && target.member ? memberName(target.member) : target.label;
  }
  function targetSub(target: RecipientTarget) {
    if (target.kind === 'none') return routingSummary(state?.context?.routing, room?.members ?? [], state?.context?.lead_member_id);
    if (target.kind === 'all') return `${room?.members.length ?? 0}人全員が回答します`;
    const m = target.member;
    return [`@${target.handle}`, tagOf(m), isLead(m, state?.context) && 'リーダー'].filter(Boolean).join(' · ');
  }
  const composerName = targetTitle(activeTarget);
  const composerPlaceholder = `${activeTarget.kind === 'none' ? room?.name || 'グループ' : composerName}にメッセージ`;
  /** A 48 dp inv pill (the primary of a qcard); fill2 with fg2 words while it cannot act. */
  function go(label: string, disabled: boolean, onPress: () => void) {
    return (
      <Tap
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={{
          flex: 1.6,
          height: 48,
          borderRadius: 24,
          backgroundColor: disabled ? theme.fill2 : theme.inv,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontSize: 15, ...fontStyle('600'), color: disabled ? theme.fg2 : theme.invfg }}>{label}</Text>
      </Tap>
    );
  }
  /** Whether `fn` went through. */
  async function run(fn: () => Promise<unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setFailure('');
    try {
      await fn();
      return true;
    } catch (e) {
      setFailure(friendlyError(String(e)));
      return false;
    } finally {
      setBusy(false);
      refresh();
    }
  }
  function send() {
    if (!room || !sendable) return;
    const problem = checkGroupAttachments(draft.items);
    if (problem) return flash(problem);
    const typed = text;
    return run(async () => {
      // In flight, it is no longer a draft: a reopened room must not offer it for a second send.
      entry.update({ text: undefined });
      try { await post(room); } catch (e) {
        // Unsent: the draft again (also after the room was left), unless other words were typed since.
        if (!entry.read()?.text) entry.update({ text: typed });
        throw e;
      }
    });
    async function post(room: NonNullable<typeof state>['room']) {
      const owner = currentAccount();
      const words = mentionPrefix(activeHandle) + text.trim();
      const key = JSON.stringify([words, draft.items.map((a) => a.id)]);
      // An unchanged retry reuses the event and upload ids (idempotent); an edited one gets new ids, since an upload
      // the server already bound to the first event cannot be bound to another.
      if (held.current.key !== key) held.current = { key, id: uuid(), uploads: draft.items.map(() => uuid()) };
      const manifest: ManifestEntry[] = [];
      for (const [i, a] of draft.items.entries()) {
        const { attachment_id, name, mime, kind, size } = await api.upload(room, {
          upload_id: held.current.uploads[i], name: a.name, mime: a.mime, kind: attachmentKind(a.mime), data_base64: await deviceIO.base64(a.uri),
        });
        manifest.push({ attachment_id, kind, name, mime, size });
      }
      await api.send(room, words, held.current.id, manifest);
      if (owner === currentAccount()) noteFirstRealSend({ members: room.members ?? [] });
      held.current.key = '';
      draft.clear();
      draft.items.forEach((a) => discardFile(a.uri));
      setText('');
    }
  }
  function actionCard(a: Action, index: number) {
    const attempt = 'attempt' in a ? a.attempt : null;
    const member = attempt ? room?.members.find((m) => m.member_id === attempt.member_id) : undefined;
    const actorName = attempt ? (member ? memberName(member) : attempt.member_id) : '';
    const copy = actionCardCopy(a.kind);
    const label = a.kind === 'continue' ? '続ける' : a.kind === 'discard' ? '破棄' : '再試行',
      off = !!(busy || blocked),
      act = () =>
        a.kind === 'discard'
          ? setDiscard(a)
          : run(() => (a.kind === 'continue' ? api.continue(room!, a.discussion) : api.retry(room!, a.attempt)));
    // paper qcard: who asks (face · name over the title), what it is about, then the inv / fill2 pills
    return (
      <View
        key={a.kind === 'approval' ? a.request : index}
        style={{ borderRadius: 26, paddingTop: 19, paddingHorizontal: 20, paddingBottom: 16, backgroundColor: theme.surface, boxShadow: theme.elevSoft }}
      >
        {attempt ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 6 }}>
            <MemberFace member={member} size={30} box={24} />
            <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
              {a.kind === 'approval' ? `${actorName}が許可を待っています` : actorName}
            </Text>
            {isLead(member, state?.context) ? <LeadChip /> : null}
          </View>
        ) : null}
        <Text accessibilityRole="header" style={{ fontSize: 19, ...fontStyle('700'), lineHeight: 27, color: theme.fg }}>
          {a.kind === 'approval' ? a.description || a.command || copy.title : copy.title}
        </Text>
        {copy.body ? (
          <Text style={{ marginTop: 6, ...fontStyle(), fontSize: 15, lineHeight: 25, color: theme.fg }}>{copy.body}</Text>
        ) : null}
        {a.kind === 'approval' ? (
          <ApprovalBody row={rowOf(member)} id={a.request} command={a.command} description={a.description} active={focused}
            choices={blocked ? [] : [a.allow && 'once', a.deny && 'deny'].filter((c) => typeof c === 'string')}
            onAnswer={(choice) => run(() => api.approve(room!, a.attempt, a.request, choice === 'once' ? 'once' : 'deny'))} />
        ) : (
          <View style={{ marginTop: 12, flexDirection: 'row' }}>
            {a.kind === 'discard' ? <SecondaryButton label={label} icon="x" disabled={off} onPress={act} /> : go(label, off, act)}
          </View>
        )}
      </View>
    );
  }
  const discardTarget = discard ? room?.members.find((m) => m.member_id === discard.attempt.member_id) : undefined;
  const discardName = discard ? (discardTarget ? memberName(discardTarget) : discard.attempt.member_id) : '';
  return (
    <ArtifactHost><View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1, marginTop: layout.headerHeight }}>
      <FlatList
        inverted ref={list} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        {...reading.props}
        onScrollToIndexFailed={({ index: missed, averageItemLength }) => {
          if (reading.onFailed({ index: missed, averageItemLength })) return;
          if (missed !== index || retries.current++ >= 4) return;
          list.current?.scrollToOffset({ offset: missed * averageItemLength, animated: false });
          clearTimeout(retryScroll.current);
          retryScroll.current = setTimeout(() => list.current?.scrollToIndex({ index: missed, viewPosition: 0.5, animated: false }), 100);
        }}
        data={items}
        keyExtractor={(i) => i.key}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: dockH + 8 + dockBottom, paddingBottom: 8, gap: 16 }}
        ListEmptyComponent={
          // a View: the inverted list un-flips its empty component through the element's style prop
          <View style={{ alignItems: 'center', paddingVertical: 24 }}>
            {!state && !error ? <Spinner size={20} /> : <DayMark label="まだ会話はありません" />}
          </View>
        }
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            {driver?.member_activity
              ?.filter((activity) => !!activity.tool)
              .map((activity) => {
                const line = `${memberName(room?.members.find((m) => m.member_id === activity.member_id))} · ${toolTitle(activity.tool!, true)}…`;
                return (
                  <View
                    key={activity.member_id}
                    accessible
                    accessibilityLabel={line}
                    style={{ height: 44, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                  >
                    <Spinner size={16} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                      {line}
                    </Text>
                  </View>
                );
              })}
            {[
              ...actions,
              ...pauses.filter(
                (p) => !actions.some((a) => a.kind === 'continue' && p.kind === 'continue' && p.discussion === a.discussion),
              ),
            ].map(actionCard)}
          </View>
        }
        renderItem={({ item, index }) => {
          const files = item.attachments.length ? <ArtifactChips items={item.attachments.map(a => ({
            kind: 'group-attachment', roomId: groupId, eventId: item.key, attachmentId: a.attachment_id,
            name: safeName(a.name), mime: a.mime, size: a.size, profile,
          }))} /> : null;
          // a system line: its subject (who assigned) in fg 600, the rest in fg2
          const at = item.kind === 'user' || item.kind === 'bot' ? -1 : item.body.indexOf(' が ');
          return (
            <View style={{ gap: 16 }}>
              {items[index + 1]?.day !== item.day && <DayMark label={item.day} />}
              {item.kind === 'user' ? (
                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                  {files}
                  {item.body.trim() ? <InkUserBubble text={item.body} highlighted={item.key === highlight} /> : null}
                </View>
              ) : item.kind === 'bot' ? (
                <View style={{ gap: 6 }}>
                  <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ marginLeft: -2 }}>
                      <MemberFace member={item.member} size={32} box={24} />
                    </View>
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg }}>
                      {item.label}
                    </Text>
                    {isLead(item.member, state?.context) && <LeadChip />}
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{item.time}</Text>
                  </View>
                  {item.tools.map((tool) => <ToolRow key={tool.toolId} tool={tool} onOpen={() => { lastDetail.current = tool; setSelectedTool({ row: item.key, member: item.member?.member_id, toolId: tool.toolId }); }} />)}
                  {!!item.body && <View>
                    {item.key === highlight && <Fill radius={8} color={theme.blue_t} />}
                    <Markdown text={item.body} />
                  </View>}
                  {files}
                </View>
              ) : (
                <View style={{ marginVertical: -6, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <GroupIcon name="corner-down-right" size={14} strokeWidth={2.2} color={theme.fg2} />
                  <Text style={{ flexShrink: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                    {at > 0 ? <Text style={{ ...fontStyle('600'), color: theme.fg }}>{item.body.slice(0, at)}</Text> : null}
                    {at > 0 ? item.body.slice(at) : item.body}
                  </Text>
                </View>
              )}
            </View>
          );
        }}
      />
      </View>
      {!keyboard ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: dockBottom + 2, backgroundColor: theme.bg }} /> : null}
      <View pointerEvents="box-none" onLayout={(e) => setDockH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', left: 0, right: 0, bottom: dockBottom, paddingBottom: keyboard ? 8 : 0,
          backgroundImage: `linear-gradient(${theme.bg0} 0px, ${theme.bg} 34px)` }}>
        <FlashNote note={note} />
        {blocked || error || failure || destinationLost ? (
          <View style={{ paddingHorizontal: 16, gap: 4 }}>
            {blocked && <FieldNote>{rosterWarning}</FieldNote>}
            {destinationLost ? <FieldNote>選択していた宛先のメンバーがグループから外れました。宛先を選び直してから送信してください。</FieldNote> : null}
            {error || failure ? <FieldNote alert>{failure || error}</FieldNote> : null}
          </View>
        ) : null}
        {search ? (
          <View style={{ marginHorizontal: 12, marginTop: 6, marginBottom: 8 }}>
            <FindBar
              value={query}
              onChangeText={(v) => { setQuery(v); setHit(0); }}
              onClose={closeSearch}
              countLabel={findCountLabel(query, pos + 1, hits.length)}
              countAccessibilityLabel={!query.trim() ? '検索語を入力' : hits.length ? `一致 ${pos + 1}件目、全${hits.length}件` : '一致なし'}
              onPrev={() => { if (hits.length) setHit((pos - 1 + hits.length) % hits.length); }}
              onNext={() => { if (hits.length) setHit((pos + 1) % hits.length); }}
              onSubmit={() => { if (hits.length) setHit((pos + 1) % hits.length); }}
              disabled={!hits.length}
              autoFocus
              placeholder="この会話を検索"
              accessibilityLabel="この会話を検索"
            />
          </View>
        ) : null}
        <View style={search ? { display: 'none' } : undefined}>
          <View style={{ marginHorizontal: 12, marginTop: 6, marginBottom: 8, borderRadius: 34, backgroundColor: theme.inv }}>
            {room ? (
              <View style={{ paddingTop: 10, paddingBottom: 2, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center' }}>
                <Tap
                  accessibilityRole="button"
                  accessibilityLabel={`宛先: ${targetTitle(activeTarget)}。タップで変更`}
                  accessibilityState={{ expanded: picker, disabled: busy }}
                  disabled={busy}
                  onPress={() => setPicker(true)}
                  style={{
                    height: 30,
                    paddingLeft: 10,
                    paddingRight: 9,
                    borderRadius: 15,
                    backgroundColor: theme.dockActive,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 5,
                    opacity: busy ? 0.5 : 1,
                  }}
                >
                  <View style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}>{mark(activeTarget.handle, false)}</View>
                  <Text style={{ fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.invfg }}>{targetTitle(activeTarget)}</Text>
                  <AppIcon name="chevron-down" size={14} strokeWidth={2.8} color={theme.invfg} />
                </Tap>
              </View>
            ) : null}
            <View style={{ marginHorizontal: -12, marginTop: -6, marginBottom: -8 }}>
              <InputBar
                draft={draft}
                profile={chatProfile}
                value={text}
                onChangeText={setText}
                placeholder={composerPlaceholder}
                inputLabel="メッセージ"
                onSend={() => { hapticLight(); send(); }}
                canSend={sendable}
                running={!!driver?.working}
                busySend={false}
                canStop={canStop}
                onStop={() => { if (canStop) void run(() => api.stop(room!)); }}
                locked={!!(busy || blocked)}
                onRemoveAttachment={(id) => {
                  const a = draft.items.find((i) => i.id === id);
                  if (!busy && a) { draft.remove(id); discardFile(a.uri); }
                }}
              />
            </View>
          </View>
        </View>
      </View>
      {showJump && <JumpToLatest above={dockBottom + dockH} topInset={layout.headerHeight} onPress={reading.jumpToLatest} />}
      <View pointerEvents="box-none" style={{ position: 'absolute', zIndex: 3, top: 0, left: 0, right: 0, height: layout.headerHeight }}>
        <Tap
          accessibilityRole="button"
          accessibilityLabel={search ? '検索を閉じる' : '戻る'}
          onPress={search ? closeSearch : navigation.goBack}
          // above the title button, which grows sideways with a long name
          style={{ position: 'absolute', zIndex: 1, left: 8, top: top + 4, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}
        >
          <AppIcon name="arrow-left" size={26} strokeWidth={2} color={theme.fg} />
        </Tap>
        <View pointerEvents="box-none" style={{ position: 'absolute', top: layout.faceTop, left: 22, right: 22, alignItems: 'center' }}>
          <Tap
            accessibilityRole="button"
            accessibilityLabel={`${room?.name || 'グループ'}の詳細を開く`}
            accessibilityState={{ disabled: !room }}
            disabled={!room}
            onPress={() => navigation.navigate('GroupDetail', { groupId, profile })}
            style={{ minWidth: CHAT_TITLE_WIDTH, minHeight: CHAT_TITLE_HEIGHT, maxWidth: '100%', paddingHorizontal: 14, borderRadius: 32, alignItems: 'center' }}
          >
            <View style={{ height: CHAT_FACE_HEIGHT, justifyContent: 'center' }}>
              {room ? <FaceCluster members={room.members ?? []} size={48} /> : null}
            </View>
            <Text numberOfLines={1} style={{ fontSize: 18, ...fontStyle('800'), lineHeight: CHAT_NAME_HEIGHT, color: theme.fg }}>{room?.name || 'グループ'}</Text>
          </Tap>
        </View>
        <View pointerEvents="box-none" style={{ position: 'absolute', top: layout.subTop, left: 12, right: 12, alignItems: 'center' }}>
          <Tap
            accessibilityRole="button"
            accessibilityLabel={room ? `${groupSubtitle((room.members ?? []).length)}。グループの詳細を開く` : 'グループチャット'}
            accessibilityState={{ disabled: !room }}
            disabled={!room}
            onPress={() => navigation.navigate('GroupDetail', { groupId, profile })}
            style={{ minHeight: CHAT_SUB_TARGET, paddingBottom: CHAT_SUB_TARGET - CHAT_SUB_ROW, maxWidth: '100%', paddingHorizontal: 12, borderRadius: 17,
              flexDirection: 'row', alignItems: 'center', gap: 7 }}
          >
            <GroupIcon name="users" size={15} strokeWidth={2.2} color={theme.fg2} />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg2 }}>
              {room ? groupSubtitle((room.members ?? []).length) : 'グループチャット'}
            </Text>
          </Tap>
        </View>
        <Tap accessibilityRole="button" accessibilityLabel="メンバー" disabled={!room}
          onPress={() => navigation.navigate('GroupDetail', { groupId, profile })}
          style={{ position: 'absolute', right: 8, top: top + 4, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
          <GroupIcon name="users" size={26} strokeWidth={2} color={theme.fg} />
        </Tap>
        <Tap
          accessibilityRole="button"
          accessibilityLabel={search ? '検索を閉じる' : 'この会話を検索'}
          accessibilityState={{ expanded: search }}
          onPress={() => (search ? closeSearch() : setSearch(true))}
          style={{ position: 'absolute', right: 52, top: top + 4, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}
        >
          <AppIcon name="search" size={24} strokeWidth={2.2} color={theme.fg} />
        </Tap>
      </View>
      <ToolDetailSheet tool={selectedTool ? detail ?? lastDetail.current : null} onClose={() => setSelectedTool(null)} />
      <AttachMenu visible={draft.menu} anchor={draft.anchor} bottom={dockBottom + dockH - 2} onClose={draft.closeMenu} onPick={draft.pick} />
      <BottomSheet visible={picker} title="回答者を選択" onClose={() => setPicker(false)}>
        <ScrollView accessibilityRole="radiogroup" accessibilityLabel="回答者" keyboardShouldPersistTaps="handled">
          {targets.map((t, i) => (
            <RadioRow
              key={`${t.kind}:${t.handle}`}
              first={i === 0}
              lead={t.kind === 'member' ? mark(t.handle, true) : undefined}
              title={targetTitle(t)}
              sub={targetSub(t)}
              checked={activeHandle === t.handle}
              onPress={() => chooseTarget(t.handle)}
            />
          ))}
        </ScrollView>
      </BottomSheet>
      <ConfirmDialog
        visible={!!discard}
        title={discardName ? `${discardName}の応答を破棄しますか？` : '応答を破棄しますか？'}
        body={discardName ? `${discardName}のこの試行は元に戻せません。` : 'この試行は元に戻せません。'}
        confirmLabel="破棄する"
        confirmIcon="trash-2"
        onCancel={() => setDiscard(null)}
        onConfirm={() => {
          if (discard && room) void run(() => api.discard(room, discard.attempt));
          setDiscard(null);
        }}
      />
    </View></ArtifactHost>
  );
}
