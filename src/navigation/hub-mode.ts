import { createContext } from 'react';

// These contexts are scoped to one signed-in Main navigator, including its custom tab bar.
export const InHub = createContext(false);
export type EditMode = 'cards' | 'tabs' | null;
export const LayoutEdit = createContext<{ mode: EditMode; setMode: (mode: EditMode) => void }>({
  mode: null, setMode: () => {},
});
