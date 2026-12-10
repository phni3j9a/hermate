import React, { useMemo, useRef, useState } from 'react';
import { FlatList, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import CornerDownRight from 'lucide-react-native/icons/corner-down-right';
import {
  AppIcon,
  BottomSheet,
  Card,
  ConfirmDialog,
  FieldNote,
  HeaderBack,
  ListRow,
  PillButton,
  ScreenHeader,
  Spinner,
  Tap,
  TextButton,
  useHeaderPad,
  useKeyboardHeight,
} from '../../components';
import { memberName, isLead, pausedActions, pendingAction, timeline, type Action } from '../../hermes/groups/group-format';
import { rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { uuid } from '../chat/logic/api';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { Faces } from './group-parts';
import { useRoom } from './use-room';

export function GroupScreen({ route, navigation }: RootScreenProps<'Group'>) {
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
    return (
      <Card key={index} style={{ padding: 12, gap: 4 }}>
        <Text style={{ color: theme.fg, fontWeight: '600' }}>
          {member ? memberName(member) + ' · ' : ''}
          {a.kind === 'approval' ? '承認が必要です' : a.kind === 'continue' ? '会話を続けますか？' : '応答の処理'}
        </Text>
        {a.kind === 'approval' ? (
          <>
            <Text selectable style={{ color: theme.fg }}>
              {a.preview || '操作内容がありません'}
            </Text>
            <View style={{ flexDirection: 'row' }}>
              <TextButton
                label="拒否"
                disabled={busy || blocked || !a.deny}
                onPress={() => run(() => api.approve(room!, a.attempt, a.request, 'deny'))}
              />
              <TextButton
                label="許可"
                disabled={busy || blocked || !a.allow}
                onPress={() => run(() => api.approve(room!, a.attempt, a.request, 'once'))}
              />
            </View>
          </>
        ) : (
          <TextButton
            label={a.kind === 'continue' ? '続ける' : a.kind === 'discard' ? '破棄' : '再試行'}
            disabled={busy || (blocked && a.kind !== 'discard')}
            onPress={() =>
              a.kind === 'discard'
                ? setDiscard(a)
                : run(() => (a.kind === 'continue' ? api.continue(room!, a.discussion) : api.retry(room!, a.attempt)))
            }
          />
        )}
      </Card>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: top, paddingBottom: bottom }}>
      <FlatList
        inverted
        data={items}
        keyExtractor={(i) => i.key}
        contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 8, gap: 10 }}
        ListEmptyComponent={!state && !error ? <Spinner /> : <FieldNote>まだ会話はありません</FieldNote>}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            {driver?.member_activity
              ?.filter((activity) => !!activity.tool)
              .map((activity) => (
                <FieldNote
                  key={activity.member_id}
                >{`${memberName(room?.members.find((m) => m.member_id === activity.member_id))} · 実行中: ${activity.tool}`}</FieldNote>
              ))}
            {[
              ...actions,
              ...pauses.filter(
                (p) => !actions.some((a) => a.kind === 'continue' && p.kind === 'continue' && p.discussion === a.discussion),
              ),
            ].map(actionCard)}
          </View>
        }
        renderItem={({ item, index }) => (
          <View style={{ gap: 8 }}>
            {items[index + 1]?.day !== item.day && (
              <Text style={{ color: theme.fg2, alignSelf: 'center', fontSize: 12 }}>{item.day}</Text>
            )}
            {item.kind === 'user' ? (
              <View style={{ alignSelf: 'flex-end', maxWidth: '85%', borderRadius: 18, padding: 12, backgroundColor: theme.fill }}>
                <Text selectable style={{ color: theme.fg, fontSize: 16 }}>
                  {item.body}
                </Text>
              </View>
            ) : item.kind === 'bot' ? (
              <>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Faces members={[item.member ?? {}]} />
                  <Text style={{ color: theme.fg, fontWeight: '600', flexShrink: 1 }}>{item.label}</Text>
                  {isLead(item.member, state?.context) && (
                    <Text style={{ backgroundColor: theme.fill, color: theme.fg, paddingHorizontal: 6, borderRadius: 8 }}>
                      リーダー
                    </Text>
                  )}
                  <Text style={{ color: theme.fg2, fontSize: 12 }}>{item.time}</Text>
                </View>
                <Text selectable style={{ color: theme.fg, fontSize: 16, lineHeight: 24 }}>
                  {item.body}
                </Text>
              </>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <CornerDownRight size={15} color={theme.fg2} />
                <Text style={{ color: theme.fg2, flexShrink: 1 }}>{item.body}</Text>
              </View>
            )}
          </View>
        )}
      />
      {blocked && <FieldNote>{rosterWarning}</FieldNote>}
      {error || failure ? <FieldNote alert>{failure || error}</FieldNote> : null}
      <View
        style={{
          margin: 8,
          paddingHorizontal: 8,
          minHeight: 52,
          flexDirection: 'row',
          alignItems: 'center',
          backgroundColor: theme.surface,
          borderRadius: 26,
          boxShadow: theme.elev,
        }}
      >
        <Tap
          accessibilityLabel="宛先を変更"
          onPress={() => setPicker(true)}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={{ color: theme.fg, fontSize: 18 }}>@⌄</Text>
        </Tap>
        <TextInput
          multiline
          editable={!busy && !blocked}
          value={text}
          onChangeText={setText}
          accessibilityLabel="メッセージ"
          placeholder={`${to ? targets.find((t) => t.handle === to)?.label : room?.name || 'グループ'}にメッセージ`}
          placeholderTextColor={theme.fg2}
          style={{ flex: 1, maxHeight: 120, minHeight: 44, color: theme.fg, fontSize: 16 }}
        />
        {driver?.working ? (
          <TextButton label="停止" disabled={busy} onPress={() => run(() => api.stop(groupId))} />
        ) : (
          <Tap
            accessibilityLabel="送信"
            disabled={!room || blocked || !text.trim() || busy}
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
            <AppIcon name="arrow-up" color={text.trim() ? theme.fg : theme.fg2} />
          </Tap>
        )}
      </View>
      <ScreenHeader
        left={<HeaderBack onPress={navigation.goBack} />}
        center={
          <PillButton
            style={{ maxWidth: '72%' }}
            label={`${room?.name || 'グループ'}　›`}
            leading={<Faces members={room?.members ?? []} size={24} />}
            disabled={!room}
            onPress={() => navigation.navigate('GroupDetail', { groupId, profile })}
          />
        }
      />
      <BottomSheet visible={picker} title="宛先" onClose={() => setPicker(false)}>
        {targets.map((t) => (
          <ListRow
            key={t.handle}
            label={t.label}
            value={to === t.handle ? '✓' : ''}
            onPress={() => {
              setTo(t.handle);
              setPicker(false);
            }}
          />
        ))}
      </BottomSheet>
      <ConfirmDialog
        visible={!!discard}
        title="応答を破棄しますか？"
        body="この試行は元に戻せません。"
        confirmLabel="破棄する"
        confirmIcon="x"
        onCancel={() => setDiscard(null)}
        onConfirm={() => {
          if (discard) void run(() => api.discard(groupId, discard.attempt));
          setDiscard(null);
        }}
      />
    </View>
  );
}
