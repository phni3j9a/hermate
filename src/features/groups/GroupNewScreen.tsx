import React, { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { AppIcon, Card, FieldNote, HeaderCircleButton, ScreenHeader, TextField } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import { useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { AreaField, HeaderAction } from '../bots/bot-parts';
import { GroupForm, MemberRow, useGroups } from './group-parts';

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
  const can = seatable !== undefined && !TEST_PROFILE_ONLY && !!name.trim() && selected.length >= 2 && selected.length <= 6 && !busy;
  async function create() {
    if (!can) return;
    setBusy(true);
    setError('');
    try {
      const members = selected.map((profile) => ({
        member_id: profile,
        profile,
        handle: /^(all|everyone)$/i.test(profile) ? `bot-${profile}` : profile,
        display_name: displayName(rows.find((r) => r.name === profile)!),
        target: { kind: 'local', profile },
      }));
      const { room } = await api.create(name, members);
      if (purpose.trim())
        try {
          await api.context(room.room_id, { purpose: purpose.trim(), notes: '' });
        } catch {
          Alert.alert('グループは作成しました', '目的を保存できませんでした。グループ詳細で設定してください。');
        }
      navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'agents', { screen: 'Group', params: { groupId: room.room_id } }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <GroupForm>
        <TextField label="グループ名" placeholder="例: サイト改修" value={name} onChangeText={setName} />
        <AreaField label="目的" aside="任意" height={24} multiline={false} placeholder="このグループの目的を一行で" value={purpose} onChangeText={setPurpose} />
        <View style={{ gap: 6 }}>
          <View style={{ marginTop: 6, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>
              メンバー
            </Text>
            <Text
              accessibilityLabel={`${selected.length} 体を選択中、最大 6 体`}
              style={{ ...fontStyle(), fontSize: 12, lineHeight: 20, color: theme.fg2, ...TABULAR_NUMS }}
            >{`${selected.length} / 6`}</Text>
          </View>
          <Card>
            {rows.filter((r) => !seatable || seatable.includes(r.name)).map((r) => {
              const on = selected.includes(r.name);
              return (
                <MemberRow
                  key={r.name}
                  member={{ profile: r.name }}
                  name={displayName(r)}
                  checked={on}
                  disabled={busy || (!on && selected.length >= 6) || (TEST_PROFILE_ONLY && r.name !== TEST_PROFILE)}
                  onPress={() => setSelected(on ? selected.filter((n) => n !== r.name) : [...selected, r.name])}
                />
              );
            })}
          </Card>
        </View>
        <FieldNote
          icon={
            <View style={{ alignSelf: 'flex-start', height: 20, justifyContent: 'center' }}>
              <AppIcon name="info" size={15} color={theme.fg2} />
            </View>
          }
        >
          {[
            TEST_PROFILE_ONLY
              ? '作成には異なる Agent が 2 体以上必要です。テスト中は hermate-test のみが対象のため、グループを作成できません。'
              : selected.length < 2
                ? 'Agent を 2〜6 体選んでください。'
                : '',
            'メンバーは作成時に決まり、あとで変えられません。',
          ]
            .filter(Boolean)
            .join('\n')}
        </FieldNote>
        {error ? <FieldNote alert>{error}</FieldNote> : null}
      </GroupForm>
      <ScreenHeader
        title="新しいグループ"
        left={<HeaderCircleButton icon="x" label="作成をやめる" onPress={navigation.goBack} />}
        right={<HeaderAction label="作成" disabled={!can} busy={busy} onPress={create} />}
      />
    </View>
  );
}
