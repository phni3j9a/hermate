import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import {
  BottomSheet,
  Card,
  ConfirmDialog,
  FieldNote,
  HeaderBack,
  PillButton,
  PrimaryButton,
  ScreenHeader,
  SectionLabel,
  Spinner,
  useKeyboardHeight,
  Tap,
  TextButton,
  TextField,
} from '../../components';
import type { GroupsStateResult, RoomContext } from '../../hermes/vendor/gateway-contract.generated';
import { isLead, memberName, routingLabel } from '../../hermes/groups/group-format';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { AreaField } from '../bots/bot-parts';
import { Faces, GroupForm, MemberRow, useGroups } from './group-parts';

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
  const keyboard = useKeyboardHeight();
  const room = state?.room,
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
            <TextButton label="再読み込み" onPress={() => setLoad(load + 1)} />
          ) : (
            <Spinner />
          )
        ) : (
          <>
            <View style={{ alignItems: 'center', gap: 6 }}>
              <Faces members={members} size={54} />
              <Text style={{ color: theme.fg, fontSize: 24, fontWeight: '700' }}>{room.name}</Text>
              <FieldNote>{`グループチャット · ${members.length} Bot`}</FieldNote>
            </View>
            <SectionLabel>メンバー</SectionLabel>
            <Card>
              {members.map((m, i) => (
                <MemberRow
                  key={i}
                  members={[m]}
                  name={memberName(m)}
                  value={isLead(m, state?.context) ? 'リーダー ›' : '›'}
                  disabled={!m.profile}
                  onPress={() => m.profile && navigation.navigate('BotDetail', { profile: m.profile })}
                />
              ))}
            </Card>
            <FieldNote>メンバーはグループ作成時に決まります。</FieldNote>
            <SectionLabel>誰も指名されていないメッセージに答えるのは</SectionLabel>
            <Card>
              <View accessibilityRole="radiogroup">
                {options.map((o) => {
                  const checked =
                    (draft.routing || 'everyone') === o.routing && (o.routing !== 'lead' || draft.lead_member_id === o.lead_member_id);
                  const label = routingLabel(
                    o.routing,
                    members.find((m) => m.member_id === o.lead_member_id),
                  );
                  return (
                    <Tap
                      key={JSON.stringify([o.routing, o.lead_member_id])}
                      disabled={busy}
                      accessibilityRole="radio"
                      accessibilityLabel={label}
                      accessibilityState={{ checked }}
                      onPress={() => setDraft(o)}
                      style={{ minHeight: 52, padding: 16, justifyContent: 'center' }}
                    >
                      <Text style={{ color: theme.fg }}>
                        {checked ? '●' : '○'}　{label}
                      </Text>
                    </Tap>
                  );
                })}
              </View>
            </Card>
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
            <PrimaryButton
              label="保存"
              disabled={busy}
              onPress={() =>
                run(async () => {
                  const { context } = await api.context(id, draft);
                  setDraft(context);
                  setState({ ...state!, context });
                })
              }
            />
            <TextButton label="グループを解散" icon="x" danger disabled={busy} onPress={() => setDialog('end')} />
          </>
        )}
      </GroupForm>
      <ScreenHeader
        left={<HeaderBack onPress={navigation.goBack} />}
        right={
          <PillButton
            label="名前を変更"
            icon="square-pen"
            disabled={!room || busy}
            onPress={() => {
              setName(room!.name);
              setDialog('name');
            }}
          />
        }
      />
      <BottomSheet visible={dialog === 'name'} title="グループ名を変更" onClose={() => setDialog('')}>
        <View style={{ gap: 12, marginBottom: keyboard }}>
          <TextField label="グループ名" value={name} onChangeText={setName} />
          <PrimaryButton
            label="保存"
            disabled={!name.trim() || busy}
            onPress={() =>
              run(async () => {
                const res = await api.rename(id, name);
                setState({ ...state!, room: res.room });
              })
            }
          />
        </View>
      </BottomSheet>
      <ConfirmDialog
        visible={dialog === 'end'}
        title="グループチャットを解散しますか？"
        body={`${room?.name}を解散します。\nBot はそのまま残ります。元に戻せません。`}
        confirmIcon="x"
        confirmLabel="解散する"
        onCancel={() => setDialog('')}
        onConfirm={() =>
          run(async () => {
            await api.disband(id);
            navigation.navigate('Main', { screen: 'Bots' });
          })
        }
      />
    </View>
  );
}
