import React, { useState } from 'react';
import { ScrollView, Share, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CopyButton, HeaderBack, PrimaryButton, ScreenHeader, SegmentedControl, TextButton, useHeaderPad } from '../../components';
import type { RootScreenProps } from '../../navigation/types';
import { updatePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { setupPrompt, type SetupMode } from './onboarding';

export function SetupGuideScreen({ navigation }: RootScreenProps<'SetupGuide'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const [mode, setMode] = useState<SetupMode>('fresh');
  const message = setupPrompt(mode);
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: top, paddingHorizontal: 16, paddingBottom: insets.bottom + 24, gap: 16 }}>
        <Text style={{ ...fontStyle(), fontSize: 16, lineHeight: 24, color: theme.fg }}>
          PC の状態を選び、下のプロンプトをその PC の AI エージェント（Claude Code / Codex / Cursor / Gemini CLI など）に貼り付けてください。準備が終わったら、案内された URL を入力します。
        </Text>
        <SegmentedControl<SetupMode> label="PC の状態" value={mode} onChange={setMode} stretch compact
          options={[{ value: 'fresh', label: 'はじめて導入する' }, { value: 'existing', label: 'すでに Hermes がある' }]} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center' }}>
          <CopyButton key={mode} value={message} label="プロンプトをコピー" copiedLabel="コピーしました" />
          <TextButton label="PC に送る（共有）" onPress={() => void Share.share({ message }).catch(() => {})} />
        </View>
        <PrimaryButton label="URL を入力してサインイン" style={{ height: 'auto', minHeight: 52, padding: 12 }} onPress={() => {
          void updatePrefs({ onboardingSeen: true }).catch(() => {});
          navigation.navigate('SignIn', undefined, { pop: true });
        }} />
        <Text selectable style={{ padding: 16, borderRadius: 16, backgroundColor: theme.fill,
          ...fontStyle(), fontSize: 15, lineHeight: 23, color: theme.fg }}>{message}</Text>
      </ScrollView>
      <ScreenHeader title="セットアップガイド" left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
  );
}
