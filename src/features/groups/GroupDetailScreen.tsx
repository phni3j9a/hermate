// グループの詳細 (#258): design/mock/js/daily.js PAGES.room as a MockPage — the group name and
// 「グループチャット · N人」 heading, the top-right name edit button opening the edit sheet, the flat member
// rows, the responder radio rows (全員 / リーダーが選択 / 自動 only when the gateway supports it or the room
// already uses it), the leader face crew (CrewPicker), purpose, shared memo and the disband confirmation
// (roster guard kept). Existing context save and rename/disband RPCs stay.
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import {
  AppIcon,
  BottomSheet,
  ConfirmDialog,
  CrewPicker,
  FieldNote,
  MockPage,
  PressableRow,
  PrimaryButton,
  SecondaryButton,
  Spinner,
  Tap,
  TextButton,
  TextField,
} from '../../components';
import type {
  GroupsCapabilitiesResult, GroupsStateResult, Room, RoomContext, RoomMember,
} from '../../hermes/vendor/gateway-contract.generated';
import { memberName } from '../../hermes/groups/group-format';
import { useAuthState, useProfiles } from '../../hermes/client-context';
import { rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { supportsFeature } from '../backend-features';
import { FeatureUnavailable } from '../FeatureUnavailable';
import { homeLink } from '../../navigation/tabs';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { AreaField } from '../bots/bot-parts';
import {
  GroupLabel,
  GroupNote,
  GroupSection,
  MemberRow,
  RadioRow,
  useCrewRows,
  useGroups,
} from './group-parts';
import {
  applyRouting, groupSubtitle, groupSupportsMemberEdit, mergeReloadedContext, routingDiffers, routingOptions,
} from './group-view';
import { useGroupMemberEditor } from './group-member-editor';

/** Only a member seated from this gateway's own profile has a local BotDetail (a peer's profile name may collide). */
const localProfile = (m: RoomMember) => (m.target == null || m.target.kind === 'local' ? m.profile || null : null);
const NO_MEMBERS: RoomMember[] = [];
const leaderReselectNotice = '選択していたリーダーがグループから外れたため、保存済みの回答者設定に戻しました。リーダーを選び直してください。';

export function GroupDetailScreen({ route, navigation }: RootScreenProps<'GroupDetail'>) {
  const snap = useAuthState();
  const groupsSupported = supportsFeature(snap, 'groups');
  const { groupId: id, profile } = route.params,
    api = useGroups(profile),
    { theme } = useTheme(),
    profiles = useProfiles();
  const [state, setState] = useState<GroupsStateResult>(),
    [capabilities, setCapabilities] = useState<GroupsCapabilitiesResult | null>(null),
    [draft, setDraft] = useState<RoomContext>({ purpose: '', notes: '' });
  const [dialog, setDialog] = useState(''),
    [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [load, setLoad] = useState(0),
    [contextNotice, setContextNotice] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    setState(undefined);
    if (!groupsSupported) return () => { active = false; };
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
  }, [api, id, load, groupsSupported]);
  useEffect(() => {
    let active = true;
    setCapabilities(null);
    if (!groupsSupported) return;
    api
      .capabilities()
      .then((caps) => {
        if (active) setCapabilities(caps);
      })
      .catch(() => {
        if (active) setCapabilities(null);
      });
    return () => {
      active = false;
    };
  }, [api, load, groupsSupported]);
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
  const room = state?.room,
    blocked = !!room && rosterBlocked(room.members),
    members = room?.members ?? NO_MEMBERS;
  const saved = state?.context;
  const routed = routingDiffers(saved, draft);
  const dirty = !!state && (routed || draft.purpose !== (saved?.purpose ?? '') || draft.notes !== (saved?.notes ?? ''));
  // Re-read the room after a roster change; keep only context fields edited locally versus the previous saved
  // context, so unchanged fields pick up remote changes instead of saving stale values over them.
  async function reloadRoom(): Promise<Room> {
    const fresh = await api.state(id);
    const merged = mergeReloadedContext(saved, draft, fresh.context, fresh.room.members);
    setState(fresh);
    setDraft(merged.draft);
    setContextNotice(merged.leaderReset ? leaderReselectNotice : '');
    return fresh.room;
  }
  async function membersSaved(updated: Room) {
    setState((previous) => (previous ? { ...previous, room: updated } : previous));
    try {
      await reloadRoom();
    } catch {
      // The accepted room from groups.members.update stays visible; the next read refreshes the rest.
    }
  }
  const memberEditor = useGroupMemberEditor({
    api,
    room,
    context: saved,
    driver: state?.driver_status,
    capabilities,
    profiles,
    disabled: busy,
    onSaved: membersSaved,
    onReload: reloadRoom,
  });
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
      setContextNotice('');
    });
  };
  const rename = () => {
    if (!room || busy || !name.trim() || name.trim() === room.name) return;
    void run(async () => {
      const res = await api.rename(id, name);
      setState({ ...state!, room: res.room });
    });
  };
  const leaderRows = useCrewRows(members);
  const options = routingOptions(state?.driver_status?.routing_modes, draft.routing);
  const routeMode = draft.routing || 'everyone';
  const leadId = routeMode === 'lead' ? draft.lead_member_id || '' : '';
  if (!groupsSupported) return <FeatureUnavailable feature="groups" onBack={() => navigation.goBack()} />;
  const editButton = room ? (
    <Tap
      accessibilityRole="button"
      accessibilityLabel="名前を変更"
      accessibilityState={{ disabled: busy }}
      disabled={busy}
      onPress={() => {
        setName(room.name);
        setDialog('name');
      }}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.5 : 1 }}
    >
      <AppIcon name="pencil" size={24} strokeWidth={2.2} color={theme.fg} />
    </Tap>
  ) : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <MockPage
        title={room?.name || 'グループ'}
        subtitle={room ? groupSubtitle(members.length) : undefined}
        onBack={() => navigation.goBack()}
        right={editButton}
        act={room ? { label: '保存', onPress: save, disabled: !dirty, busy } : null}
      >
        {!room ? (
          error ? (
            <View style={{ gap: 10 }}>
              <FieldNote alert>{error}</FieldNote>
              <TextButton label="再読み込み" icon="refresh-cw" onPress={() => setLoad(load + 1)} style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }} />
            </View>
          ) : (
            <View accessible accessibilityLabel="読み込んでいます" style={{ alignItems: 'center', paddingVertical: 24 }}>
              <Spinner size={20} />
            </View>
          )
        ) : (
          <>
            {error ? <View style={{ marginBottom: 12 }}><FieldNote alert>{error}</FieldNote></View> : null}
            {contextNotice ? <View style={{ marginBottom: 12 }}><FieldNote>{contextNotice}</FieldNote></View> : null}
            <GroupSection first={!error}>メンバー</GroupSection>
            <View>
              {members.map((m, i) => {
                const local = localProfile(m);
                return (
                  <MemberRow
                    key={m.member_id || m.profile || i}
                    member={m}
                    name={memberName(m)}
                    lead={!!m.member_id && leadId === m.member_id}
                    first={i === 0}
                    disabled={!local}
                    onPress={() => {
                      if (local) navigation.navigate('BotDetail', { profile: local });
                    }}
                  />
                );
              })}
            </View>
            {memberEditor.canEdit ? (
              <TextButton
                label="メンバーを変更"
                icon="pencil"
                accessibilityLabel="メンバーを変更"
                disabled={busy}
                onPress={memberEditor.openEditor}
                style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }}
              />
            ) : null}
            <GroupNote>
              {memberEditor.canEdit
                ? 'メンバーは「メンバーを変更」から追加・削除できます。'
                : capabilities && room && groupSupportsMemberEdit(capabilities)
                  ? 'このグループはメンバーを変更できない状態です。'
                  : 'メンバーはグループ作成時に決まります。'}
            </GroupNote>
            <GroupLabel style={{ marginTop: 20 }}>指名がないときの回答者</GroupLabel>
            <View accessibilityRole="radiogroup" accessibilityLabel="指名がないときの回答者">
              {options.map((o, i) => (
                <RadioRow
                  key={o.value}
                  first={i === 0}
                  title={o.label}
                  sub={o.hint}
                  checked={routeMode === o.value}
                  disabled={busy}
                  onPress={() => {
                    setContextNotice('');
                    setDraft((d) => applyRouting(d, o.value, members));
                  }}
                />
              ))}
            </View>
            {routeMode === 'lead' ? (
              <>
                <GroupLabel style={{ marginTop: 20 }}>リーダー</GroupLabel>
                {leaderRows.length ? (
                  <CrewPicker
                    profiles={leaderRows}
                    value={leadId}
                    label="リーダー"
                    disabled={busy}
                    onChange={(memberId) => {
                      setContextNotice('');
                      setDraft((d) => applyRouting(d, 'lead', members, memberId));
                    }}
                  />
                ) : (
                  <FieldNote>リーダーに選べるメンバーがいません。</FieldNote>
                )}
              </>
            ) : null}
            <View style={{ marginTop: 14 }}>
              <TextField
                editable={!busy}
                label="目的"
                placeholder="このグループの目的を1行で"
                value={draft.purpose}
                onChangeText={(purpose) => setDraft((d) => ({ ...d, purpose }))}
              />
            </View>
            <View style={{ marginTop: 14 }}>
              <AreaField
                variant="paper"
                editable={!busy}
                label="共有メモ"
                height={96}
                multiline
                value={draft.notes}
                onChangeText={(notes) => setDraft((d) => ({ ...d, notes }))}
              />
              <GroupNote style={{ marginTop: 6 }}>メンバー全員が、応答の前に参照します。</GroupNote>
            </View>
            <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
              <PressableRow
                accessibilityLabel="グループを解散"
                accessibilityState={{ disabled: busy || blocked }}
                disabled={busy || blocked}
                onPress={() => setDialog('end')}
                style={{
                  minHeight: 58,
                  paddingVertical: 9,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  opacity: busy || blocked ? 0.48 : 1,
                }}
              >
                <AppIcon name="trash-2" size={23} strokeWidth={2} color={theme.warn} />
                <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.warn }}>グループを解散</Text>
                <AppIcon name="chevron-right" size={18} strokeWidth={2.2} color={theme.warn} />
              </PressableRow>
            </View>
            {blocked ? <GroupNote>{rosterWarning}</GroupNote> : null}
          </>
        )}
      </MockPage>
      <BottomSheet visible={dialog === 'name'} title="グループ名を変更" onClose={() => setDialog('')} avoidKeyboard>
        <View style={{ marginTop: 4 }}>
          <TextField
            label="グループ名"
            autoFocus
            selectTextOnFocus
            maxLength={200}
            editable={!busy}
            value={name}
            onChangeText={setName}
            placeholder="グループ名"
          />
          <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="キャンセル" onPress={() => setDialog('')} style={{ flex: 1 }} />
            <PrimaryButton
              label="保存"
              busy={busy}
              disabled={!name.trim() || name.trim() === room?.name || busy}
              onPress={rename}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      </BottomSheet>
      {memberEditor.sheet}
      <ConfirmDialog
        visible={dialog === 'end'}
        title="グループチャットを解散しますか？"
        body={`${room?.name}を解散します。\nエージェントはそのまま残ります。元に戻せません。`}
        confirmIcon="trash-2"
        confirmLabel="解散する"
        onCancel={() => setDialog('')}
        onConfirm={() =>
          run(async () => {
            await api.disband(room!);
            // popTo drops Group and GroupDetail of the disbanded room from the stack (navigate would push a new Main).
            navigation.popTo('Main', homeLink({ screen: 'BotsHome', pop: true }));
          })
        }
      />
    </View>
  );
}
