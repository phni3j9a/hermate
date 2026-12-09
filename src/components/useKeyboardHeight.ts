import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * Keyboard height measured from the physical bottom edge of an edge-to-edge screen.
 *
 * On Android (RN 0.88 ReactRootView.java), `keyboardDidShow` reports `imeInsets.bottom - barInsets.bottom`,
 * subtracting the bottom system navigation bar inset that an edge-to-edge root extends behind. Adding
 * `useSafeAreaInsets().bottom` restores the full offset from `bottom: 0` across 3-button, 2-button, and
 * gesture navigation (and adds 0 if the view is not edge-to-edge).
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  const bottomInset = useSafeAreaInsets().bottom;
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(hideEvent, () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  if (height <= 0) return 0;
  return Platform.OS === 'android' ? height + bottomInset : height;
}
