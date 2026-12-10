// D-Home: the history drawer, the model pill (its popover sets the app's default model and 思考), a greeting and the
// input bar over the tab bar, with attachments (D-ChatRich) and dictation (D-ChatDictate). Sending opens the
// conversation screen with the words and what was picked (attachments.ts handoff); nothing is staged here.
import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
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
import { chatProfile, shortModelName } from './logic/api';
import { setHandoff } from './logic/attachments';
import { AttachMenu } from './thread/Attachments';
import { useKeyboardHeight } from './thread/hooks';
import { FlashNote, InputBar, useComposerDraft, useFlash } from './thread/InputBar';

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
  const [bar, setBar] = useState(60);
  const { note, flash } = useFlash();
  const draft = useComposerDraft(flash);
  const closeMenu = useCallback(() => setMenu(false), []);

  const current = prefs.defaultModel ?? options.model ?? null;
  const model = current ? shortModelName(current) : '既定のモデル';
  const typed = text.trim() !== '';
  const ready = (typed || draft.items.length > 0) && !draft.preparing;
  const busy = snap.state === 'connecting' || snap.state === 'reconnecting';
  const barBottom = keyboard || TAB_ROW + foot;

  const send = () => {
    if (!ready) return;
    setHandoff(text.trim(), draft.items);
    navigation.navigate('ChatThread', { initialPrompt: text.trim() });
    setText('');
    draft.clear();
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
        onLayout={(e) => setBar(e.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: barBottom,
          backgroundImage: `linear-gradient(${theme.bg0} 22px, ${theme.bg} 58px)`,
        }}
      >
        <FlashNote note={note} />
        <InputBar draft={draft} profile={chatProfile()} value={text} onChangeText={setText} placeholder="メッセージを入力"
          onSend={send} canSend={ready} />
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

      <AttachMenu visible={draft.menu} bottom={barBottom + bar - 2} onClose={draft.closeMenu} onPick={(src) => void draft.pick(src)} />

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
