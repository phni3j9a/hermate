import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { hapticSuccess } from '../../../components/motion';

export { useKeyboardHeight } from '../../../components';

/** Copy text; `copied` stays on for a moment so the button can show its tick (acts.c1 in build.py). */
export function useCopy(ms = 1500) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = useCallback(
    async (text: string) => {
      try {
        if (!await Clipboard.setStringAsync(text)) return;
      } catch {
        return;
      }
      clearTimeout(timer.current);
      hapticSuccess();
      setCopied(true);
      AccessibilityInfo.announceForAccessibility('コピーしました');
      timer.current = setTimeout(() => setCopied(false), ms);
    },
    [ms],
  );
  return { copied, copy };
}

/** `on`, but only after it has stayed on for `ms` (a quick send never flashes "送信しています…"). */
export function useDelayed(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) {
      setLate(false);
      return;
    }
    const t = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(t);
  }, [on, ms]);
  return on && late;
}
