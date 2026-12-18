import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PrimaryButton, TextButton } from '../../components';
import { useHermesClient } from '../../hermes/client-context';
import { DemoBackend } from '../../hermes/demo/backend';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { AuthHeader } from './AuthHeader';

const button = { height: 'auto', minHeight: 52, paddingVertical: 12, paddingHorizontal: 16 } as const;

export function WelcomeScreen({ navigation }: RootScreenProps<'Welcome'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const client = useHermesClient();
  return (
    <ScrollView style={{ backgroundColor: theme.bg }} contentContainerStyle={{ flexGrow: 1,
      paddingHorizontal: 24, paddingTop: insets.top, paddingBottom: insets.bottom + 24 }}>
      <AuthHeader />
      <Text style={{ marginTop: 16, ...fontStyle('600'), fontSize: 20, lineHeight: 30, color: theme.fg }}>
        自分の PC で動く Hermes Agent を、スマホから操作できます。
      </Text>
      <Text style={{ marginTop: 12, ...fontStyle(), fontSize: 16, lineHeight: 25, color: theme.fg2 }}>
        外出先でもチャットを続けたり、Agent に作業を頼んだり、ルーティンを管理したりできます。
      </Text>
      <Text style={{ marginTop: 12, ...fontStyle(), fontSize: 16, lineHeight: 25, color: theme.fg2 }}>
        接続先はあなたの Hermes Gateway です。Hermate 開発者のサーバーを経由せず、直接接続します。
      </Text>
      <View style={{ marginTop: 'auto', paddingTop: 40, gap: 12 }}>
        <PrimaryButton style={button} label="PC で Hermes をセットアップする" onPress={() => navigation.navigate('SetupGuide')} />
        <PrimaryButton style={button} tone="quiet" label="まずはデモで試す（オフライン）" onPress={() => client.startDemo(new DemoBackend())} />
        <TextButton style={button} label="すでにサーバーがある・サインイン" onPress={() => {
          void updatePrefs({ onboardingSeen: true }).catch(() => {});
          navigation.navigate('SignIn');
        }} />
      </View>
    </ScrollView>
  );
}
