// Pure summary logic for 管理 (design/mock/js/hub.js): the pinned usage gauges by provider, the connected apps and
// MCP servers with what needs the person, and the manager label. No React Native imports so
// bun poc/test-hub-home.ts can drive it.
import { appBadge, linkedApps, mcpBadge, mcpPhase, type AppItem } from '../../hermes/connectors/connectors-format';
import type { McpServerRuntimeRow, McpServerSummary } from '../../hermes/vendor/gateway-contract.generated';
import type { VaultSourceRow } from '../../hermes/vault/vault-api';
import { meterColorIndex } from '../rate-limits/colors';
import { gaugeKey, pinnedGauges, type GaugeRef } from '../rate-limits/gauges';
import { resetSummary, type RateProvider } from '../rate-limits/logic';

export interface HubLimitMeter {
  key: string;
  label: string;
  percent: number;
  reset: string;
  /** Stable provider/window palette slot; identical in the Limits page regardless of order or filter. */
  colorIndex: number;
}
export interface HubLimitGroup { slug: string; name: string; inUse: boolean; meters: HubLimitMeter[] }

/** The pinned gauges, under the provider each belongs to. */
export function hubLimitGroups(providers: readonly RateProvider[], saved: readonly GaugeRef[] | null, now: number): HubLimitGroup[] {
  const groups: HubLimitGroup[] = [];
  for (const { ref, provider, account, window: w } of pinnedGauges(providers, saved)) {
    let group = groups.find((g) => g.slug === provider.slug);
    if (!group) groups.push(group = { slug: provider.slug, name: provider.name, inUse: provider.isCurrent, meters: [] });
    group.meters.push({
      key: gaugeKey(ref),
      label: account && provider.accounts.length > 1 ? `${w.label} · ${account.label}` : w.label,
      percent: w.remainingPercent,
      reset: resetSummary(w.resetsAtMs, now),
      colorIndex: meterColorIndex(provider.slug, w),
    });
  }
  return groups;
}

export type HubAppsData = { available: boolean; items: readonly AppItem[] };
export type HubMcpData = { servers: readonly McpServerSummary[]; runtime: Readonly<Record<string, McpServerRuntimeRow>> };

export interface HubLink {
  kind: 'app' | 'mcp';
  /** The app's slug, or the MCP server's name. */
  id: string;
  name: string;
  logoUrl: string | null;
  attention: boolean;
  status: string;
}

/** The connected apps and MCP servers. No ownership faces are invented: the connector rows carry no profile
 *  ownership, so the tiles only show the mark, the name and the warning. */
export function hubLinks(apps: HubAppsData | null | undefined, mcp: HubMcpData | null | undefined): HubLink[] {
  const items = apps?.available ? linkedApps(apps.items).filter(app => app.phase !== 'off') : [];
  const out = items.map((item): HubLink => {
    const badge = appBadge(item.phase, item.accounts.length);
    return { kind: 'app', id: item.slug, name: item.name, logoUrl: item.logoUrl, attention: badge.attention, status: badge.label };
  });
  for (const server of mcp?.servers ?? []) {
    const runtime = mcp?.runtime?.[server.name];
    const badge = mcpBadge(mcpPhase(server, runtime), runtime?.tools ?? 0);
    out.push({ kind: 'mcp', id: server.name, name: server.name, logoUrl: null, attention: badge.attention, status: badge.label });
  }
  return out;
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
