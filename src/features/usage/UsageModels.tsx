import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { AppIcon, Card, FieldNote, PressableRow, Separator } from '../../components';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { formatCompactTokens, formatCost } from './logic';
import type { UsageModel } from './types';
import { UsageHeading } from './UsageControls';

const previewCount = 3;

function ModelRow({ model, byCost }: { model: UsageModel; byCost: boolean }) {
  const { theme } = useTheme();
  const share = Math.max(0, Math.min(1, byCost ? model.costShare : model.tokenShare));
  const percent = share > 0 && share < 0.01 ? '<1%' : share >= 0.995 && share < 1 ? '>99%' : `${Math.round(share * 100)}%`;
  const detail = { ...fontStyle(), ...TABULAR_NUMS, fontSize: 13, color: theme.fg2 };
  return (
    <View accessible style={{ paddingHorizontal: 16, paddingVertical: 14, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ flex: 1, ...fontStyle('600'), fontSize: 15, color: theme.fg }}>{model.model}</Text>
        <Text style={{ ...detail, ...fontStyle('600'), color: theme.fg }}>{percent}</Text>
      </View>
      <View style={{ height: 5, borderRadius: 3, backgroundColor: theme.fill2 }}>
        {share > 0 && <View style={{ height: 5, borderRadius: 3, minWidth: 2, width: `${share * 100}%`, backgroundColor: theme.blue }} />}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}>
        <Text style={detail}>推定 {formatCost(model.estimatedCost)}</Text>
        <Text style={detail}>{formatCompactTokens(model.tokens)} トークン</Text>
        <Text style={detail}>{model.sessions.toLocaleString('ja-JP')} セッション</Text>
      </View>
    </View>
  );
}

export function UsageModels({ models }: { models: UsageModel[] }) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const byCost = models.some(m => m.estimatedCost > 0);
  const toggle = expanded ? '折りたたむ' : `すべてのモデルを表示（${models.length}件）`;
  return (
    <View>
      <UsageHeading title="モデル別" note={byCost ? '推定コストの割合' : 'トークンの割合'} />
      <Card>
        {(expanded ? models : models.slice(0, previewCount)).map((model, i) => (
          <React.Fragment key={`${model.model}:${i}`}>
            {i > 0 && <Separator />}
            <ModelRow model={model} byCost={byCost} />
          </React.Fragment>
        ))}
        {models.length > previewCount && <>
          <Separator />
          <PressableRow accessibilityLabel={toggle} accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)}
            style={{ minHeight: 48, paddingHorizontal: 16, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Text style={{ flexShrink: 1, textAlign: 'center', ...fontStyle('500'), ...TABULAR_NUMS, fontSize: 14, color: theme.fg }}>{toggle}</Text>
            <View style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}><AppIcon name="chevron-down" size={16} color={theme.fg2} /></View>
          </PressableRow>
        </>}
      </Card>
      <View style={{ marginTop: 8 }}>
        <FieldNote>モデル別の数値は補助処理を含むため、上の合計と異なる場合があります。</FieldNote>
      </View>
    </View>
  );
}
