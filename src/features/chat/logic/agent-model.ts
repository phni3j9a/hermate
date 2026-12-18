// Agent default model saves shared by the Model & Thinking sheet (main chat) and the bot-scope ModelPicker:
// save the model, clamp the Agent's thinking to what the new model takes and write the clamped level with the
// same rollback semantics. The model write may ask for expensive-model confirmation first; on `ok: false` nothing
// else is written and the caller shows its confirm dialog.
import type { ModelOptionsResult } from '../../../hermes/vendor/gateway-contract.generated';
import type { ReasoningLevel } from '../../../storage/prefs-store';
import { getProfileReasoning, setBotModel, setProfileReasoning, type ChatTransport } from './api';
import { clampedThinking, modelEfforts } from './effort';

export interface AgentModelChoice {
  model: string;
  provider: string;
}

export type AgentModelSaveResult =
  | { ok: false; confirmRequired: true; confirmMessage: string }
  | { ok: true; clamped: ReasoningLevel | null; effortFailed: boolean };

export interface AgentModelSaveOptions {
  confirmExpensive?: boolean;
  /** Live runtime session id so get/set reasoning reach the open session (as BotDetail does). */
  sessionId?: string;
  /** Known current level (the sheet's live state). Omitted → read via getProfileReasoning with `sessionId`. */
  currentReasoning?: ReasoningLevel | null;
  /** Called before the clamped level is written (optimistic UI), and on failure to roll it back. */
  onReasoningWrite?: (level: ReasoningLevel) => void;
  onReasoningRollback?: (previous: ReasoningLevel | null) => void;
}

export async function saveAgentModel(
  client: ChatTransport,
  profile: string,
  choice: AgentModelChoice,
  options: ModelOptionsResult,
  opts: AgentModelSaveOptions = {},
): Promise<AgentModelSaveResult> {
  const result = await setBotModel(client, profile, choice.model, choice.provider, {
    confirmExpensive: opts.confirmExpensive,
  });
  if (!result.ok) return result;
  let current = opts.currentReasoning;
  if (current === undefined) {
    current = await getProfileReasoning(client, profile, opts.sessionId).catch(() => null);
  }
  const clamped = clampedThinking(current ?? null, modelEfforts(options, choice.model, choice.provider), choice.model);
  let effortFailed = false;
  if (clamped) {
    opts.onReasoningWrite?.(clamped);
    try {
      await setProfileReasoning(client, profile, clamped, opts.sessionId);
    } catch {
      opts.onReasoningRollback?.(current ?? null);
      effortFailed = true;
    }
  }
  return { ok: true, clamped, effortFailed };
}
