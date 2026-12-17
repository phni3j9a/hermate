// The app's navigation, gated on the connection state:
//   signed out / sign-in expired (or a sign-in in flight) → the sign-in screens
//   connecting / connected / reconnecting / offline       → the app (tabs, settings, the Wave 2 routes)
// Each gate is a group with its own navigationKey, so crossing gates starts that group from its first screen.
import { CommonActions, DarkTheme, DefaultTheme, NavigationContainer, StackActions, useFocusEffect, useNavigationContainerRef, type Theme as NavTheme } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FloatingTabBar, TextButton, SPRING_PILL, TAB_ROW, useDockFoot, useKeyboardHeight } from '../components';
import { OfflineScreen } from '../features/auth/OfflineScreen';
import { shouldShowOnboarding } from '../features/auth/onboarding';
import { SetupGuideScreen } from '../features/auth/SetupGuideScreen';
import { SignInScreen } from '../features/auth/SignInScreen';
import { WelcomeScreen } from '../features/auth/WelcomeScreen';
import { getPrefs, loadPrefs, updatePrefs, usePrefs } from '../storage/prefs-store';
import { useSignInPending } from '../features/auth/sign-in-pending';
import { AvatarScreen } from '../features/bots/AvatarScreen';
import { BotChatScreen } from '../features/bots/BotChatScreen';
import { BotDetailScreen } from '../features/bots/BotDetailScreen';
import { BotEditScreen } from '../features/bots/BotEditScreen';
import { BotSearchScreen } from '../features/bots/BotSearchScreen';
import { BotsScreen, RoomAttention } from '../features/bots/BotsScreen';
import { SkillsScreen } from '../features/bots/SkillsScreen';
import { ArchiveScreen } from '../features/chat/ArchiveScreen';
import { ComputerScreen } from '../features/computer/ComputerScreen';
import { ChatSearchScreen } from '../features/chat/ChatSearchScreen';
import { ChatThreadScreen } from '../features/chat/ChatThreadScreen';
import { HomeScreen } from '../features/chat/HomeScreen';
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
import { covered } from '../features/lock/lock-logic';
import { useLock } from '../features/lock/lock-store';
import { InboxScreen } from '../features/notifications/InboxScreen';
import { currentAccount } from '../storage/account-data';
import { pushEnabled } from '../config/release';
import { PushSettingsScreen } from '../features/notifications/PushSettingsScreen';
import { usePushLinks } from '../features/notifications/use-push';
import { RoutineNewScreen } from '../features/routines/RoutineNewScreen';
import { RoutineRunsScreen } from '../features/routines/RoutineRunsScreen';
import { RoutinesScreen } from '../features/routines/RoutinesScreen';
import { AboutScreen } from '../features/settings/AboutScreen';
import { ApiKeysScreen } from '../features/settings/ApiKeysScreen';
import { ModelManageScreen } from '../features/settings/ModelManageScreen';
import { ProvidersScreen } from '../features/settings/ProvidersScreen';
import { RateLimitsScreen } from '../features/settings/RateLimitsScreen';
import { ServerScreen } from '../features/settings/ServerScreen';
import { SettingsScreen } from '../features/settings/SettingsScreen';
import { ManagersScreen } from '../features/vault/ManagersScreen';
import { VaultItemScreen } from '../features/vault/VaultItemScreen';
import { VaultScreen } from '../features/vault/VaultScreen';
import { useAuthState, useHermesClient } from '../hermes/client-context';
import type { ConnectionState } from '../hermes/transport/client';
import { fontStyle, useTheme } from '../theme';
import { FEATURE_HUB_ROUTE, FEATURE_TAB_ROUTE, startupTabRoute } from './hub-layout';
import { InHub, LayoutEdit, type EditMode } from './hub-mode';
import type { BotsStackParamList, ChatStackParamList, HubStackParamList, MainTabParamList, RootStackParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const ChatStack = createNativeStackNavigator<ChatStackParamList>();
const BotsStack = createNativeStackNavigator<BotsStackParamList>();
const Tab = createBottomTabNavigator<MainTabParamList>();
const HubStack = createNativeStackNavigator<HubStackParamList>();

/** Chat, Bots and the search docks supply their own backing below the dock. */
const DOCKED = ['Chat', 'Bots', 'Connectors', 'HubHome', 'HubChat', 'HubBots', 'HubConnectors'] as const;

function ChatScreens() {
  const { theme } = useTheme();
  return (
    <ChatStack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
      <ChatStack.Screen name="ChatHome" component={HomeScreen} />
      <ChatStack.Screen name="ChatThread" component={ChatThreadScreen} options={{ animation: 'fade' }}
        getId={({ params }) => params?.storedSessionId} />
    </ChatStack.Navigator>
  );
}

function BotsScreens() {
  const { theme } = useTheme();
  return (
    <BotsStack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
      <BotsStack.Screen name="BotsHome" component={BotsScreen} />
      <BotsStack.Screen name="BotChat" component={BotChatScreen} getId={({ params }) => params.profile} />
      <BotsStack.Screen name="Group" component={GroupScreen} getId={({ params }) => params.groupId} />
    </BotsStack.Navigator>
  );
}

// Reuse the same nested stack even when another Hub feature is above it on a later link.
const hubFeatureId = () => 'singleton';

function HubScreens() {
  const { theme } = useTheme();
  return (
    <InHub.Provider value={true}>
      <HubStack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.bg } }}>
        <HubStack.Screen name="HubHome" component={HubHomeScreen} />
        <HubStack.Screen name="HubChat" component={ChatScreens} getId={hubFeatureId} />
        <HubStack.Screen name="HubBots" component={BotsScreens} getId={hubFeatureId} />
        <HubStack.Screen name="HubConnectors" component={ConnectorsScreen} getId={hubFeatureId} />
        <HubStack.Screen name="HubRateLimits" component={RateLimitsScreen} getId={hubFeatureId} />
        <HubStack.Screen name="HubSettings" component={SettingsScreen} getId={hubFeatureId} />
      </HubStack.Navigator>
    </InHub.Provider>
  );
}

// Retire the old owner before a conversation can be reopened in the other stack.
function useFeatureOwnership({ state, navigation }: React.ComponentProps<typeof FloatingTabBar>) {
  const { pinnedTabs } = usePrefs();
  const previous = useRef(pinnedTabs);
  React.useLayoutEffect(() => {
    const before = previous.current;
    if (before === pinnedTabs) return;
    previous.current = pinnedTabs;
    const focused = state.routes[state.index].name;
    for (const id of before) {
      if (pinnedTabs.includes(id)) continue;
      const tab = FEATURE_TAB_ROUTE[id];
      const stack = state.routes.find(route => route.name === tab)?.state;
      // A fresh root too, so the old Home / quick-send state can't mix with what the Hub copy saved since.
      if (stack?.key) navigation.dispatch({ ...CommonActions.reset({ index: 0, routes: [{ name: stack.routes[0].name }] }), target: stack.key });
      if (focused === tab) navigation.navigate('Hub', { screen: 'HubHome', pop: true });
    }
    const hub = state.routes.find(route => route.name === 'Hub')?.state;
    if (!hub?.key || hub.routes.length < 2) return;
    const added = pinnedTabs.filter(id => !before.includes(id));
    if (!added.some(id => hub.routes.some(route => route.name === FEATURE_HUB_ROUTE[id]))) return;
    navigation.dispatch({ ...StackActions.popToTop(), target: hub.key });
    const active = added.find(id => FEATURE_HUB_ROUTE[id] === hub.routes[hub.index ?? 0].name);
    if (focused === 'Hub' && active) navigation.navigate(FEATURE_TAB_ROUTE[active]);
  }, [navigation, pinnedTabs, state]);
}

function KeyboardAwareTabs(props: React.ComponentProps<typeof FloatingTabBar>) {
  useFeatureOwnership(props);
  const { theme } = useTheme();
  const hidden = useKeyboardHeight() > 0;
  const { mode, setMode } = useContext(LayoutEdit);
  const travel = TAB_ROW + useDockFoot() + (mode === 'tabs' ? 56 : 16);
  useEffect(() => { if (hidden && mode) setMode(null); }, [hidden, mode, setMode]);
  // A new tab or a push inside a tab ends the current edit session.
  const route = props.state.routes[props.state.index];
  const child = route.state?.routes[route.state.index ?? 0];
  const leaf = child?.state?.routes[child.state.index ?? 0];
  useEffect(() => { setMode(null); }, [route.key, child?.key, leaf?.key, setMode]);
  useEffect(() => {
    if (!mode) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { setMode(null); return true; });
    return () => back.remove();
  }, [mode, setMode]);
  const motion = useAnimatedStyle(() => ({
    opacity: withSpring(hidden ? 0 : 1, SPRING_PILL),
    transform: [{ translateY: withSpring(hidden ? travel : 0, SPRING_PILL) }],
  }));
  return (
    <Animated.View pointerEvents={hidden ? 'none' : 'box-none'} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      accessibilityElementsHidden={hidden} style={[StyleSheet.absoluteFill, mode !== 'tabs' && { top: undefined, height: travel }, motion]}>
      {mode === 'tabs' && <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim, opacity: 0.5 }]} accessibilityRole="button"
        accessibilityLabel="並べ替えを終了" onPress={() => setMode(null)} />}
      <FloatingTabBar {...props} dockedRoutes={mode === 'cards' ? [] : DOCKED} />
    </Animated.View>
  );
}

/** While the tab bar is being reordered, the screen behind it is out of reach for screen readers too. */
function EditableScene({ children }: { children: React.ReactNode }) {
  const hidden = useContext(LayoutEdit).mode === 'tabs';
  return <View style={{ flex: 1 }} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
    accessibilityElementsHidden={hidden}>{children}</View>;
}

function MainTabs() {
  const { theme } = useTheme();
  const [mode, setMode] = useState<EditMode>(null);
  const roomAttention = useState(false);
  useFocusEffect(useCallback(() => () => setMode(null), []));
  return (
    <RoomAttention.Provider value={roomAttention}>
      <LayoutEdit.Provider value={{ mode, setMode }}>
        <Tab.Navigator initialRouteName={startupTabRoute(getPrefs().pinnedTabs)} backBehavior="none"
          screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: theme.bg } }}
          tabBar={(props) => <KeyboardAwareTabs {...props} />}
          screenLayout={({ children }) => <EditableScene>{children}</EditableScene>}
        >
          <Tab.Screen name="Chat" component={ChatScreens} />
          {/* Keep the inbox monitor running even when Bots isn't pinned. */}
          <Tab.Screen name="Bots" component={BotsScreens} options={{ lazy: false }} />
          <Tab.Screen name="Connectors" component={ConnectorsScreen} />
          <Tab.Screen name="RateLimitsTab" component={RateLimitsScreen} />
          <Tab.Screen name="SettingsTab" component={SettingsScreen} />
          <Tab.Screen name="Hub" component={HubScreens} />
        </Tab.Navigator>
      </LayoutEdit.Provider>
    </RoomAttention.Provider>
  );
}

function gateOf(state: ConnectionState, signingIn: boolean): 'auth' | 'app' {
  // signIn() reports 'connecting' at once; stay on SignIn until it settles so a wrong password is shown there
  return signingIn || state === 'signed_out' || state === 'auth_expired' ? 'auth' : 'app';
}

const DEMO_BAR_MIN_HEIGHT = 40;

export function AppNavigator() {
  const client = useHermesClient();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const snap = useAuthState();
  const signingIn = useSignInPending();
  const nav = useNavigationContainerRef<RootStackParamList>();
  const [ready, setReady] = useState(false);
  const [demoBarHeight, setDemoBarHeight] = useState(DEMO_BAR_MIN_HEIGHT);
  const gate = gateOf(snap.state, signingIn);
  const expired = snap.state === 'auth_expired';
  const [prefs, setPrefs] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    void loadPrefs().then(() => setPrefs('ready'), () => setPrefs('failed'));
  }, []);
  useEffect(() => {
    if (gate === 'app' && !snap.demo && !getPrefs().onboardingSeen) {
      void updatePrefs({ onboardingSeen: true }).catch(() => {});
    }
  }, [gate, snap.demo]);

  // Keep the auth stack stable when a link marks onboarding seen. Decide again after leaving the gate.
  const waiting = prefs === 'loading' || (snap.state === 'signed_out' && snap.booting);
  const [welcome, setWelcome] = useState<boolean | null>(null);
  if (gate === 'app' && welcome !== null) setWelcome(null);
  if (gate === 'auth' && !waiting && welcome === null) {
    setWelcome(shouldShowOnboarding({ state: snap.state, origin: snap.origin,
      onboardingSeen: getPrefs().onboardingSeen, prefsLoaded: prefs === 'ready' }));
  }

  // An expired account normally lands on Offline first. After a demo return directly to its prefilled form.
  const [fromDemo, setFromDemo] = useState(false);
  useEffect(() => { if (!expired) setFromDemo(snap.demo); }, [expired, snap.demo]);

  const navTheme = useMemo<NavTheme>(() => {
    const base = theme.dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: theme.dark,
      colors: { primary: theme.fg, background: theme.bg, card: theme.bg, text: theme.fg, border: theme.line, notification: theme.yellow },
    };
  }, [theme]);

  // The connection gave up (offline) while in the app: show Offline once per outage; 'connected' ends the outage.
  const outage = useRef(false);
  useEffect(() => {
    if (gate !== 'app' || snap.state === 'connected') {
      outage.current = false;
      return;
    }
    if (snap.state !== 'offline' || outage.current || !ready) return;
    outage.current = true;
    if (nav.getCurrentRoute()?.name !== 'Offline') nav.navigate('Offline', { reason: 'down' });
  }, [gate, snap.state, ready, nav]);

  // Listen even on a locked cold start, but don't mount the stack or drain pending taps yet.
  const hidden = covered(useLock());
  usePushLinks(nav, ready && gate === 'app' && !hidden && !snap.demo);
  if (hidden && !ready) return null;

  // Still looking for a stored session: a plain page in the theme, not a flash of the sign-in screen.
  if (waiting) return <View style={{ flex: 1, backgroundColor: theme.bg }} />;

  const stack = (
    <NavigationContainer ref={nav} theme={navTheme} onReady={() => setReady(true)}>
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.bg },
          statusBarStyle: theme.dark ? 'light' : 'dark',
        }}
      >
        {gate === 'auth' ? (
          <Stack.Group navigationKey="auth">
            {expired && !fromDemo ? <Stack.Screen name="Offline" component={OfflineScreen} initialParams={{ reason: 'auth' }} /> : null}
            {welcome ? <Stack.Screen name="Welcome" component={WelcomeScreen} /> : null}
            <Stack.Screen name="SignIn" component={SignInScreen} />
            <Stack.Screen name="SetupGuide" component={SetupGuideScreen} />
            {expired ? <Stack.Screen name="Server" component={ServerScreen} /> : null}
          </Stack.Group>
        ) : (
          <Stack.Group navigationKey={`app-${currentAccount().epoch}`}>
            <Stack.Screen name="Main" component={MainTabs} />
            <Stack.Screen name="Settings" component={SettingsScreen} />
            <Stack.Screen name="Server" component={ServerScreen} />
            <Stack.Screen name="About" component={AboutScreen} />
            {pushEnabled && !snap.demo && <Stack.Screen name="Push" component={PushSettingsScreen} />}
            <Stack.Screen name="Offline" component={OfflineScreen} initialParams={{ reason: 'down' }} />
            {/* Wave 2: each PR swaps its own line for the real screen */}
            <Stack.Screen name="ChatSearch" component={ChatSearchScreen} />
            <Stack.Screen name="Archive" component={ArchiveScreen} />
            <Stack.Screen name="ModelPicker" component={ModelPickerScreen} />
            <Stack.Screen name="ModelManage" component={ModelManageScreen} />
            <Stack.Screen name="BotDetail" component={BotDetailScreen} />
            <Stack.Screen name="BotEdit" component={BotEditScreen} />
            <Stack.Screen name="BotSearch" component={BotSearchScreen} />
            <Stack.Screen name="Avatar" component={AvatarScreen} />
            <Stack.Screen name="Skills" component={SkillsScreen} />
            <Stack.Screen name="Routines" component={RoutinesScreen} />
            <Stack.Screen name="RoutineNew" component={RoutineNewScreen} />
            <Stack.Screen name="RoutineRuns" component={RoutineRunsScreen} />
            <Stack.Screen name="Inbox" component={InboxScreen} />
            {/* Wave 3 (Phase 2): each PR swaps its own lines for the real screens */}
            <Stack.Screen name="Catalog" component={CatalogScreen} />
            <Stack.Screen name="AppDetail" component={AppDetailScreen} />
            <Stack.Screen name="McpAdd" component={McpAddScreen} />
            <Stack.Screen name="McpDetail" component={McpDetailScreen} />
            <Stack.Screen name="Vault" component={VaultScreen} />
            <Stack.Screen name="VaultItem" component={VaultItemScreen} />
            <Stack.Screen name="Managers" component={ManagersScreen} />
            <Stack.Screen name="Providers" component={ProvidersScreen} />
            <Stack.Screen name="RateLimits" component={RateLimitsScreen} options={{ title: '使用状況とレート制限' }} />
            <Stack.Screen name="ApiKeys" component={ApiKeysScreen} />
            <Stack.Screen name="GroupNew" component={GroupNewScreen} />
            <Stack.Screen name="GroupDetail" component={GroupDetailScreen} />
            <Stack.Screen name="Computer" component={ComputerScreen} />
          </Stack.Group>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
  // Reserve the actual banner height, including wrapped text at larger font sizes, below the system status bar.
  return <>
    <SafeAreaInsetsContext.Provider value={snap.demo ? { ...insets, top: insets.top + demoBarHeight } : insets}>{stack}</SafeAreaInsetsContext.Provider>
    {snap.demo && <View style={{ position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: theme.fill, paddingTop: insets.top }}>
      <View onLayout={e => setDemoBarHeight(e.nativeEvent.layout.height)}
        style={{ paddingLeft: insets.left + 16, paddingRight: insets.right, flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ flex: 1, color: theme.fg, fontSize: 13, ...fontStyle('600') }}>デモ中・架空データ</Text>
        <TextButton label="終了" accessibilityLabel="デモを終了" onPress={() => client.stopDemo()}
          style={{ height: 'auto', minHeight: DEMO_BAR_MIN_HEIGHT, paddingVertical: 6 }} />
      </View>
    </View>}
  </>;
}
