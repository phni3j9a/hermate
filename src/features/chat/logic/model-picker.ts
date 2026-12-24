// Pure view helpers for the model picker (#229 Phase 5a): scope wording (conversation / Agent default / app
// default), search, favourites at the top, provider sections behind 「ほかの N 件を表示」, supported 思考の深さ
// pills and 「既定に合わせる」 reset targets. No React Native imports (bun poc/test-model-picker.ts).
import type { ModelOptionProvider, ModelOptionsResult } from '../../../hermes/vendor/gateway-contract.generated';
import { matchesQuery } from '../../../hermes/connectors/connectors-format';
import type { ReasoningLevel } from '../../../storage/prefs-store';
import { effortLabels, toHermesEffort } from './api';
import { clampEffortToModel, modelEfforts } from './effort';
import {
  partitionProviderModels, sortModelsNewestFirst, sortProviders, usableModels,
  type ModelCuration, type PopoverItem,
} from './model-list';

export type PickerScope = 'app' | 'bot' | 'session';

export interface ModelChoice {
  model: string;
  provider: string;
}

export type PickerReset = { kind: 'session-default' | 'app-default'; label: string };

export type PickerScopeCopy =
  | { scope: 'app'; title: string; subtitle: string; note: string; reset: null }
  | { scope: 'bot'; title: string; subtitle: string; note: string; reset: PickerReset }
  | { scope: 'session'; title: string; subtitle: string; note: string; reset: PickerReset };

/** The mock's PAGES.model title/subtitle and the footer that keeps the three scopes apart. */
export function pickerScopeCopy(
  scope: PickerScope,
  opts: { agentName?: string; hasChatContext?: boolean } = {},
): PickerScopeCopy {
  const name = (opts.agentName ?? '').trim() || 'エージェント';
  if (scope === 'app') {
    return {
      scope, title: 'モデル', subtitle: '未設定のエージェントに使います',
      note: '新しいチャットから使われます。途中で変えるには、画面上のモデル名をタップします。',
      reset: null,
    };
  }
  if (scope === 'bot') {
    return {
      scope, title: 'モデル', subtitle: `${name}の、すべての新しい会話に使います`,
      note: opts.hasChatContext
        ? 'Agent の既定モデルです。この画面の変更は会話単位ではなく、メインチャットもこの既定に従います。'
        : 'Agent の既定モデルです。メインチャットはこの既定に従い、既存のサイドチャットはそれぞれのモデルのままです。',
      reset: { kind: 'app-default', label: 'アプリの既定に合わせる' },
    };
  }
  return {
    scope, title: 'モデル', subtitle: 'この会話だけに使います',
    note: 'このチャットの次の返信から使われます。エージェントの既定は変わりません。',
    reset: { kind: 'session-default', label: `${name}の既定に合わせる` },
  };
}

export const shortModelId = (model: string) => model.split('/').pop() || model;

export function locateModelChoice(
  providers: readonly ModelOptionProvider[],
  model?: string | null,
  provider?: string | null,
): ModelChoice | null {
  const m = model?.trim();
  if (!m) return null;
  const named = provider?.trim();
  if (named) return { model: m, provider: named };
  // A model id can exist under more than one provider; only fill the provider when it is unambiguous.
  const matches = providers.filter((row) => row.models?.includes(m));
  return { model: m, provider: matches.length === 1 ? matches[0].slug : '' };
}

export function sameModelChoice(a: ModelChoice | null, b: ModelChoice | null): boolean {
  return !!a && !!b && a.model === b.model && a.provider === b.provider;
}

export function modelHitsQuery(
  query: string,
  model: string,
  providerName?: string | null,
  providerSlug?: string | null,
): boolean {
  return matchesQuery(query, model, shortModelId(model), providerName, providerSlug);
}

export interface PickerGroup {
  provider: ModelOptionProvider;
  /** Rows shown now (all matches while searching, else the partition's visible rows). */
  visible: string[];
  /** Rows still behind 「ほかの N 件を表示」 (empty while searching or expanded). */
  hidden: string[];
  rest: number;
}

export interface PickerView {
  favorites: PopoverItem[];
  groups: PickerGroup[];
  emptySearch: boolean;
}

/** The provider list with the starred models at the top. A search looks through every model of every provider
 *  (hidden / long-list collapsed rows too); without a search the existing hidden/featured partition applies. */
export function buildPickerView(input: {
  providers: readonly ModelOptionProvider[];
  prefs?: Partial<ModelCuration>;
  query?: string;
  expanded?: readonly string[];
  currentProvider?: string | null;
}): PickerView {
  const prefs: ModelCuration = {
    favoriteModels: input.prefs?.favoriteModels ?? [],
    hiddenModels: input.prefs?.hiddenModels ?? [],
    hiddenProviders: input.prefs?.hiddenProviders ?? [],
  };
  const listed = input.providers.filter((p) => (p.models?.length ?? 0) > 0);
  const ordered = sortProviders(listed, input.currentProvider);
  const q = (input.query ?? '').trim();
  let groups: PickerGroup[];
  if (q) {
    groups = ordered.flatMap((provider) => {
      const models = sortModelsNewestFirst(
        (provider.models ?? []).filter((m) => modelHitsQuery(q, m, provider.name, provider.slug)),
      );
      return models.length ? [{ provider, visible: models, hidden: [], rest: 0 }] : [];
    });
  } else {
    const expanded = new Set(input.expanded ?? []);
    const parts = ordered.map((provider) => ({ provider, ...partitionProviderModels(provider, prefs) }));
    parts.sort((a, b) => Number(a.providerHidden) - Number(b.providerHidden)); // stable: empty providers last
    groups = parts.map((part) => {
      const open = expanded.has(part.provider.slug);
      const hidden = open ? [] : part.hidden;
      return {
        provider: part.provider,
        visible: open ? [...part.visible, ...part.hidden] : part.visible,
        hidden,
        rest: hidden.length,
      };
    });
  }
  const bySlug = new Map(listed.map((p) => [p.slug, p]));
  const favorites = q ? [] : prefs.favoriteModels.flatMap((ref): PopoverItem[] => {
    const provider = bySlug.get(ref.provider);
    if (!provider || provider.authenticated === false || !usableModels(provider).includes(ref.model)) return [];
    return [{ model: ref.model, provider: ref.provider, providerName: provider.name }];
  });
  return { favorites, groups, emptySearch: !!q && groups.length === 0 };
}

// ---- 思考の深さ (only the levels the effective model takes) ----

export interface EffortPill {
  level: ReasoningLevel;
  label: string;
}

export function effortPills(
  o: ModelOptionsResult,
  model?: string | null,
  provider?: string | null,
): EffortPill[] {
  return modelEfforts(o, model, provider).map((level) => ({ level, label: effortLabels[toHermesEffort(level)] }));
}

export function displayEffort(
  current: ReasoningLevel | null,
  allowed: readonly ReasoningLevel[],
  model?: string | null,
): ReasoningLevel | null {
  if (!current || !allowed.length) return null;
  return clampEffortToModel(current, allowed, model);
}

export type EffortState =
  | { kind: 'hidden' }
  | {
      kind: 'disabled';
      reason: 'offline' | 'needs-session' | 'loading' | 'error' | 'unsupported';
      message: string;
    }
  | { kind: 'ready'; options: EffortPill[]; selected: ReasoningLevel | null };

export interface ResolveEffortInput {
  scope: PickerScope;
  connected: boolean;
  /** A live session exists (a draft has none, so session-scoped 思考 cannot be written yet). */
  hasSession: boolean;
  loading: boolean;
  error: unknown;
  current: ReasoningLevel | null;
  allowed: readonly ReasoningLevel[];
  model?: string | null;
}

export function resolveEffortState(input: ResolveEffortInput): EffortState {
  if (input.scope === 'app') return { kind: 'hidden' };
  if (input.scope === 'session' && !input.hasSession) {
    return { kind: 'disabled', reason: 'needs-session', message: '最初のメッセージを送ると使えます' };
  }
  if (!input.connected) return { kind: 'disabled', reason: 'offline', message: 'サーバーに接続すると使えます' };
  if (input.loading) return { kind: 'disabled', reason: 'loading', message: '確認しています…' };
  if (input.error || !input.current) return { kind: 'disabled', reason: 'error', message: '思考の深さを確認できませんでした' };
  if (!input.allowed.length) {
    return { kind: 'disabled', reason: 'unsupported', message: 'このモデルは思考の深さに対応していません' };
  }
  const options = input.allowed.map((level) => ({ level, label: effortLabels[toHermesEffort(level)] }));
  return { kind: 'ready', options, selected: clampEffortToModel(input.current, input.allowed, input.model) };
}

// ---- 「既定に合わせる」 ----

export type ResetCheck =
  | { kind: 'ready'; target: ModelChoice }
  | { kind: 'blocked'; reason: 'unset' | 'same' | 'missing' | 'unknown-provider'; message: string };

export function checkResetTarget(
  kind: 'session-default' | 'app-default',
  current: ModelChoice | null,
  target: ModelChoice | null,
): ResetCheck {
  const session = kind === 'session-default';
  if (!current) {
    return { kind: 'blocked', reason: 'unset', message: session ? 'エージェントの既定を使用中' : 'アプリの既定を使用中' };
  }
  if (!target) {
    return { kind: 'blocked', reason: 'missing', message: session ? 'エージェントの既定を確認できません' : 'アプリの既定を確認できません' };
  }
  if (!target.provider?.trim()) {
    return {
      kind: 'blocked', reason: 'unknown-provider',
      message: session ? 'エージェントの既定のプロバイダーを確認できません' : 'アプリの既定のプロバイダーを確認できません',
    };
  }
  if (sameModelChoice(current, target)) {
    return { kind: 'blocked', reason: 'same', message: session ? 'エージェントの既定と同じです' : 'アプリの既定と同じです' };
  }
  return { kind: 'ready', target };
}
