import { StackActions, useIsFocused } from '@react-navigation/native';
import { createContext, useContext, useLayoutEffect } from 'react';

// This context is scoped to one signed-in Main navigator, including its custom tab bar.
export const InHub = createContext(false);

/** 「管理に戻る」: back to HubHome even when other Hub features were opened on top (bubbles up from nested stacks). */
export const BACK_TO_HUB = StackActions.popTo('HubHome');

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
