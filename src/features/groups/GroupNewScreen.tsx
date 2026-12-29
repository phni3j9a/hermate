// D-GroupNew (#258): design/mock/js/daily.js PAGES.roomnew as a MockPage — the × close control, the large
// heading with the 2–6 member explanation, the 3-column face grid (chosen cards ringed in ink), the
// roster note, the group name and optional purpose, and the fixed bottom action whose label follows the
// selection (あとN人選んでください / N人で作成). Existing seatable/capabilities filtering, test-profile guard,
// purpose save fallback and navigation to the new room stay; the roster note follows gateway capability.
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { FieldNote, MockPage, Spinner, TextField } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import { useAuthState, useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { supportsFeature } from '../backend-features';
import { FeatureUnavailable } from '../FeatureUnavailable';
import { homeLink } from '../../navigation/tabs';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { GroupLabel, GroupNote, useGroups } from './group-parts';
import { MemberFaceGrid } from './member-grid';
import {
  GROUP_MAX_MEMBERS, canCreateGroup, createActionLabel, groupSupportsMemberEdit, memberDescriptor, toggleGroupMember,
} from './group-view';

export function GroupNewScreen({ navigation }: RootScreenProps<'GroupNew'>) {
  const snap = useAuthState();
  const groupsSupported = supportsFeature(snap, 'groups');
  const { theme } = useTheme(),
    rows = useProfiles(),
    api = useGroups();
  const [name, setName] = useState(''),
    [purpose, setPurpose] = useState(''),
    [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [seatable, setSeatable] = useState<string[] | null>();
  const [canEditMembers, setCanEditMembers] = useState(false);
  useEffect(() => {
    let active = true;
    setSeatable(undefined);
    setCanEditMembers(false);
    if (!groupsSupported) return;
    api.capabilities().then((caps) => {
      if (!active) return;
      const { seatable_profiles: profiles } = caps;
      setSeatable(profiles ?? null);
      setCanEditMembers(groupSupportsMemberEdit(caps));
      if (profiles) setSelected((s) => s.filter((id) => profiles.includes(id)));
    }).catch(() => { if (active) setSeatable(null); });
    return () => { active = false; };
  }, [api, groupsSupported]);
  const choices = useMemo(() => rows.filter((r) => !seatable || seatable.includes(r.name)), [rows, seatable]);
  const names = selected.map(id => choices.find(row => row.name === id)).filter(row => !!row);
  const groupName = name.trim() || Array.from(names.map(row => displayName(row)).join('・')).slice(0, 14).join('');
  const can = seatable !== undefined && !TEST_PROFILE_ONLY && names.length === selected.length
    && canCreateGroup(groupName, selected.length);
  function toggle(profile: string) {
    if (busy) return;
    setSelected((old) => toggleGroupMember(old, profile).selected);
  }
  async function create() {
    if (!can || busy) return;
    setBusy(true);
    setError('');
    try {
      const members = selected.map((profile) => {
        const row = rows.find((r) => r.name === profile);
        return memberDescriptor(profile, row ? displayName(row) : profile);
      });
      const { room } = await api.create(groupName, members);
      if (purpose.trim())
        try {
          await api.context(room.room_id, { purpose: purpose.trim(), notes: '' });
        } catch {
          Alert.alert('グループは作成しました', '目的を保存できませんでした。グループ詳細で設定してください。');
        }
      navigation.popTo('Main', homeLink({ screen: 'Group', params: { groupId: room.room_id } }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const note = [
    TEST_PROFILE_ONLY
      ? '作成には異なるエージェントが 2 人以上必要です。テスト中は hermate-test のみが対象のため、グループを作成できません。'
      : '',
    canEditMembers
      ? 'メンバーは作成後にグループ詳細から変更できます。'
      : 'メンバーは作成時に決まり、後から変更できません。',
  ]
    .filter(Boolean)
    .join('\n');
  if (!groupsSupported) return <FeatureUnavailable feature="groups" onBack={() => navigation.goBack()} />;
  return (
    <MockPage
      title="グループを作成"
      subtitle="2〜6人で1つの会話をします"
      close
      onBack={() => navigation.goBack()}
      backLabel="作成をやめる"
      act={{ label: createActionLabel(selected.length), onPress: create, disabled: !can, busy }}
    >
      {error ? <View style={{ marginBottom: 12 }}><FieldNote alert>{error}</FieldNote></View> : null}
      <GroupLabel>メンバー</GroupLabel>
      {choices.length ? (
        MemberFaceGrid({
          theme,
          items: choices.map((r) => {
            const on = selected.includes(r.name);
            const label = displayName(r);
            return {
              id: r.name,
              label,
              member: { profile: r.name },
              checked: on,
              disabled: busy || (!on && selected.length >= GROUP_MAX_MEMBERS) || (TEST_PROFILE_ONLY && r.name !== TEST_PROFILE),
              accessibilityLabel: label,
            };
          }),
          onToggle: toggle,
        })
      ) : (
        <View accessible={!rows.length && seatable === undefined}
          accessibilityLabel={!rows.length && seatable === undefined ? '読み込んでいます' : undefined}
          style={{ paddingVertical: 22, alignItems: 'center', gap: 8 }}>
          {!rows.length && seatable === undefined ? <Spinner size={20} /> : (
            <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>選べるエージェントがいません</Text>
          )}
        </View>
      )}
      <GroupNote>{note}</GroupNote>
      <View style={{ marginTop: 14 }}>
        <TextField label="グループ名" placeholder={groupName || '例: 観測会準備室'} value={name} onChangeText={setName} editable={!busy} maxLength={200} />
      </View>
      <View style={{ marginTop: 14 }}>
        <TextField label="目的（任意）" placeholder="このグループの目的を1行で" value={purpose} onChangeText={setPurpose} editable={!busy} />
      </View>
    </MockPage>
  );
}
