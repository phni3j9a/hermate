import React, { useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon,
  BottomSheet,
  ConfirmDialog,
  FieldNote,
  HeaderBack,
  ScreenHeader,
  SecondaryButton,
  Spinner,
  Tap,
  useHeaderPad,
  useKeyboardHeight,
} from '../../components';
import { memberName, isLead, pausedActions, pendingAction, timeline, type Action } from '../../hermes/groups/group-format';
import { rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { uuid } from '../chat/logic/api';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { DayMark, UserBubble } from '../bots/chat-parts';
import { Fill } from '../chat/thread/Fill';
import { Faces, GroupIcon, HeaderPill, LeadChip, MemberFace, ROUTE_HINT, SheetRow, useMemberTag } from './group-parts';
import { useRoom } from './use-room';

export function GroupScreen({ route, navigation }: RootScreenProps<'Group'>) {
  const windowHeight = useWindowDimensions().height;
  const { groupId, profile } = route.params,
    { state, events, error, api, refresh } = useRoom(groupId, profile);
  const room = state?.room,
    driver = state?.driver_status,
    { theme } = useTheme();
  const [text, setText] = useState(''),
    [to, setTo] = useState(''),
    [picker, setPicker] = useState(false),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('');
  const [discard, setDiscard] = useState<Extract<Action, { attempt: unknown }> | null>(null);
  const held = useRef({ words: '', id: '' });
  const top = useHeaderPad(),
    bottom = Math.max(useKeyboardHeight(), useSafeAreaInsets().bottom);
  const items = useMemo(() => timeline(events, room?.members ?? []).reverse(), [events, room?.members]);
  const blocked = room && rosterBlocked(room.members);
  const actions = (driver?.pending_actions ?? []).map(pendingAction).filter((a) => !!a);
  const pauses = useMemo(() => pausedActions(events, driver?.max_continues ?? 0), [events, driver?.max_continues]);
  const targets = [
    { handle: '', label: '指名しない' },
    { handle: 'all', label: '全員' },
    ...(room?.members ?? []).filter((m) => !!m.handle).map((m) => ({ handle: m.handle!, label: memberName(m) })),
  ];
  const tagOf = useMemberTag();
  const sendable = !!room && !blocked && !!text.trim() && !busy;
  /** at-sign for 指名しない, users for 全員, else the member's face. */
  function mark(handle: string, big: boolean) {
    if (!handle) return <GroupIcon name="at-sign" size={big ? 21 : 20} strokeWidth={big ? 2 : 2.1} />;
    if (handle === 'all') return <GroupIcon name="users" size={big ? 21 : 20} strokeWidth={big ? 2 : 2.1} />;
    return <MemberFace member={room?.members.find((m) => m.handle === handle)} size={big ? 46 : 40} box={big ? 36 : 30} />;
  }
  function sub(handle: string) {
    if (!handle) return ROUTE_HINT[state?.context?.routing || 'everyone'];
    if (handle === 'all') return `${room?.members.length ?? 0} Bot すべてが答えます`;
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
        <Text style={{ fontSize: 15, fontWeight: '600', color: disabled ? theme.fg2 : theme.invfg }}>{label}</Text>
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
      setFailure(String(e));
    } finally {
      setBusy(false);
      refresh();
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
            {member ? <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{memberName(member)}</Text> : null}
            <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '600', lineHeight: 22, color: theme.fg }}>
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
                  fontFamily: 'monospace',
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
              <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>操作内容がありません</Text>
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
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: top, paddingBottom: bottom }}>
      <FlatList
        inverted
        data={items}
        keyExtractor={(i) => i.key}
        contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12, gap: 18 }}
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
                const line = `${memberName(room?.members.find((m) => m.member_id === activity.member_id))} · 実行中: ${activity.tool}`;
                return (
                  <View
                    key={activity.member_id}
                    accessible
                    accessibilityLabel={line}
                    style={{ height: 44, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                  >
                    <Spinner size={16} />
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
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
          // a system line: its subject (who assigned) in fg 600, the rest in fg2
          const at = item.kind === 'user' || item.kind === 'bot' ? -1 : item.body.indexOf(' が ');
          return (
            <View style={{ gap: 18 }}>
              {items[index + 1]?.day !== item.day && <DayMark label={item.day} />}
              {item.kind === 'user' ? (
                <UserBubble text={item.body} />
              ) : item.kind === 'bot' ? (
                <View style={{ gap: 6 }}>
                  <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ marginLeft: -2 }}>
                      <MemberFace member={item.member} size={32} box={24} />
                    </View>
                    <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, fontWeight: '600', lineHeight: 20, color: theme.fg }}>
                      {item.label}
                    </Text>
                    {isLead(item.member, state?.context) && <LeadChip />}
                    <Text style={{ fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{item.time}</Text>
                  </View>
                  <Text selectable style={{ color: theme.fg, fontSize: 16, lineHeight: 26 }}>
                    {item.body}
                  </Text>
                </View>
              ) : (
                <View style={{ marginVertical: -6, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <GroupIcon name="corner-down-right" size={14} strokeWidth={2.2} color={theme.fg2} />
                  <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
                    {at > 0 ? <Text style={{ fontWeight: '600', color: theme.fg }}>{item.body.slice(0, at)}</Text> : null}
                    {at > 0 ? item.body.slice(at) : item.body}
                  </Text>
                </View>
              )}
            </View>
          );
        }}
      />
      {blocked || error || failure ? (
        <View style={{ paddingHorizontal: 16, gap: 4 }}>
          {blocked && <FieldNote>{rosterWarning}</FieldNote>}
          {error || failure ? <FieldNote alert>{failure || error}</FieldNote> : null}
        </View>
      ) : null}
      <View
        style={{
          marginTop: 8,
          marginHorizontal: 12,
          marginBottom: 6,
          padding: 4,
          flexDirection: 'row',
          alignItems: 'flex-end',
          backgroundColor: theme.surface,
          borderRadius: 26,
          boxShadow: theme.elev,
        }}
      >
        <Tap
          accessibilityLabel={`宛先: ${targets.find((t) => t.handle === to)?.label ?? '指名しない'}。タップで変更`}
          accessibilityState={{ expanded: picker }}
          onPress={() => setPicker(true)}
          style={{ height: 44, paddingLeft: 7, paddingRight: 1, marginRight: 6, flexDirection: 'row', alignItems: 'center' }}
        >
          <View style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}>{mark(to, false)}</View>
          <AppIcon name="chevron-down" size={12} strokeWidth={2.8} color={theme.fg2} />
        </Tap>
        <TextInput
          multiline
          editable={!busy && !blocked}
          value={text}
          onChangeText={setText}
          accessibilityLabel="メッセージ"
          placeholder={`${to ? targets.find((t) => t.handle === to)?.label : room?.name || 'グループ'}にメッセージ`}
          placeholderTextColor={theme.fg2}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          style={{
            flex: 1,
            minHeight: 44,
            maxHeight: 120,
            paddingVertical: 11,
            paddingHorizontal: 2,
            color: theme.fg,
            fontSize: 16,
            textAlignVertical: 'top',
          }}
        />
        {driver?.working ? (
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
        ) : (
          <Tap
            accessibilityLabel="送信"
            accessibilityState={{ disabled: !sendable }}
            disabled={!sendable}
            onPress={() =>
              run(async () => {
                const words = (to ? `@${to} ` : '') + text.trim();
                if (held.current.words !== words) held.current = { words, id: uuid() };
                await api.send(room!, words, held.current.id);
                held.current.words = '';
                setText('');
              })
            }
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              {sendable ? <Fill radius={18} color={theme.inv} /> : null}
              <AppIcon name="arrow-up" size={20} strokeWidth={2.4} color={sendable ? theme.invfg : theme.fg2} />
            </View>
          </Tap>
        )}
      </View>
      <ScreenHeader
        left={<HeaderBack onPress={navigation.goBack} />}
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
      <BottomSheet visible={picker} title="宛先" onClose={() => setPicker(false)}>
        {/* up to 8 rows: scroll when large text makes them taller than the sheet can show */}
        <ScrollView accessibilityRole="radiogroup" style={{ marginTop: 6, maxHeight: windowHeight * 0.6 }}>
          {targets.map((t) => (
            <SheetRow
              key={t.handle}
              lead={mark(t.handle, true)}
              title={t.label}
              sub={sub(t.handle)}
              checked={to === t.handle}
              onPress={() => {
                setTo(t.handle);
                setPicker(false);
              }}
            />
          ))}
        </ScrollView>
      </BottomSheet>
      <ConfirmDialog
        visible={!!discard}
        title="応答を破棄しますか？"
        body="この試行は元に戻せません。"
        confirmLabel="破棄する"
        confirmIcon="x"
        onCancel={() => setDiscard(null)}
        onConfirm={() => {
          if (discard && room) void run(() => api.discard(room, discard.attempt));
          setDiscard(null);
        }}
      />
    </View>
  );
}
