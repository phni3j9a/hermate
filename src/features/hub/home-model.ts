// Pure summary logic for the Hub screen (#222, design/mock/js/hub.js): where each section's すべて goes, the
// top two usage meters, connected apps / attention counts and the manager label. No React Native imports so
// bun poc/test-hub-home.ts can drive it.
import { appBadge, linkedApps, mcpBadge, mcpPhase, type AppItem } from '../../hermes/connectors/connectors-format';
import type { McpServerRuntimeRow, McpServerSummary } from '../../hermes/vendor/gateway-contract.generated';
import type { VaultSourceRow } from '../../hermes/vault/vault-api';
import type { FeatureId, HubSectionId } from '../../navigation/hub-layout';
import { meterColorIndex } from '../rate-limits/colors';
import { focusWindows, resetCountdown, type RateProvider } from '../rate-limits/logic';

export type HubSectionLink =
  | { kind: 'feature'; feature: FeatureId }
  | { kind: 'root'; route: 'Vault' | 'Providers' };

/** すべて: pinnable roots go through featureLink, the other sections open their root detail screen. */
export const HUB_SECTION_LINK: Record<HubSectionId, HubSectionLink> = {
  limits: { kind: 'feature', feature: 'limits' },
  connect: { kind: 'feature', feature: 'connect' },
  vault: { kind: 'root', route: 'Vault' },
  brains: { kind: 'root', route: 'Providers' },
  app: { kind: 'feature', feature: 'setup' },
};

export interface HubLimitMeter {
  key: string;
  provider: string;
  label: string;
  percent: number;
  reset: string;
  low: boolean;
  /** Stable provider/window palette slot; identical in the Limits page regardless of order or filter. */
  colorIndex: number;
}

/** The mock's `.tr` line: "3時間12分後にリセット", or a short status when the reset is imminent / overdue. */
export function hubResetLabel(resetsAtMs: number, now: number): string {
  const reset = resetCountdown(resetsAtMs, now);
  if (reset === '更新待ち') return reset;
  if (reset === 'まもなく') return 'まもなく更新';
  return reset.endsWith('後') ? `${reset}にリセット` : reset;
}

/** normalizeProviders sorts the current provider first. Fill any second slot from the next provider. */
export function hubLimitMeters(providers: readonly RateProvider[], now: number): HubLimitMeter[] {
  const meters: HubLimitMeter[] = [];
  for (const provider of providers) {
    const { account, windows } = focusWindows(provider);
    for (const w of windows) {
      meters.push({
        key: `${provider.slug}:${account?.id ?? 'all'}:${w.scope}:${w.label}:${meters.length}`,
        provider: provider.name,
        label: w.label,
        percent: w.remainingPercent,
        reset: w.resetsAtMs === null ? 'リセット時刻は不明' : hubResetLabel(w.resetsAtMs, now),
        low: w.remainingPercent < 20,
        colorIndex: meterColorIndex(provider.slug, w),
      });
      if (meters.length === 2) return meters;
    }
  }
  return meters;
}

export type HubAppsData = { available: boolean; items: readonly AppItem[] };
export type HubMcpData = { servers: readonly McpServerSummary[]; runtime: Readonly<Record<string, McpServerRuntimeRow>> };

export interface HubAppTile {
  slug: string;
  name: string;
  logoUrl: string | null;
  attention: boolean;
  status: string;
  caption: string | null;
}

export interface HubConnections {
  apps: HubAppTile[];
  /** Apps and MCP servers that need the person (expired / failed apps, auth / failed MCP servers). */
  attention: number;
}

/** The connected app grid and the 対応待ち count from the real connectors lists. No ownership faces are invented:
 *  the Connector rows carry no profile ownership, so the tiles only show the app mark, name and warning. */
export function hubConnectionSummary(apps: HubAppsData | null | undefined, mcp: HubMcpData | null | undefined): HubConnections {
  const items = apps?.available ? linkedApps(apps.items).filter(app => app.phase !== 'off') : [];
  const tiles = items.map((item): HubAppTile => {
    const badge = appBadge(item.phase, item.accounts.length);
    return {
      slug: item.slug, name: item.name, logoUrl: item.logoUrl, attention: badge.attention,
      status: badge.label, caption: badge.attention ? badge.label : null,
    };
  });
  let attention = tiles.filter((t) => t.attention).length;
  for (const server of mcp?.servers ?? []) {
    const runtime = mcp?.runtime?.[server.name];
    if (mcpBadge(mcpPhase(server, runtime), runtime?.tools ?? 0).attention) attention++;
  }
  return { apps: tiles, attention };
}

/** The 外部パスワード管理 row value: "1つ解除中" / "ロック中" like MANAGERS, or the real state when none is locked. */
export function hubManagerLabel(sources: readonly VaultSourceRow[] | null | undefined): string | null {
  if (!sources) return null;
  const external = sources.filter((s) => s.external);
  const unlocked = external.filter((s) => s.state === 'unlocked').length;
  if (unlocked) return `${unlocked}つ解除中`;
  if (external.some((s) => s.state === 'locked')) return 'ロック中';
  if (external.some((s) => s.state === 'ready')) return '使えます';
  if (external.some((s) => s.state === 'off')) return '使いません';
  return '未設定';
}
