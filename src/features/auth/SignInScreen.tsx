// D-SignIn: discover the Gateway's interactive methods; deployment tokens are never advertised.
import { useIsFocused, usePreventRemove } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import { Linking, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, FieldNote, PeekFace, PeekPage, PrimaryButton, SegmentedControl, Spinner, Tap, TextButton, TextField, agentPalette, useKeyboardHeight, usePeekSize,
  type Mood,
} from '../../components';
import { PRIVACY_POLICY_URL } from '../../config/release';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { DemoBackend } from '../../hermes/demo/backend';
import { nativeAuth } from '../../hermes/native-auth-platform';
import { normalizeOrigin, type LoginOptions } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { classifyServerInput } from './onboarding';
import { setSignInPending } from './sign-in-pending';
import { StatusBacking } from './StatusBacking';

type Probe = { kind: 'idle' } | { kind: 'checking' } | { kind: 'up'; options: LoginOptions } | { kind: 'down' } | { kind: 'invalid'; reason: 'http' | 'format' };
type Method = 'password' | 'external' | 'token';
const unsupported = 'この端末では外部ログインを利用できません';
const authError = {
  password: 'ユーザー名かパスワードが違います',
  external: '外部ログインに失敗しました。もう一度お試しください',
  token: 'セッショントークンを確認してください',
};

function originOf(text: string): string | null {
  try {
    return text.trim() ? normalizeOrigin(text.trim()) : null;
  } catch {
    return null;
  }
}

export function SignInScreen({ navigation }: RootScreenProps<'SignIn'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const client = useHermesClient();
  const snap = useAuthState();
  const [server, setServer] = useState(snap.origin ?? '');
  const [previous] = useState(() => ({ origin: snap.origin, mode: snap.authMode, provider: snap.provider }));
  const [user, setUser] = useState(snap.authMode === 'cookie' ? snap.username ?? '' : '');
  const [provider, setProvider] = useState('');
  const [advanced, setAdvanced] = useState<boolean>();
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [probe, setProbe] = useState<Probe>({ kind: 'idle' });
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<Method | null>(null);
  const [secret, setSecret] = useState(false); // the password has the cursor
  const busy = pending !== null;
  // Leaving mid-sign-in would let a fresh SignIn start a second attempt while this one still settles.
  usePreventRemove(busy, () => {});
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
        .then(() => client.getLoginOptions(origin))
        .then(
          (options) => live && setProbe({ kind: 'up', options }),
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
    const reason = classifyServerInput(server);
    if (reason === 'http' || reason === 'format') setProbe({ kind: 'invalid', reason });
  };

  const down = probe.kind === 'down';
  const options = probe.kind === 'up' ? probe.options : null;
  const passwords = options?.passwordProviders ?? [];
  const external = options?.externalProviders ?? [];
  const selected = passwords.find(p => p.name === provider) ?? passwords[0];
  const returning = previous.origin === options?.origin;
  const preferred = returning && previous.mode === 'native-bearer' ? previous.provider : null;
  const expanded = advanced ?? ((!passwords.length && !external.length) || (returning && previous.mode === 'session-token'));
  const ready = !!user.trim() && !!password;
  const canOpen = !!options?.nativePkce && !!nativeAuth;

  // It shuts its eyes while a password is typed out of sight, and sleeps while the server cannot be reached.
  const mood: Mood = secret && !shown ? 'asleep' : busy || probe.kind === 'checking' ? 'thinking' : down ? 'asleep' : 'idle';
  const focused = useIsFocused();
  const size = usePeekSize(0.62), edge = Math.round(insets.top + 24 + size * 0.62);

  const submit = async (method: Method, name = '') => {
    if (!options || busy || options.origin !== originOf(server)) return;
    if (method === 'password' && (!ready || !selected)) return;
    if (method === 'token' && !token.trim()) return;
    if (method === 'external' && (!canOpen || !name)) return;
    setPassword('');
    setToken('');
    setFailure(null);
    setPending(method);
    setSignInPending(true);
    try {
      if (method === 'password') await client.signIn(options.origin, user.trim(), password, selected.name);
      else if (method === 'token') await client.signInWithSessionToken(options.origin, token.trim());
      else await client.signInWithProvider(options.origin, name);
    } catch (e) {
      // A verified bearer can already be reconnecting; let the navigator follow the snapshot.
      const { state } = client.getSnapshot();
      if (state !== 'signed_out' && state !== 'auth_expired') return;
      const m = e instanceof Error ? e.message : '';
      if (m === 'unreachable') setProbe({ kind: 'down' });
      else if (m === 'browser') setFailure('ブラウザを開けませんでした。開いたままのログイン画面を閉じてから、もう一度お試しください');
      else if (m === 'timeout') setFailure('ログインの完了を確認できませんでした。もう一度お試しください');
      else if (m !== 'cancelled') setFailure(m === 'auth' ? authError[method] : m === 'unsupported' ? unsupported
        : 'サインインできませんでした。もう一度お試しください');
    } finally {
      setPending(null);
      setSignInPending(false);
    }
  };

  const alertIcon = <AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />;
  return (
    <View style={{ flex: 1, paddingBottom: Math.max(keyboard, insets.bottom), backgroundColor: theme.bg }}>
      <PeekPage edge={edge} field={agentPalette('tomo', theme).field} keyboardShouldPersistTaps="handled" style={{ paddingHorizontal: 24 }}
        stage={(scroll) => <PeekFace name="tomo" size={size} edge={edge} scroll={scroll} live={focused} mood={mood} />}
        header={(reveal) => <StatusBacking reveal={reveal} />}>
        <Text accessibilityRole="header" style={{ marginTop: 22, ...fontStyle('700'), fontSize: 30, lineHeight: 38, letterSpacing: -0.6, color: theme.fg }}>Hermate</Text>
        <Text style={{ marginTop: 2, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>ユーザー名・パスワード・会話は接続先の Hermes Gateway に送信されます。信頼できる自分のサーバーにだけ接続してください。</Text>

        <View style={{ marginTop: 28 }}>
          <TextField
            label="サーバー"
            value={server}
            editable={!busy}
            onChangeText={(t) => {
              setServer(t);
              setUser('');
              setPassword('');
              setShown(false);
              setToken('');
              setAdvanced(undefined);
              setProvider('');
              setFailure(null);
              setProbe({ kind: 'idle' });
            }}
            onBlur={markInvalid}
            placeholder="https://my-pc.tailnet.ts.net"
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
            {probe.kind === 'idle' ? <FieldNote>URLを入力するとログイン方法が表示されます</FieldNote> : null}
            {options ? <FieldNote>{`Hermes Agent ${options.server.version} · 接続できます`}</FieldNote> : null}
            {down ? <FieldNote alert icon={alertIcon}>サーバーに接続できません。URL、HTTPS の設定、VPN（Tailscale など）やネットワークの接続を確認してください</FieldNote> : null}
            {probe.kind === 'invalid' ? <FieldNote alert icon={alertIcon}>{probe.reason === 'http'
              ? 'localhost と 127.0.0.1 以外は https:// が必要です。LAN や Tailscale の IP に HTTP では接続できません。Tailscale Serve などで HTTPS を設定してください。'
              : 'パスやクエリ、ユーザー情報を含めず、サーバーの URL だけを入力してください。例: https://my-pc.tailnet.ts.net'}</FieldNote> : null}
          </TextField>
          <TextButton label="PC 側の準備方法（セットアップガイド）" disabled={busy} style={{ height: 'auto', minHeight: 48, paddingHorizontal: 0 }}
            onPress={() => navigation.navigate('SetupGuide')} />
        </View>

        {selected && <View style={{ marginTop: 14, gap: 14 }}>
          {passwords.length > 1 && <SegmentedControl label="パスワード認証のプロバイダー" stretch
            options={passwords.map(p => ({ value: p.name, label: p.displayName }))} value={selected.name}
            onChange={name => { if (!busy) { setProvider(name); setFailure(null); } }} />}
          <TextField
            ref={userRef}
            editable={!busy}
            label="ユーザー名"
            value={user}
            onChangeText={setUser}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            returnKeyType="next"
            onSubmitEditing={() => pwRef.current?.focus()}
          />
          <TextField
            ref={pwRef}
            editable={!busy}
            label="パスワード"
            value={password}
            onChangeText={(t) => {
              setPassword(t);
              setFailure(null);
            }}
            secureTextEntry={!shown}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            returnKeyType="go"
            onFocus={() => setSecret(true)}
            onBlur={() => setSecret(false)}
            onSubmitEditing={() => void submit('password')}
            error={failure === authError.password}
            right={
              <Tap
                accessibilityLabel={shown ? 'パスワードを隠す' : 'パスワードを表示'}
                onPress={() => setShown((v) => !v)}
                style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <AppIcon name={shown ? 'eye-off' : 'eye'} size={20} color={theme.fg2} />
              </Tap>
            }
          />
          {failure === authError.password && <FieldNote alert icon={alertIcon}>{failure}</FieldNote>}
          <PrimaryButton label="サインイン" onPress={() => void submit('password')} disabled={!ready || busy}
            busy={pending === 'password'} style={{ marginTop: 10 }} />
        </View>}

        {external.length > 0 && <View style={{ marginTop: 14, gap: 10 }}>
          {pending === 'external' ? <PrimaryButton tone="quiet" label="外部ログインをキャンセル"
            onPress={() => client.cancelProviderSignIn()} /> : external.map(p => (
            <PrimaryButton key={p.name} label={`${p.displayName} でサインイン`} disabled={!canOpen || busy}
              tone={p.name === preferred || (!selected && external.length === 1) ? 'default' : 'quiet'}
              style={{ height: 'auto', minHeight: 52, paddingVertical: 8, paddingHorizontal: 16 }}
              onPress={() => void submit('external', p.name)} />
          ))}
          {!canOpen && <FieldNote>{options?.nativePkce ? unsupported : 'この Gateway は外部ログイン（native_pkce）に対応していません'}</FieldNote>}
        </View>}

        {options && <View style={{ marginTop: 8, gap: 10 }}>
          <TextButton label="詳細設定" icon={expanded ? 'chevron-down' : 'chevron-right'} disabled={busy}
            onPress={() => { setAdvanced(!expanded); setToken(''); setFailure(null); }} />
          {expanded && <>
            <TextField label="セッショントークン" value={token} editable={!busy} secureTextEntry
              autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" textContentType="none"
              onChangeText={t => { setToken(t); setFailure(null); }} returnKeyType="go" onSubmitEditing={() => void submit('token')}>
              <FieldNote>トークンは接続先の Hermes Gateway に送信されます。</FieldNote>
            </TextField>
            <PrimaryButton label="トークンで接続" disabled={!token.trim() || busy} busy={pending === 'token'}
              onPress={() => void submit('token')} />
          </>}
        </View>}
        {failure && failure !== authError.password && <FieldNote alert icon={alertIcon}>{failure}</FieldNote>}

        <View style={{ marginTop: 'auto', paddingTop: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <AppIcon name="lock" size={13} strokeWidth={2.2} color={theme.fg2} />
          <Text style={{ flexShrink: 1, ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}>サインイン情報は端末の安全な領域に保存します</Text>
        </View>
        <Tap disabled={busy} accessibilityState={{ disabled: busy }} onPress={() => client.startDemo(new DemoBackend())}
          style={{ alignSelf: 'center', justifyContent: 'center', minHeight: 48, marginTop: 8 }}>
          <Text style={{ ...fontStyle(), fontSize: 14, textAlign: 'center', color: busy ? theme.fg2 : theme.blue }}>接続せずにデモを試す</Text>
        </Tap>
        <Tap accessibilityRole="link" onPress={() => { if (!client.getSnapshot().demo) void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {}); }}
          style={{ alignSelf: 'center', justifyContent: 'center', minHeight: 48, marginBottom: 12 }}>
          <Text style={{ ...fontStyle(), fontSize: 14, color: theme.blue }}>プライバシーポリシー</Text>
        </Tap>
      </PeekPage>
    </View>
  );
}
