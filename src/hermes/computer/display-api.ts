import { connectorProfile, type ConnectorClient } from '../connectors/connectors-api';
import type { DisplayLease, DisplayLeaseResult, DisplayObserveResult, DisplayStatus, DisplayStopResult, DisplayThumbnailResult } from '../vendor/gateway-contract.generated';

export const displayStatus = (c: ConnectorClient, profile?: string) => c.readRpc<DisplayStatus>('display.status', { profile: connectorProfile(profile) });
export const displayThumbnail = (c: ConnectorClient, profile?: string) => c.readRpc<DisplayThumbnailResult>('display.thumbnail', { profile: connectorProfile(profile) });
export const displayStart = (c: ConnectorClient, profile?: string) => c.writeRpc<DisplayStatus>('display.start', { profile: connectorProfile(profile) });
export const displayStop = (c: ConnectorClient, profile?: string) => c.writeRpc<DisplayStopResult>('display.stop', { profile: connectorProfile(profile) });
export const displayObserve = (c: ConnectorClient, profile?: string, viewerId?: string) => c.writeRpc<DisplayObserveResult>('display.observe', { profile: connectorProfile(profile), ...(viewerId && { viewer_id: viewerId }) });
export const displayAcquire = (c: ConnectorClient, profile: string, viewerId: string) => c.writeRpc<DisplayLeaseResult>('display.lease.acquire', { profile: connectorProfile(profile), viewer_id: viewerId });
export const displayRelease = (c: ConnectorClient, profile: string, viewerId: string) => c.writeRpc<DisplayLeaseResult>('display.lease.release', { profile: connectorProfile(profile), viewer_id: viewerId });

export function displayWsUrl(origin: string, path: string, ticket: string) {
  const base = new URL(origin), url = new URL(path, base);
  if (!/^https?:$/.test(base.protocol) || url.origin !== base.origin || url.username || url.password || !path.startsWith('/')) throw Error('中継先を確認できません');
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('display_ticket', ticket);
  return url.href;
}
export function classifyClose(code: number) {
  switch (code) {
    case 4401: return 'reobserve'; case 4001: return 'stopped'; case 4000: return 'control-taken';
    case 4403: return 'forbidden'; case 1000: case 1001: return 'closed'; default: return 'error';
  }
}
// expo-crypto in the UI computes the SHA-256 hex digest of the server-minted id.
export function holdsLease(lease?: DisplayLease, viewerDigest?: string) {
  return !!viewerDigest && lease?.holder === 'human' && lease.viewer_hash === viewerDigest.slice(0, 12);
}
export function screenMode(status: Pick<DisplayStatus, 'running'|'supported'|'installed'|'blocker'>, lease: DisplayLease, digest?: string) {
  if (!status.running) return !status.supported || !status.installed || status.blocker ? 'unavailable' : 'off';
  return lease.holder === 'agent' ? 'bot' : holdsLease(lease, digest) ? 'you' : 'other-human';
}
