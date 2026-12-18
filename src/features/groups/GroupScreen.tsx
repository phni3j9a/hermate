import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon,
  FloatingPopover, HeaderCircleButton, hapticSelection,
  ConfirmDialog,
  FieldNote,
  HeaderBack,
  ScreenHeader,
  SecondaryButton,
  Spinner,
  TAB_ROW, Tap,
  useDockFoot,
  useKeyboardHeight,
} from '../../components';
import { memberName, isLead, pausedActions, pendingAction, timeline, type Action } from '../../hermes/groups/group-format';
import { attachmentKind, checkGroupAttachments, type ManifestEntry, rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { uuid } from '../chat/logic/api';
import type { BotsStackScreenProps } from '../../navigation/types';
import { useDraft, useReading } from '../../storage/use-drafts';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { DayMark, UserBubble } from '../bots/chat-parts';
import { ArtifactChips, ArtifactHost } from '../artifacts/Artifacts';
import { safeName } from '../../hermes/artifacts/refs';
import { ToolRow } from '../chat/thread/TurnParts';
import { ToolDetailSheet } from '../chat/thread/ToolDetailSheet';
import { friendlyError, toolTitle } from '../chat/thread/format';
import { Markdown } from '../chat/thread/Markdown';
import { JUMP_BUTTON_GAP, JumpToLatest, useJumpToLatest } from '../chat/thread/JumpToLatest';
import { PlusButton, AttachmentStrip, AttachMenu, type PopoverAnchor } from '../chat/thread/Attachments';
import { FlashNote, SpringAction, composerShadow, useFlash, useComposerDraft } from '../chat/thread/InputBar';
import { deviceIO, discard as discardFile } from '../chat/thread/pickers';
import type { ToolPart } from '../chat/logic/thread';
import { Fill } from '../chat/thread/Fill';
import { Faces, GroupIcon, HeaderPill, LeadChip, MemberFace, ROUTE_HINT, SheetRow, useMemberTag } from './group-parts';
import { useRoom } from './use-room';

const SEARCH_HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

export function GroupScreen({ route, navigation }: BotsStackScreenProps<'Group'>) {
  const windowHeight = useWindowDimensions().height;
  const { groupId, profile } = route.params,
    { state, events, error, api, refresh, loaded } = useRoom(groupId, profile);
  const room = state?.room,
    driver = state?.driver_status,
    { theme } = useTheme();
  const { text, setText, entry } = useDraft(`group:${groupId}`);
  const [focused, setFocused] = useState(false),
    [to, setTo] = useState(''),
    [anchor, setAnchor] = useState<PopoverAnchor>(),
    [picker, setPicker] = useState(false),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  const [discard, setDiscard] = useState<Extract<Action, { attempt: unknown }> | null>(null);
  const held = useRef({ key: '', id: '', uploads: [] as string[] });
  const recipient = useRef<React.ComponentRef<typeof View>>(null);
  const { top } = useSafeAreaInsets(), foot = useDockFoot(), keyboard = useKeyboardHeight();
  const dockBottom = keyboard || TAB_ROW + foot;
  const [dockH, setDockH] = useState(72);
  const { note, flash } = useFlash(), draft = useComposerDraft(flash);
  const items = useMemo(() => timeline(events, room?.members ?? []).reverse(), [events, room?.members]);
  const [selectedTool, setSelectedTool] = useState<{ row: string; member?: string | null; toolId: string } | null>(null);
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
  const [search, setSearch] = useState(false), [query, setQuery] = useState(''), [hit, setHit] = useState(0);
  const reading = useReading(entry, list, items, loaded, search);
  const jump = useJumpToLatest(list, reading.props);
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
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!navigation.isFocused()) return false;
      closeSearch(); return true;
    });
    return () => sub.remove();
  }, [search, closeSearch, navigation]);
  const blocked = room && rosterBlocked(room.members);
  const actions = (driver?.pending_actions ?? []).map(pendingAction).filter((a) => !!a);
  const pauses = useMemo(() => pausedActions(events, driver?.max_continues ?? 0), [events, driver?.max_continues]);
  const targets = [
    { handle: '', label: '指名しない' },
    { handle: 'all', label: '全員' },
    ...(room?.members ?? []).filter((m) => !!m.handle).map((m) => ({ handle: m.handle!, label: memberName(m) })),
  ];
  const tagOf = useMemberTag();
  const sendable = !!room && !blocked && !!(text.trim() || draft.items.length) && !draft.preparing && !busy;
  /** at-sign for 指名しない, users for 全員, else the member's face. */
  function mark(handle: string, big: boolean) {
    if (!handle) return <GroupIcon name="at-sign" size={big ? 21 : 20} strokeWidth={big ? 2 : 2.1} />;
    if (handle === 'all') return <GroupIcon name="users" size={big ? 21 : 20} strokeWidth={big ? 2 : 2.1} />;
    return <MemberFace member={room?.members.find((m) => m.handle === handle)} size={big ? 46 : 40} box={big ? 36 : 30} />;
  }
  function sub(handle: string) {
    if (!handle) return ROUTE_HINT[state?.context?.routing || 'everyone'];
    if (handle === 'all') return `${room?.members.length ?? 0} 体の Agent すべてが答えます`;
    const m = room?.members.find((m) => m.handle === handle);
    return [tagOf(m), isLead(m, state?.context) && 'リーダー'].filter(Boolean).join(' · ');
  }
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
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setFailure('');
    try {
      await fn();
    } catch (e) {
      setFailure(friendlyError(String(e)));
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
      const words = (to ? `@${to} ` : '') + text.trim();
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
      held.current.key = '';
      draft.clear();
      draft.items.forEach((a) => discardFile(a.uri));
      setText('');
    }
  }
  function actionCard(a: Action, index: number) {
    const member = 'attempt' in a && room?.members.find((m) => m.member_id === a.attempt.member_id);
    const title = a.kind === 'approval' ? '承認が必要です' : a.kind === 'continue' ? '会話を続けますか？' : '応答の処理';
    const label = a.kind === 'continue' ? '続ける' : a.kind === 'discard' ? '破棄' : '再試行',
      off = !!(busy || blocked),
      act = () =>
        a.kind === 'discard'
          ? setDiscard(a)
          : run(() => (a.kind === 'continue' ? api.continue(room!, a.discussion) : api.retry(room!, a.attempt)));
    // qcard: who asks (face 36 · name over the title), what it is about, then the 48 dp pills
    return (
      <View
        key={index}
        style={{ borderRadius: 24, padding: 16, gap: 12, backgroundColor: theme.surface, boxShadow: theme.elev }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {member ? (
            <MemberFace member={member} size={46} box={36} />
          ) : (
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="message-circle" size={18} strokeWidth={2.2} color={theme.fg2} />
            </View>
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            {member ? <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{memberName(member)}</Text> : null}
            <Text accessibilityRole="header" style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>
              {title}
            </Text>
          </View>
        </View>
        {a.kind === 'approval' ? (
          <>
            {a.preview ? (
              <Text
                selectable
                style={{
                  fontSize: 13.5,
                  lineHeight: 22,
                  ...fontStyle('400', true),
                  color: theme.fg,
                  backgroundColor: theme.codebg,
                  paddingVertical: 11,
                  paddingHorizontal: 14,
                  borderRadius: 14,
                  overflow: 'hidden',
                }}
              >
                {a.preview}
              </Text>
            ) : (
              <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>操作内容がありません</Text>
            )}
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <SecondaryButton
                label="拒否"
                disabled={busy || blocked || !a.deny}
                onPress={() => run(() => api.approve(room!, a.attempt, a.request, 'deny'))}
              />
              {go('許可', !!(busy || blocked || !a.allow), () => run(() => api.approve(room!, a.attempt, a.request, 'once')))}
            </View>
          </>
        ) : (
          <View style={{ flexDirection: 'row' }}>
            {a.kind === 'discard' ? <SecondaryButton label={label} icon="x" disabled={off} onPress={act} /> : go(label, off, act)}
          </View>
        )}
      </View>
    );
  }
  return (
    <ArtifactHost><View style={{ flex: 1, backgroundColor: theme.bg }}>
      <FlatList
        inverted ref={list} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        {...reading.props}
        {...jump.scrollProps}
          onScrollToIndexFailed={({ index: missed, averageItemLength }) => {
            if (reading.onFailed({ index: missed, averageItemLength })) return;
            if (missed !== index || retries.current++ >= 4) return;
            list.current?.scrollToOffset({ offset: missed * averageItemLength, animated: false });
            clearTimeout(retryScroll.current);
            retryScroll.current = setTimeout(() => list.current?.scrollToIndex({ index: missed, viewPosition: 0.5, animated: false }), 100);
          }}
        data={items}
        keyExtractor={(i) => i.key}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: dockH + 8 + dockBottom, paddingBottom: top + (search ? 116 : 72), gap: 18 }}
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
            <View style={{ gap: 18 }}>
              {items[index + 1]?.day !== item.day && <DayMark label={item.day} />}
              {item.kind === 'user' ? (
                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                  {files}
                  <UserBubble text={item.body} highlighted={item.key === highlight} />
                </View>
              ) : item.kind === 'bot' ? (
                <View style={{ gap: 6 }}>
                  <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ marginLeft: -2 }}>
                      <MemberFace member={item.member} size={32} box={24} />
                    </View>
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>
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
      {!keyboard ? <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: dockBottom + 2, backgroundColor: theme.bg }} /> : null}
      <View pointerEvents="box-none" onLayout={(e) => setDockH(e.nativeEvent.layout.height)}
        style={{ position: 'absolute', left: 0, right: 0, bottom: dockBottom, paddingBottom: keyboard ? 8 : 0,
          backgroundImage: `linear-gradient(${theme.bg0} 0px, ${theme.bg} 34px)` }}>
        <FlashNote note={note} />
        {blocked || error || failure ? (
          <View style={{ paddingHorizontal: 16, gap: 4 }}>
            {blocked && <FieldNote>{rosterWarning}</FieldNote>}
            {error || failure ? <FieldNote alert>{failure || error}</FieldNote> : null}
          </View>
        ) : null}
        <View
          style={{
            marginTop: 6,
            marginHorizontal: 14,
            marginBottom: 8,
            paddingHorizontal: 6,
            paddingVertical: 3,
            backgroundColor: theme.surface,
            borderRadius: 26,
            boxShadow: composerShadow(theme.dark),
          }}
        >
          <AttachmentStrip items={draft.items} preparing={draft.preparing} onRemove={(id) => {
            const a = draft.items.find((i) => i.id === id);
            if (!busy && a) { draft.remove(id); discardFile(a.uri); }
          }} />
          <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'flex-end' }}>
            <PlusButton open={draft.menu} disabled={!!(busy || blocked)} onPress={draft.toggleMenu} />
            <View collapsable={false} ref={recipient}>
              <Tap
                accessibilityLabel={`宛先: ${targets.find((t) => t.handle === to)?.label ?? '指名しない'}。タップで変更`}
                accessibilityState={{ expanded: picker, disabled: busy }}
                disabled={busy} onPress={() => recipient.current?.measureInWindow((x, y, width, height) => { setAnchor({ x, y, width, height }); setPicker(true); })}
                style={{ height: 44, paddingLeft: 7, paddingRight: 1, marginRight: 4, flexDirection: 'row', alignItems: 'center' }}
              >
                <View style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}>{mark(to, false)}</View>
                <AppIcon name="chevron-down" size={12} strokeWidth={2.8} color={theme.fg2} />
              </Tap>
            </View>
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <TextInput
                multiline
                editable={!busy && !blocked}
                value={text}
                onChangeText={setText}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                accessibilityLabel="メッセージ"
                placeholder={focused ? `${to ? targets.find((t) => t.handle === to)?.label : room?.name || 'グループ'}にメッセージ` : ''}
                placeholderTextColor={theme.fg2}
                cursorColor={theme.fg}
                selectionColor={theme.badge}
                style={{
                  minHeight: 44,
                  maxHeight: 120,
                  paddingVertical: 11,
                  paddingHorizontal: 4,
                  color: theme.fg,
                  ...fontStyle(), fontSize: 16,
                  textAlignVertical: 'top',
                }}
              />
              {!text && !focused ? (
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 6 }]}>
                  <Text numberOfLines={1} style={{ textAlign: 'center', ...fontStyle(), fontSize: 15.5, lineHeight: 22, color: theme.fg2, opacity: 0.8 }}>
                    {`${to ? targets.find((t) => t.handle === to)?.label : room?.name || 'グループ'}にメッセージ`}
                  </Text>
                </View>
              ) : null}
            </View>
            {driver?.working ? (
              <SpringAction>
                <Tap
                  accessibilityLabel="停止"
                  accessibilityState={{ disabled: !!(busy || blocked) }}
                  disabled={!!(busy || blocked)}
                  onPress={() => room && run(() => api.stop(room))}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      backgroundColor: theme.inv,
                      opacity: busy ? 0.5 : 1,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: theme.invfg }} />
                  </View>
                </Tap>
              </SpringAction>
            ) : text.trim() !== '' || draft.items.length > 0 ? (
              <SpringAction>
                <Tap
                  accessibilityLabel="送信"
                  accessibilityState={{ disabled: !sendable }}
                  disabled={!sendable}
                  onPress={send}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                >
                  <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                    {sendable ? <Fill radius={18} color={theme.inv} /> : null}
                    <AppIcon name="arrow-up" size={20} strokeWidth={2.4} color={sendable ? theme.invfg : theme.fg2} />
                  </View>
                </Tap>
              </SpringAction>
            ) : null}
          </View>
        </View>
      </View>
      <JumpToLatest visible={jump.visible} bottom={dockBottom + dockH + JUMP_BUTTON_GAP} onPress={() => { reading.toLatest(); jump.scrollToLatest(); }} />
      <ScreenHeader
        right={<HeaderCircleButton icon="search" iconSize={21} label="この会話を検索" onPress={() => search ? closeSearch() : setSearch(true)} />}
        left={<HeaderBack onPress={search ? closeSearch : navigation.goBack} />}
        center={
          <HeaderPill
            style={{ maxWidth: '72%', paddingLeft: 10, paddingRight: 12 }}
            label={room?.name || 'グループ'}
            accessibilityLabel={`${room?.name || 'グループ'}の詳細を開く`}
            lead={<Faces members={room?.members ?? []} size={26} />}
            trail={<AppIcon name="chevron-right" size={15} strokeWidth={2.4} color={theme.fg2} />}
            disabled={!room}
            onPress={() => navigation.navigate('GroupDetail', { groupId, profile })}
          />
        }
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
      <ToolDetailSheet tool={selectedTool ? detail ?? lastDetail.current : null} onClose={() => setSelectedTool(null)} />
      <AttachMenu visible={draft.menu} anchor={draft.anchor} bottom={dockBottom + dockH - 2} onClose={draft.closeMenu} onPick={draft.pick} />
      <FloatingPopover visible={picker} onClose={() => setPicker(false)} width={272} accessibilityLabel="宛先"
        anchor={anchor && { ...anchor, height: Math.max(anchor.height, windowHeight - anchor.y) }}>
        <View style={{ padding: 6 }}>
          <Text style={{ paddingTop: 8, paddingHorizontal: 10, paddingBottom: 4, ...fontStyle('600'), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>宛先</Text>
          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="radiogroup" style={{ maxHeight: Math.min(windowHeight * 0.6, Math.max(52, (anchor?.y ?? windowHeight) - top - 56)) }}>
            {targets.map((t) => (
              <SheetRow
                key={t.handle}
                lead={mark(t.handle, true)}
                title={t.label}
                sub={sub(t.handle)}
                checked={to === t.handle}
                onPress={() => {
                  hapticSelection();
                  setTo(t.handle);
                  setPicker(false);
                }}
              />
            ))}
          </ScrollView>
        </View>
      </FloatingPopover>
      <ConfirmDialog
        visible={!!discard}
        title="応答を破棄しますか？"
        body="この試行は元に戻せません。"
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
