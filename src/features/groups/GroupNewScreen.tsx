import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { Card, FieldNote, HeaderCircleButton, ScreenHeader, SectionLabel, TextField } from '../../components';
import { displayName } from '../../hermes/bots/bot-meta';
import { useProfiles } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { HeaderAction } from '../bots/bot-parts';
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
  const can = !TEST_PROFILE_ONLY && !!name.trim() && selected.length >= 2 && selected.length <= 6 && !busy;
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
      navigation.replace('Group', { groupId: room.room_id });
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
        <TextField label="目的（任意）" placeholder="このグループの目的を一行で" value={purpose} onChangeText={setPurpose} />
        <SectionLabel>{`メンバー　${selected.length} / 6`}</SectionLabel>
        <Card>
          {rows.map((r) => {
            const on = selected.includes(r.name);
            return (
              <MemberRow
                key={r.name}
                members={[{ profile: r.name }]}
                name={displayName(r)}
                checked={on}
                value={on ? '✓' : '○'}
                disabled={busy || (!on && selected.length >= 6) || (TEST_PROFILE_ONLY && r.name !== TEST_PROFILE)}
                onPress={() => setSelected(on ? selected.filter((n) => n !== r.name) : [...selected, r.name])}
              />
            );
          })}
        </Card>
        <FieldNote>メンバーは作成時に決まり、あとで変えられません。</FieldNote>
        <FieldNote>
          {TEST_PROFILE_ONLY
            ? '作成には異なる Bot が 2 体以上必要です。テスト中は hermate-test のみが対象のため、グループを作成できません。'
            : 'Bot を 2〜6 体選んでください。'}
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
