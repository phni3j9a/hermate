import React, { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Keyboard from 'lucide-react-native/icons/keyboard';
import Minimize2 from 'lucide-react-native/icons/minimize-2';
import RotateCw from 'lucide-react-native/icons/rotate-cw';
import Touchpad from 'lucide-react-native/icons/touchpad';
import TouchpadOff from 'lucide-react-native/icons/touchpad-off';
import { useTheme } from '../../theme';
import { DisplayKeys, Tool } from './display-ui';
import { Trackpad } from './Trackpad';
import type { DisplayViewer } from './use-display-viewer';

export function MousePad({ viewer }: { viewer: DisplayViewer }) {
  const { height } = useWindowDimensions();
  return <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 16 }}>
    <Trackpad viewer={viewer} height={Math.max(120, Math.min(210, Math.round(height * 0.27)))} />
  </View>;
}

/** Both full-screen hosts keep the controls outside the remote image, including while the IME is open. */
export function DisplayControls({ viewer, keyboard, bottom, onCollapse, children }: {
  viewer: DisplayViewer; keyboard: number; bottom: number; onCollapse: () => void; children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const [pad, setPad] = useState(true);
  const manual = viewer.live && viewer.mode === 'you';
  const typing = manual && keyboard > 0;
  return <View style={{ paddingBottom: bottom + (typing ? 0 : 10), gap: 10 }}>
    <View style={{ alignSelf: 'center', maxWidth: '100%', paddingHorizontal: 8, flexDirection: 'row',
      alignItems: 'center', backgroundColor: theme.surface, borderRadius: 26, boxShadow: theme.elev2 }}>
      {children}
      {manual && !typing && <Tool icon={pad ? TouchpadOff : Touchpad} label={pad ? 'トラックパッドを隠す' : 'トラックパッドを表示'}
        onPress={() => setPad(value => !value)} />}
      {manual && <Tool icon={Keyboard} label={typing ? 'キーボードを閉じる' : 'キーボードを開く'} onPress={() => viewer.control(!typing)} />}
      {viewer.zoom > 1 && <Tool icon={RotateCw} label="ズームをリセット" onPress={() => viewer.inject('screenZoomReset?.()')} />}
      <Tool icon={Minimize2} label="全画面表示を終了" onPress={() => { if (typing) viewer.control(false); onCollapse(); }} />
    </View>
    {typing ? <View style={{ height: 44 }}><DisplayKeys viewer={viewer} /></View> : manual && pad ? <MousePad viewer={viewer} /> : null}
  </View>;
}
