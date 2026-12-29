import { useIsFocused } from '@react-navigation/native';
import { createContext, useContext, useLayoutEffect } from 'react';

/** A focused screen with a transient search, selection or drop dock owns the bottom edge. */
export const SetTabReplacement = createContext<((active: boolean) => void) | null>(null);

export function useTabReplacement(active: boolean) {
  const setReplaced = useContext(SetTabReplacement);
  const focused = useIsFocused();
  useLayoutEffect(() => {
    if (!setReplaced || !active || !focused) return;
    setReplaced(true);
    return () => setReplaced(false);
  }, [active, focused, setReplaced]);
}
