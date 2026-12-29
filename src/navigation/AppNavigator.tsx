// The app's navigation, gated on the connection state:
//   signed out / sign-in expired (or a sign-in in flight) → the sign-in screens
//   connecting / connected / reconnecting / offline       → the app (the four tabs and the pages above them)
// Each gate is a group with its own navigationKey, so crossing gates starts that group from its first screen.
import { DarkTheme, DefaultTheme, NavigationContainer, getFocusedRouteNameFromRoute, useNavigationContainerRef, type Theme as NavTheme } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { Text, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FloatingTabBar, TextButton, SPRING_PILL, TAB_ROW, useDockFoot, useKeyboardHeight } from '../components';
import { IntroScreen } from '../features/auth/IntroScreen';
import { OfflineScreen } from '../features/auth/OfflineScreen';
import { appEntry, authEntry, type Entry } from '../features/auth/onboarding';
import { ReadyScreen } from '../features/auth/ReadyScreen';
import { SetupGuideScreen } from '../features/auth/SetupGuideScreen';
import { SignInScreen } from '../features/auth/SignInScreen';
import { WelcomeScreen } from '../features/auth/WelcomeScreen';
import { completeFirstRun, getPrefs, loadPrefs, markOnboardingSeen } from '../storage/prefs-store';
import { useSignInPending } from '../features/auth/sign-in-pending';
import { isAskOpen, subscribeAskOpen } from '../features/bots/ask-store';
import { AvatarScreen } from '../features/bots/AvatarScreen';
import { BotConfigScreen } from '../features/bots/BotConfigScreen';
import { BotLogsScreen } from '../features/bots/BotLogsScreen';
import { BotChatScreen } from '../features/bots/BotChatScreen';
import { BotDetailScreen } from '../features/bots/BotDetailScreen';
import { BotEditScreen } from '../features/bots/BotEditScreen';
import { BotSearchScreen } from '../features/bots/BotSearchScreen';
import { BotSoulScreen } from '../features/bots/BotSoulScreen';
import { BotSkillScreen } from '../features/bots/BotSkillScreen';
import { BotsScreen } from '../features/bots/BotsScreen';
import { SkillsScreen } from '../features/bots/SkillsScreen';
import { ComputerScreen } from '../features/computer/ComputerScreen';
import { ModelPickerScreen } from '../features/chat/ModelPickerScreen';
import { AppDetailScreen } from '../features/connectors/AppDetailScreen';
import { CatalogScreen } from '../features/connectors/CatalogScreen';
import { ConnectorsScreen } from '../features/connectors/ConnectorsScreen';
import { McpAddScreen } from '../features/connectors/McpAddScreen';
import { McpDetailScreen } from '../features/connectors/McpDetailScreen';
import { GroupDetailScreen } from '../features/groups/GroupDetailScreen';
import { GroupNewScreen } from '../features/groups/GroupNewScreen';
import { GroupScreen } from '../features/groups/GroupScreen';
import { HubHomeScreen } from '../features/hub/HubHomeScreen';
import { useLockCovered } from '../features/lock/lock-store';
import { MemoryEntryScreen } from '../features/memory/MemoryEntryScreen';
import { MemoryScreen } from '../features/memory/MemoryScreen';
import { PluginsScreen } from '../features/plugins/PluginsScreen';
import { KanbanScreen } from '../features/kanban/KanbanScreen';
import { NewTaskScreen } from '../features/kanban/NewTaskScreen';
import { BoardManagementScreen } from '../features/kanban/BoardManagementScreen';
import { BoardFormScreen } from '../features/kanban/BoardFormScreen';
import { StatsScreen } from '../features/kanban/StatsScreen';
import { BoardDiagnosticsScreen } from '../features/kanban/BoardDiagnosticsScreen';
import { OrchestrationScreen } from '../features/kanban/OrchestrationScreen';
import { KanbanTaskScreen } from '../features/kanban/KanbanTaskScreen';
import { currentAccount } from '../storage/account-data';
import { pushEnabled } from '../config/release';
import { InboxSlip, SLIP_PEEK } from '../features/notifications/InboxSlip';
import { InboxTrayHost } from '../features/notifications/InboxTray';
import { PushSettingsScreen } from '../features/notifications/PushSettingsScreen';
import { usePushLinks } from '../features/notifications/use-push';
import { RoutineDetailScreen } from '../features/routines/RoutineDetailScreen';
import { RoutineNewScreen } from '../features/routines/RoutineNewScreen';
import { RoutineRunScreen } from '../features/routines/RoutineRunScreen';
import { RoutineRunsScreen } from '../features/routines/RoutineRunsScreen';
import { RoutinesScreen } from '../features/routines/RoutinesScreen';
import { AboutScreen } from '../features/settings/AboutScreen';
import { ApiKeysScreen } from '../features/settings/ApiKeysScreen';
import { ModelManageScreen } from '../features/settings/ModelManageScreen';
import { ProviderDetailScreen } from '../features/settings/ProviderDetailScreen';
import { ProvidersScreen } from '../features/settings/ProvidersScreen';
import { RateLimitsScreen } from '../features/settings/RateLimitsScreen';
import { ServerScreen } from '../features/settings/ServerScreen';
import { ServerSystemScreen } from '../features/settings/ServerSystemScreen';
import { LockSettingsScreen } from '../features/lock/LockSettingsScreen';
import { ManagersScreen } from '../features/vault/ManagersScreen';
import { VaultItemScreen } from '../features/vault/VaultItemScreen';
import { VaultScreen } from '../features/vault/VaultScreen';
import { useAuthState, useHermesClient } from '../hermes/client-context';
import { TEST_PROFILE_ONLY, type ConnectionState } from '../hermes/transport/client';
import { fontStyle, useTheme } from '../theme';
import { SetTabReplacement } from './tab-replacement';
import { tabBarVisible } from './tabs';
import type { BotsStackParamList, MainTabParamList, RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const BotsStack = createNativeStackNavigator<BotsStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();

// Native-stack also paints its enclosing ScreenStack from theme.colors.background.
// Only world routes opt out of the opaque per-screen paper.
const worldScreen = { contentStyle: { backgroundColor: 'transparent' }, animation: 'none' } as const;
const worldTab = { sceneStyle: { backgroundColor: 'transparent' } };

function BotsScreens() {
  const { theme } = useTheme();
  return (
    <BotsStack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
      <BotsStack.Screen name="BotsHome" options={worldScreen} component={BotsScreen} />
      <BotsStack.Screen name="BotChat" options={worldScreen} component={BotChatScreen} getId={({ params }) => params.profile} />
      <BotsStack.Screen name="Group" component={GroupScreen} getId={({ params }) => params.groupId} />
    </BotsStack.Navigator>
  );
}

/** What waits is over the roots' tab bar and leaves with it. */
function KeyboardAwareTabs({ replaced, ...props }: React.ComponentProps<typeof FloatingTabBar> & { replaced: boolean }) {
  // Ask replaces the tab bar with its ink input dock (mock dock data-mode=ask); a conversation hides it too
  // (data-mode=none). Only the four roots keep it.
  const asking = useSyncExternalStore(subscribeAskOpen, isAskOpen);
  const focused = props.state.routes[props.state.index];
  const root = tabBarVisible(focused.name, getFocusedRouteNameFromRoute(focused));
  const hidden = useKeyboardHeight() > 0 || asking || !root || replaced;
  const travel = TAB_ROW + useDockFoot() + SLIP_PEEK + 10;
  const motion = useAnimatedStyle(() => ({
    opacity: withSpring(hidden ? 0 : 1, SPRING_PILL),
    transform: [{ translateY: withSpring(hidden ? travel : 0, SPRING_PILL) }],
  }));
  return (
    <Animated.View pointerEvents={hidden ? 'none' : 'box-none'} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={hidden}
      style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, height: travel }, motion]}>
      <InboxSlip home={focused.name === 'HomeTab'} hidden={hidden} />
      <FloatingTabBar {...props} />
    </Animated.View>
  );
}

function MainTabs() {
  const { theme } = useTheme();
  const [replaced, setReplaced] = useState(false);
  return (
    <SetTabReplacement.Provider value={setReplaced}>
        <Tab.Navigator initialRouteName="HomeTab" backBehavior="none"
          screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: theme.bg } }}
          tabBar={(props) => <KeyboardAwareTabs {...props} replaced={replaced} />}
        >
          {/* Team keeps the inbox monitor running, so it mounts even when a link opens another root. */}
          <Tab.Screen name="HomeTab" component={BotsScreens} options={{ ...worldTab, lazy: false }} />
          <Tab.Screen name="TodayTab" options={worldTab} component={RoutinesScreen} />
          <Tab.Screen name="BoardTab" options={worldTab} component={KanbanScreen} />
          <Tab.Screen name="Hub" component={HubHomeScreen} />
        </Tab.Navigator>
    </SetTabReplacement.Provider>
  );
}

function gateOf(state: ConnectionState, signingIn: boolean): 'auth' | 'app' {
  // signIn() reports 'connecting' at once; stay on SignIn until it settles so a wrong password is shown there
  return signingIn || state === 'signed_out' || state === 'auth_expired' ? 'auth' : 'app';
}

const MODE_BAR_MIN_HEIGHT = 44;

export function AppNavigator() {
  const client = useHermesClient();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const snap = useAuthState();
  const signingIn = useSignInPending();
  const nav = useNavigationContainerRef<RootStackParamList>();
  const [ready, setReady] = useState(false);
  const [modeBarHeight, setModeBarHeight] = useState(MODE_BAR_MIN_HEIGHT);
  const gate = gateOf(snap.state, signingIn);
  const expired = snap.state === 'auth_expired';
  const [prefs, setPrefs] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    void loadPrefs().then(() => setPrefs('ready'), () => setPrefs('failed'));
  }, []);
  // An expired account normally lands on Offline first. After a demo return directly to its prefilled form.
  const [fromDemo, setFromDemo] = useState(false);
  useEffect(() => { if (!expired) setFromDemo(snap.demo); }, [expired, snap.demo]);

  // Auth stack start: first run Intro, revisit Welcome, while an expired session keeps its direct sign-in.
  // Keep the auth stack stable while sign-in is in flight; decide again after leaving the gate.
  const waiting = prefs === 'loading' || (snap.state === 'signed_out' && snap.booting);
  // A switch between expired accounts stays in the auth gate. Discard the old form (including secrets)
  // when its owner changes, but keep it mounted through an ordinary sign-in attempt.
  const authEpoch = useRef(currentAccount().epoch);
  if (!signingIn) authEpoch.current = currentAccount().epoch;
  const [entry, setEntry] = useState<Entry | null>(null);
  if (gate === 'auth' && !waiting && (!entry || entry === 'ready' || entry === 'main' || entry === 'pending')) {
    const initial = { state: snap.state, origin: snap.origin, onboardingSeen: getPrefs().onboardingSeen, prefsLoaded: prefs === 'ready',
      addingServer: entry !== null && !fromDemo };
    setEntry(authEntry(initial));
  }
  if (gate === 'app') {
    const next = appEntry(entry, snap);
    if (next !== entry) setEntry(next);
  }
  useEffect(() => {
    if (prefs !== 'ready' || gate !== 'app' || snap.demo || snap.devAttach || entry === 'pending') return;
    void (entry === 'ready' ? completeFirstRun() : markOnboardingSeen()).catch(() => {});
  }, [gate, entry, snap.demo, snap.devAttach, prefs]);

  const navTheme = useMemo<NavTheme>(() => {
    const base = theme.dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: theme.dark,
      colors: { primary: theme.fg, background: 'transparent', card: theme.bg, text: theme.fg, border: theme.line, notification: theme.yellow },
    };
  }, [theme]);

  // The connection gave up (offline) while in the app: show Offline once per outage; 'connected' ends the outage.
  const outage = useRef(false);
  useEffect(() => {
    if ((entry !== 'main' && entry !== 'pending') || snap.state === 'connected') {
      outage.current = false;
      return;
    }
    if (snap.state !== 'offline' || outage.current || !ready) return;
    outage.current = true;
    if (nav.getCurrentRoute()?.name !== 'Offline') nav.navigate('Offline', { reason: 'down' });
  }, [entry, snap.state, ready, nav]);

  // Listen even on a locked cold start, but don't mount the stack or drain pending taps yet.
  const hidden = useLockCovered();
  usePushLinks(nav, ready && entry === 'main' && !hidden && !snap.demo);
  if (hidden && !ready) return null;

  // Still looking for a stored session: a plain page in the theme, not a flash of the sign-in screen.
  if (waiting) return <View style={{ flex: 1, backgroundColor: theme.bg }} />;

  const stack = (
    <NavigationContainer ref={nav} theme={navTheme} onReady={() => setReady(true)}>
      <InboxTrayHost nav={nav} enabled={gate === 'app' && entry !== 'ready'}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.bg },
          statusBarStyle: theme.dark ? 'light' : 'dark',
        }}
      >
        {gate === 'auth' ? (
          <Stack.Group navigationKey={`auth-${authEpoch.current}`}>
            {expired && !fromDemo ? <Stack.Screen name="Offline" options={worldScreen} component={OfflineScreen} initialParams={{ reason: 'auth' }} /> : null}
            {entry === 'intro' && <Stack.Screen name="Intro" options={worldScreen} component={IntroScreen} />}
            {(entry === 'intro' || entry === 'welcome') && <Stack.Screen name="Welcome" options={worldScreen} component={WelcomeScreen} />}
            <Stack.Screen name="SignIn" options={worldScreen} component={SignInScreen} />
            <Stack.Screen name="SetupGuide" options={worldScreen} component={SetupGuideScreen} />
            {expired ? <Stack.Screen name="Server" component={ServerScreen} /> : null}
          </Stack.Group>
        ) : entry === 'ready' ? (
          <Stack.Screen name="Ready" options={worldScreen}>
            {() => <ReadyScreen onStart={() => setEntry('main')} />}
          </Stack.Screen>
        ) : (
          <Stack.Group navigationKey={`app-${currentAccount().epoch}`}>
            <Stack.Screen name="Main" options={worldScreen} component={MainTabs} />
            <Stack.Screen name="Intro" options={worldScreen} component={IntroScreen} />
            <Stack.Screen name="LockSettings" component={LockSettingsScreen} />
            <Stack.Screen name="Server" component={ServerScreen} />
            <Stack.Screen name="ServerSystem" component={ServerSystemScreen} />
            <Stack.Screen name="About" component={AboutScreen} />
            {pushEnabled && !snap.demo && <Stack.Screen name="Push" component={PushSettingsScreen} />}
            <Stack.Screen name="Offline" options={worldScreen} component={OfflineScreen} initialParams={{ reason: 'down' }} />
            {/* Wave 2: each PR swaps its own line for the real screen */}
            <Stack.Screen name="ModelPicker" component={ModelPickerScreen} />
            <Stack.Screen name="ModelManage" component={ModelManageScreen} />
            <Stack.Screen name="BotDetail" options={worldScreen} component={BotDetailScreen} />
            <Stack.Screen name="BotConfig" component={BotConfigScreen} />
            <Stack.Screen name="BotLogs" component={BotLogsScreen} />
            <Stack.Screen name="BotEdit" options={({ route }) => route.params?.profile ? worldScreen : {}} component={BotEditScreen} />
            <Stack.Screen name="BotSearch" component={BotSearchScreen} />
            <Stack.Screen name="Avatar" options={worldScreen} component={AvatarScreen} />
            <Stack.Screen name="Skills" component={SkillsScreen} />
            <Stack.Screen name="BotSoul" component={BotSoulScreen} />
            <Stack.Screen name="BotSkill" component={BotSkillScreen} />
            <Stack.Screen name="Memory" component={MemoryScreen} />
            <Stack.Screen name="MemoryEntry" component={MemoryEntryScreen} />
            <Stack.Screen name="Routines" options={worldScreen} component={RoutinesScreen} />
            <Stack.Screen name="RoutineNew" component={RoutineNewScreen} />
            <Stack.Screen name="RoutineDetail" component={RoutineDetailScreen} />
            <Stack.Screen name="RoutineRuns" component={RoutineRunsScreen} />
            <Stack.Screen name="RoutineRun" component={RoutineRunScreen} />
            <Stack.Screen name="Kanban" options={worldScreen} component={KanbanScreen} />
            <Stack.Screen name="KanbanTask" component={KanbanTaskScreen} />
            <Stack.Screen name="NewTask" component={NewTaskScreen} />
            <Stack.Screen name="BoardManagement" component={BoardManagementScreen} />
            <Stack.Screen name="BoardForm" component={BoardFormScreen} />
            <Stack.Screen name="Stats" component={StatsScreen} />
            <Stack.Screen name="BoardDiagnostics" component={BoardDiagnosticsScreen} />
            <Stack.Screen name="Orchestration" component={OrchestrationScreen} />
            {/* Wave 3 (Phase 2): each PR swaps its own lines for the real screens */}
            <Stack.Screen name="Connectors" component={ConnectorsScreen} />
            <Stack.Screen name="Plugins" component={PluginsScreen} />
            <Stack.Screen name="Catalog" component={CatalogScreen} />
            <Stack.Screen name="AppDetail" component={AppDetailScreen} />
            <Stack.Screen name="McpAdd" component={McpAddScreen} />
            <Stack.Screen name="McpDetail" component={McpDetailScreen} />
            <Stack.Screen name="Vault" component={VaultScreen} />
            <Stack.Screen name="VaultItem" component={VaultItemScreen} />
            <Stack.Screen name="Managers" component={ManagersScreen} />
            <Stack.Screen name="Providers" component={ProvidersScreen} />
            <Stack.Screen name="ProviderDetail" component={ProviderDetailScreen} />
            <Stack.Screen name="RateLimits" component={RateLimitsScreen} options={{ title: '使用状況とレート制限' }} />
            <Stack.Screen name="ApiKeys" component={ApiKeysScreen} />
            <Stack.Screen name="GroupNew" component={GroupNewScreen} />
            <Stack.Screen name="GroupDetail" component={GroupDetailScreen} />
            <Stack.Screen name="Computer" component={ComputerScreen} />
          </Stack.Group>
        )}
      </Stack.Navigator>
      </InboxTrayHost>
    </NavigationContainer>
  );
  const showMode = snap.demo || (gate === 'app' && TEST_PROFILE_ONLY);
  // Reserve the actual banner height, including wrapped text at larger font sizes, below the system status bar.
  return <>
    <SafeAreaInsetsContext.Provider value={showMode ? { ...insets, top: insets.top + modeBarHeight } : insets}>{stack}</SafeAreaInsetsContext.Provider>
    {showMode && <View style={{ position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: theme.fill, paddingTop: insets.top }}>
      <View onLayout={e => setModeBarHeight(e.nativeEvent.layout.height)}
        style={{ minHeight: MODE_BAR_MIN_HEIGHT, paddingLeft: insets.left + 16, paddingRight: insets.right, flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ flex: 1, color: theme.fg, fontSize: 13, ...fontStyle('700') }}>
          {snap.demo ? 'デモモード・すべて架空のデータです' : 'テストモード・書き込みを制限しています'}
        </Text>
        {snap.demo && <TextButton label="終了" accessibilityLabel="デモを終了" onPress={() => client.stopDemo()}
          style={{ height: 'auto', minHeight: MODE_BAR_MIN_HEIGHT, paddingVertical: 6 }} />}
      </View>
    </View>}
  </>;
}
