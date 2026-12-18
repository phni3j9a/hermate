// The Connectors tab's search bar: a pill floating over the tab bar (the tab bar drops its fade here, AppNavigator
// DOCKED), riding on the keyboard while typing, like the Bots tab's quick-send dock.
import { View } from 'react-native';
import { TAB_ROW, useDockFoot, useKeyboardHeight } from '../../components';
import { useTheme } from '../../theme';
import { SearchField } from './parts';

export function SearchDock({ value, onChangeText }: { value: string; onChangeText: (q: string) => void }) {
  return (
    <SearchDockFrame>
      <SearchField value={value} onChangeText={onChangeText} placeholder="Connectors を検索" height={50} />
    </SearchDockFrame>
  );
}

export function SearchDockFrame({ children, extended = false }: { children: React.ReactNode; extended?: boolean }) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const dockBottom = keyboard || TAB_ROW + foot;
  return (
    <>
      {!keyboard ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: dockBottom + 2, backgroundColor: theme.bg }} />
      ) : null}
      <View pointerEvents="box-none"
        style={{ position: 'absolute', left: 0, right: 0, bottom: dockBottom, paddingTop: extended ? 28 : 0,
          backgroundImage: `linear-gradient(${theme.bg0} 0px, ${theme.bg} ${extended ? 46 : 34}px)` }}>
        <View style={{ marginHorizontal: 14, marginTop: 6, marginBottom: 8 }}>{children}</View>
      </View>
    </>
  );
}
