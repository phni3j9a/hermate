// The app's chat defaults live on the server, in the default profile's config (chatProfile); prefs keep a copy for
// the moments it cannot be read (offline, starting up). Home's model popover and the model picker both save here.
import type { ModelOptionsResult } from '../../hermes/vendor/gateway-contract.generated';
import { getPrefs, reasoningLevelOf, setDefaultReasoning, updatePrefs, type ReasoningLevel } from '../../storage/prefs-store';
import { invalidateModelOptions } from './hooks/useModelOptions';
import { chatProfile, setDefaultModel, setProfileReasoning, type ChatTransport } from './logic/api';
import { clampEffortToModel, modelEfforts } from './logic/effort';

/** The default 思考 here and, when `online`, on the server (rejects if the server write fails). */
export async function saveDefaultReasoning(client: ChatTransport, level: ReasoningLevel, online = true) {
  await setDefaultReasoning(level);
  if (online) await setProfileReasoning(client, chatProfile(), level);
}

/** The server's default model; once saved, its copy here, a 思考 the model takes (`effortFailed` when that write
 *  failed), and fresh model lists. */
export async function saveDefaultModel(
  client: ChatTransport, o: ModelOptionsResult, model: string, provider: string, confirmExpensive = false,
) {
  const r = await setDefaultModel(client, model, provider, { confirmExpensive });
  if (!r.ok) return r;
  await updatePrefs({ defaultModel: model });
  // read now, not when the pick began: a 思考 chosen while this saved stays when the model takes it
  const effort = reasoningLevelOf(getPrefs());
  const next = clampEffortToModel(effort, modelEfforts(o, model, provider), model);
  const effortFailed = next !== effort && !(await saveDefaultReasoning(client, next).then(() => true, () => false));
  await invalidateModelOptions();
  return { ...r, effortFailed };
}
