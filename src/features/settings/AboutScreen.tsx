// D-About: versions, open-source licences and a diagnostics line to paste into a report.
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, Card, HeaderBack, KeyValue, ListRow, ScreenHeader, Separator, useHeaderPad,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, useTheme } from '../../theme';
import { serverName } from '../connection';
import { APP_VERSION, MIN_SERVER_VERSION } from './app-info';

const build = Platform.OS === 'android' ? Constants.expoConfig?.android?.versionCode : undefined;
const version = build == null ? APP_VERSION : `${APP_VERSION} (${build})`;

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
  ['One Half', 'MIT'],
  ['blobatar', 'MIT'],
];

/** Only versions and the device model: no address, user name, cookie, conversation or password. */
function diagnostics(server: string | null): string {
  const model = Platform.OS === 'android' ? Platform.constants.Model : '';
  return [
    `Hermate ${APP_VERSION}`,
    `サーバー: ${server ?? '不明'}`,
    `OS: ${Platform.OS} ${Platform.Version}`,
    model ? `機種: ${model}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export function AboutScreen({ navigation }: RootScreenProps<'About'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(70);
  const snap = useAuthState();
  const [licOpen, setLicOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    void Clipboard.setStringAsync(diagnostics(serverName(snap))).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    });
  };
  const note = { fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const value = { fontSize: 15, lineHeight: 22, color: theme.fg };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: 24 + insets.bottom }}>
        <View style={{ alignItems: 'center' }}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ width: 72, height: 72, borderRadius: 22, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="face-fill" size={44} color={theme.invfg} />
          </View>
          <Text accessibilityRole="header" style={{ marginTop: 12, ...fontStyle('700'), fontSize: 24, lineHeight: 32, color: theme.fg }}>Hermate</Text>
          <Text style={{ fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{`バージョン ${version}`}</Text>
        </View>

        <Card style={{ marginTop: 20, paddingHorizontal: 16, paddingVertical: 4 }}>
          <KeyValue label="つないでいるサーバー" first><Text style={value}>{serverName(snap) ?? '—'}</Text></KeyValue>
          <KeyValue label="対応するサーバー"><Text style={value}>{`${MIN_SERVER_VERSION} 以上`}</Text></KeyValue>
        </Card>

        <Card style={{ marginTop: 16 }}>
          <ListRow icon="scale" label="オープンソースライセンス" onPress={() => setLicOpen(true)} />
          <Separator left={48} />
          <ListRow
            icon="clipboard-list"
            label="診断情報をコピー"
            onPress={copy}
            chevron={false}
            accessory={
              copied ? (
                <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <AppIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />
                  <Text style={{ fontSize: 14, lineHeight: 20, color: theme.fg2 }}>コピーしました</Text>
                </View>
              ) : null
            }
            accessibilityLabel={copied ? '診断情報をコピー、コピーしました' : '診断情報をコピー'}
          />
        </Card>
        <Text style={[note, { marginTop: 8, paddingHorizontal: 4 }]}>
          {'診断情報にはアプリとサーバーのバージョン、\n端末の機種と OS が入ります。\n会話の内容やパスワードは入りません。'}
        </Text>

        <Text style={[note, { marginTop: 20, paddingHorizontal: 4, textAlign: 'center' }]}>
          {'Hermate は、自分の Hermes Agent につないで使う\n非公式のアプリです。'}
        </Text>
      </ScrollView>

      <ScreenHeader title="このアプリについて" left={<HeaderBack label="設定に戻る" onPress={() => navigation.goBack()} />} />

      <BottomSheet visible={licOpen} onClose={() => setLicOpen(false)} title="オープンソースライセンス">
        <ScrollView style={{ marginTop: 4, maxHeight: 440 }} contentContainerStyle={{ paddingHorizontal: 4 }}>
          {LICENSES.map(([name, lic], i) => (
            <View key={name} accessible style={{ height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
              gap: 12, borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, lineHeight: 22, color: theme.fg }}>{name}</Text>
              <Text style={{ fontSize: 13, color: theme.fg2, fontFamily: 'monospace' }}>{lic}</Text>
            </View>
          ))}
        </ScrollView>
        <Text style={[note, { marginTop: 8, paddingHorizontal: 4 }]}>各ライセンスの全文は、それぞれの配布元で公開されています。</Text>
      </BottomSheet>
    </View>
  );
}
