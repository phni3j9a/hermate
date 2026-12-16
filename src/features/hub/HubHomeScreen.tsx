import React, { useContext, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, useNativeGesture } from 'react-native-gesture-handler';
import {
  AppIcon, Card, ConfirmDialog, PillButton, ScreenHeader, Tap, TextButton, useDockPad, useHeaderPad, useTabAttention,
} from '../../components';
import { featureLink, hubAttention, type FeatureId } from '../../navigation/hub-layout';
import { LayoutEdit } from '../../navigation/hub-mode';
import type { HubStackScreenProps } from '../../navigation/types';
import { resetNavLayout, usePrefs } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { AttentionDot, FEATURES, moveLayout, useLayoutMenu } from './HubControls';
import { HubSearch } from './HubSearch';
import { CardPlaceholder, ReorderCell, useReorder } from './ReorderCell';

const GAP = 12;

const onMove = (from: number, to: number) => moveLayout('hubCardOrder', from, to);

export function HubHomeScreen({ navigation }: HubStackScreenProps<'HubHome'>) {
  const { theme } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const { mode, setMode } = useContext(LayoutEdit);
  const top = useHeaderPad(), bottom = useDockPad(mode ? 'dockt' : 'dock');
  const editing = mode === 'cards';
  const [reset, setReset] = useState(false);
  const { pinnedTabs, hubCardOrder } = usePrefs();
  const attention = hubAttention(pinnedTabs, useTabAttention());
  const menu = useLayoutMenu('cards');
  const open = (id: FeatureId) => navigation.navigate('Main', featureLink(pinnedTabs, id));
  const done = () => setMode(null);
  // Use the tallest measured label for every row; invalidate it when wrapping changes.
  const [measure, setMeasure] = useState({ width, fontScale, height: 24 });
  const labelHeight = measure.width === width && measure.fontScale === fontScale ? measure.height : 24;
  const cardWidth = (width - 32 - GAP) / 2, cardHeight = 96 + labelHeight;
  const [dragging, setDragging] = useState(false);
  const scroll = useNativeGesture();
  const drag = useReorder(editing, hubCardOrder, cardWidth + GAP, cardHeight + GAP, onMove, setDragging);
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <HubSearch editing={!!mode}>
      <GestureDetector gesture={scroll}>
      <ScrollView scrollEnabled={!dragging} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: bottom }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP,
          height: editing ? Math.ceil(hubCardOrder.length / 2) * (cardHeight + GAP) - GAP : undefined }}>
          {editing && <CardPlaceholder drag={drag} gap={GAP} />}
          {hubCardOrder.map((id, index) => {
            const feature = FEATURES[id];
            const pinned = pinnedTabs.includes(id);
            const waiting = id === 'bots' && attention;
            const label = `${feature.label}${pinned ? '、ピン留め済み' : ''}${waiting ? '、要対応あり' : ''}`;
            const card = (
                <Card>
                  <View style={{ padding: 16, gap: 20, minHeight: cardHeight, justifyContent: 'space-between' }}>
                    <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.blue_t, alignItems: 'center', justifyContent: 'center' }}>
                      <View>
                        <AppIcon name={feature.rest} size={24} strokeWidth={2} color={theme.blue} />
                        {waiting && <AttentionDot border={theme.blue_t} />}
                      </View>
                    </View>
                    {(editing || pinned) && <View style={{ position: 'absolute', top: 14, right: 14 }}>
                      <AppIcon name={editing ? 'grip-horizontal' : 'pin'} size={editing ? 18 : 16} color={theme.fg2} />
                    </View>}
                    <Text style={{ color: theme.fg, fontSize: 16, lineHeight: 24, ...fontStyle('600') }}
                      onLayout={({ nativeEvent: { layout: { height } } }) => setMeasure(prev => ({ width, fontScale,
                        height: Math.max(height, prev.width === width && prev.fontScale === fontScale ? prev.height : 24) }))}>
                      {feature.label}
                    </Text>
                  </View>
                </Card>
            );
            return editing ? (
              <ReorderCell key={id} drag={drag} index={index} width={cardWidth} height={cardHeight} scroll={scroll}
                accessibilityRole="button" accessibilityLabel={label}>{card}</ReorderCell>
            ) : (
              <Tap key={id} style={{ width: cardWidth }} accessibilityLabel={label}
                {...(mode ? {} : menu.actions(id, index % 2 === 1))} onPress={mode ? undefined : () => open(id)}>{card}</Tap>
            );
          })}
        </View>
        {editing && <TextButton label="初期設定に戻す" style={{ alignSelf: 'center', height: 48, marginTop: 8 }} onPress={() => setReset(true)} />}
      </ScrollView>
      </GestureDetector>
      <ScreenHeader title={editing ? '並べ替え' : 'ハブ'} right={editing ? <PillButton label="完了" onPress={done} /> : null} />
      </HubSearch>
      {menu.popover}
      <ConfirmDialog visible={reset && editing} title="配置を戻しますか？" body={'タブをチャット、ボット、ハブに、\nカードを最初の順番に戻します。'}
        confirmLabel="戻す" confirmIcon="refresh-cw" onCancel={() => setReset(false)}
        onConfirm={() => { setReset(false); done(); void resetNavLayout().catch(() => {}); }} />
    </View>
  );
}
