import type { ModelOptionsResult, ProfileModelPin, ProfileRow } from '../../../hermes/vendor/gateway-contract.generated';
import type { ModelRef } from '../../../storage/model-ref';
import { shortModelName } from './api';

type BotModel =
  | { state: 'selected'; choice: ModelRef }
  | { state: 'loading' | 'error' | 'unset'; choice: null };

/** profiles.list omits sibling Bots' pins as empty strings. Only a completed profile read can establish "unset". */
export function resolveBotModel(
  options: ModelOptionsResult & { ready: boolean; error: string | null },
  row?: Pick<ProfileRow, 'model' | 'provider'>,
  pin?: ProfileModelPin,
): BotModel {
  const sources = [options, { model: pin?.default, provider: pin?.provider }, row];
  const model = sources.map(s => s?.model?.trim()).find(Boolean);
  if (!model) return { state: options.error ? 'error' : options.ready ? 'unset' : 'loading', choice: null };

  // Keep the pair together. A missing provider must not select the first of several identically named models.
  let provider = sources.find(s => s?.model?.trim() === model && s.provider?.trim())?.provider?.trim();
  if (!provider) {
    const matches = options.providers.filter(p => p.models?.includes(model));
    if (matches.length === 1) provider = matches[0].slug;
  }
  return { state: 'selected', choice: { model, provider: provider ?? '' } };
}

export function botModelLabel(current: BotModel): string {
  switch (current.state) {
    case 'selected': return shortModelName(current.choice.model);
    case 'unset': return '既定のモデル';
    case 'loading': return '確認中…';
    case 'error': return '取得できません';
  }
}
