// D-Managers: the password managers the server can read logins from (1Password, Bitwarden, …) for one vault's
// profile — whether each is installed, on, locked or unlocked; unlock (UnlockSheet), lock, turn it on or off for the
// Agent's logins, and how to set one up on the server when it is missing (its mark muted, with the CLI command).
// Following design/mock PAGES.managers: fill cards, the state line, a quiet lock action, and the note about logins
// saved in the browser (its state is not in the contract, so no status is asserted). No Agent face is drawn here.
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppSwitch, BrandMark, BrandTile, EmptyState, HeaderBack, ScreenHeader, SecondaryButton, useHeaderPad,
} from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { describeError } from '../../hermes/vault/secrets';
import { lockSource, setSourceEnabled, vaultProfile, type VaultSourceRow } from '../../hermes/vault/vault-api';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { Loading, MainButton, Note, Notice, PageHead, PageSection, PageSlab } from '../connectors/parts';
import { useStepUp } from '../lock/use-step-up';
import { UnlockSheet } from './UnlockSheet';
import { useVaultSources } from './use-vault';
import { ShieldNote } from './vault-screen-parts';
import { managerSetupCommand, managerStatusText } from './vault-ui-logic';

export function ManagersScreen({ navigation, route }: RootScreenProps<'Managers'>) {
  const profile = vaultProfile(route.params?.profile);
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const sources = useVaultSources(profile);
  const [unlocking, setUnlocking] = useState<VaultSourceRow | null>(null);
  // the manager being written, and the switch position it is moving to
  const [busy, setBusy] = useState<{ name: string; on?: boolean } | null>(null);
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
  const authorize = useStepUp(profile, sources.data, sources.connected);
  const toggle = async (s: VaultSourceRow, on: boolean) => {
    if (await authorize('保管庫の連携を変更する')) write(s.name, setSourceEnabled(client, s.name, on, profile), on);
  };

  const connected = sources.connected;
  const refresh = (
    <RefreshControl refreshing={sources.refreshing} onRefresh={() => void sources.refresh()} progressViewOffset={top}
      colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
  );
  const testNote = TEST_PROFILE_ONLY
    ? <Note icon="flask-conical" center style={{ marginTop: 16 }}>{`テスト中: ${TEST_PROFILE} の設定を表示しています`}</Note>
    : null;
  const managers = sources.data?.filter((s) => s.external) ?? [];
  const tile = { width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill2, alignItems: 'center' as const, justifyContent: 'center' as const };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView refreshControl={refresh} showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="外部パスワード管理" subtitle="普段使っているパスワード管理のログインを利用できます" />
        <PageSlab style={{ paddingBottom: 24 + insets.bottom }}>
          {!sources.data ? (
            !connected ? (
              <EmptyState icon="cloud-off" title="サーバーにつながっていません" body={'つながると、パスワード管理の\n状態を表示します。'} />
            ) : sources.error ? (
              <EmptyState icon="circle-alert" title="読み込めませんでした" body={sources.error}>
                <View style={{ marginTop: 12 }}><MainButton label="もう一度試す" tone="secondary" height={48} onPress={() => void sources.reload()} /></View>
              </EmptyState>
            ) : <Loading />
          ) : (
            <>
              {!connected || (connected && sources.error) || failure ? (
                <View style={{ marginBottom: 12, gap: 8 }}>
                  {!connected ? <Notice tone="offline" text="サーバーにつながっていません。前回の内容を表示しています。" /> : null}
                  {connected && sources.error ? <Notice tone="error" text={sources.error} action="再試行" onAction={() => void sources.reload()} /> : null}
                  {failure ? <Notice tone="error" text={failure} action="閉じる" onAction={() => setFailure(null)} /> : null}
                </View>
              ) : null}

              {managers.length ? managers.map((s) => {
                const name = s.displayName;
                const working = busy?.name === s.name;
                const enabled = s.state === 'locked' || s.state === 'unlocked';
                const shownOn = working && busy?.on !== undefined ? busy.on : enabled;
                const missing = s.state === 'missing';
                const setup = managerSetupCommand(s.name);
                return (
                  <View key={s.name} style={{ backgroundColor: theme.fill, borderRadius: 26, padding: 16, marginBottom: 12 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      {missing ? (
                        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={tile}>
                          <BrandMark slug={s.name} name={name} size={23} color={theme.fg2} />
                        </View>
                      ) : <BrandTile slug={s.name} name={name} onCard />}
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 25, color: theme.fg }}>{name}</Text>
                        <Text accessibilityLiveRegion="polite" style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                          {managerStatusText(s.state)}
                        </Text>
                      </View>
                    </View>

                    {missing ? (
                      <View style={{ marginTop: 10, gap: 8 }}>
                        <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                          {`${name} のコマンドをサーバーに入れてサインインしておくと、自動で見つけて使えるようになります。`}
                        </Text>
                        {setup ? (
                          <View style={{ borderRadius: 16, overflow: 'hidden', backgroundColor: theme.codebg }}>
                            <Text style={{ paddingTop: 9, paddingHorizontal: 14, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>サーバーで実行</Text>
                            <Text selectable style={{ paddingHorizontal: 14, paddingBottom: 11, ...fontStyle('400', true), fontSize: 14, lineHeight: 22, color: theme.fg }}>{setup}</Text>
                          </View>
                        ) : null}
                      </View>
                    ) : (
                      <>
                        <View style={{ marginTop: 10, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                          <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>エージェントのログインに使う</Text>
                          <AppSwitch value={shownOn} label={`${name} をエージェントのログインに使う`} disabled={!connected || working}
                            onValueChange={(on) => { void toggle(s, on); }} />
                        </View>
                        {s.state === 'unlocked' || s.state === 'locked' ? (
                          <View style={{ marginTop: 4, flexDirection: 'row' }}>
                            {s.state === 'unlocked' ? (
                              <SecondaryButton label="ロック" icon="lock" disabled={!connected || working} onPress={() => lock(s)}
                                style={{ flex: 1, backgroundColor: theme.surface }} />
                            ) : (
                              <MainButton label="ロックを解除" height={48} disabled={!connected || working} onPress={() => setUnlocking(s)} style={{ flex: 1 }} />
                            )}
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>
                );
              }) : (
                <Note icon="info" center style={{ paddingVertical: 24 }}>このサーバーでは、パスワード管理が見つかりませんでした。</Note>
              )}

              <PageSection title="ブラウザに保存したログイン" style={{ marginTop: 20 }} />
              <Note>
                {'サーバーで「普段使いのブラウザを使う」設定を\nオンにすると、そのブラウザが覚えているログインも\n使えます。'}
              </Note>

              <ShieldNote style={{ marginTop: 16 }}>{'どの方法でも、パスワードは\nページに直接入力されます。エージェントにも\nアプリにも見えません。'}</ShieldNote>
            </>
          )}

          {testNote}
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} />
      <UnlockSheet source={unlocking} profile={profile} onClose={() => setUnlocking(null)}
        onDone={() => { setUnlocking(null); void sources.reload(); }} />
    </View>
  );
}
