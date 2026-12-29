// Backend naming and graceful capability gates for the optional nanoHermes features. Hermes Agent keeps every
// feature unchanged; a nanoHermes connection only offers a feature when runtime.describe advertises its capability.
import type { HermesSnapshot } from '../hermes/transport/client';
import type { BackendKind } from '../storage/auth-record';

export type BackendFeature = 'kanban' | 'groups' | 'display';

export const NANO_FEATURE_CAPABILITY: Record<BackendFeature, string> = {
  kanban: 'nanohermes.kanban',
  groups: 'nanohermes.groups',
  display: 'nanohermes.display',
};

/** Legacy Hermes Agent always supports the feature; nanoHermes must advertise the matching capability. */
export function supportsFeature(snap: Pick<HermesSnapshot, 'kind' | 'capabilities'>, feature: BackendFeature): boolean {
  if (snap.kind !== 'nanohermes') return true;
  const capabilities = Array.isArray(snap.capabilities) ? snap.capabilities : [];
  return capabilities.includes(NANO_FEATURE_CAPABILITY[feature]);
}

export interface FeatureUnavailableCopy { title: string; body: string }

export function featureUnavailableCopy(feature: BackendFeature): FeatureUnavailableCopy {
  if (feature === 'kanban') {
    return {
      title: 'このサーバーはタスクに対応していません',
      body: 'nanoHermes のこの接続では Kanban を利用できません。\n対応しているサーバーに切り替えてください。',
    };
  }
  if (feature === 'groups') {
    return {
      title: 'このサーバーはグループに対応していません',
      body: 'nanoHermes のこの接続ではグループチャットを利用できません。\n対応しているサーバーに切り替えてください。',
    };
  }
  return {
    title: 'このサーバーは画面に対応していません',
    body: 'nanoHermes のこの接続では画面の表示と操作を利用できません。\n対応しているサーバーに切り替えてください。',
  };
}

/** Compact label for a saved server row: Hermes / nanoHermes. */
export function backendKindLabel(kind: BackendKind | null | undefined): 'Hermes' | 'nanoHermes' {
  return kind === 'nanohermes' ? 'nanoHermes' : 'Hermes';
}

/** Longer server name used in status lines, diagnostics and probe results. */
export function serverBackendName(kind: BackendKind | null | undefined): 'Hermes Agent' | 'nanoHermes' {
  return kind === 'nanohermes' ? 'nanoHermes' : 'Hermes Agent';
}
