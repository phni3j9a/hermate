// One stand-in for every Wave 2 route (1B Chat, 1C Bots, 1D Routines & Inbox): each PR replaces its own line in
// AppNavigator with the real screen.
import { useNavigation, useRoute } from '@react-navigation/native';
import React from 'react';
import { View } from 'react-native';
import { EmptyState, HeaderBack, ScreenHeader, useHeaderPad } from '../components';
import { useTheme } from '../theme';
import type { RootStackParamList } from './types';

const NAMES: Partial<Record<keyof RootStackParamList, string>> = {
  ChatThread: 'チャット',
  ChatSearch: 'チャットの検索',
  Archive: 'アーカイブ済みのチャット',
  ModelPicker: 'モデルの選択',
  BotChat: 'Bot とのチャット',
  BotDetail: 'Bot の詳細',
  BotEdit: 'Bot の作成と編集',
  BotSearch: 'Bot の検索',
  Avatar: 'Bot の顔',
  Skills: 'スキル',
  Routines: 'ルーティン',
  RoutineNew: 'ルーティンの作成',
  RoutineRuns: 'ルーティンの実行履歴',
  Inbox: '受信トレイ',
  // Phase 2 routes (Wave 3)
  Catalog: 'アプリを探す',
  AppDetail: 'アプリの詳細',
  McpAdd: 'MCP サーバーを追加',
  McpDetail: 'MCP サーバーの詳細',
  Vault: 'パスワードと鍵',
  VaultItem: '認証情報の編集',
  Managers: '外部パスワードマネージャー',
  Providers: 'AI プロバイダー',
  ApiKeys: 'API キー',
  Group: 'グループチャット',
  GroupNew: 'グループを作成',
  GroupDetail: 'グループの詳細',
  Computer: 'コンピューター',
};

export function PlaceholderScreen() {
  const { theme } = useTheme();
  const navigation = useNavigation();
  const route = useRoute();
  const top = useHeaderPad();
  const name = NAMES[route.name as keyof RootStackParamList] ?? route.name;
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1, paddingTop: top, paddingBottom: 92 }}>
        <EmptyState icon="hourglass" title="準備中" body={`${name}は、\n次の更新で使えるようになります。`} />
      </View>
      <ScreenHeader title={name} left={<HeaderBack onPress={() => navigation.goBack()} />} />
    </View>
  );
}
