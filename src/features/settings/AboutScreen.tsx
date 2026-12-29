// D-About: versions, open-source licences and a diagnostics line to paste into a report.
// Following design/mock PAGES.about: the paper card with the app name and version, the unofficial-app note,
// 接続中のサーバー / 対応するサーバー kv, the wide 診断情報をコピー action and a folding licence list (all real
// entries from the existing LICENSES list with their licence notes). No decorative faces.
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import React, { useEffect, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, HeaderBack, PressableRow, ScreenHeader, useHeaderPad } from '../../components';
import { PRIVACY_POLICY_URL } from '../../config/release';
import { useAuthState } from '../../hermes/client-context';
import { isNanoHermes } from '../../hermes/transport/client';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { serverName } from '../connection';
import { MainButton, Note, PageHead, PageSlab } from '../connectors/parts';
import { KVList } from './rows';
import { APP_VERSION, MIN_SERVER_VERSION } from './app-info';
import { diagnosticsText, serverUpdateNotice, versionLabel } from './settings-logic';

const build = Platform.OS === 'android' ? Constants.expoConfig?.android?.versionCode : undefined;
const version = versionLabel(APP_VERSION, build);

const LICENSES: [string, string][] = [
  ['Hermes Agent（共有クライアント）', 'MIT'],
  ['React Native', 'MIT'],
  ['React', 'MIT'],
  ['Expo', 'MIT'],
  ['React Navigation', 'MIT'],
  ['react-native-svg', 'MIT'],
  ['react-native-screens', 'MIT'],
  ['react-native-safe-area-context', 'MIT'],
  ['Async Storage', 'MIT'],
  ['LINE Seed JP', 'OFL-1.1'],
  ['Geist Mono', 'OFL-1.1'],
  ['Simple Icons', 'CC0-1.0'],
  ['Tabler Icons', 'MIT'],
  ['react-native-reanimated', 'MIT'],
  ['react-native-gesture-handler', 'MIT'],
  ['Lucide', 'ISC'],
  ['React Native Skia', 'MIT'],
  ['Skia', 'BSD-3-Clause'],
  ['One Half', 'MIT'],
  ['blobatar', 'MIT'],
];

export function AboutScreen({ navigation }: RootScreenProps<'About'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(60);
  const snap = useAuthState();
  const [licOpen, setLicOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const nano = isNanoHermes(snap);
  const versionNotice = serverUpdateNotice(snap.server?.version, snap.server?.backend ?? snap.kind);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    const text = diagnosticsText({
      appVersion: APP_VERSION,
      serverVersion: serverName(snap),
      os: Platform.OS,
      osVersion: Platform.Version,
      model: Platform.OS === 'android' ? Platform.constants.Model : null,
    });
    void Clipboard.setStringAsync(text).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    }, () => {});
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, paddingTop: top }}>
        <PageHead title="このアプリについて" />
        <PageSlab style={{ paddingBottom: 28 + insets.bottom }}>
          <View style={{ backgroundColor: theme.fill, borderRadius: 24, paddingHorizontal: 18, paddingVertical: 16 }}>
            <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 20, lineHeight: 28, color: theme.fg }}>Hermate</Text>
            <Text style={{ marginTop: 2, ...fontStyle('400'), fontSize: 15, lineHeight: 22, color: theme.fg2 }}>{`バージョン ${version}`}</Text>
          </View>

          <Note icon="info" style={{ marginTop: 10 }}>
            {nano ? '自分の nanoHermes に接続して使う、\n非公式のアプリです。' : '自分の Hermes Agent に接続して使う、\n非公式のアプリです。'}
          </Note>

          <KVList rows={[
            { label: '接続中のサーバー', value: serverName(snap) ?? '—' },
            { label: '対応するサーバー', value: nano ? 'nanoHermes' : `${MIN_SERVER_VERSION} 以上` },
          ]} />
          {versionNotice ? <Note icon="info" style={{ marginTop: 8 }}>{versionNotice}</Note> : null}

          <MainButton label="診断情報をコピー" icon="copy" tone="secondary" height={52}
            accessibilityLabel={copied ? '診断情報をコピー、コピーしました' : '診断情報をコピー'}
            onPress={copy} style={{ marginTop: 14 }} />
          {copied ? (
            <View accessibilityLiveRegion="polite"
              style={{ marginTop: 8, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <AppIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />
              <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>コピーしました</Text>
            </View>
          ) : null}
          <Note style={{ marginTop: 8 }}>
            {'バージョン、端末の機種と OS が入ります。\n会話の内容やパスワードは入りません。'}
          </Note>

          <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: theme.line }}>
            <PressableRow accessibilityRole="link" accessibilityLabel={snap.demo ? 'プライバシーポリシー、オフライン' : 'プライバシーポリシー'}
              disabled={snap.demo} onPress={() => void Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})}
              style={{ minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>プライバシーポリシー</Text>
              {snap.demo ? <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>オフライン</Text>
                : <AppIcon name="external-link" size={18} strokeWidth={2.2} color={theme.fg2} />}
            </PressableRow>
          </View>
          <View style={{ borderTopWidth: 1, borderTopColor: theme.line }}>
            <PressableRow accessibilityRole="button" accessibilityState={{ expanded: licOpen }}
              accessibilityLabel={`オープンソースライセンス、${LICENSES.length}件`}
              onPress={() => setLicOpen((open) => !open)}
              style={{ minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>オープンソースライセンス</Text>
              <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{`${LICENSES.length}件`}</Text>
              <AppIcon name={licOpen ? 'chevron-down' : 'chevron-right'} size={18} strokeWidth={2.6} color={theme.fg2} />
            </PressableRow>
            {licOpen ? (
              <View style={{ paddingBottom: 4 }}>
                {LICENSES.map(([name, lic], i) => (
                  <View key={name} accessible accessibilityLabel={`${name}、${lic}`}
                    style={{
                      minHeight: 58, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                      gap: 12, borderTopWidth: i ? 1 : 0, borderTopColor: theme.line,
                    }}>
                    <Text style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{name}</Text>
                    <Text style={{ flexShrink: 0, ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{lic}</Text>
                  </View>
                ))}
                <Note style={{ marginTop: 8 }}>各ライセンスの全文は、それぞれの配布元で公開されています。</Note>
              </View>
            ) : null}
          </View>
        </PageSlab>
      </ScrollView>

      <ScreenHeader left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
  );
}
