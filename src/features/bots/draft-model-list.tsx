// The new-Agent model sheet (#227): the same draft model picker BotEdit has always used for its
// create form. Lists the server default first, usable models newest-first per provider, and hidden
// / unavailable models behind 「他のモデルを表示」.
import React, { useState } from 'react';
import { FlatList, View, useWindowDimensions } from 'react-native';
import { BotIcon } from './bot-icons';
import { BrandMark, Spinner } from '../../components';
import { SheetRow } from '../groups/group-parts';
import { useModelOptions } from '../chat/hooks/useModelOptions';
import { shortModelName } from '../chat/logic/api';
import { partitionProviderModels, sortProviders } from '../chat/logic/model-list';
import { usePrefs } from '../../storage/prefs-store';

export type ModelChoice = { model: string; provider: string };

export function DraftModelList({ choice, pick }: { choice: ModelChoice | null; pick: (c: ModelChoice | null) => void }) {
  const options = useModelOptions();
  const prefs = usePrefs();
  const { height } = useWindowDimensions();
  const [all, setAll] = useState(false);
  // as the model picker: newest first, hidden and unavailable models (and providers with nothing usable) behind 他のモデルを表示
  const groups = sortProviders(options.providers.filter((p) => p.models?.length), options.provider)
    .map((p) => ({ p, ...partitionProviderModels(p, prefs) }))
    .sort((a, b) => +a.providerHidden - +b.providerHidden);
  const models = groups.flatMap(({ p, visible, hidden }) => [...visible, ...(all ? hidden : [])].map((model) => ({ model, provider: p.slug, name: p.name })));
  if (choice && !models.some((m) => m.model === choice.model && m.provider === choice.provider))
    models.unshift({ ...choice, name: options.providers.find((p) => p.slug === choice.provider)?.name ?? choice.provider });
  const listed = new Set(models.map((m) => `${m.provider}\0${m.model}`));
  const rest = groups.reduce((n, g) => n + g.hidden.filter((m) => !listed.has(`${g.p.slug}\0${m}`)).length, 0);
  return (
    <FlatList showsVerticalScrollIndicator={false} style={{ maxHeight: height * 0.55 }} data={models} keyExtractor={(m) => `${m.provider}:${m.model}`}
      ListHeaderComponent={<SheetRow lead={<BotIcon name="cpu" size={20} />} title="既定のモデル" checked={!choice} onPress={() => pick(null)} />}
      ListEmptyComponent={options.loading ? <View style={{ height: 52, justifyContent: 'center' }}><Spinner size={18} /></View>
        : <SheetRow lead={<BotIcon name="rotate-cw" size={20} />} title="モデルを再読み込み" onPress={() => void options.refresh()} />}
      ListFooterComponent={rest ? <SheetRow lead={<BotIcon name="chevron-down" size={20} />} title={`他のモデルを表示（${rest}件）`} onPress={() => setAll(true)} /> : undefined}
      renderItem={({ item }) => <SheetRow lead={<BrandMark slug={item.provider} name={item.name} size={22} />} title={shortModelName(item.model)} sub={item.name}
        checked={choice?.model === item.model && choice?.provider === item.provider} onPress={() => pick(item)} />} />
  );
}
