import { useIsFocused } from '@react-navigation/native';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { stepUp } from './step-up-auth';

// Invalidate even an old button handler when its screen blurs, unmounts or changes target.
export function useStepUp(...target: unknown[]) {
  const focused = useIsFocused();
  const token = useMemo(() => ({}), [focused, ...target]);
  const active = useRef<object | null>(null);
  useLayoutEffect(() => {
    active.current = focused ? token : null;
    return () => { active.current = null; };
  }, [focused, token]);
  return useCallback((message: string, valid: () => boolean = () => true) =>
    stepUp(message, () => active.current === token && valid() ? token : null), [token]);
}
