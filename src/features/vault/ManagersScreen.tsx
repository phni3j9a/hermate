// D-Managers: the password managers the server can read logins from (1Password, Bitwarden, …) for one vault's profile —
// whether each is found, on, locked or unlocked; unlock (UnlockSheet), lock, turn on or off for the Bot's logins, and
// how to set one up on the server when it is missing. No brand logos: a letter tile stands for each.
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppSwitch, Card, EmptyState, HeaderBack, ScreenHeader, Separator, useHeaderPad } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { describeError } from '../../hermes/vault/secrets';
import {
  lockSource, setSourceEnabled, SOURCE_STATE_LABEL, vaultProfile, type VaultSourceRow,
} from '../../hermes/vault/vault-api';
import type { RootScreenProps } from '../../navigation/types';
import { useTheme } from '../../theme';
import { LetterTile, Loading, MONO, Note, Notice, RowPill, TwoLine } from '../connectors/parts';
import { VaultIcon } from './parts';
import { UnlockSheet } from './UnlockSheet';
import { useVaultSources } from './use-vault';
import { ShieldNote } from './vault-screen-parts';

const SETUP: Record<string, string> = { bitwarden: 'bw login', onepassword: 'op signin' };

export function ManagersScreen({ navigation, route }: RootScreenProps<'Managers'>) {
  const profile = vaultProfile(route.params?.profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const client = useHermesClient();
  const sources = useVaultSources(profile);
  const [unlocking, setUnlocking] = useState<VaultSourceRow | null>(null);
  // the manager being written, and the switch position it is moving to
  const [busy, setBusy] = useState<{ name: string; on?: boolean } | null>(null);
  const [help, setHelp] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const write = (name: string, call: Promise<unknown>, on?: boolean) => {
    setBusy({ name, on });
    setFailure(null);
    call.then(
      () => { setBusy(null); void sources.reload(); },
      (e: unknown) => { setBusy(null); setFailure(describeError(e, '変更できませんでした')); void sources.reload(); },
    );
  };
  const lock = (s: VaultSourceRow) => write(s.name, lockSource(client, s.name, profile));
  const toggle = (s: VaultSourceRow, on: boolean) => write(s.name, setSourceEnabled(client, s.name, on, profile), on);

  const connected = sources.connected;
  const back = <HeaderBack onPress={() => navigation.goBack()} />;
  const refresh = (
    <RefreshControl refreshing={sources.refreshing} onRefresh={() => void sources.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const testNote = TEST_PROFILE_ONLY
    ? <Note icon="flask-conical" center style={{ marginTop: 16, paddingHorizontal: 20 }}>{`テスト中: ${TEST_PROFILE} の設定を表示しています`}</Note>
    : null;

  if (!sources.data) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.bg }}>
        <ScrollView refreshControl={refresh} contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingHorizontal: 16, paddingBottom: 24 + insets.bottom }}>
          {!connected ? (
            <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、パスワード管理の\n状態を表示します。'} />
          ) : sources.error ? (
            <EmptyState icon="circle-alert" title="読み込めませんでした" body={sources.error}>
              <View style={{ marginTop: 16 }}><RowPill label="もう一度試す" icon="refresh-cw" onPress={() => void sources.reload()} /></View>
            </EmptyState>
          ) : <Loading style={{ flex: 1 }} />}
        </ScrollView>
        <ScreenHeader title="パスワード管理" left={back} />
      </View>
    );
  }

  const managers = sources.data.filter((s) => s.external);
  const small = { fontSize: 13, lineHeight: 18, color: theme.fg2 } as const;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        {!connected || sources.error || failure ? (
          <View style={{ marginBottom: 12, gap: 8 }}>
            {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
            {connected && sources.error ? <Notice tone="error" text={sources.error} action="再試行" onAction={() => void sources.reload()} /> : null}
            {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
          </View>
        ) : null}

        {managers.length ? managers.map((s, i) => {
          const name = s.displayName;
          const working = busy?.name === s.name;
          const enabled = s.state === 'locked' || s.state === 'unlocked';
          const shownOn = working && busy?.on !== undefined ? busy.on : enabled;
          const open = help === s.name;
          return (
            <View key={s.name} style={{ marginTop: i ? 16 : 0 }}>
              <Card>
                <View style={{ minHeight: 72, paddingLeft: 16, paddingRight: s.state === 'off' ? 16 : 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <LetterTile name={name} onCard />
                  <TwoLine title={name}>
                    <View accessibilityRole="text" accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {s.state === 'locked' ? <VaultIcon name="lock" size={13} strokeWidth={2.2} color={theme.fg2} />
                        : s.state === 'unlocked' || s.state === 'off'
                          ? <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: s.state === 'unlocked' ? theme.green : theme.fg2 }} />
                          : null}
                      <Text numberOfLines={1} style={[small, { flexShrink: 1 }]}>{SOURCE_STATE_LABEL[s.state]}</Text>
                    </View>
                  </TwoLine>
                  {s.state === 'locked' ? (
                    <RowPill onCard label="解除" accessibilityLabel={`${name} のロックを解除`} disabled={!connected || working}
                      onPress={() => setUnlocking(s)} />
                  ) : s.state === 'unlocked' ? (
                    <RowPill onCard label="ロック" accessibilityLabel={`${name} をロック`} busy={working && busy?.on === undefined}
                      disabled={!connected || working} onPress={() => lock(s)} />
                  ) : s.state === 'missing' ? (
                    <RowPill onCard label="使うには" accessibilityLabel={`${name} を使うには`}
                      onPress={() => setHelp(open ? null : s.name)} />
                  ) : null}
                </View>

                {s.state === 'missing' ? (
                  open ? (
                    <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>
                      <Text style={{ fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                        {`${name} のコマンドをサーバーに入れて\nサインインしておくと、自動で見つけて\n使えるようになります。`}
                      </Text>
                      <View style={{ borderRadius: 14, backgroundColor: theme.codebg, paddingVertical: 10, paddingHorizontal: 14 }}>
                        <Text selectable style={{ fontFamily: MONO, fontSize: 13, lineHeight: 20, color: theme.fg }}>{SETUP[s.name] ?? s.name}</Text>
                      </View>
                    </View>
                  ) : null
                ) : (
                  <>
                    <Separator />
                    <View style={{ minHeight: 52, paddingLeft: 16, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <Text style={{ flex: 1, fontSize: 16, lineHeight: 22, color: theme.fg }}>Bot のログインに使う</Text>
                      <AppSwitch value={shownOn} label={`${name} を Bot のログインに使う`} disabled={!connected || working}
                        onValueChange={(on) => toggle(s, on)} />
                    </View>
                  </>
                )}
              </Card>
              {enabled ? <Note style={{ marginTop: 8 }}>{`解除すると、Bot が ${name} のログインを\nページに入力できます。`}</Note> : null}
            </View>
          );
        }) : (
          <Note icon="info" center style={{ paddingVertical: 24 }}>このサーバーでは、パスワード管理が見つかりませんでした。</Note>
        )}

        <ShieldNote style={{ marginTop: 16 }}>{'どの方法でも、パスワードは\nページに直接入力されます。Bot にも\nアプリにも見えません。'}</ShieldNote>
        {testNote}
      </ScrollView>

      <ScreenHeader title="パスワード管理" left={back} />
      <UnlockSheet source={unlocking} profile={profile} onClose={() => setUnlocking(null)}
        onDone={() => { setUnlocking(null); void sources.reload(); }} />
    </View>
  );
}
