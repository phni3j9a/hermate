import React from 'react';
import { Keyboard, KeyboardAvoidingView, RefreshControl, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, HeaderBack, PrimaryButton, ScreenHeader, TextButton, useHeaderPad } from '../../components';
import { useTheme } from '../../theme';
import { Loading, Notice, SearchField } from '../connectors/parts';

type ListState = {
  status: 'loading' | 'ready' | 'unavailable' | 'error';
  error: string | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
};

export const emptyStyle = { flex: 0, flexGrow: 1, paddingHorizontal: 20, paddingVertical: 20 };

/** Shared frame for the two searchable lists reached from Agent detail. */
export function AgentListScreen({ title, onBack, result, unavailableMessage, children }: React.PropsWithChildren<{
  title: string; onBack: () => void; result: ListState; unavailableMessage: string;
}>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad();
  const { status, error, refresh } = result;
  const unavailable = status === 'unavailable';
  return <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg, paddingTop: top,
    paddingLeft: insets.left, paddingRight: insets.right }}>
    {status === 'ready' ? children : status === 'loading' ? <Loading style={{ flex: 1 }} /> : (
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: insets.bottom + 20 }}>
        <EmptyState icon={unavailable ? 'info' : 'circle-alert'} style={emptyStyle}
          title={unavailable ? error || unavailableMessage : '読み込めませんでした'}
          body={unavailable ? 'Hermes を対応バージョンに更新してから、もう一度お試しください。' : error ?? undefined}>
          <PrimaryButton label="再試行" icon="refresh-cw" onPress={refresh} style={{ height: 'auto', minHeight: 52, marginTop: 16, paddingHorizontal: 24 }} />
        </EmptyState>
      </ScrollView>
    )}
    <ScreenHeader title={title} left={<HeaderBack label="Agent の詳細に戻る" onPress={onBack} />} />
  </KeyboardAvoidingView>;
}

export function useAgentListProps({ refreshing, refresh, error }: ListState, header: React.ReactNode, canRefresh = true) {
  const { theme } = useTheme();
  const { bottom } = useSafeAreaInsets();
  return {
    showsVerticalScrollIndicator: false, keyboardDismissMode: 'on-drag', keyboardShouldPersistTaps: 'handled',
    contentContainerStyle: { flexGrow: 1, width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 4, paddingBottom: bottom + 20 },
    refreshControl: <RefreshControl refreshing={refreshing} enabled={canRefresh} onRefresh={canRefresh ? refresh : undefined}
      tintColor={theme.fg2} colors={[theme.fg]} progressBackgroundColor={theme.surface} />,
    ListHeaderComponent: <>
      {error && <Notice tone="error" text={`${error}。前回の内容を表示しています。`} action="再試行" onAction={canRefresh ? refresh : undefined} style={{ marginBottom: 12 }} />}
      {header}
    </>,
  } as const;
}

export function ListSearch({ value, onChangeText, placeholder }: { value: string; onChangeText: (query: string) => void; placeholder: string }) {
  const { fontScale } = useWindowDimensions();
  return <SearchField value={value} onChangeText={onChangeText} placeholder={placeholder} height={Math.max(44, Math.ceil(26 * fontScale))} />;
}

export function NoMatches({ reset }: { reset: () => void }) {
  return <EmptyState icon="search" title="一致する項目はありません" style={emptyStyle}>
    <TextButton label="すべて表示" style={{ height: 'auto', minHeight: 48 }} onPress={() => { Keyboard.dismiss(); reset(); }} />
  </EmptyState>;
}
