// D-SignIn (#240 Phase 7): pale agent ground with a paper slab and a peeking agent face.
// The face follows the focused field, blinks, closes its eyes while a hidden password or the token field is
// focused (waking when the password is revealed), smiles on server/auth success and looks worried on errors.
// All connection, OAuth wait/cancel, token, pending-sign-in and URL safety logic stays real.
import { useNavigationState, usePreventRemove } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, SegmentedControl, Tap, useKeyboardHeight, useReducedMotion } from '../../components';
import { PRIVACY_POLICY_URL } from '../../config/release';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { nativeAuth } from '../../hermes/native-auth-platform';
import { normalizeOrigin, type LoginOptions } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { agentSurface, fontStyle, useTheme } from '../../theme';
import { LEAD_FACE_LIGHT, SignInScene, type Point } from '../agent-world';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { SavedServersList } from '../settings/SavedServers';
import {
  GateBackButton, GateButton, GateDivider, GateField, GateLoading, GateNotice, GateNote, GateRow,
  useGateWorldScene,
} from './gate-parts';
import {
  SIGN_IN_AUTH_ERROR, SIGN_IN_REQUIRED, URL_EXAMPLE, externalPrimaryTarget, gateGood, inputLookPoint,
  parseSignInPaste, probeSmiles, selectedPasswordProvider, serverOptionsLine, signInFaceCue, signInFailureMessage,
  signInSlabTop, urlNotice, urlStageForInput,
  type SignInField, type SignInMethod, type SignInPasteProblem, type UrlStage,
} from './gate-logic';
import { startDemoFromGate } from './gate-demo';
import { setSignInPending } from './sign-in-pending';

function originOf(text: string): string | null {
  try {
    return text.trim() ? normalizeOrigin(text.trim()) : null;
  } catch {
    return null;
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const URL_SAFETY_NOTE = 'ユーザー名・パスワード・会話は、接続先のサーバーに送信されます。信頼できる自分のサーバーにだけ接続してください。サインイン情報は、端末の安全な領域に保存します。';

interface Failure { text: string; method: SignInMethod }

export function SignInScreen({ navigation }: RootScreenProps<'SignIn'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const reduced = useReducedMotion();
  const client = useHermesClient();
  const snap = useAuthState();
  const active = useAgentWorldFocus();
  const { invalidate } = useAgentWorld();

  const [server, setServer] = useState(snap.origin ?? '');
  const [previous] = useState(() => ({ origin: snap.origin, mode: snap.authMode, provider: snap.provider }));
  const [user, setUser] = useState(snap.authMode === 'cookie' ? snap.username ?? '' : '');
  const [provider, setProvider] = useState('');
  const [advanced, setAdvanced] = useState<boolean>();
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [options, setOptions] = useState<LoginOptions | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState<SignInMethod | null>(null);
  const [focusedField, setFocusedField] = useState<SignInField | null>(null);
  const [pasteIssue, setPasteIssue] = useState<SignInPasteProblem | 'none' | null>(null);
  const [urlStage, setUrlStage] = useState<UrlStage>(() => urlStageForInput(server));
  const stageRef = useRef<UrlStage>(urlStage);
  const probeId = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      probeId.current++;
    };
  }, []);

  const slabTop = signInSlabTop(winH, keyboard, insets.top);
  const sceneRef = useRef<SignInScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new SignInScene().setSlabTop(slabTop);
  const scene = sceneRef.current;
  scene.setSlabTop(slabTop);
  useGateWorldScene(scene, active);

  const busy = pending !== null;
  // Leaving mid-sign-in would let a fresh SignIn start a second attempt while this one still settles.
  usePreventRemove(busy, () => {});
  const passwords = options?.passwordProviders ?? [];
  const external = options?.externalProviders ?? [];
  const selected = selectedPasswordProvider(passwords, provider);
  const returning = !!options && previous.origin === options.origin;
  const preferredExternal = externalPrimaryTarget(external, passwords.length,
    returning && previous.mode === 'native-bearer' ? previous.provider : null);
  const expanded = advanced ?? ((!passwords.length && !external.length) || (returning && previous.mode === 'session-token'));
  const ready = !!user.trim() && !!password;
  const canOpen = !!options?.nativePkce && !!nativeAuth;
  const showAuth = urlStage === 'up' && options !== null && options.origin === originOf(server);
  const restoredKind = showAuth && snap.origin === options.origin ? snap.kind : undefined;
  const notice = urlNotice(urlStage,
    showAuth ? options.server.version : undefined,
    showAuth ? (options.server.backend ?? restoredKind) : undefined);

  const serverFieldRef = useRef<React.ComponentRef<typeof View>>(null);
  const userFieldRef = useRef<React.ComponentRef<typeof View>>(null);
  const pwFieldRef = useRef<React.ComponentRef<typeof View>>(null);
  const tokenFieldRef = useRef<React.ComponentRef<typeof View>>(null);
  const serverInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const userInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const pwInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const tokenInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const fieldRects = useRef<Partial<Record<SignInField, Point>>>({});
  const focusRef = useRef<SignInField | null>(focusedField);
  focusRef.current = focusedField;

  const applyStage = useCallback((next: UrlStage, nextOptions?: LoginOptions | null) => {
    const prev = stageRef.current;
    stageRef.current = next;
    setUrlStage(next);
    if (nextOptions !== undefined) setOptions(nextOptions);
    if (probeSmiles(prev, next)) {
      scene.smile(1.2);
      invalidate();
    }
  }, [scene, invalidate]);

  // Debounce typing. After a failure, wait for each request to finish before scheduling another:
  // the two Gateway endpoints can take more than four seconds over a recovering VPN.
  const retrying = urlStage === 'down';
  useEffect(() => {
    if (stageRef.current === 'up') return;
    const id = ++probeId.current;
    const stage = urlStageForInput(server);
    let timer: ReturnType<typeof setTimeout>;
    const probe = async () => {
      if (id !== probeId.current) return;
      if (!retrying) applyStage(stage, null);
      if (stage !== 'look') return;
      try {
        const opts = await client.getLoginOptions(server);
        if (id === probeId.current) applyStage('up', opts);
      } catch {
        if (id !== probeId.current) return;
        if (retrying) timer = setTimeout(probe, 4000);
        else applyStage('down', null);
      }
    };
    timer = setTimeout(probe, retrying ? 4000 : 420);
    return () => { clearTimeout(timer); probeId.current++; };
  }, [server, retrying, client, applyStage]);

  // Face expression and gaze.
  useEffect(() => {
    const cue = signInFaceCue({ focusedField, passwordVisible: shown, urlStage, authFailed: !!failure });
    scene.setCue(cue);
    invalidate();
  }, [focusedField, shown, urlStage, failure, active, scene, slabTop, invalidate]);

  const lengthOf = (field: SignInField): number =>
    field === 'server' ? server.length : field === 'user' ? user.length : field === 'password' ? password.length : token.length;

  useEffect(() => {
    if (!focusedField) { scene.setLookPoint(null); invalidate(); return; }
    const rect = fieldRects.current[focusedField];
    scene.setLookPoint(rect ? inputLookPoint(rect, lengthOf(focusedField)) : null);
    invalidate();
  }, [focusedField, server, user, password, token, scene, invalidate]);

  const focusField = (field: SignInField) => {
    setFocusedField(field);
    const ref = field === 'server' ? serverFieldRef : field === 'user' ? userFieldRef : field === 'password' ? pwFieldRef : tokenFieldRef;
    ref.current?.measureInWindow((x, y) => {
      fieldRects.current[field] = { x, y };
      if (focusRef.current === field) {
        scene.setLookPoint(inputLookPoint({ x, y }, lengthOf(field)));
        invalidate();
      }
    });
  };
  const blurField = (field: SignInField) => {
    setFocusedField((current) => (current === field ? null : current));
  };
  const blurInputs = () => {
    serverInputRef.current?.blur();
    userInputRef.current?.blur();
    pwInputRef.current?.blur();
    tokenInputRef.current?.blur();
    setFocusedField(null);
  };

  const clearFailure = () => setFailure(null);

  const handleServerChange = (text: string) => {
    if (text === server) return;
    probeId.current++;
    setServer(text);
    setUser('');
    setPassword('');
    setShown(false);
    setToken('');
    setAdvanced(undefined);
    setProvider('');
    setFailure(null);
    setPasteIssue(null);
    setFocusedField('server');
    applyStage('idle', null);
  };

  const pasteServer = async () => {
    if (busy || server.trim()) return;
    const id = ++probeId.current;
    const text = await Clipboard.getStringAsync().catch(() => '');
    if (id !== probeId.current || !mounted.current || !navigation.isFocused()) return;
    const parsed = parseSignInPaste(text);
    if (!parsed.origin) {
      setPasteIssue(parsed.problem ?? 'none');
      return;
    }
    handleServerChange(parsed.origin);
    setUser(parsed.username ?? '');
  };

  const toggleShown = () => {
    const wasFocused = focusedField === 'password';
    setShown((v) => !v);
    if (wasFocused) requestAnimationFrame(() => pwInputRef.current?.focus());
  };

  const toggleAdvanced = () => {
    if (busy) return;
    setAdvanced(!expanded);
    setToken('');
    clearFailure();
    if (focusedField === 'token') {
      tokenInputRef.current?.blur();
      setFocusedField(null);
    }
  };

  const submit = async (method: SignInMethod, name = '') => {
    if (!options || busy || options.origin !== originOf(server)) return;
    if (method === 'password') {
      if (!selected) return;
      if (!user.trim() || !password) { setFailure({ method, text: SIGN_IN_REQUIRED }); return; }
    }
    if (method === 'token' && !token.trim()) { setFailure({ method, text: SIGN_IN_AUTH_ERROR.token }); return; }
    if (method === 'external' && (!canOpen || !name)) return;
    const origin = options.origin;
    const passwordValue = password;
    const tokenValue = token.trim();
    const userValue = user.trim();
    const providerName = selected?.name ?? '';
    blurInputs();
    setPassword('');
    setToken('');
    setFailure(null);
    setPending(method);
    setSignInPending(true);
    try {
      if (method === 'password') await client.signIn(origin, userValue, passwordValue, providerName);
      else if (method === 'token') await client.signInWithSessionToken(origin, tokenValue);
      else await client.signInWithProvider(origin, name);
      const { state } = client.getSnapshot();
      if (state !== 'signed_out' && state !== 'auth_expired') {
        scene.smile(2);
        invalidate();
        await delay(reduced ? 80 : 600);
      }
    } catch (e) {
      // A verified bearer can already be reconnecting; let the navigator follow the snapshot.
      const { state } = client.getSnapshot();
      if (state !== 'signed_out' && state !== 'auth_expired') return;
      const code = e instanceof Error ? e.message : '';
      if (code === 'unreachable') { applyStage('down', null); setFailure(null); }
      else {
        const text = signInFailureMessage(method, code);
        if (text && mounted.current) setFailure({ method, text });
      }
    } finally {
      if (mounted.current) setPending(null);
      setSignInPending(false);
    }
  };

  const startDemo = () => { void startDemoFromGate(client); };
  const openPrivacy = () => {
    if (!client.getSnapshot().demo) void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {});
  };
  const canGoBack = useNavigationState(state => state.index > 0);
  const ground = agentSurface(LEAD_FACE_LIGHT, theme);
  const good = gateGood(theme.dark);
  const hintStyle = { ...fontStyle('400'), fontSize: 14, lineHeight: 24, color: theme.fg2 } as const;

  return (
    <View style={{ flex: 1 }}>
      <WorldSceneLayer active={active} scene={scene} ground={ground} />

      {canGoBack && slabTop >= insets.top + 52 ? (
        <GateBackButton onPress={() => navigation.goBack()} style={{ position: 'absolute', zIndex: 5, left: 8, top: insets.top + 2 }} />
      ) : null}

      <View style={{
        position: 'absolute', left: 0, right: 0, top: slabTop, bottom: keyboard > 0 ? keyboard : 0,
        backgroundColor: theme.surface, borderTopLeftRadius: 34, borderTopRightRadius: 34, overflow: 'hidden',
      }}>
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingTop: 26, paddingHorizontal: 20, paddingBottom: keyboard > 0 ? 24 : insets.bottom + 40 }}>
          <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 27, lineHeight: 35, letterSpacing: -0.2, color: theme.fg }}>
            サインイン
          </Text>

          <SavedServersList heading="gate" disabled={busy} />

          <View style={{ marginTop: 14 }}>
            <GateField
              label="サーバー" mono value={server} editable={!busy} placeholder={URL_EXAMPLE}
              keyboardType="url" autoCapitalize="none" autoCorrect={false} autoComplete="url" returnKeyType="next"
              inputRef={serverInputRef} fieldRef={serverFieldRef}
              onFocus={() => focusField('server')} onBlur={() => blurField('server')}
              onChangeText={handleServerChange}
              onSubmitEditing={() => selected && userInputRef.current?.focus()}
              right={!server.trim() ? (
                <Tap accessibilityLabel="クリップボードから貼り付け" disabled={busy} hitSlop={{ top: 4, bottom: 4 }}
                  onPress={() => void pasteServer()}
                  style={{
                    height: 40, paddingHorizontal: 16, borderRadius: 20, marginRight: 6,
                    backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center',
                  }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>貼り付け</Text>
                </Tap>
              ) : urlStage === 'up' ? (
                <View accessibilityElementsHidden importantForAccessibility="no" style={{ marginRight: 12 }}>
                  <AppIcon name="check" size={18} strokeWidth={2.6} color={good} />
                </View>
              ) : undefined}
            >
              {urlStage === 'idle' && !pasteIssue ? <Text style={hintStyle}>PC の AI が表示した結果を、そのまま貼り付けることもできます。</Text> : null}
              {pasteIssue === 'http' || pasteIssue === 'path' ? (
                <GateNotice text={urlNotice(pasteIssue)!.text} style={{ marginTop: 6 }} />
              ) : pasteIssue === 'none' ? (
                <GateNotice text="クリップボードにサーバーの URL が見つかりませんでした。" style={{ marginTop: 6 }} />
              ) : null}
              {urlStage === 'look' ? <GateLoading label="サーバーに接続しています" style={{ marginTop: 6 }} /> : null}
              {showAuth && options ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 4 }}>
                  <AppIcon name="check" size={18} strokeWidth={2.8} color={good} />
                  <Text style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: good }}>
                    {serverOptionsLine(options, restoredKind)}
                  </Text>
                </View>
              ) : null}
              {notice ? <GateNotice text={notice.text} style={{ marginTop: 6 }} /> : null}
            </GateField>
          </View>

          {showAuth && selected ? (
            <View>
              {passwords.length > 1 ? (
                <View style={{ marginTop: 20, gap: 6 }}>
                  <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>パスワードの確認先</Text>
                  <SegmentedControl
                    label="パスワードの確認先" stretch
                    options={passwords.map((p) => ({ value: p.name, label: p.displayName }))}
                    value={selected.name}
                    onChange={(name) => { if (!busy) { setProvider(name); setFailure(null); } }}
                  />
                </View>
              ) : null}
              <View style={{ marginTop: 14, gap: 14 }}>
                <GateField
                  label="ユーザー名" value={user} editable={!busy} autoCapitalize="none" autoCorrect={false}
                  autoComplete="username" returnKeyType="next" inputRef={userInputRef} fieldRef={userFieldRef}
                  onFocus={() => focusField('user')} onBlur={() => blurField('user')}
                  onChangeText={(t) => { setUser(t); clearFailure(); }}
                  onSubmitEditing={() => pwInputRef.current?.focus()}
                />
                <GateField
                  label="パスワード" value={password} editable={!busy} secureTextEntry={!shown}
                  autoCapitalize="none" autoCorrect={false} autoComplete="current-password" returnKeyType="go"
                  inputRef={pwInputRef} fieldRef={pwFieldRef}
                  onFocus={() => focusField('password')} onBlur={() => blurField('password')}
                  onChangeText={(t) => { setPassword(t); clearFailure(); }}
                  onSubmitEditing={() => void submit('password')}
                  right={(
                    <Tap accessibilityLabel={shown ? 'パスワードを隠す' : 'パスワードを表示'} onPress={toggleShown}
                      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                      <AppIcon name={shown ? 'eye-off' : 'eye'} size={22} strokeWidth={2} color={theme.fg2} />
                    </Tap>
                  )}
                />
              </View>
              {failure?.method === 'password' ? (
                <GateNotice tone="error" alert text={failure.text} style={{ marginTop: 12 }} />
              ) : null}
              <GateButton
                label={pending === 'password' ? 'サインインしています…' : 'サインイン'}
                onPress={() => void submit('password')} disabled={!ready || busy} busy={pending === 'password'}
                style={{ marginTop: 16 }}
              />
            </View>
          ) : null}

          {showAuth && external.length > 0 ? (
            <View style={{ marginTop: selected ? 0 : 14, gap: 10 }}>
              {selected ? <GateDivider /> : null}
              {pending === 'external' ? (
                <>
                  <GateLoading label="ブラウザでのログインを待っています" />
                  <GateButton label="外部ログインをキャンセル" quiet onPress={() => client.cancelProviderSignIn()} />
                </>
              ) : external.map((p) => (
                <GateButton
                  key={p.name} label={`${p.displayName} でサインイン`} icon="external-link"
                  quiet={p.name !== preferredExternal}
                  disabled={!canOpen || busy} onPress={() => void submit('external', p.name)}
                />
              ))}
              {!canOpen ? (
                <GateNote>{options?.nativePkce ? 'この端末では外部ログインを利用できません' : 'この Gateway は外部ログイン（native_pkce）に対応していません'}</GateNote>
              ) : null}
              {failure?.method === 'external' ? (
                <GateNotice tone="error" alert text={failure.text} style={{ marginTop: 2 }} />
              ) : null}
            </View>
          ) : null}

          {showAuth && options ? (
            <View style={{ marginTop: 24, borderTopWidth: 1.5, borderTopColor: theme.line }}>
              <Tap accessibilityLabel="詳細設定" accessibilityState={{ expanded }} disabled={busy} onPress={toggleAdvanced}
                style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>詳細設定</Text>
                <AppIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.6} color={theme.fg2} />
              </Tap>
              {expanded ? (
                <View style={{ paddingTop: 2, paddingBottom: 18, gap: 12 }}>
                  <GateField
                    label="セッショントークン" mono value={token} editable={!busy} secureTextEntry
                    autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no" textContentType="none"
                    returnKeyType="go" inputRef={tokenInputRef} fieldRef={tokenFieldRef}
                    onFocus={() => focusField('token')} onBlur={() => blurField('token')}
                    onChangeText={(t) => { setToken(t); clearFailure(); }}
                    onSubmitEditing={() => void submit('token')}
                  >
                    <Text style={hintStyle}>トークンは接続先のサーバーに送信されます。</Text>
                  </GateField>
                  <GateButton
                    label="トークンで接続" quiet disabled={!token.trim() || busy} busy={pending === 'token'}
                    onPress={() => void submit('token')}
                  />
                  {failure?.method === 'token' ? (
                    <GateNotice tone="error" alert text={failure.text} style={{ marginTop: 0 }} />
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={{ marginTop: showAuth ? 18 : 24, borderTopWidth: 1.5, borderTopColor: theme.line }}>
            <GateRow first icon="book-open" title="PC 側の準備方法" subtitle="セットアップガイド"
              disabled={busy} onPress={() => navigation.navigate('SetupGuide')} />
            <GateRow icon="play" title="接続せずにデモを試す" disabled={busy} onPress={startDemo} />
            <GateRow icon="shield" title="プライバシーポリシー" disabled={busy} onPress={openPrivacy} />
          </View>

          <GateNote style={{ marginTop: 12 }}>{URL_SAFETY_NOTE}</GateNote>
        </ScrollView>
      </View>
    </View>
  );
}
