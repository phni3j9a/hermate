import { useMemo } from 'react';
import { useHermesClient } from '../../hermes/client-context';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import type { ProfilesConfigureResult, ProfilesSetAssetResult } from '../../hermes/vendor/gateway-contract.generated';
import {
  BOT_META_KEY, BotMetaError, type BotMeta, botProfileIdentity, displayName, PROFILE_NAME_PROBLEMS, profileNameProblem, readBotMeta, saveBotMeta,
} from '../../hermes/bots/bot-meta';
import { deleteProfileViaHttp, type ProfileDeleteOutcome } from '../../hermes/bots/profile-delete';
import { GuardError } from './guard-message';
import { invalidateAvatar } from './use-bot';

export { GuardError, guardMessage } from './guard-message';
export function useBotActions() {
  const client = useHermesClient();
  return useMemo(() => {
    const listProfiles = () => client.refreshProfiles();
    const sendConfig = (p: Record<string, unknown>) => client.writeRpc<ProfilesConfigureResult>('profiles.configure', p);
    async function saveMeta(profile: string, patch: Partial<BotMeta>) {
      const next = await saveBotMeta({ listProfiles, configure: sendConfig }, profile, patch);
      await listProfiles();
      return next;
    }
    return { saveMeta,
      async configure(profile: string, params: Record<string, unknown>) {
        const sections: Record<string, keyof ProfilesConfigureResult['applied']> = { provider: 'model', disabled_skills: 'skills', enabled_toolsets: 'toolsets', enabled_mcp_servers: 'mcp_servers' };
        const apply = async (p: Record<string, unknown>) => {
          const res = await sendConfig({ ...p, name: profile });
          if (res.applied?.ui_meta_conflicts) return res;
          for (const k of Object.keys(p)) {
            if (['profile', 'name', 'confirm_expensive_model', 'ui_meta_expected_revisions'].includes(k)) continue;
            if (res.applied?.[sections[k] ?? k as keyof typeof res.applied] !== true) throw new BotMetaError('not_applied');
          }
          return res;
        };
        const namespaces = params.ui_meta;
        if (namespaces && typeof namespaces === 'object' && BOT_META_KEY in namespaces) {
          const patch = namespaces[BOT_META_KEY];
          if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error('Invalid metadata');
          await saveBotMeta({ listProfiles, configure: cas => apply({ ...params, ...cas, ui_meta: { ...namespaces, ...cas.ui_meta as object } }) }, profile, { ...patch });
        } else if ((await apply(params)).applied?.ui_meta_conflicts) throw new BotMetaError('conflict');
        await listProfiles();
      },
      /** Only the profile: its metadata is saveMeta's, so a create that fails after this is resumed, not repeated. */
      async createBot({ name, description, soul }: { name: string; description: string; soul: string }) {
        const { slug } = botProfileIdentity(name);
        const problem = profileNameProblem(slug, client.getSnapshot().profiles.map((r) => r.name));
        if (problem) throw Error(PROFILE_NAME_PROBLEMS[problem]);
        await client.writeRpc('profiles.create', { name: slug, description, soul, clone_channels: false });
        return slug;
      },
      async duplicateBot(profile: string) {
        const rows = await listProfiles(), row = rows.find(r => r.name === profile);
        if (!row) throw new BotMetaError('missing');
        const { shape, color, outline, custom, imageKind } = readBotMeta(row);
        for (let i = 2; i <= 99; i++) {
          const suffix = '-'+i, name = profile.slice(0, 64-suffix.length)+suffix;
          if (rows.some(r => r.name === name)) continue;
          await client.writeRpc('profiles.create', { name, clone_from: profile, clone_channels: false, description: row.description ?? '' });
          await saveMeta(name, { title: displayName(row)+' (コピー)', shape, color, outline, custom, imageKind, created: undefined });
          return name;
        }
        throw Error('No free profile name');
      },
      async deleteBot(profile: string): Promise<ProfileDeleteOutcome> {
        if (TEST_PROFILE_ONLY) throw new GuardError('delete');
        const outcome = await deleteProfileViaHttp(client, profile);
        invalidateAvatar(profile);
        // A failed roster refresh must not turn a completed DELETE into a retry (or hide its recovery command).
        await listProfiles().catch(() => undefined);
        return outcome;
      },
      async setAvatar(profile: string, dataUrl: string | null) {
        const res = await client.writeRpc<ProfilesSetAssetResult>('profiles.set_asset', { name: profile, asset: 'avatar', ...(dataUrl === null ? { clear: true } : { data: dataUrl }) });
        if (res.ok === false) throw Error('Avatar not saved');
        invalidateAvatar(profile); await listProfiles();
      },
    };
  }, [client]);
}
