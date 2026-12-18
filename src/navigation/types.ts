// Route contracts shared by Phase 1A and the Wave 2 features (1B Chat, 1C Bots, 1D Routines & Inbox).
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { InboxOpen } from '../hermes/push/deep-link';
import type { VaultKind } from '../hermes/vendor/gateway-contract.generated';

export type BotsStackParamList = {
  BotsHome: undefined;
  BotChat: { profile: string; sessionId?: string; draftId?: string; searchQuery?: string; openSidebar?: boolean };
  Group: { groupId: string; profile?: string };
};

export type HubStackParamList = {
  HubHome: undefined;
  HubAgents: NavigatorScreenParams<BotsStackParamList> | undefined;
  HubConnectors: undefined;
  HubKanban: undefined;
  HubUsage: undefined;
  HubSettings: undefined;
};

export type MainTabParamList = {
  Agents: NavigatorScreenParams<BotsStackParamList> | undefined;
  Connectors: undefined;
  KanbanTab: undefined;
  UsageTab: undefined;
  SettingsTab: undefined;
  Hub: NavigatorScreenParams<HubStackParamList> | undefined;
};

/** Agents are identified by profile name. */
export type RootStackParamList = {
  Welcome: undefined;
  SignIn: undefined;
  SetupGuide: undefined;
  Offline: { reason: 'down' | 'auth' };
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  // session: the open conversation's model (its switch waits in features/chat/session-model-handoff.ts)
  ModelPicker:
    | { scope: 'app' }
    | { scope: 'bot'; profile: string }
    | { scope: 'session'; currentModel?: string | null; currentProvider?: string | null; profile?: string };
  ModelManage: undefined;
  // 1C Bots. BotEdit without a profile creates a Bot.
  BotDetail: { profile: string };
  BotEdit: { profile?: string } | undefined;
  BotSearch: undefined;
  Avatar: { profile: string };
  Skills: { profile: string };
  MemoryLearning: { profile: string };
  // #184: cross-Agent artifact hub and per-profile plugin management.
  AgentArtifacts: { profile: string };
  Plugins: { profile: string };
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
  Usage: { profile?: string; provider?: string } | undefined;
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

export type BotsStackScreenProps<K extends keyof BotsStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<BotsStackParamList, K>, MainTabScreenProps<'Agents'>
>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
