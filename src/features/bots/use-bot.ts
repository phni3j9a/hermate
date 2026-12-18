import { onAccountChange } from '../../storage/account-data';
import { useEffect, useSyncExternalStore } from 'react';
import { useAuthState, useHermesClient, useProfiles } from '../../hermes/client-context';
import type { ProfileRow } from '../../hermes/transport/client';
import type { ProfilesGetAssetResult } from '../../hermes/vendor/gateway-contract.generated';
import { readBotMeta, faceKeyOf, displayName, botTag, type BotMeta } from '../../hermes/bots/bot-meta';

export function useBot(profile: string) {
  const row = useProfiles().find(r => r.name === profile);
  const meta = readBotMeta(row), fallback = row ?? { name: profile, path: '' };
  return { row, meta, name: displayName(fallback, meta), tag: botTag(fallback, meta), face: faceKeyOf(fallback, meta) };
}
/** Each open BotChat's live session by profile: a 思考 change from BotDetail / BotEdit reaches its running agent at once.
 *  Only the main (canonical) conversation is set here; side chats hold their runtime session below. */
export const liveBotSession = new Map<string, string>();
/** Runtime session ids currently held by an open BotChat (main, side or promoted draft), by profile. */
const heldBotSessions = new Map<string, Set<string>>();
/** An open BotChat holds this runtime session: the Inbox's temporary resume must not detach it. */
export function holdBotSession(profile: string, id: string) {
  const set = heldBotSessions.get(profile) ?? new Set<string>();
  set.add(id);
  heldBotSessions.set(profile, set);
}
export function releaseBotSession(profile: string, id: string) {
  const set = heldBotSessions.get(profile);
  if (!set) return;
  set.delete(id);
  if (!set.size) heldBotSessions.delete(profile);
}
export function holdsBotSession(profile: string, id: string): boolean {
  return heldBotSessions.get(profile)?.has(id) ?? false;
}
interface Entry { profile: string; uri?: string }
const cache = new Map<string, Entry>();
onAccountChange(() => { cache.clear(); liveBotSession.clear(); heldBotSessions.clear(); });
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
function notify() { for (const l of listeners) l(); }
export function invalidateAvatar(name: string) {
  for (const [key, entry] of cache) if (entry.profile === name) cache.delete(key);
  notify();
}
export function useBotAvatar(row?: ProfileRow, meta?: BotMeta): string | undefined {
  const client = useHermesClient(), { origin, username } = useAuthState();
  const name = row?.has_avatar && (meta ?? readBotMeta(row)).imageKind !== 'shape' ? row.name : undefined;
  const key = JSON.stringify([origin, username, name]);
  const entry = useSyncExternalStore(subscribe, () => cache.get(key));
  useEffect(() => {
    if (!name || cache.has(key)) return;
    const pending = { profile: name }; cache.set(key, pending); notify();
    void client.readRpc<ProfilesGetAssetResult>('profiles.get_asset', { name, asset: 'avatar' }).then(({ data }) => {
      if (cache.get(key) === pending) { cache.set(key, { profile: name, uri: data ?? undefined }); notify(); }
    }).catch(() => { /* Retry after remount (without an immediate request loop). */
      if (cache.get(key) === pending) cache.delete(key);
    });
  }, [client, name, key, entry]);
  return entry?.uri;
}
