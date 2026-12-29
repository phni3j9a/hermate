// Route contracts shared by Phase 1A and the Wave 2 features (1B Chat, 1C Bots, 1D Routines & Inbox).
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import type { WelcomePose } from '../features/agent-world/gate-scenes';
import type { InboxOpen } from '../hermes/push/deep-link';
import type { VaultKind } from '../hermes/vendor/gateway-contract.generated';

export type BotsStackParamList = {
  BotsHome: undefined;
  BotChat: { profile: string; sessionId?: string; draftId?: string; searchQuery?: string };
  Group: { groupId: string; profile?: string };
};

type InboxParams = { profile?: string; open?: InboxOpen } | undefined;

export type HubStackParamList = {
  HubHome: undefined;
  HubTeam: NavigatorScreenParams<BotsStackParamList> | undefined;
  HubToday: undefined;
  HubBoard: undefined;
  HubInbox: InboxParams;
  HubConnect: undefined;
  HubLimits: undefined;
  HubSetup: undefined;
};

export type MainTabParamList = {
  HomeTab: NavigatorScreenParams<BotsStackParamList> | undefined;
  TodayTab: undefined;
  BoardTab: undefined;
  InboxTab: InboxParams;
  ConnectTab: undefined;
  LimitsTab: undefined;
  SetupTab: undefined;
  Hub: NavigatorScreenParams<HubStackParamList> | undefined;
};

/** Chat context carried by a ModelPicker opened from /model inside an Agent chat (main or side).
 *  `draft` means the chat has no session yet; BotDetail / Settings / BotEdit pass no context, so they
 *  never show the chat-scoped Fast/Approve card. */
export type ModelPickerChatContext = { profile: string; sessionId?: string | null; draft?: boolean };

type BoardPageParams = { board: string; profile?: string; assignee?: string };

/** Agents are identified by profile name. */
export type RootStackParamList = {
  Intro: { again?: boolean } | undefined;
  Welcome: { fromIntro: true; poses: WelcomePose[] } | undefined;
  Ready: undefined;
  SignIn: undefined;
  SetupGuide: undefined;
  Offline: { reason: 'down' | 'auth' };
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  // session: the open conversation's model (its switch waits in features/chat/session-model-handoff.ts)
  ModelPicker:
    | { scope: 'app' }
    | { scope: 'bot'; profile: string; chat?: ModelPickerChatContext }
    | { scope: 'session'; currentModel?: string | null; currentProvider?: string | null; profile?: string; chat?: ModelPickerChatContext };
  ModelManage: undefined;
  // 1C Bots. BotEdit without a profile creates a Bot.
  BotDetail: { profile: string };
  BotEdit: { profile?: string } | undefined;
  BotSearch: { query?: string } | undefined;
  Avatar: { profile: string };
  Skills: { profile: string };
  BotSoul: { profile: string };
  BotSkill: { profile: string; name: string; path?: string; expectedPath?: string; error?: string };
  Memory: { profile: string };
  MemoryEntry: { profile: string; id: string; source: 'memory' | 'profile' };
  // 1D Routines & Inbox. Routines without a profile lists every Bot's routines.
  Routines: { profile?: string } | undefined;
  RoutineNew: { profile?: string; jobId?: string; duplicateId?: string } | undefined;
  RoutineDetail: { jobId: string; profile?: string };
  RoutineRuns: { jobId: string; profile?: string; focusAt?: number; previous?: boolean };
  RoutineRun: { jobId: string; runId: string; profile?: string };
  Inbox: InboxParams;
  // Kanban (Phase 1). Kanban without params lists every board; a profile/assignee
  // opens the board filtered to that Agent (`assignee` wins over `profile`).
  Kanban: { profile?: string; assignee?: string } | undefined;
  KanbanTask: { taskId: string; board?: string; profile?: string; assignee?: string };
  NewTask: BoardPageParams & { initialStage: string };
  BoardManagement: BoardPageParams;
  BoardForm: BoardPageParams & { editSlug?: string };
  Stats: BoardPageParams;
  BoardDiagnostics: BoardPageParams;
  Orchestration: BoardPageParams;
  // Settings
  Settings: undefined;
  LockSettings: undefined;
  Server: undefined;
  About: undefined;
  // Navigation and tab bar editing (tab-only)
  HubReorder: undefined;
  TabBarEditor: undefined;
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
  VaultItem: { id?: string; profile?: string; initialKind?: VaultKind; all?: boolean } | undefined;
  Managers: { profile?: string } | undefined;
  Providers: undefined;
  ProviderDetail: { slug: string };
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

export type BotsStackScreenProps<K extends keyof BotsStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<BotsStackParamList, K>, MainTabScreenProps<'HomeTab'>
>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
