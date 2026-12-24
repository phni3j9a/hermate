// D-Push: whether this device receives push notifications, how they look, a test send, server status, repair and
// stopping. Following design/mock PAGES.push: the status card for every phase (receiving / denied / missing
// plugin / broken / off / sign-in), 通知する内容 (the three categories moved here from Settings, synced to the
// relay), 表示 with preview switch and example, 配信状況 kv, test / repair, per-Agent mute fold, stop and unpair.
// `signin` covers dev-attach, which has no HTTP session for pairing. No faces are drawn here.
import * as Clipboard from 'expo-clipboard';
import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, AppSwitch, ConfirmDialog, HeaderBack, PressableRow, ScreenHeader, Spinner, StatusDot, Tap, useHeaderPad,
} from '../../components';
import { useHermesClient, useProfiles } from '../../hermes/client-context';
import type { PushError } from '../../hermes/push/service';
import { notifyOn, setNotify } from '../../hermes/bots/local-state';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs } from '../../storage/prefs-store';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { updateBotsLocal, useBotsLocal } from '../bots/bots-store';
import { DangerLink, MainButton, Note, Notice, PageHead, PageSection, PageSlab } from '../connectors/parts';
import {
  NOTIFY_ROWS, pushDeliveryRows, pushServerNote, pushStatusView, type PushViewInput,
} from '../settings/settings-logic';
import { syncBotMutes, syncPushPrefs, usePush } from './use-push';

const PLUGIN_COMMAND = 'hermes plugins install hermes-mobile-app-connector';

const ERROR_TEXT: Partial<Record<PushError, string>> = {
  relay_unreachable: '通知サーバーにつながりません。\n時間をおいて、もう一度お試しください。',
  relay_rejected: '通知サーバーに断られました。',
  relay_mismatch: 'サーバーが別の通知サーバーに送っています。\nもう一度試しても直らないときは、\nサーバーの設定を確かめてください。',
  fcm_unavailable: 'この端末では通知を受け取れません\n（Firebase が未設定のビルド）。',
  auth: 'サインインし直してください。',
  test_mode: 'テストモード中は hermate-test 以外を登録できません。',
  operator_config: 'サーバー側の設定で固定されているプロファイルは、解除できませんでした。',
};
// no_http_session is the `signin` card itself, not a failure to report
const errorText = (e?: PushError) => (!e || e === 'no_http_session' ? null : ERROR_TEXT[e] ?? 'サーバーとの通信に失敗しました。');

type Test = 'idle' | 'sending' | 'sent' | 'failed';

const PHASE_ICON = {
  ok: 'bell-ring', perm: 'bell-off', plugin: 'puzzle', off: 'bell-off', busy: 'bell-off', signin: 'key-round',
} as const;

function ToggleRow({ label, sub, value, onValueChange, disabled, first }: {
  label: string;
  sub?: string;
  value: boolean;
  onValueChange: (on: boolean) => void;
  disabled?: boolean;
  first?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={[
      { minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 },
      !first && { borderTopWidth: 1, borderTopColor: theme.line },
      disabled && { opacity: 0.5 },
    ]}>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{label}</Text>
        {sub ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sub}</Text> : null}
      </View>
      <AppSwitch label={label} value={value} disabled={disabled} onValueChange={onValueChange} />
    </View>
  );
}

function KVList({ rows }: { rows: readonly { label: string; value: string }[] }) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 6 }}>
      {rows.map(({ label, value }) => (
        <View key={label} accessible style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 4 }}>
          <Text style={{ flexShrink: 0, ...fontStyle('700'), fontSize: 15, lineHeight: 24, color: theme.fg2 }}>{label}</Text>
          <Text style={{ flex: 1, minWidth: 0, ...fontStyle('400'), fontSize: 15, lineHeight: 24, color: theme.fg }}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

export function PushSettingsScreen({ navigation }: RootScreenProps<'Push'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const client = useHermesClient();
  const prefs = usePrefs();
  const profiles = useProfiles();
  const botsLocal = useBotsLocal();
  const push = usePush();
  const { phase, creds, error, server } = push.status;
  const ok = phase === 'ok';
  const [stopped, setStopped] = useState(false);
  const [askUnpair, setAskUnpair] = useState(false);
  const [test, setTest] = useState<Test>('idle');
  const [copied, setCopied] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [muteError, setMuteError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const viewInput: PushViewInput = {
    phase, creds, error, server, stopped, deviceName: push.deviceName, testProfileOnly: TEST_PROFILE_ONLY,
  };
  const view = pushStatusView(viewInput);
  const failure = errorText(error);
  const preview = push.previewEnabled;
  const sample = preview
    ? { title: 'ツムギ · 承認待ち', body: '振込メモを送信してもよいですか？' }
    : { title: '新しい動きがあります', body: 'タップして確認' };
  const serverNote = pushServerNote(server, TEST_PROFILE_ONLY);
  const notifying = profiles.filter((p) => notifyOn(botsLocal, p.name)).length;
  const agentCount = profiles.length ? `${notifying} / ${profiles.length} 人` : '0 人';

  const note = { ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 } as const;
  const para = { ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 } as const;

  const copy = () => {
    void Clipboard.setStringAsync(PLUGIN_COMMAND).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }, () => {});
  };
  const sendTest = () => {
    if (test === 'sending') return;
    setTest('sending');
    push.sendTest().then(() => setTest('sent'), () => setTest('failed'));
  };
  const testLabel = { idle: '', sending: '送っています…', sent: '送りました', failed: '送れませんでした' }[test];
  const repair = () => {
    setStopped(false);
    setTest('idle');
    push.repair();
  };
  const start = () => {
    setStopped(false);
    setTest('idle');
    push.start();
  };
  const stop = () => {
    setStopped(true);
    setTest('idle');
    push.stop();
  };
  const unpair = () => {
    setAskUnpair(false);
    setStopped(true);
    setTest('idle');
    push.unpair();
  };
  const toggleNotify = (key: (typeof NOTIFY_ROWS)[number]['key'], on: boolean) => {
    void updatePrefs({ notifications: { [key]: on } }).then(() => syncPushPrefs(client), () => {});
  };
  const setMuted = (profile: string, on: boolean) => {
    setMuteError(null);
    void updateBotsLocal((s) => setNotify(s, profile, on))
      .then(() => syncBotMutes(client), () => setMuteError('保存できませんでした'));
  };

  const switchNotice = (
    <View style={{ paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
      <View style={{ height: 20, justifyContent: 'center' }}><AppIcon name="info" size={15} strokeWidth={2} color={theme.fg2} /></View>
      <Text style={[note, { flex: 1 }]}>{'このサーバーの通知を別のアプリで\n受け取っている場合は、\nHermate に切り替わります。'}</Text>
    </View>
  );

  const panelStyle = { backgroundColor: theme.fill, borderRadius: 24, padding: 16, gap: 12 };
  const stateTile = { width: 44, height: 44, borderRadius: 14, backgroundColor: theme.surface, alignItems: 'center' as const, justifyContent: 'center' as const };
  const rowStyle = { minHeight: 58, paddingVertical: 8, flexDirection: 'row' as const, alignItems: 'center' as const, gap: 12 };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="プッシュ通知" />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
          <View style={panelStyle}>
            <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`${view.title}、${view.sub}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={stateTile}>
                {phase === 'busy' ? <Spinner size={20} />
                  : <AppIcon name={PHASE_ICON[phase]} size={22} strokeWidth={1.9} color={theme.fg} />}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 19, lineHeight: 26, color: theme.fg }}>{view.title}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {view.tone === 'ok' ? <StatusDot tone="ok" />
                    : view.tone === 'warn' ? <AppIcon name="triangle-alert" size={14} strokeWidth={2.2} color={theme.warn} />
                      : view.tone === 'busy' ? <StatusDot tone="busy" />
                        : <StatusDot tone="idle" />}
                  <Text style={{ flexShrink: 1, ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{view.sub}</Text>
                </View>
              </View>
            </View>

            {phase === 'perm' ? (
              <View style={{ gap: 10 }}>
                <Text style={para}>{'Agent からの報告や、承認の依頼に\nすぐ気づけるように使います。\nあとから端末の設定でいつでも止められます。'}</Text>
                <MainButton label="通知を許可" icon="bell-ring" height={48} onPress={() => void push.allow().catch(() => {})} />
                {!creds ? switchNotice : null}
              </View>
            ) : null}

            {phase === 'plugin' ? (
              <View style={{ gap: 10 }}>
                <Text style={para}>{'サーバーに、通知を送るためのプラグインが\n入っていません。サーバーで次のコマンドを\n実行してください。'}</Text>
                <View style={{ borderRadius: 14, backgroundColor: theme.surface, paddingVertical: 4, paddingRight: 4, paddingLeft: 14,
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
                <View style={{ flexDirection: 'row' }}>
                  <MainButton label="もう一度確認" icon="refresh-cw" tone="secondary" height={48} onPress={push.recheck} style={{ flex: 1 }} />
                </View>
              </View>
            ) : null}

            {phase === 'off' ? (
              <View style={{ gap: 12 }}>
                <MainButton label={creds ? '修復' : '受け取りを始める'} icon={creds ? 'refresh-cw' : 'bell-ring'} height={48}
                  onPress={creds ? repair : start} />
                {switchNotice}
              </View>
            ) : null}

            {phase === 'signin' ? (
              <Text style={para}>{'いまは開発用の接続でつないでいます。\n通知を使うには、\nGateway にサインインしてください。'}</Text>
            ) : null}
          </View>

          {failure ? <View style={{ marginTop: 8 }}><Notice tone="error" text={failure} /></View> : null}

          <PageSection title="通知する内容" />
          <View>
            {NOTIFY_ROWS.map(({ key, label }, i) => (
              <ToggleRow key={key} first={i === 0} label={label} value={prefs.notifications[key]}
                onValueChange={(on) => toggleNotify(key, on)} />
            ))}
          </View>

          <PageSection title="表示" />
          <ToggleRow first label="通知に内容を表示" value={preview} disabled={!ok}
            onValueChange={(on) => void push.setPreview(on).catch(() => {})} />
          <Text style={[note, { marginTop: 8, paddingHorizontal: 4 }]}>
            {preview ? '内容は暗号化して届き、この端末で開きます。' : '「新しい動きがあります」とだけ表示します。\nロック画面を人に見られても安心です。'}
          </Text>

          <View accessible accessibilityLabel={`通知の見え方の例。Hermate、${sample.title}、${sample.body}`}
            style={{ marginTop: 14, borderRadius: 22, backgroundColor: theme.fill, paddingVertical: 12, paddingHorizontal: 14,
              flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
            <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="bell-ring" size={20} strokeWidth={2} color={theme.invfg} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg }}>Hermate</Text>
                <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>いま</Text>
              </View>
              <Text style={{ fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: theme.fg }}>{sample.title}</Text>
              <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sample.body}</Text>
            </View>
          </View>
          <Text importantForAccessibility="no" accessibilityElementsHidden
            style={{ marginTop: 6, paddingHorizontal: 4, ...fontStyle('400'), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>通知の見え方の例</Text>

          <PageSection title="配信状況" />
          <KVList rows={pushDeliveryRows(viewInput)} />
          {serverNote ? <Note icon="info" style={{ marginTop: 8 }}>{serverNote}</Note> : null}

          {ok ? (
            <View style={{ marginTop: 16, gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <MainButton label="テスト通知を送る" icon="send" tone="secondary" height={48}
                  busy={test === 'sending'} disabled={test === 'sending'} onPress={sendTest}
                  accessibilityLabel={testLabel ? `テスト通知を送る、${testLabel}` : 'テスト通知を送る'} style={{ flex: 1 }} />
                <MainButton label="修復" icon="refresh-cw" tone="secondary" height={48} onPress={repair} style={{ flex: 1 }} />
              </View>
              {test !== 'idle' ? (
                <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4, minHeight: 20 }}>
                  {test === 'sending' ? <Spinner size={15} />
                    : test === 'sent' ? <AppIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />
                      : <AppIcon name="circle-alert" size={16} strokeWidth={2.2} color={theme.warn} />}
                  {test !== 'sending' ? (
                    <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: test === 'failed' ? theme.warn : theme.fg2 }}>{testLabel}</Text>
                  ) : null}
                </View>
              ) : null}
              {switchNotice}
            </View>
          ) : null}

          <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
            <PressableRow accessibilityRole="button" accessibilityState={{ expanded: agentsOpen }}
              accessibilityLabel={`通知するエージェント、${agentCount}`}
              onPress={() => setAgentsOpen((open) => !open)} style={rowStyle}>
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>通知するエージェント</Text>
              <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{agentCount}</Text>
              <AppIcon name={agentsOpen ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.6} color={theme.fg2} />
            </PressableRow>
            {agentsOpen ? (
              <View style={{ paddingBottom: 12, borderTopWidth: 1, borderTopColor: theme.line }}>
                {profiles.length ? profiles.map((p, i) => {
                  const name = p.display_name || p.name;
                  return (
                    <View key={p.name} style={[rowStyle, i > 0 && { borderTopWidth: 1, borderTopColor: theme.line }]}>
                      <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('400'), fontSize: 16, lineHeight: 22, color: theme.fg }}>{name}</Text>
                      <AppSwitch label={`${name} の通知`} value={notifyOn(botsLocal, p.name)} onValueChange={(on) => setMuted(p.name, on)} />
                    </View>
                  );
                }) : <Note icon="info" style={{ paddingTop: 4 }}>エージェントが見つかりません。</Note>}
                {muteError ? <View style={{ marginTop: 8 }}><Notice tone="error" text={muteError} /></View> : null}
                <Note style={{ marginTop: 8 }}>
                  {'オフにすると、そのエージェントの返信と\nルーティンの結果をこの端末に表示しません。\n承認と質問の通知は届きます。'}
                </Note>
              </View>
            ) : null}
            {creds && phase !== 'busy' ? (
              <PressableRow accessibilityLabel="この端末への通知を止める" onPress={stop}
                style={[rowStyle, { borderTopWidth: 1, borderTopColor: theme.line }]}>
                <AppIcon name="bell-off" size={20} strokeWidth={2} color={theme.fg} />
                <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>この端末への通知を止める</Text>
                <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
              </PressableRow>
            ) : null}
            {phase !== 'busy' && phase !== 'signin' && phase !== 'plugin' ? (
              <View style={{ borderTopWidth: 1, borderTopColor: theme.line }}>
                <DangerLink row label="通知のペアリングをすべて解除" icon="unplug" onPress={() => setAskUnpair(true)} />
              </View>
            ) : null}
          </View>
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <ConfirmDialog
        visible={askUnpair}
        title="すべてのペアリングを解除しますか？"
        body="このサーバーのすべてのプロファイルで通知のペアリングを解除します。このサーバーにつないでいるすべての端末に通知が届かなくなります。"
        confirmLabel="すべて解除"
        confirmIcon="bell-off"
        onCancel={() => setAskUnpair(false)}
        onConfirm={unpair}
      />
    </View>
  );
}
