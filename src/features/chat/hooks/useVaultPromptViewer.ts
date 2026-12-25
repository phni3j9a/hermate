// Registers the open BotChat as the one viewer of its runtime session for agent-initiated vault prompts
// (vault.unlock_prompt / vault.save_login / vault.code). A blur, session switch, read-only switch or unmount
// releases the card locally and abstains on the wire (a 4404 decline), so another viewer's prompt is never stolen.
import { useIsFocused } from '@react-navigation/native';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { vaultPromptStore, type VaultPromptInfo } from '../logic/vault-prompts';

export function useVaultPromptViewer(profile: string, sessionId: string | null, writable: boolean) {
  const focused = useIsFocused();
  const viewer = useRef<object>({}).current;
  useLayoutEffect(() => {
    vaultPromptStore.registerViewer(viewer, profile);
    return () => { vaultPromptStore.removeViewer(viewer); };
  }, [viewer, profile]);
  // Only a successful resume/create may bind a runtime id, never a focus change after disconnect.
  useLayoutEffect(() => {
    vaultPromptStore.updateViewer(viewer, { profile, focused, writable });
  }, [viewer, profile, focused, writable]);
  const snapshot = useSyncExternalStore(vaultPromptStore.subscribe, vaultPromptStore.getSnapshot);
  const prompt = focused && writable
    ? snapshot.prompts.find((p) => p.viewer === viewer && p.sessionId === sessionId && p.profile === profile) ?? null
    : null;
  const answer = (request: VaultPromptInfo, value: string) => {
    if (!vaultPromptStore.getSnapshot().prompts.includes(request)) return 'gone';
    return value ? vaultPromptStore.respond(request.id, viewer, value) : vaultPromptStore.cancel(request.id, viewer);
  };
  return { viewer, prompt, answer };
}
