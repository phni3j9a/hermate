// Route contracts shared by Phase 1A and the Wave 2 features (1B Chat, 1C Bots, 1D Routines & Inbox).
// Out of scope by agreement (docs/open-questions.md): the Bot library (D-Library) and voice chat (D-ChatVoice).
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { InboxOpen } from '../hermes/push/deep-link';
import type { VaultKind } from '../hermes/vendor/gateway-contract.generated';

export type ChatStackParamList = {
  ChatHome: { openHistory?: boolean } | undefined;
  // cwd / projectName: the project Home picked for the new chat (its folder starts the session)
  ChatThread: { storedSessionId?: string; searchQuery?: string; initialPrompt?: string; edited?: boolean; cwd?: string; projectName?: string } | undefined;
};

export type BotsStackParamList = {
  BotsHome: undefined;
  BotChat: { profile: string };
  Group: { groupId: string; profile?: string };
};

export type HubStackParamList = {
  HubHome: undefined;
  HubChat: NavigatorScreenParams<ChatStackParamList> | undefined;
  HubBots: NavigatorScreenParams<BotsStackParamList> | undefined;
  HubConnectors: undefined;
  HubRateLimits: undefined;
  HubSettings: undefined;
};

export type MainTabParamList = {
  Chat: NavigatorScreenParams<ChatStackParamList> | undefined;
  Bots: NavigatorScreenParams<BotsStackParamList> | undefined;
  Connectors: undefined;
  RateLimitsTab: undefined;
  SettingsTab: undefined;
  Hub: NavigatorScreenParams<HubStackParamList> | undefined;
};

/** Bots are identified by profile name (docs/architecture.md §4). */
export type RootStackParamList = {
  Welcome: undefined;
  SignIn: undefined;
  SetupGuide: undefined;
  Offline: { reason: 'down' | 'auth' };
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  ChatSearch: undefined;
  Archive: undefined;
  // session: the open conversation's model (its switch waits in features/chat/session-model-handoff.ts)
  ModelPicker:
    | { scope: 'app' }
    | { scope: 'bot'; profile: string }
    | { scope: 'session'; currentModel?: string | null; currentProvider?: string | null };
  ModelManage: undefined;
  // 1C Bots. BotEdit without a profile creates a Bot.
  BotDetail: { profile: string };
  BotEdit: { profile?: string } | undefined;
  BotSearch: undefined;
  Avatar: { profile: string };
  Skills: { profile: string };
  // 1D Routines & Inbox. Routines without a profile lists every Bot's routines.
  Routines: { profile?: string } | undefined;
  RoutineNew: { profile?: string; jobId?: string } | undefined;
  RoutineRuns: { jobId: string; profile?: string };
  Inbox: { profile?: string; open?: InboxOpen } | undefined;
  // Settings
  Settings: undefined;
  Server: undefined;
  About: undefined;
  // 2A Push (D-Push)
  Push: undefined;
  // 2C-1 Connectors & MCP
  // category: open on one catalog category (the Connectors tab's section headers)
  Catalog: { profile?: string; category?: string } | undefined;
  AppDetail: { slug: string; profile?: string };
  McpAdd: { profile?: string } | undefined;
  McpDetail: { name: string; profile?: string };
  // 2C-2 Vault & Providers / API Keys
  Vault: { profile?: string } | undefined;
  VaultItem: { id?: string; profile?: string; initialKind?: VaultKind } | undefined;
  Managers: { profile?: string } | undefined;
  Providers: undefined;
  RateLimits: { profile?: string; provider?: string } | undefined;
  ApiKeys: undefined;
  // 2D Groups & Computer Use
  GroupNew: undefined;
  GroupDetail: { groupId: string; profile?: string };
  Computer: { profile: string };
};

export type RootScreenProps<K extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, K>;
export type MainTabScreenProps<K extends keyof MainTabParamList> = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, K>,
  NativeStackScreenProps<RootStackParamList>
>;

export type HubStackScreenProps<K extends keyof HubStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<HubStackParamList, K>, MainTabScreenProps<'Hub'>
>;

export type ChatStackScreenProps<K extends keyof ChatStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<ChatStackParamList, K>, MainTabScreenProps<'Chat'>
>;

export type BotsStackScreenProps<K extends keyof BotsStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<BotsStackParamList, K>, MainTabScreenProps<'Bots'>
>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
