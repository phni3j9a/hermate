// D-Home, Phase 1A shell: the history drawer, the model pill, a greeting and the input bar over the tab bar.
// Sending opens the conversation screen (1B fills it in); nothing goes over the network here.
import React, { useEffect, useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, HeaderCircleButton, ScreenHeader, Spinner, StatusDot, TAB_ROW, Tap, useDockFoot, useDockPad,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { MainTabScreenProps } from '../../navigation/types';
import { usePrefs } from '../../storage/prefs-store';
import { useTheme } from '../../theme';
import { HistoryDrawer } from './HistoryDrawer';

function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

export function HomeScreen({ navigation }: MainTabScreenProps<'Chat'>) {
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const dockPad = useDockPad('dock');
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const snap = useAuthState();
  const prefs = usePrefs();
  const [drawer, setDrawer] = useState(false);
  const [text, setText] = useState('');
  const model = prefs.defaultModel ?? '既定のモデル';
  const typed = text.trim() !== '';
  const busy = snap.state === 'connecting' || snap.state === 'reconnecting';

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ flex: 1, paddingTop: top + 64, paddingHorizontal: 32, paddingBottom: dockPad, alignItems: 'center', justifyContent: 'center' }}>
        <Text accessibilityRole="header"
          style={{ marginTop: -16, fontSize: 26, fontWeight: '600', lineHeight: 36, letterSpacing: -0.26, color: theme.fg, textAlign: 'center' }}>
          何から始めますか？
        </Text>
      </View>

      <View pointerEvents="box-none" style={{ position: 'absolute', top: top + 70, left: 16, right: 16, alignItems: 'center', gap: 6 }}>
        {TEST_PROFILE_ONLY ? (
          <View accessible accessibilityLabel={`テストモード。${TEST_PROFILE} のプロファイルだけを使います`}
            style={{ height: 26, paddingHorizontal: 10, borderRadius: 13, backgroundColor: theme.warnbg, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <AppIcon name="flask-conical" size={14} strokeWidth={2.2} color={theme.warnfg} />
            <Text style={{ fontSize: 13, fontWeight: '500', lineHeight: 20, color: theme.warnfg }}>{`テストモード: ${TEST_PROFILE}`}</Text>
          </View>
        ) : null}
        {busy || snap.state === 'offline' ? (
          <Tap
            accessibilityRole={snap.state === 'offline' ? 'button' : 'text'}
            accessibilityLiveRegion="polite"
            disabled={snap.state !== 'offline'}
            onPress={() => navigation.navigate('Offline', { reason: 'down' })}
            style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}
          >
            {busy ? <Spinner size={12} /> : <StatusDot tone="idle" />}
            <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              {snap.state === 'connecting' ? '接続しています…' : snap.state === 'reconnecting' ? '再接続しています…' : 'つながっていません'}
            </Text>
          </Tap>
        ) : null}
      </View>

      {/* the input bar; the tab bar (FloatingTabBar, docked) carries on below it */}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: keyboard || TAB_ROW + foot,
          backgroundImage: `linear-gradient(${theme.bg0} 22px, ${theme.bg} 58px)`,
        }}
      >
        <View style={{ height: 52, marginTop: 8, marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 4, borderRadius: 26,
          backgroundColor: theme.surface, boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center' }}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="メッセージを入力"
            placeholderTextColor={theme.fg2}
            accessibilityLabel="メッセージを入力"
            cursorColor={theme.fg}
            selectionColor={theme.badge}
            style={{ flex: 1, height: 44, marginLeft: 12, padding: 0, fontSize: 16, color: theme.fg }}
          />
          <Tap
            accessibilityLabel="送信"
            accessibilityState={{ disabled: !typed }}
            disabled={!typed}
            onPress={() => {
              navigation.navigate('ChatThread', { initialPrompt: text.trim() });
              setText('');
            }}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
          >
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: typed ? theme.inv : theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name="arrow-up" size={20} strokeWidth={2.4} color={typed ? theme.invfg : theme.fg2} />
            </View>
          </Tap>
        </View>
      </View>

      <ScreenHeader
        left={<HeaderCircleButton icon="menu-2" label="チャット履歴を開く" onPress={() => setDrawer(true)} />}
        center={
          <Tap
            accessibilityLabel={`モデルを選択: ${model}`}
            onPress={() => navigation.navigate('ModelPicker', { scope: 'app' })}
            style={{ height: 44, paddingLeft: 18, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
              flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Text numberOfLines={1} style={{ maxWidth: 200, fontSize: 15, fontWeight: '600', color: theme.fg }}>{model}</Text>
            <AppIcon name="chevron-down" size={16} strokeWidth={2.4} color={theme.fg2} />
          </Tap>
        }
      />

      <HistoryDrawer
        visible={drawer}
        onClose={() => setDrawer(false)}
        onSearch={() => navigation.navigate('ChatSearch')}
        onNewChat={() => navigation.navigate('ChatThread')}
        onSettings={() => navigation.navigate('Settings')}
      />
    </View>
  );
}
