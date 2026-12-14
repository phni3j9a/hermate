import React from 'react';
import { Platform, View } from 'react-native';
import { AppSwitch, Card, FieldNote, ListRow, SectionLabel, SegmentedControl, Separator } from '../../components';
import { pushEnabled } from '../../config/release';
import { changeLock, useLock } from './lock-store';

const GRACE = [
  { value: '0', label: 'すぐ' },
  { value: '1', label: '1分' },
  { value: '5', label: '5分' },
] as const;

export function LockSettingsSection() {
  const { settings, busy, error } = useLock();
  if (!settings) return null;
  return (
    <>
      <SectionLabel inset={4} style={{ marginTop: 8 }}>プライバシー</SectionLabel>
      <Card>
        <ListRow label="アプリロック" style={{ paddingRight: 12 }} accessory={
          <AppSwitch label="アプリロック" value={settings.enabled} disabled={busy}
            onValueChange={enabled => void changeLock({ ...settings, enabled })} />
        } />
        {settings.enabled ? (
          <>
            <Separator />
            <ListRow label="ロックまで" minHeight={56} style={{ paddingRight: 10 }} accessory={
              <SegmentedControl label="ロックまで" options={GRACE} value={settings.grace} track="seg" minWidth={52}
                onChange={grace => void changeLock({ ...settings, grace })} />
            } />
          </>
        ) : null}
      </Card>
      <View style={{ marginTop: 8, gap: 4 }}>
        {error ? <FieldNote alert>{error}</FieldNote> : null}
        <FieldNote>{`起動時やアプリに戻ったときに、生体認証または端末の PIN・パターンなどで解除します。${pushEnabled ? '通知本文の表示は、プッシュ通知の「通知に内容を表示」で別に設定できます。' : ''}`}</FieldNote>
        {Platform.OS === 'android' ? <FieldNote>オンの間は最近使ったアプリのプレビューを隠します。Android 12 以前ではスクリーンショットや画面録画も制限します。</FieldNote> : null}
      </View>
    </>
  );
}
