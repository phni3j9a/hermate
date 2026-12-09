// Route contracts shared by Phase 1A and the Wave 2 features (1B Chat, 1C Bots, 1D Routines & Inbox).
// Out of scope by agreement (docs/open-questions.md): the Bot library (D-Library) and voice chat (D-ChatVoice).
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';

export type MainTabParamList = {
  Chat: undefined;
  Bots: undefined;
  Connectors: undefined;
};

/** Bots are identified by profile name (docs/architecture.md §4). */
export type RootStackParamList = {
  SignIn: undefined;
  Offline: { reason: 'down' | 'auth' };
  Main: NavigatorScreenParams<MainTabParamList> | undefined;
  // 1B Chat. storedSessionId is the persistent id (history, deep links); omitted = a new chat, sent initialPrompt first.
  ChatThread: { storedSessionId?: string; initialPrompt?: string } | undefined;
  ChatSearch: undefined;
  Archive: undefined;
  ModelPicker: { scope: 'app' } | { scope: 'bot'; profile: string };
  // 1C Bots. BotEdit without a profile creates a Bot.
  BotChat: { profile: string };
  BotDetail: { profile: string };
  BotEdit: { profile?: string } | undefined;
  BotSearch: undefined;
  Avatar: { profile: string };
  Skills: { profile: string };
  // 1D Routines & Inbox. Routines without a profile lists every Bot's routines.
  Routines: { profile?: string } | undefined;
  RoutineNew: { profile?: string; jobId?: string } | undefined;
  RoutineRuns: { jobId: string };
  Inbox: { profile?: string } | undefined;
  // Settings
  Settings: undefined;
  Server: undefined;
  About: undefined;
  // 2A Push (D-Push)
  Push: undefined;
};

export type RootScreenProps<K extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, K>;
export type MainTabScreenProps<K extends keyof MainTabParamList> = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, K>,
  NativeStackScreenProps<RootStackParamList>
>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
