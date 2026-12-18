import React, { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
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
import { isLead, memberName, routingLabel } from '../../hermes/groups/group-format';
import { rosterBlocked, rosterWarning } from '../../hermes/groups/groups-api';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { ChatDialog, DialogAction } from '../chat/parts';
import { HeaderAction, AreaField } from '../bots/bot-parts';
import { FaceCluster, GroupForm, GroupIcon, HeaderPill, MemberRow, Radio, ROUTE_HINT, useGroups } from './group-parts';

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
  const routed = (saved?.routing || 'everyone') !== (draft.routing || 'everyone') || (saved?.lead_member_id || '') !== (draft.lead_member_id || '');
  const dirty = !!state && (routed || draft.purpose !== (saved?.purpose ?? '') || draft.notes !== (saved?.notes ?? ''));
  const save = () => run(async () => {
    const { context } = await api.context(id, {
      purpose: draft.purpose,
      notes: draft.notes,
      ...(routed ? { routing: draft.routing, lead_member_id: draft.lead_member_id } : {}),
    });
    setDraft(context);
    setState({ ...state!, context });
  });
  const room = state?.room,
    blocked = !!room && rosterBlocked(room.members),
    members = room?.members ?? [];
  const options: RoomContext[] = [
    { ...draft, routing: 'everyone', lead_member_id: '' },
    ...members.filter((m) => !!m.member_id).map((m) => ({ ...draft, routing: 'lead' as const, lead_member_id: m.member_id! })),
    ...(state?.driver_status?.routing_modes?.includes('auto') || draft.routing === 'auto'
      ? [{ ...draft, routing: 'auto' as const, lead_member_id: '' }]
      : []),
  ];
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <GroupForm>
        {error ? <FieldNote alert>{error}</FieldNote> : null}
        {!room ? (
          error ? (
            <TextButton label="再読み込み" icon="refresh-cw" onPress={() => setLoad(load + 1)} />
          ) : (
            <View style={{ alignItems: 'center', paddingVertical: 24 }}>
              <Spinner size={20} />
            </View>
          )
        ) : (
          <>
            <View style={{ alignItems: 'center' }}>
              <FaceCluster members={members} size={104} />
              <Text accessibilityRole="header" style={{ marginTop: 10, fontSize: 24, ...fontStyle('700'), lineHeight: 32, color: theme.fg, textAlign: 'center' }}>
                {room.name}
              </Text>
              <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{`グループチャット · ${members.length} Agent${members.length === 1 ? '' : 's'}`}</Text>
            </View>
            <View style={{ gap: 8 }}>
              <View>
                <SectionLabel inset={4}>メンバー</SectionLabel>
                <Card>
                  {members.map((m, i) => (
                    <React.Fragment key={i}>
                      {i ? <Separator left={64} /> : null}
                      <MemberRow
                        member={m}
                        name={memberName(m)}
                        lead={isLead(m, state?.context)}
                        disabled={!localProfile(m)}
                        onPress={() => localProfile(m) && navigation.navigate('BotDetail', { profile: localProfile(m)! })}
                      />
                    </React.Fragment>
                  ))}
                </Card>
              </View>
              <FieldNote>メンバーはグループ作成時に決まります。</FieldNote>
            </View>
            <View>
              <SectionLabel inset={4} style={{ height: 'auto', minHeight: 40, paddingVertical: 8 }}>
                誰も指名されていないメッセージに答えるのは
              </SectionLabel>
              <Card>
                <View accessibilityRole="radiogroup">
                  {options.map((o) => {
                    const checked =
                      (draft.routing || 'everyone') === o.routing && (o.routing !== 'lead' || draft.lead_member_id === o.lead_member_id);
                    const label = routingLabel(
                      o.routing,
                      members.find((m) => m.member_id === o.lead_member_id),
                    );
                    const hint = ROUTE_HINT[o.routing || 'everyone'];
                    return (
                      <PressableRow
                        key={JSON.stringify([o.routing, o.lead_member_id])}
                        disabled={busy}
                        accessibilityRole="radio"
                        accessibilityLabel={`${label}、${hint}`}
                        accessibilityState={{ checked, disabled: busy }}
                        onPress={() => setDraft(o)}
                        style={{ minHeight: 64, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}
                      >
                        <View style={{ flex: 1, minWidth: 0, paddingVertical: 9 }}>
                          <Text style={{ fontSize: 16, ...fontStyle('500'), lineHeight: 22, color: theme.fg }}>{label}</Text>
                          <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{hint}</Text>
                        </View>
                        <Radio on={checked} />
                      </PressableRow>
                    );
                  })}
                </View>
              </Card>
            </View>
            <TextField
              editable={!busy}
              label="目的"
              value={draft.purpose}
              onChangeText={(purpose) => setDraft({ ...draft, purpose })}
            />
            <AreaField
              editable={!busy}
              label="共有メモ"
              height={80}
              multiline
              value={draft.notes}
              onChangeText={(notes) => setDraft({ ...draft, notes })}
            />
            <Tap
              accessibilityLabel="グループを解散"
              accessibilityState={{ disabled: busy || blocked }}
              disabled={busy || blocked}
              onPress={() => setDialog('end')}
              style={{ alignSelf: 'center', height: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}
            >
              <GroupIcon name="trash-2" size={18} color={theme.red} />
              <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.fg }}>グループを解散</Text>
            </Tap>
            {blocked ? <FieldNote>{rosterWarning}</FieldNote> : null}
          </>
        )}
      </GroupForm>
      <ScreenHeader
        left={<HeaderBack onPress={navigation.goBack} />}
        right={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <HeaderPill
              label="名前を変更"
              lead={<GroupIcon name="pencil" size={17} strokeWidth={2.2} />}
              disabled={!room || busy}
              onPress={() => {
                setName(room!.name);
                setDialog('name');
              }}
            />
            <HeaderAction label="保存" disabled={!dirty} busy={busy} onPress={save} />
          </View>
        }
      />
      <ChatDialog visible={dialog === 'name'} title="グループ名を変更" onClose={() => setDialog('')}>
        <TextInput accessibilityLabel="グループ名" autoFocus selectTextOnFocus maxLength={200} value={name} onChangeText={setName}
          placeholder="グループ名" placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ marginTop: 6, height: 52, paddingHorizontal: 16, paddingVertical: 0, borderRadius: 16, backgroundColor: theme.fill2, ...fontStyle(), fontSize: 16, color: theme.fg }} />
        <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
          <DialogAction label="キャンセル" onPress={() => setDialog('')} />
          <DialogAction tone="primary"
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
            navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'BotsHome', pop: true }));
          })
        }
      />
    </View>
  );
}
