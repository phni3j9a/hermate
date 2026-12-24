// グループを作成 (#229 Phase 5a): design/mock/js/daily.js PAGES.roomnew. The 2–6 member grid (3 columns, faces
// above names, chosen cards ringed in ink), the fixed-roster note, the group name and optional purpose. Existing
// seatable/capabilities filtering, test-profile guard, purpose save fallback and navigation to the new room stay.
import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { FieldNote, HeaderCircleButton, ScreenHeader, Spinner, Tap, TextField } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import { useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { HeaderAction } from '../bots/bot-parts';
import { GroupForm, MemberFace, useGroups } from './group-parts';
import { GROUP_MAX_MEMBERS, GROUP_MIN_MEMBERS, canCreateGroup, memberHandle, toggleGroupMember } from './group-view';

export function GroupNewScreen({ navigation }: RootScreenProps<'GroupNew'>) {
  const { theme } = useTheme(),
    rows = useProfiles(),
    api = useGroups();
  const [name, setName] = useState(''),
    [purpose, setPurpose] = useState(''),
    [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [seatable, setSeatable] = useState<string[] | null>();
  useEffect(() => {
    let active = true;
    setSeatable(undefined);
    api.capabilities().then(({ seatable_profiles: profiles }) => {
      if (!active) return;
      setSeatable(profiles ?? null);
      if (profiles) setSelected((s) => s.filter((id) => profiles.includes(id)));
    }).catch(() => { if (active) setSeatable(null); });
    return () => { active = false; };
  }, [api]);
  const choices = useMemo(() => rows.filter((r) => !seatable || seatable.includes(r.name)), [rows, seatable]);
  const can = seatable !== undefined && !TEST_PROFILE_ONLY && canCreateGroup(name, selected.length) && !busy;
  function toggle(profile: string) {
    if (busy) return;
    setSelected((old) => toggleGroupMember(old, profile).selected);
  }
  async function create() {
    if (!can) return;
    setBusy(true);
    setError('');
    try {
      const members = selected.map((profile) => {
        const row = rows.find((r) => r.name === profile);
        return {
          member_id: profile,
          profile,
          handle: memberHandle(profile),
          display_name: row ? displayName(row) : profile,
          target: { kind: 'local', profile },
        };
      });
      const { room } = await api.create(name, members);
      if (purpose.trim())
        try {
          await api.context(room.room_id, { purpose: purpose.trim(), notes: '' });
        } catch {
          Alert.alert('グループは作成しました', '目的を保存できませんでした。グループ詳細で設定してください。');
        }
      navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'Group', params: { groupId: room.room_id } }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <GroupForm>
        <Text style={{ marginTop: 4, paddingHorizontal: 4, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
          2〜6人で1つの会話をします
        </Text>
        <View style={{ gap: 6 }}>
          <View style={{ marginTop: 6, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg2 }}>
              メンバー
            </Text>
            <Text
              accessibilityLabel={`${selected.length}人を選択中、最大${GROUP_MAX_MEMBERS}人`}
              style={{ ...fontStyle(), fontSize: 12, lineHeight: 20, color: theme.fg2, ...TABULAR_NUMS }}
            >{`${selected.length} / ${GROUP_MAX_MEMBERS}`}</Text>
          </View>
          {choices.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -3 }}>
              {choices.map((r) => {
                const on = selected.includes(r.name);
                const disabled = busy || (!on && selected.length >= GROUP_MAX_MEMBERS) || (TEST_PROFILE_ONLY && r.name !== TEST_PROFILE);
                return (
                  <View key={r.name} style={{ width: '33.333%', paddingHorizontal: 3, paddingVertical: 3 }}>
                    <Tap
                      accessibilityRole="checkbox"
                      accessibilityLabel={displayName(r)}
                      accessibilityState={{ checked: on, disabled }}
                      disabled={disabled}
                      onPress={() => toggle(r.name)}
                      style={{
                        minHeight: 98,
                        borderRadius: 24,
                        paddingTop: 12,
                        paddingBottom: 10,
                        paddingHorizontal: 4,
                        alignItems: 'center',
                        gap: 4,
                        backgroundColor: on ? theme.fill : 'transparent',
                        boxShadow: on ? `inset 0 0 0 2.5px ${theme.inv}` : undefined,
                        opacity: disabled && !on ? 0.5 : 1,
                      }}
                    >
                      <MemberFace member={{ profile: r.name }} size={62} />
                      <Text numberOfLines={1} style={{ maxWidth: '100%', fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: theme.fg }}>
                        {displayName(r)}
                      </Text>
                    </Tap>
                  </View>
                );
              })}
            </View>
          ) : (
            <View accessible={!rows.length && seatable === undefined}
              accessibilityLabel={!rows.length && seatable === undefined ? '読み込んでいます' : undefined}
              style={{ paddingVertical: 22, alignItems: 'center', gap: 8 }}>
              {!rows.length && seatable === undefined ? <Spinner size={20} /> : (
                <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>選べる Agent がいません</Text>
              )}
            </View>
          )}
          <FieldNote>
            {[
              TEST_PROFILE_ONLY
                ? '作成には異なる Agent が 2 人以上必要です。テスト中は hermate-test のみが対象のため、グループを作成できません。'
                : selected.length < GROUP_MIN_MEMBERS
                  ? `Agent を ${GROUP_MIN_MEMBERS}〜${GROUP_MAX_MEMBERS}人選んでください。`
                  : '',
              'メンバーは作成時に決まり、後から変更できません。',
            ]
              .filter(Boolean)
              .join('\n')}
          </FieldNote>
        </View>
        <TextField label="グループ名" placeholder="例: 観測会準備室" value={name} onChangeText={setName} editable={!busy} maxLength={200} />
        <TextField label="目的（任意）" placeholder="このグループの目的を1行で" value={purpose} onChangeText={setPurpose} editable={!busy} />
        {error ? <FieldNote alert>{error}</FieldNote> : null}
      </GroupForm>
      <ScreenHeader
        title="グループを作成"
        left={<HeaderCircleButton icon="x" label="作成をやめる" onPress={navigation.goBack} />}
        right={<HeaderAction label="作成" disabled={!can} busy={busy} onPress={create} />}
      />
    </View>
  );
}
