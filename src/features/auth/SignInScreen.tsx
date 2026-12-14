// D-SignIn: the server (checked as it is typed), user name and password. The password lives only in this screen's
// state until the submit starts; the client gets it once and nothing keeps it.
import React, { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, FieldNote, PrimaryButton, Spinner, Tap, TextField, useKeyboardHeight } from '../../components';
import { PRIVACY_POLICY_URL } from '../../config/release';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { DemoBackend } from '../../hermes/demo/backend';
import { normalizeOrigin } from '../../hermes/transport/client';
import { fontStyle, useTheme } from '../../theme';
import { setSignInPending } from './sign-in-pending';

type Probe = { kind: 'idle' } | { kind: 'checking' } | { kind: 'up'; version: string } | { kind: 'down' } | { kind: 'invalid' };
type Failure = 'auth' | 'other' | null;

function originOf(text: string): string | null {
  try {
    return text.trim() ? normalizeOrigin(text.trim()) : null;
  } catch {
    return null;
  }
}

export function SignInScreen() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const client = useHermesClient();
  const snap = useAuthState();
  const [server, setServer] = useState(snap.origin ?? '');
  const [user, setUser] = useState(snap.username ?? '');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [probe, setProbe] = useState<Probe>({ kind: 'idle' });
  const [failure, setFailure] = useState<Failure>(null);
  const [busy, setBusy] = useState(false);
  const userRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const pwRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Check the server ~500 ms after the last keystroke (a later keystroke drops the earlier answer); while it is
  // unreachable, check again every few seconds so the button comes back when the VPN does.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const origin = originOf(server);
    if (!origin) return;
    let live = true;
    const timer = setTimeout(() => {
      setProbe((p) => (p.kind === 'down' ? p : { kind: 'checking' }));
      Promise.resolve()
        .then(() => client.probeServer(origin))
        .then(
          (s) => live && setProbe({ kind: 'up', version: s.version }),
          () => live && setProbe({ kind: 'down' }),
        );
    }, 500);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [server, client, attempt]);
  useEffect(() => {
    if (probe.kind !== 'down') return;
    const timer = setTimeout(() => setAttempt((n) => n + 1), 4000);
    return () => clearTimeout(timer);
  }, [probe]);

  const markInvalid = () => {
    if (server.trim() && !originOf(server)) setProbe({ kind: 'invalid' });
  };

  const down = probe.kind === 'down';
  const ready = !!originOf(server) && !!user.trim() && !!password && !down && probe.kind !== 'invalid';

  const submit = async () => {
    const origin = originOf(server);
    if (!origin) return markInvalid();
    if (!ready || busy) return;
    const secret = password;
    setPassword(''); // never keep it after the call
    setFailure(null);
    setBusy(true);
    setSignInPending(true);
    try {
      await client.signIn(origin, user.trim(), secret);
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      if (m === 'unreachable') setProbe({ kind: 'down' });
      else setFailure(m === 'auth' ? 'auth' : 'other');
    } finally {
      setSignInPending(false);
      setBusy(false);
    }
  };

  const alertIcon = <AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />;
  return (
    <View style={{ flex: 1, paddingBottom: Math.max(keyboard, insets.bottom), backgroundColor: theme.bg }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top, paddingHorizontal: 24 }}
      >
        <View style={{ marginTop: 60, alignItems: 'flex-start' }}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ width: 60, height: 60, borderRadius: 19, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="face-fill" size={36} color={theme.invfg} />
          </View>
          <Text accessibilityRole="header"
            style={{ marginTop: 18, fontSize: 28, ...fontStyle('700'), lineHeight: 36, letterSpacing: -0.28, color: theme.fg }}>
            Hermate
          </Text>
          <Text style={{ marginTop: 2, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>ユーザー名・パスワード・会話は接続先の Hermes Gateway に送信されます。信頼できる自分のサーバーにだけ接続してください。</Text>
        </View>

        <View style={{ marginTop: 28 }}>
          <TextField
            label="サーバー"
            value={server}
            onChangeText={(t) => {
              setServer(t);
              setProbe({ kind: 'idle' });
            }}
            onBlur={markInvalid}
            placeholder="https://"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="url"
            returnKeyType="next"
            onSubmitEditing={() => userRef.current?.focus()}
            fontSize={15}
            error={down || probe.kind === 'invalid'}
            right={
              probe.kind === 'up' ? (
                <View style={{ marginRight: 12 }}><AppIcon name="check" size={18} strokeWidth={2.6} color={theme.green} /></View>
              ) : probe.kind === 'checking' ? (
                <View style={{ marginRight: 13 }}><Spinner size={16} /></View>
              ) : undefined
            }
          >
            {probe.kind === 'up' && !down ? <FieldNote>{`Hermes Agent ${probe.version} · 接続できます`}</FieldNote> : null}
            {down ? <FieldNote alert icon={alertIcon}>届きません。Tailscale の接続を確認してください</FieldNote> : null}
            {probe.kind === 'invalid' ? <FieldNote alert icon={alertIcon}>アドレスの形式を確認してください</FieldNote> : null}
          </TextField>
        </View>

        <View style={{ marginTop: 14 }}>
          <TextField
            ref={userRef}
            label="ユーザー名"
            value={user}
            onChangeText={setUser}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            returnKeyType="next"
            onSubmitEditing={() => pwRef.current?.focus()}
          />
        </View>

        <View style={{ marginTop: 14 }}>
          <TextField
            ref={pwRef}
            label="パスワード"
            value={password}
            onChangeText={(t) => {
              setPassword(t);
              if (failure === 'auth') setFailure(null);
            }}
            secureTextEntry={!shown}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            error={failure === 'auth'}
            right={
              <Tap
                accessibilityLabel={shown ? 'パスワードを隠す' : 'パスワードを表示'}
                onPress={() => setShown((v) => !v)}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <AppIcon name={shown ? 'eye-off' : 'eye'} size={20} color={theme.fg2} />
              </Tap>
            }
          >
            {failure === 'auth' ? <FieldNote alert icon={alertIcon}>ユーザー名かパスワードが違います</FieldNote> : null}
            {failure === 'other' ? <FieldNote alert icon={alertIcon}>サインインできませんでした。もう一度お試しください</FieldNote> : null}
          </TextField>
        </View>

        <PrimaryButton label="サインイン" onPress={() => void submit()} disabled={!ready && !busy} busy={busy}
          accessibilityLabel={busy ? 'サインインしています' : 'サインイン'} style={{ marginTop: 24 }} />

        <PrimaryButton tone="quiet" label="デモモードで試す（オフライン）" disabled={busy}
          onPress={() => client.startDemo(new DemoBackend())} style={{ marginTop: 12 }} />

        <View style={{ marginTop: 'auto', paddingTop: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <AppIcon name="lock" size={13} strokeWidth={2.2} color={theme.fg2} />
          <Text style={{ ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>サインイン情報はこの端末の安全な領域に保存されます</Text>
        </View>
        <Tap accessibilityRole="link" onPress={() => { if (!client.getSnapshot().demo) void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {}); }}
          style={{ alignSelf: 'center', justifyContent: 'center', minHeight: 48, marginBottom: 12 }}>
          <Text style={{ ...fontStyle(), fontSize: 14, color: theme.blue }}>プライバシーポリシー</Text>
        </Tap>
      </ScrollView>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 12,
        backgroundImage: `linear-gradient(${theme.bg}, ${theme.bg0})` }} />
    </View>
  );
}
