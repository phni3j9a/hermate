// グループの詳細 (#229 Phase 5a): design/mock/js/daily.js PAGES.room. Members stay fixed after creation; the
// responder radio (全員 / リーダーが選択 / 自動 is offered only when the gateway supports it or already uses it),
// leader crew, purpose, shared memo, rename dialog and disband confirmation keep the existing group context API.
import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  Card,
  ConfirmDialog,
  FieldNote,
  HeaderBack,
  PressableRow,
  ScreenHeader,
  SectionLabel,
  Separator,
  Spinner,
  Tap,
  TextButton,
  TextField,
} from '../../components';
import type { GroupsStateResult, RoomContext, RoomMember } from '../../hermes/vendor/gateway-contract.generated';
import { memberName } from '../../hermes/groups/group-format';
import { rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { ChatDialog, DialogAction } from '../chat/parts';
import { AreaField, HeaderAction } from '../bots/bot-parts';
import { FaceCluster, GroupForm, GroupIcon, MemberFace, MemberRow, Radio, useGroups } from './group-parts';
import {
  applyRouting,
  groupSubtitle,
  leaderCandidates,
  routingDiffers,
  routingOptions,
} from './group-view';

/** Only a member seated from this gateway's own profile has a local BotDetail (a peer's profile name may collide). */
const localProfile = (m: RoomMember) => (m.target == null || m.target.kind === 'local' ? m.profile || null : null);

export function GroupDetailScreen({ route, navigation }: RootScreenProps<'GroupDetail'>) {
  const { groupId: id, profile } = route.params,
    api = useGroups(profile),
    { theme } = useTheme();
  const [state, setState] = useState<GroupsStateResult>(),
    [draft, setDraft] = useState<RoomContext>({ purpose: '', notes: '' });
  const [dialog, setDialog] = useState(''),
    [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [load, setLoad] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    setState(undefined);
    api
      .state(id)
      .then((s) => {
        if (active) {
          setDraft(s.context ?? { purpose: '', notes: '' });
          setState(s);
        }
      })
      .catch((e) => active && setError(String(e)));
    return () => {
      active = false;
    };
  }, [api, id, load]);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setDialog('');
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const saved = state?.context;
  const routed = routingDiffers(saved, draft);
  const dirty = !!state && (routed || draft.purpose !== (saved?.purpose ?? '') || draft.notes !== (saved?.notes ?? ''));
  const save = () => {
    if (!dirty || busy) return;
    void run(async () => {
      const { context } = await api.context(id, {
        purpose: draft.purpose,
        notes: draft.notes,
        ...(routed ? { routing: draft.routing, lead_member_id: draft.lead_member_id } : {}),
      });
      setDraft(context);
      setState({ ...state!, context });
    });
  };
  const room = state?.room,
    blocked = !!room && rosterBlocked(room.members),
    members = room?.members ?? [];
  const options = routingOptions(state?.driver_status?.routing_modes, draft.routing);
  const routeMode = draft.routing || 'everyone';
  const leaders = leaderCandidates(members);
  const leadId = routeMode === 'lead' ? draft.lead_member_id || '' : '';
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <GroupForm>
        {error ? <FieldNote alert>{error}</FieldNote> : null}
        {!room ? (
          error ? (
            <TextButton label="再読み込み" icon="refresh-cw" onPress={() => setLoad(load + 1)} />
          ) : (
            <View accessible accessibilityLabel="読み込んでいます" style={{ alignItems: 'center', paddingVertical: 24 }}>
              <Spinner size={20} />
            </View>
          )
        ) : (
          <>
            <View style={{ alignItems: 'center' }}>
              <FaceCluster members={members} size={104} />
              <View style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                <Text
                  accessibilityRole="header"
                  style={{ flexShrink: 1, fontSize: 26, ...fontStyle('700'), lineHeight: 34, color: theme.fg, textAlign: 'center' }}
                >
                  {room.name}
                </Text>
                <Tap
                  accessibilityLabel="名前を変更"
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={() => {
                    setName(room.name);
                    setDialog('name');
                  }}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: theme.fill,
                    opacity: busy ? 0.5 : 1,
                  }}
                >
                  <GroupIcon name="pencil" size={20} strokeWidth={2.2} color={theme.fg2} />
                </Tap>
              </View>
              <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                {groupSubtitle(members.length)}
              </Text>
            </View>
            <View style={{ gap: 6 }}>
              <SectionLabel inset={4}>メンバー</SectionLabel>
              <Card>
                {members.map((m, i) => (
                  <React.Fragment key={m.member_id || m.profile || i}>
                    {i ? <Separator left={64} /> : null}
                    <MemberRow
                      member={m}
                      name={memberName(m)}
                      lead={!!m.member_id && leadId === m.member_id}
                      disabled={!localProfile(m)}
                      onPress={() => localProfile(m) && navigation.navigate('BotDetail', { profile: localProfile(m)! })}
                    />
                  </React.Fragment>
                ))}
              </Card>
              <FieldNote>メンバーはグループ作成時に決まります。</FieldNote>
            </View>
            <View style={{ gap: 6 }}>
              <SectionLabel inset={4}>指名がないときの回答者</SectionLabel>
              <Card>
                <View accessibilityRole="radiogroup" accessibilityLabel="指名がないときの回答者">
                  {options.map((o, i) => {
                    const checked = routeMode === o.value;
                    return (
                      <React.Fragment key={o.value}>
                        {i ? <Separator left={16} /> : null}
                        <PressableRow
                          haptic="selection"
                          disabled={busy}
                          accessibilityRole="radio"
                          accessibilityLabel={`${o.label}、${o.hint}`}
                          accessibilityState={{ checked, disabled: busy }}
                          onPress={() => setDraft((d) => applyRouting(d, o.value, members))}
                          style={{
                            minHeight: 64,
                            paddingHorizontal: 16,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 12,
                            opacity: busy ? 0.5 : 1,
                          }}
                        >
                          <View style={{ flex: 1, minWidth: 0, paddingVertical: 9 }}>
                            <Text style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{o.label}</Text>
                            <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{o.hint}</Text>
                          </View>
                          <Radio on={checked} />
                        </PressableRow>
                      </React.Fragment>
                    );
                  })}
                </View>
              </Card>
            </View>
            {routeMode === 'lead' ? (
              <View style={{ gap: 6 }}>
                <SectionLabel inset={4} style={{ height: 'auto', minHeight: 32, paddingTop: 4, paddingBottom: 0 }}>
                  リーダー
                </SectionLabel>
                {leaders.length ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    accessibilityRole="radiogroup"
                    accessibilityLabel="リーダー"
                    contentContainerStyle={{ gap: 2, paddingHorizontal: 4, paddingVertical: 2 }}
                  >
                    {leaders.map((m) => {
                      const on = draft.lead_member_id === m.member_id;
                      return (
                        <Tap
                          key={m.member_id!}
                          haptic="selection"
                          accessibilityRole="radio"
                          accessibilityLabel={`${memberName(m)}、リーダー`}
                          accessibilityState={{ checked: on, disabled: busy }}
                          disabled={busy}
                          onPress={() => setDraft((d) => applyRouting(d, 'lead', members, m.member_id))}
                          style={{
                            minWidth: 72,
                            borderRadius: 20,
                            paddingVertical: 7,
                            paddingHorizontal: 5,
                            alignItems: 'center',
                            gap: 4,
                            backgroundColor: on ? theme.fill : 'transparent',
                            boxShadow: on ? `inset 0 0 0 2.5px ${theme.inv}` : undefined,
                            opacity: busy ? 0.5 : 1,
                          }}
                        >
                          <MemberFace member={m} size={44} />
                          <Text
                            numberOfLines={1}
                            style={{ maxWidth: '100%', paddingHorizontal: 4, fontSize: 13, ...fontStyle('700'), lineHeight: 18, color: theme.fg }}
                          >
                            {memberName(m)}
                          </Text>
                        </Tap>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <FieldNote>リーダーに選べるメンバーがいません。</FieldNote>
                )}
              </View>
            ) : null}
            <TextField
              editable={!busy}
              label="目的"
              placeholder="このグループの目的を1行で"
              value={draft.purpose}
              onChangeText={(purpose) => setDraft((d) => ({ ...d, purpose }))}
            />
            <View style={{ gap: 6 }}>
              <AreaField
                variant="paper"
                editable={!busy}
                label="共有メモ"
                height={96}
                multiline
                value={draft.notes}
                onChangeText={(notes) => setDraft((d) => ({ ...d, notes }))}
              />
              <FieldNote>メンバー全員が、応答の前に参照します。</FieldNote>
            </View>
            <TextButton
              label="グループを解散"
              icon="trash-2"
              danger
              disabled={busy || blocked}
              onPress={() => setDialog('end')}
              style={{ marginTop: 8 }}
            />
            {blocked ? <FieldNote>{rosterWarning}</FieldNote> : null}
          </>
        )}
      </GroupForm>
      <ScreenHeader
        left={<HeaderBack onPress={navigation.goBack} />}
        right={<HeaderAction label="保存" disabled={!dirty} busy={busy} onPress={save} />}
      />
      <ChatDialog visible={dialog === 'name'} title="グループ名を変更" onClose={() => setDialog('')}>
        <TextField
          label="グループ名"
          autoFocus
          selectTextOnFocus
          maxLength={200}
          value={name}
          onChangeText={setName}
          placeholder="グループ名"
        />
        <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
          <DialogAction label="キャンセル" onPress={() => setDialog('')} />
          <DialogAction
            tone="primary"
            label="保存"
            disabled={!name.trim() || name.trim() === room?.name || busy}
            onPress={() =>
              run(async () => {
                const res = await api.rename(id, name);
                setState({ ...state!, room: res.room });
              })
            }
          />
        </View>
      </ChatDialog>
      <ConfirmDialog
        visible={dialog === 'end'}
        title="グループチャットを解散しますか？"
        body={`${room?.name}を解散します。\nAgent はそのまま残ります。元に戻せません。`}
        confirmIcon="trash-2"
        confirmLabel="解散する"
        onCancel={() => setDialog('')}
        onConfirm={() =>
          run(async () => {
            await api.disband(room!);
            // popTo drops Group and GroupDetail of the disbanded room from the stack (navigate would push a new Main).
            navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'BotsHome', pop: true }));
          })
        }
      />
    </View>
  );
}
