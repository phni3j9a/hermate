import React, { useEffect, useRef, useState } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardHeight } from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { supportsFeature } from '../backend-features';
import { FeatureUnavailable } from '../FeatureUnavailable';
import { getPrefs } from '../../storage/prefs-store';
import { homeLink } from '../../navigation/tabs';
import type { RootScreenProps } from '../../navigation/types';
import { useBot } from '../bots/use-bot';
import { continueAfterRelease } from '../live/live-panel';
import { queueMainContinue } from '../live/live-continue';
import { ComputerLive } from './ComputerLive';
import { displayMountKey, displayOrigin } from './display-logic';
import { useDisplayViewer } from './use-display-viewer';

type Props = RootScreenProps<'Computer'>;

export function ComputerScreen(props: Props) {
  const snap = useAuthState();
  if (!supportsFeature(snap, 'display')) {
    return <FeatureUnavailable feature="display" onBack={() => props.navigation.goBack()} />;
  }
  const { origin, devAttach, username, state } = snap;
  // devTicket() validates this exact endpoint; adb reverse preserves Host and port.
  const base = displayOrigin(origin, devAttach);
  return <Viewer key={displayMountKey(props.route.params.profile, base, username, state)} {...props} origin={base} />;
}

function Viewer({ route, navigation, origin }: Props & { origin: string | null }) {
  const { profile } = route.params, bot = useBot(profile);
  const insets = useSafeAreaInsets();
  const focused = useIsFocused(), keyboard = useKeyboardHeight();
  const viewer = useDisplayViewer({ profile, origin, engaged: focused, visible: true });
  const [finishing, setFinishing] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const openChat = () => navigation.popTo('Main', homeLink({ screen: 'BotChat', params: { profile } }));
  const finish = async () => {
    if (viewer.busy || finishing) return;
    setFinishing(true);
    try {
      // Standalone only knows the profile: hand back first, then open the canonical main chat and leave one
      // account/profile/main-scoped continuation request for ChatLivePanel to send once canContinue is true.
      await continueAfterRelease(() => viewer.handBack(), () => {
        if (!mounted.current) return;
        queueMainContinue(profile);
        openChat();
      });
    } finally {
      if (mounted.current) setFinishing(false);
    }
  };
  return <ComputerLive viewer={viewer} profile={profile} botName={bot.name} mode="full"
    onExitFull={() => navigation.goBack()} backLabel="プロフィールに戻る" onOpenChat={openChat}
    canFinish finishing={finishing} onFinish={() => { void finish(); }} keyboard={keyboard} bottomInset={insets.bottom} />;
}
