// Search replaces the tabs and rides on the keyboard while typing.
import { View } from 'react-native';
import { useDockFoot, useKeyboardHeight } from '../../components';
import { useTheme } from '../../theme';

export function SearchDockFrame({ children, extended = false }: { children: React.ReactNode; extended?: boolean }) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const dockBottom = keyboard || foot;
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
