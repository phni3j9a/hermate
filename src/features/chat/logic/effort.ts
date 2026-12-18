import type { ModelCapabilities, ModelOptionsResult } from '../../../hermes/vendor/gateway-contract.generated';
import type { ReasoningLevel } from '../../../storage/prefs-store';

const three: ReasoningLevel[] = ['low', 'medium', 'high'];
const four: ReasoningLevel[] = [...three, 'xhigh'];
const five: ReasoningLevel[] = [...four, 'max'];
const ladder: ReasoningLevel[] = ['off', 'minimal', ...five, 'ultra'];

type Id = string | null | undefined;
const bare = (model: Id) => (model ?? '').trim().toLowerCase().split('/').pop()!;
const isK3 = (m: string) => /(?:^|[^a-z0-9])k3(?:[^a-z0-9]|$)/.test(m);
/** Hermes' declared roundings, ahead of nearest-weaker (reasoning_effort.py KIMI_K3 / GLM52 / GLM53 / DEEPSEEK_V4_OVERRIDES):
 *  K3's middle is high, and on these ladders xhigh asks for the top tier. */
const overrides = (m: string): Partial<Record<ReasoningLevel, ReasoningLevel>> =>
  isK3(m) ? { medium: 'high', xhigh: 'max' } : /^(?:glm-5[.-][23]|deepseek-(?:v4|r))/.test(m) ? { xhigh: 'max' } : {};
function familyLevels(m: string, p: string): ReasoningLevel[] {
  if (m.includes('claude')) {
    if (m.includes('haiku')) {
      const version = /claude[-_.]haiku[-_.](\d+)(?:[-_.](\d{1,2})(?=$|[-_.]))?/.exec(m);
      if (!version || +version[1] < 5 || (+version[1] === 5 && +(version[2] ?? 0) < 5)) return [];
    }
    if (/claude-(?:fable|mythos|opus-5[.-]5)/.test(m)) return five;
    if (/claude-(?:3|opus-4[.-][015]|sonnet-4[.-][05]|(?:opus|sonnet)-4-2025)/.test(m)) return ['off', ...four];
    if (/claude-(?:opus|sonnet)-4[.-]6/.test(m)) return ['off', ...three, 'max'];
    return ['off', ...five];
  }
  if (/^o[134]/.test(m)) return three;
  if (p === 'openai-codex' || /^gpt-(?:[56]|daybreak)/.test(m)) {
    if (/^(?:gpt-6-astra(?:-900k)?|gpt-6\.2-(?:astra|sol))$|^gpt-6\.1-sol/.test(m)) return five;
    if (m.includes('gpt-5.6') || /^gpt-6-(sol|luna)|^gpt-daybreak-blue-latest(?:-900k)?$/.test(m)) return ['off', ...five];
    return ['off', ...four];
  }
  if (/^gemini-4-(hydrogen|neon)/.test(m)) return four;
  if (m.startsWith('gemini-4')) return three;
  if (/^gemini-(2\.5|3)/.test(m)) return ['off', ...three];
  if (isK3(m)) return ['low', 'high', 'max'];
  if (m.startsWith('kimi') || p === 'moonshot') return three;
  if (/^glm-5[.-]2/.test(m)) return ['high', 'max'];
  if (/^glm-5[.-]3|^deepseek-(?:v4|r)/.test(m)) return [...three, 'max'];
  if (m.startsWith('grok')) return /^grok-4\.6(?:-|$)/.test(m.replaceAll('_', '-')) ? four : three;
  if (p === 'meta' || m.startsWith('muse')) return ['minimal', ...four];
  return ['off', 'minimal', ...five];
}

export function supportedEffortsForModel(model?: Id, provider?: Id, capabilities?: ModelCapabilities | null): ReasoningLevel[] {
  if (capabilities?.reasoning === false) return [];
  const levels = familyLevels(bare(model), (provider ?? '').trim().toLowerCase());
  return levels.filter(v => v !== 'off' || capabilities?.can_disable_reasoning !== false);
}

/** The level Hermes sends `model` for `current` (clamp_effort; `model` adds that family's declared roundings). */
export function clampEffortToModel(current: ReasoningLevel, allowed: readonly ReasoningLevel[], model?: Id): ReasoningLevel {
  if (allowed.includes(current)) return current;
  const up = overrides(bare(model))[current];
  if (up && allowed.includes(up)) return up;
  const enabled = ladder.filter(v => v !== 'off' && allowed.includes(v));
  return enabled.filter(v => ladder.indexOf(v) < ladder.indexOf(current)).pop() ?? enabled[0] ?? current;
}

/** The level to write after switching to *model*, or null when the current level already fits (or is unknown /
 *  the model takes no levels). Matches the saveDefaultModel clamp-on-model-change rule. */
export function clampedThinking(
  current: ReasoningLevel | null | undefined,
  allowed: readonly ReasoningLevel[],
  model?: Id,
): ReasoningLevel | null {
  if (current == null || !allowed.length) return null;
  const next = clampEffortToModel(current, allowed, model);
  return next === current ? null : next;
}

export function capabilitiesForModel(o: ModelOptionsResult, model: Id = o.model, provider: Id = model === o.model ? o.provider : undefined): ModelCapabilities | null {
  if (!model) return null;
  const p = provider ? o.providers.find(p => p.slug === provider) : o.providers.find(p => p.models?.includes(model));
  return p?.capabilities?.[model] ?? null;
}

/** The 思考 levels `model` takes, by what the model.options payload says about it. */
export const modelEfforts = (o: ModelOptionsResult, model: Id, provider: Id) =>
  supportedEffortsForModel(model, provider, capabilitiesForModel(o, model, provider));
