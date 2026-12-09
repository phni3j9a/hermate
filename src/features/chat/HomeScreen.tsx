// D-Home: the history drawer, the model pill (its popover sets the app's default model and 思考), a greeting and the
// input bar over the tab bar. Sending opens the conversation screen with the words; nothing goes over the network
// here except the model list for the pill.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, HeaderCircleButton, ScreenHeader, Spinner, StatusDot, TAB_ROW, Tap, useDockFoot, useDockPad,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { TEST_PROFILE, TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { MainTabScreenProps } from '../../navigation/types';
import { updatePrefs, usePrefs } from '../../storage/prefs-store';
import { useTheme } from '../../theme';
import { HistoryDrawer } from './HistoryDrawer';
import { ModelMenu } from './ModelMenu';
import { useModelOptions } from './hooks/useModelOptions';
import { shortModelName } from './logic/api';
import { Fill } from './thread/Fill';
import { useKeyboardHeight } from './thread/hooks';
import { Icon } from './thread/Icon';

// The same words as the conversation's input bar (thread/Composer): attachments come in Phase 2.
const ATTACH_NOTE = 'ファイルの添付は今後の更新で使えるようになります';
const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

export function HomeScreen({ navigation }: MainTabScreenProps<'Chat'>) {
  const { theme } = useTheme();
  const top = useSafeAreaInsets().top;
  const dockPad = useDockPad('dock');
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const snap = useAuthState();
  const prefs = usePrefs();
  const options = useModelOptions();
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const [text, setText] = useState('');
  const [hint, setHint] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const closeMenu = useCallback(() => setMenu(false), []);

  const current = prefs.defaultModel ?? options.model ?? null;
  const model = current ? shortModelName(current) : '既定のモデル';
  const typed = text.trim() !== '';
  const busy = snap.state === 'connecting' || snap.state === 'reconnecting';

  const attach = () => {
    setHint(true);
    AccessibilityInfo.announceForAccessibility(ATTACH_NOTE);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHint(false), 3000);
  };
  const send = () => {
    if (!typed) return;
    navigation.navigate('ChatThread', { initialPrompt: text.trim() });
    setText('');
  };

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
        {hint ? (
          <View pointerEvents="none"
            style={{ position: 'absolute', left: 12, right: 12, bottom: '100%', marginBottom: -4, alignItems: 'flex-start' }}>
            <View style={{ maxWidth: 300, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.surface,
              boxShadow: theme.elev2, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="paperclip" size={16} strokeWidth={2.2} color={theme.fg2} />
              <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 20, color: theme.fg }}>{ATTACH_NOTE}</Text>
            </View>
          </View>
        ) : null}
        <View style={{ minHeight: 52, marginTop: 8, marginHorizontal: 12, marginBottom: 6, padding: 4, borderRadius: 26,
          backgroundColor: theme.surface, boxShadow: theme.elev, flexDirection: 'row', alignItems: 'flex-end' }}>
          <Tap accessibilityLabel="ファイルや写真を追加" accessibilityHint={ATTACH_NOTE} onPress={attach} style={HIT}>
            <Icon name="plus" size={23} strokeWidth={2} color={theme.fg2} />
          </Tap>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            placeholder="メッセージを入力"
            placeholderTextColor={theme.fg2}
            accessibilityLabel="メッセージを入力"
            cursorColor={theme.fg}
            selectionColor={theme.badge}
            style={{ flex: 1, minHeight: 44, maxHeight: 154, paddingVertical: 11, paddingHorizontal: 2, fontSize: 16, color: theme.fg, textAlignVertical: 'top' }}
          />
          <Tap accessibilityLabel="送信" accessibilityState={{ disabled: !typed }} disabled={!typed} onPress={send} style={HIT}>
            <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              {typed ? <Fill radius={18} color={theme.inv} /> : null}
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
            accessibilityState={{ expanded: menu }}
            onPress={() => setMenu(true)}
            style={{ height: 44, paddingLeft: 18, paddingRight: 12, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev,
              flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <Text numberOfLines={1} style={{ maxWidth: 200, fontSize: 15, fontWeight: '600', color: theme.fg }}>{model}</Text>
            <AppIcon name="chevron-down" size={16} strokeWidth={2.4} color={theme.fg2} />
          </Tap>
        }
      />

      <ModelMenu
        visible={menu}
        onClose={closeMenu}
        value={{ model: prefs.defaultModel, reasoning: prefs.defaultReasoningEffort }}
        onPickModel={(m) => void updatePrefs({ defaultModel: m }).catch(() => {})}
        onPickReasoning={(e) => void updatePrefs({ defaultReasoningEffort: e }).catch(() => {})}
        onMore={() => navigation.navigate('ModelPicker', { scope: 'app' })}
      />

      <HistoryDrawer
        visible={drawer}
        onClose={() => setDrawer(false)}
        onSearch={() => navigation.navigate('ChatSearch')}
        onNewChat={() => navigation.navigate('ChatThread')}
        onSettings={() => navigation.navigate('Settings')}
        onOpenSession={(id) => navigation.navigate('ChatThread', { storedSessionId: id })}
      />
    </View>
  );
}
