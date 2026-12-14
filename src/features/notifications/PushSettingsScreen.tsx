// D-Push: whether this device receives push notifications, how they look, a test send, the relay, and stopping.
// States and copy follow design/mock/tpl/D-Push.tpl.html; `signin` (dev-attach, no HTTP session) is the app's own.
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, AppSwitch, BottomSheet, Card, ConfirmDialog, FieldNote, HeaderBack, KeyValue, ListRow,
  ScreenHeader, SecondaryButton, SectionLabel, Spinner, StatusDot, Tap, TextButton, TextField, useHeaderPad,
  useKeyboardHeight, type IconName,
} from '../../components';
import { LOCAL_RELAY_URL, RELAY_PORT, relayUrlProblem } from '../../hermes/push/api';
import type { PushError, PushPhase } from '../../hermes/push/service';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Fill } from '../chat/thread/Fill';
import { usePush } from './use-push';

const PLUGIN_COMMAND = 'hermes plugins install hermes-mobile-app-connector';

const PHASE: Record<PushPhase, { icon?: IconName; title: string; sub: string }> = {
  ok: { icon: 'bell-ring', title: 'この端末で受け取れます', sub: '' },
  perm: { icon: 'bell-off', title: '通知が許可されていません', sub: 'この端末の設定で止められています' },
  plugin: { icon: 'puzzle', title: 'サーバーの準備が必要です', sub: '通知用のプラグインが見つかりません' },
  off: { icon: 'bell-off', title: 'この端末では受け取りません', sub: '登録されていません' },
  busy: { title: '確認しています…', sub: 'サーバーに問い合わせ中' },
  signin: { icon: 'key-round', title: 'サインインが必要です', sub: '開発用の接続では登録できません' },
};

const ERROR_TEXT: Partial<Record<PushError, string>> = {
  relay_unreachable: 'リレーにつながりません。\nリレー URL と接続を確かめてください。',
  relay_rejected: 'リレーに断られました。',
  relay_mismatch: 'サーバー側で別のリレーが設定されています。\nリレー URL をサーバーの設定に合わせてください。',
  fcm_unavailable: 'この端末では通知を受け取れません\n（Firebase が未設定のビルド）。',
  auth: 'サインインし直してください。',
  test_mode: 'テストモード中は hermate-test 以外を登録できません。',
};
// no_http_session is the `signin` card itself, not a failure to report
const errorText = (e?: PushError) => (!e || e === 'no_http_session' ? null : ERROR_TEXT[e] ?? 'サーバーとの通信に失敗しました。');

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const dayOf = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
const parse = (iso?: string) => {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? null : d;
};

type Test = 'idle' | 'sending' | 'sent' | 'failed';

function PushAction({ label, onPress, busy, disabled, grow }: {
  label: string; onPress: () => void; busy?: boolean; disabled?: boolean; grow?: boolean;
}) {
  const { theme } = useTheme();
  const color = disabled ? theme.fg2 : theme.invfg;
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={{ flex: grow ? 1 : undefined, height: 48, borderRadius: 24, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      {!disabled && <Fill radius={24} color={theme.inv} />}
      {busy && <Spinner size={18} color={color} />}
      <Text style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 20, color }}>{label}</Text>
    </Tap>
  );
}

export function PushSettingsScreen({ navigation }: RootScreenProps<'Push'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const push = usePush();
  const { phase, creds, error } = push.status;
  const ok = phase === 'ok';
  const [stopped, setStopped] = useState(false);
  const [askUnpair, setAskUnpair] = useState(false);
  const [test, setTest] = useState<Test>('idle');
  const [copied, setCopied] = useState(false);
  const [sheet, setSheet] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const registered = parse(creds?.registeredAt);
  const text = PHASE[phase];
  const sub = ok
    ? `${push.deviceName}${registered ? ` · ${dayOf(registered)} に登録` : ''}`
    : phase === 'off' && stopped && !error ? '登録を消しました' : text.sub;
  const warn = phase === 'perm' || phase === 'plugin' || phase === 'signin';
  const failure = errorText(error);
  const preview = push.previewEnabled;
  const sample = preview
    ? { title: 'ツムギ · 承認待ち', body: '振込メモを送信してもよいですか？' }
    : { title: '新しい動きがあります', body: 'タップして確認' };

  const note = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const para = { ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 };
  const value = { ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg };

  const copy = () => {
    void Clipboard.setStringAsync(PLUGIN_COMMAND).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    });
  };
  const sendTest = () => {
    if (test === 'sending') return;
    setTest('sending');
    push.sendTest().then(() => setTest('sent'), () => setTest('failed'));
  };
  const testLabel = { idle: '', sending: '送っています', sent: '送りました', failed: '送れませんでした' }[test];

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        <Card>
          <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`${text.title}、${sub}`}
            style={{ minHeight: 72, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
              {text.icon ? <AppIcon name={text.icon} size={22} strokeWidth={1.9} /> : <Spinner size={20} />}
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{text.title}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {ok ? <StatusDot tone="ok" /> : warn ? <AppIcon name="triangle-alert" size={14} strokeWidth={2.2} color={theme.yellow} /> : null}
                <Text numberOfLines={1} style={{ flexShrink: 1, ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{sub}</Text>
              </View>
            </View>
          </View>

          {phase === 'perm' ? (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
              <Text style={para}>{'Bot からの報告や、承認の依頼に\nすぐ気づけるように使います。\nあとから端末の設定でいつでも止められます。'}</Text>
              <PushAction label="通知を許可" onPress={() => void push.allow().catch(() => {})} />
            </View>
          ) : null}

          {phase === 'plugin' ? (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>
              <Text style={para}>{'サーバーに、通知を送るためのプラグインが\n入っていません。サーバーで次のコマンドを\n実行してください。'}</Text>
              <View style={{ borderRadius: 14, backgroundColor: theme.codebg, paddingVertical: 4, paddingRight: 4, paddingLeft: 14,
                flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                {/* the break keeps the package name whole; the copy button gives the one-line command */}
                <Text style={{ flex: 1, minWidth: 0, paddingVertical: 8, ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg }}>
                  {'hermes plugins install\nhermes-mobile-app-connector'}
                </Text>
                <Tap accessibilityLabel={copied ? 'コピーしました' : 'コマンドをコピー'} onPress={copy}
                  style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                  {copied ? <AppIcon name="check" size={18} strokeWidth={2.6} color={theme.green} />
                    : <AppIcon name="copy" size={18} strokeWidth={2} color={theme.fg2} />}
                </Tap>
              </View>
              <SecondaryButton label="もう一度確認" icon="refresh-cw" onPress={push.recheck} style={{ flex: 0 }} />
            </View>
          ) : null}

          {phase === 'off' ? (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
              <PushAction label="受け取りを始める"
                onPress={() => {
                  setStopped(false);
                  push.start();
                }} />
            </View>
          ) : null}

          {phase === 'signin' ? (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
              <Text style={para}>{'いまは開発用の接続でつないでいます。\n通知を使うには、\nGateway にサインインしてください。'}</Text>
            </View>
          ) : null}
        </Card>

        {failure ? (
          <View style={{ marginTop: 8 }}>
            <FieldNote alert icon={<AppIcon name="circle-alert" size={16} strokeWidth={2.2} color={theme.red} />}>{failure}</FieldNote>
          </View>
        ) : null}

        {ok ? (
          <>
            <Card style={{ marginTop: 16 }}>
              <ListRow label="通知に内容を表示" style={{ paddingRight: 12 }}
                accessory={<AppSwitch label="通知に内容を表示" value={preview} onValueChange={(on) => void push.setPreview(on).catch(() => {})} />} />
            </Card>
            <Text style={[note, { marginTop: 8, paddingHorizontal: 4 }]}>
              {preview ? '内容は暗号化して届き、この端末で開きます。' : '「新しい動きがあります」とだけ表示します。\nロック画面を人に見られても安心です。'}
            </Text>
          </>
        ) : null}

        <View accessible accessibilityLabel={`通知の見え方の例。Hermate、${sample.title}、${sample.body}`}
          style={{ marginTop: 14, borderRadius: 22, backgroundColor: theme.fill, paddingVertical: 12, paddingHorizontal: 14,
            flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="face-fill" size={22} color={theme.invfg} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>Hermate</Text>
              <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>いま</Text>
            </View>
            <Text style={{ fontSize: 14, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>{sample.title}</Text>
            <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sample.body}</Text>
          </View>
        </View>
        <Text importantForAccessibility="no" accessibilityElementsHidden
          style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>通知の見え方の例</Text>

        {ok ? (
          <>
            <Card style={{ marginTop: 16 }}>
              <ListRow icon="send" label="テスト通知を送る" chevron={false} onPress={sendTest}
                accessibilityLabel={testLabel ? `テスト通知を送る、${testLabel}` : 'テスト通知を送る'}
                accessory={
                  test === 'idle' ? null : (
                    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      {test === 'sending' ? <Spinner size={16} />
                        : test === 'sent' ? <AppIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />
                          : <AppIcon name="circle-alert" size={16} strokeWidth={2.2} color={theme.red} />}
                      {test === 'sending' ? null : <Text style={{ ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{testLabel}</Text>}
                    </View>
                  )
                } />
            </Card>

            <SectionLabel inset={4} style={{ marginTop: 8 }}>この端末</SectionLabel>
            <Card style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
              <KeyValue label="端末" first><Text numberOfLines={1} style={[value, { flexShrink: 1 }]}>{push.deviceName}</Text></KeyValue>
              <KeyValue label="登録">
                <Text style={[value, TABULAR_NUMS]}>
                  {registered
                    ? `${dayOf(registered)} (${WEEK[registered.getDay()]}) ${registered.getHours()}:${String(registered.getMinutes()).padStart(2, '0')}`
                    : '—'}
                </Text>
              </KeyValue>
              <KeyValue label="届ける経路"><Text numberOfLines={1} style={[value, { flexShrink: 1 }]}>サーバー → リレー → 端末</Text></KeyValue>
            </Card>
          </>
        ) : null}

        {phase !== 'busy' ? (
          <Card style={{ marginTop: 16 }}>
            {/* a capped accessory, not `value`: a long URL would squeeze the flex-basis-0 label to nothing */}
            <ListRow label="リレー" accessibilityLabel={`リレー、${push.relayUrl}`} onPress={() => setSheet(true)}
              accessory={
                <Text numberOfLines={1} ellipsizeMode="middle" style={{ maxWidth: '60%', ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>
                  {push.relayUrl}
                </Text>
              } />
          </Card>
        ) : null}

        {creds && phase !== 'busy' ? (
          <SecondaryButton label="この端末への通知を止める" icon="bell-off" style={{ flex: 0, marginTop: 16 }}
            onPress={() => { setStopped(true); setTest('idle'); push.stop(); }} />
        ) : null}
        {phase !== 'busy' && phase !== 'signin' && phase !== 'plugin' ? (
          <TextButton label="Gateway の通知ペアリングをすべて解除" danger onPress={() => setAskUnpair(true)} style={{ marginTop: 8 }} />
        ) : null}

        <View style={{ marginTop: 8, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}><AppIcon name="info" size={15} strokeWidth={2} color={theme.fg2} /></View>
          <Text style={[note, { flex: 1 }]}>{'どの知らせを受け取るかは、\n設定の「通知」で選べます。'}</Text>
        </View>
      </ScrollView>

      <ScreenHeader title="プッシュ通知" left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <RelaySheet visible={sheet} url={push.relayUrl} onClose={() => setSheet(false)} save={push.setRelayUrl} />

      <ConfirmDialog
        visible={askUnpair}
        title="すべての端末で通知を止めますか？"
        body="この Gateway のプロファイルとペアリングしたすべての端末に通知が届かなくなります。"
        confirmLabel="すべて解除"
        confirmIcon="bell-off"
        onCancel={() => setAskUnpair(false)}
        onConfirm={() => {
          setAskUnpair(false);
          setStopped(true);
          setTest('idle');
          push.unpair();
        }}
      />
    </View>
  );
}

/** The relay URL: free entry checked with the pairing route's rules, or back to the derived default. */
function RelaySheet({ visible, url, onClose, save }: {
  visible: boolean; url: string; onClose: () => void; save: (url: string | null) => Promise<void>;
}) {
  const { theme } = useTheme();
  const bottom = useSafeAreaInsets().bottom;
  const keyboard = useKeyboardHeight();
  const [draft, setDraft] = useState(url);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible) setDraft(url);
  }, [visible, url]);
  const problem = relayUrlProblem(draft);
  const commit = (next: string | null) => {
    if (busy || (next !== null && problem)) return;
    setBusy(true);
    save(next).then(onClose, () => {}).finally(() => setBusy(false));
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title="リレー URL">
      <View style={{ marginTop: 8, gap: 16 }}>
        <TextField label="アドレス" value={draft} onChangeText={setDraft} error={!!problem}
          keyboardType="url" autoCapitalize="none" autoCorrect={false} returnKeyType="done" onSubmitEditing={() => commit(draft)}
          placeholder={LOCAL_RELAY_URL} fontSize={15}>
          {problem ? <FieldNote alert icon={<AppIcon name="circle-alert" size={16} strokeWidth={2.2} color={theme.red} />}>{problem}</FieldNote> : null}
          <FieldNote>{`USB 開発は ${LOCAL_RELAY_URL}、\nTailscale は https://<サーバー>:${RELAY_PORT}`}</FieldNote>
        </TextField>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <SecondaryButton label="既定に戻す" disabled={busy} onPress={() => commit(null)} />
          <PushAction label="保存" busy={busy} disabled={!!problem} onPress={() => commit(draft)} grow />
        </View>
      </View>
      {/* the shared sheet sits at the screen's foot; this lifts its content over the keyboard */}
      {keyboard ? <View style={{ height: keyboard - bottom }} /> : null}
    </BottomSheet>
  );
}
