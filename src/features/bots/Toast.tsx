import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePresence } from '../../components/motion';
import { fontStyle, useTheme } from '../../theme';

export function useToast() {
  const { theme } = useTheme(), { bottom } = useSafeAreaInsets();
  const [text, setText] = useState(''), [visible, setVisible] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { mounted, progress } = usePresence(visible, 160);
  const show = useCallback((message: string) => {
    clearTimeout(timer.current); setText(message); setVisible(true);
    timer.current = setTimeout(() => setVisible(false), 3000);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  const node = mounted ? <Animated.View pointerEvents="none" style={{ position: 'absolute', bottom: bottom + 72,
    alignSelf: 'center', maxWidth: '90%', opacity: progress, borderRadius: 24, zIndex: 10,
    paddingHorizontal: 18, paddingVertical: 10, backgroundColor: theme.surface, boxShadow: theme.elev2 }}>
    <Text accessibilityLiveRegion="polite" style={{ ...fontStyle(), color: theme.fg, textAlign: 'center' }}>{text}</Text>
  </Animated.View> : null;
  return { show, node };
}
