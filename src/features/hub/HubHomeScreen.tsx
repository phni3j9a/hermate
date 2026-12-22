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
import { CARD_BODY, useHubFacts } from './HubCards';
import { AttentionDot, FEATURES, moveLayout, useLayoutMenu } from './HubControls';
import { HubSearch } from './HubSearch';
import { CardPlaceholder, ReorderCell, useReorder } from './ReorderCell';

const GAP = 12;
const LABEL_HEIGHT = 22;

const onMove = (from: number, to: number) => moveLayout('hubCardOrder', from, to);

export function HubHomeScreen({ navigation }: HubStackScreenProps<'HubHome'>) {
  const { theme } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const { mode, setMode } = useContext(LayoutEdit);
  const editing = mode === 'cards';
  const top = useHeaderPad(editing ? undefined : 16), bottom = useDockPad(mode ? 'dockt' : 'dock');
  const [reset, setReset] = useState(false);
  const { pinnedTabs, hubCardOrder } = usePrefs();
  const attention = hubAttention(pinnedTabs, useTabAttention());
  const menu = useLayoutMenu('cards');
  const open = (id: FeatureId) => navigation.navigate('Main', featureLink(pinnedTabs, id));
  const done = () => setMode(null);
  // Use the tallest measured label for every row; invalidate it when wrapping changes.
  const [measure, setMeasure] = useState({ width, fontScale, height: LABEL_HEIGHT });
  const labelHeight = measure.width === width && measure.fontScale === fontScale ? measure.height : LABEL_HEIGHT;
  const cardWidth = (width - 32 - GAP) / 2, cardHeight = 32 + 14 + labelHeight + Math.round(CARD_BODY * Math.max(1, fontScale));
  const facts = useHubFacts(cardWidth);
  const [dragging, setDragging] = useState(false);
  const scroll = useNativeGesture();
  const drag = useReorder(editing, hubCardOrder, cardWidth + GAP, cardHeight + GAP, onMove, setDragging);
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <HubSearch editing={!!mode}>
      <GestureDetector gesture={scroll}>
      <ScrollView scrollEnabled={!dragging} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: top, paddingBottom: bottom }}>
        {editing ? null : <Text accessibilityRole="header" style={{ marginBottom: 14, paddingHorizontal: 4, color: theme.fg, fontSize: 34, lineHeight: 42, letterSpacing: -0.6, ...fontStyle('700') }}>Hub</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP,
          height: editing ? Math.ceil(hubCardOrder.length / 2) * (cardHeight + GAP) - GAP : undefined }}>
          {editing && <CardPlaceholder drag={drag} gap={GAP} />}
          {hubCardOrder.map((id, index) => {
            const feature = FEATURES[id];
            const pinned = pinnedTabs.includes(id);
            const waiting = id === 'agents' && attention;
            const label = `${feature.label}${facts[id].words ? `、${facts[id].words}` : ''}${pinned ? '、ピン留め済み' : ''}${waiting ? '、要対応あり' : ''}`;
            const card = (
              <Card style={{ boxShadow: editing ? undefined : theme.elevSoft }}>
                <View style={{ padding: 16, height: cardHeight, justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'space-between' }}>
                    <Text style={{ flexShrink: 1, color: theme.fg, fontSize: 16, lineHeight: LABEL_HEIGHT, ...fontStyle('600') }}
                      onLayout={({ nativeEvent: { layout: { height } } }) => setMeasure(prev => ({ width, fontScale,
                        height: Math.max(height, prev.width === width && prev.fontScale === fontScale ? prev.height : LABEL_HEIGHT) }))}>
                      {feature.label}
                    </Text>
                    <View style={{ alignSelf: 'flex-start' }}>
                      <AppIcon name={editing ? 'grip-horizontal' : feature.rest} size={20} strokeWidth={1.9} color={theme.fg2} />
                      {waiting && !editing && <AttentionDot border={theme.surface} />}
                    </View>
                  </View>
                  {facts[id].body}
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
      {editing && <ScreenHeader title="並べ替え" right={<PillButton label="完了" onPress={done} />} />}
      </HubSearch>
      {menu.popover}
      <ConfirmDialog visible={reset && editing} title="配置を戻しますか？" body={'タブを Agents、Connectors、Hub に、\nカードを最初の順番に戻します。'}
        confirmLabel="戻す" confirmIcon="refresh-cw" onCancel={() => setReset(false)}
        onConfirm={() => { setReset(false); done(); void resetNavLayout().catch(() => {}); }} />
    </View>
  );
}
