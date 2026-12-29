// Pure view helpers for the model picker (#229 Phase 5a): scope wording (conversation / Agent default / app
// default), search, provider sections with the hidden models behind 「他のモデルを表示」, supported 思考の深さ
// pills and 「既定に戻す」 reset targets. No React Native imports (bun poc/test-model-picker.ts).
import type { ModelOptionProvider } from '../../../hermes/vendor/gateway-contract.generated';
import { matchesQuery } from '../../../hermes/connectors/connectors-format';
import type { ReasoningLevel } from '../../../storage/prefs-store';
import { effortLabels, shortModelName, toHermesEffort } from './api';
import { clampEffortToModel } from './effort';
import {
  partitionProviderModels, sortModelsNewestFirst, sortProviders, type ModelCuration,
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

/** What the page says about the scope it writes: the conversation, the Agent's default or the app's default. */
export function pickerScopeCopy(
  scope: PickerScope,
  opts: { agentName?: string; hasChatContext?: boolean } = {},
): PickerScopeCopy {
  const name = (opts.agentName ?? '').trim() || 'エージェント';
  if (scope === 'app') {
    return {
      scope, title: 'モデル', subtitle: '個別に選んでいないエージェントに使います',
      note: 'モデルは、アプリの既定、エージェントの既定、会話の順に決まり、後ろのものほど優先されます。',
      reset: null,
    };
  }
  if (scope === 'bot') {
    return {
      scope, title: 'モデル',
      subtitle: opts.hasChatContext ? `${name}との会話` : `${name}の既定。メインチャットと、これから作る会話に使います`,
      note: opts.hasChatContext
        ? `${name}の既定を変えます。メインチャットと、これから作る会話に使います。ほかのサイドチャットは、それぞれのモデルのままです。`
        : 'すでにあるサイドチャットは、それぞれのモデルのままです。',
      reset: { kind: 'app-default', label: 'アプリの既定に戻す' },
    };
  }
  return {
    scope, title: 'モデル', subtitle: `${name}との会話`,
    note: `次の返信から使います。${name}の既定は変わりません。`,
    reset: { kind: 'session-default', label: `${name}の既定に戻す` },
  };
}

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
  return matchesQuery(query, model, shortModelName(model), providerName, providerSlug);
}

export interface PickerGroup {
  provider: ModelOptionProvider;
  /** Rows shown now (all matches while searching, else the partition's visible rows). */
  visible: string[];
  /** Rows still behind 「他のモデルを表示」 (empty while searching or expanded). */
  hidden: string[];
  rest: number;
}

export interface PickerView {
  groups: PickerGroup[];
  emptySearch: boolean;
}

/** The provider list. The models in `keep` (the one in use) stay listed even when they are hidden. A search looks through every model of every provider
 *  (hidden / long-list collapsed rows too); without a search the existing hidden/featured partition applies. */
export function buildPickerView(input: {
  providers: readonly ModelOptionProvider[];
  prefs?: Partial<ModelCuration>;
  query?: string;
  expanded?: readonly string[];
  currentProvider?: string | null;
  keep?: readonly (ModelChoice | null | undefined)[];
}): PickerView {
  const prefs: ModelCuration = {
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
    const parts = ordered.map((provider) => {
      const part = partitionProviderModels(provider, prefs);
      const keep = part.hidden.filter((m) => input.keep?.some((k) => k?.provider === provider.slug && k.model === m));
      if (!keep.length) return { provider, ...part };
      const shown = new Set([...part.visible, ...keep]);
      return {
        provider, providerHidden: false,
        visible: sortModelsNewestFirst(provider.models ?? []).filter((m) => shown.has(m)),
        hidden: part.hidden.filter((m) => !shown.has(m)),
      };
    });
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
  return { groups, emptySearch: !!q && groups.length === 0 };
}

// ---- 思考の深さ (only the levels the effective model takes) ----

export interface EffortPill {
  level: ReasoningLevel;
  label: string;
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

// ---- 「既定に戻す」 ----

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
