// Ask inline results panel (#227): the send-target switch for non-groups plus the top past conversations,
// connectors and settings, and 「ほかN件をすべて見る」 to the full BotSearchScreen. It sits above the ink dock
// and shrinks on small screens / above the keyboard with its own scroll area.
import React, { useCallback, useRef } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { PressableRow, Spinner, Tap, useDockFoot, useKeyboardHeight } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { ConversationRow, LinkRow } from './SearchRows';
import { inlineResults, type UnifiedItem } from './search-unified';
import { useUnifiedSearch } from './use-unified-search';
import { BotIcon } from './bot-icons';

export interface AskResultsProps {
  query: string;
  side: boolean;
  showSideChoice: boolean;
  onSideChange: (side: boolean) => void;
  onOpen: (item: UnifiedItem) => void;
  onShowAll: () => void;
  dockHeight: number;
  onBounds?: (top: number, height: number) => void;
}

export function AskResults({
  query, side, showSideChoice, onSideChange, onOpen, onShowAll, dockHeight, onBounds,
}: AskResultsProps) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const { height: windowHeight } = useWindowDimensions();
  const { results, loading, warning } = useUnifiedSearch(true, query);
  const inline = inlineResults(results);
  const now = new Date();
  const bottom = keyboard || foot;
  const maxList = Math.max(144, Math.min(Math.round(windowHeight * 0.52), windowHeight - bottom - dockHeight - 20));
  const panelRef = useRef<React.ComponentRef<typeof View>>(null);
  const report = useCallback(() => {
    panelRef.current?.measureInWindow?.((_x, y, _w, h) => {
      if (Number.isFinite(y) && Number.isFinite(h)) onBounds?.(y, h);
    });
  }, [onBounds]);

  return (
    <View
      ref={panelRef}
      onLayout={report}
      pointerEvents="box-none"
      style={{
        position: 'absolute', zIndex: 8, left: 12, right: 12, bottom: bottom + dockHeight + 8,
        maxHeight: maxList, padding: 8, borderRadius: 24, backgroundColor: theme.surface,
        boxShadow: theme.elev2,
      }}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        style={{ maxHeight: maxList - 16 }}
      >
        {showSideChoice ? (
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="どの会話に送るか"
            style={{ flexDirection: 'row', marginBottom: 4, borderRadius: 22, backgroundColor: theme.fill }}
          >
            {[
              { value: false, label: 'メインチャットに送る' },
              { value: true, label: '別の会話で送る' },
            ].map((option) => {
              const on = side === option.value;
              return (
                <Tap
                  key={option.label}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={option.label}
                  onPress={() => onSideChange(option.value)}
                  style={{
                    flex: 1, height: 44, paddingHorizontal: 4, borderRadius: 22,
                    alignItems: 'center', justifyContent: 'center',
                    backgroundColor: on ? theme.surface : 'transparent',
                    boxShadow: on ? theme.elevSoft : undefined,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    style={{ ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: on ? theme.fg : theme.fg2 }}
                  >
                    {option.label}
                  </Text>
                </Tap>
              );
            })}
          </View>
        ) : null}

        {warning ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{ paddingHorizontal: 8, paddingVertical: 4, ...fontStyle(), fontSize: 12, lineHeight: 18, color: theme.fg2 }}
          >
            {warning}
          </Text>
        ) : null}

        {inline.conversations.map((item) => (
          <ConversationRow key={item.key} item={item} query={query} now={now} compact onPress={() => onOpen(item)} />
        ))}
        {inline.links.map((item) => (
          <LinkRow key={item.key} item={item} query={query} compact onPress={() => onOpen(item)} />
        ))}

        {loading && inline.shown === 0 ? (
          <View accessible accessibilityLabel="検索しています" style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8 }}>
            <Spinner size={16} />
            <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>検索しています…</Text>
          </View>
        ) : null}

        {!loading && inline.shown === 0 && inline.total === 0 ? (
          <Text style={{ paddingHorizontal: 8, paddingVertical: 12, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
            一致する会話・連携・設定はありません
          </Text>
        ) : null}

        {inline.remaining > 0 ? (
          <PressableRow
            accessibilityLabel={`ほか${inline.remaining}件をすべて見る`}
            onPress={onShowAll}
            style={{ minHeight: 52, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}
          >
            <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="search" size={19} strokeWidth={2.1} color={theme.fg2} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                {`ほか${inline.remaining}件をすべて見る`}
              </Text>
            </View>
            <BotIcon name="chevron-right" size={16} strokeWidth={2.2} color={theme.fg2} />
          </PressableRow>
        ) : null}
      </ScrollView>
    </View>
  );
}
