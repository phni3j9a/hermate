import type { HubStackParamList, MainTabParamList, RootStackParamList } from './types';

export const FEATURE_IDS = ['agents', 'connectors', 'kanban', 'usage', 'settings'] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];
export const MIN_PINNED = 1;
export const MAX_PINNED = 4;
export const DEFAULT_PINNED_TABS: readonly FeatureId[] = ['agents', 'connectors'];
export const DEFAULT_HUB_CARD_ORDER = FEATURE_IDS;

export type TabRouteName = 'Agents' | 'Connectors' | 'KanbanTab' | 'UsageTab' | 'SettingsTab';
export const FEATURE_TAB_ROUTE = {
  agents: 'Agents', connectors: 'Connectors', kanban: 'KanbanTab', usage: 'UsageTab', settings: 'SettingsTab',
} as const satisfies Record<FeatureId, TabRouteName>;
export const FEATURE_HUB_ROUTE = {
  agents: 'HubAgents', connectors: 'HubConnectors', kanban: 'HubKanban', usage: 'HubUsage', settings: 'HubSettings',
} as const satisfies Record<FeatureId, Exclude<keyof HubStackParamList, 'HubHome'>>;
export const HUB_ROUTE = 'Hub';

// Keep both HubHome and the feature's list underneath a deep link, even on cold start.
export function featureLink<F extends FeatureId>(pinned: readonly FeatureId[], feature: F,
  child?: MainTabParamList[(typeof FEATURE_TAB_ROUTE)[F]]): NonNullable<RootStackParamList['Main']> {
  const params = child ? { ...child, initial: false } : undefined;
  return (pinned.includes(feature)
    ? { screen: FEATURE_TAB_ROUTE[feature], params }
    : { screen: HUB_ROUTE, params: { screen: FEATURE_HUB_ROUTE[feature], params, initial: false } }
  ) as NonNullable<RootStackParamList['Main']>;
}

export function featureOfRoute(name: string): FeatureId | undefined {
  return FEATURE_IDS.find((id) => FEATURE_TAB_ROUTE[id] === name);
}

// Saved layouts from before the Agents rename used the old `chat` and `bots` feature ids;
// Rate Limits was renamed to Usage.
const LEGACY_FEATURE_IDS: Record<string, FeatureId> = { chat: 'agents', bots: 'agents', rateLimits: 'usage' };

function featureIdOf(raw: unknown): FeatureId | undefined {
  if (typeof raw !== 'string') return undefined;
  if ((FEATURE_IDS as readonly string[]).includes(raw)) return raw as FeatureId;
  return Object.prototype.hasOwnProperty.call(LEGACY_FEATURE_IDS, raw) ? LEGACY_FEATURE_IDS[raw] : undefined;
}

function knownFeatures(raw: unknown): FeatureId[] {
  if (!Array.isArray(raw)) return [];
  const ids: FeatureId[] = [];
  for (const item of raw) {
    const id = featureIdOf(item);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

// The old default pin was exactly ['chat', 'bots'] (in either order), which maps to both default Agents + Connectors.
function isLegacyDefaultPins(raw: unknown): boolean {
  return Array.isArray(raw) && raw.length === 2 && raw.includes('chat') && raw.includes('bots');
}

export function normalizePinnedTabs(raw: unknown): FeatureId[] {
  if (isLegacyDefaultPins(raw)) return [...DEFAULT_PINNED_TABS];
  const ids = knownFeatures(raw);
  return ids.length ? ids.slice(0, MAX_PINNED) : [...DEFAULT_PINNED_TABS];
}

export function normalizeHubCardOrder(raw: unknown): FeatureId[] {
  return [...new Set([...knownFeatures(raw), ...DEFAULT_HUB_CARD_ORDER])];
}

export function pinFeature(pinned: readonly FeatureId[], id: FeatureId): FeatureId[] {
  return pinned.length >= MAX_PINNED || pinned.includes(id) ? [...pinned] : [...pinned, id];
}

export function unpinFeature(pinned: readonly FeatureId[], id: FeatureId): FeatureId[] {
  return pinned.length <= MIN_PINNED ? [...pinned] : pinned.filter((item) => item !== id);
}

export function replacePinned(pinned: readonly FeatureId[], target: FeatureId, id: FeatureId): FeatureId[] {
  if (pinned.includes(id)) return [...pinned];
  return pinned.map((item) => item === target ? id : item);
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  'worklet';
  const next = [...list];
  if (!next.length) return next;
  const clamp = (i: number) => Math.max(0, Math.min(list.length - 1, i));
  const [item] = next.splice(clamp(from), 1);
  next.splice(clamp(to), 0, item);
  return next;
}

// Coordinates are relative to the first cell's center; steps include the gap.
export function dragSlotAt(x: number, y: number, stepX: number, stepY: number, count: number): number {
  'worklet';
  const column = Math.max(0, Math.round(x / stepX));
  const slot = stepY ? 2 * Math.max(0, Math.round(y / stepY)) + Math.min(1, column) : column;
  return Math.min(count - 1, slot);
}

type CardMenu =
  | { kind: 'pinned'; canUnpin: boolean; canReorder: true }
  | { kind: 'pin' }
  | { kind: 'replace'; candidates: readonly FeatureId[] };

export function cardMenu(pinned: readonly FeatureId[], id: FeatureId): CardMenu {
  if (pinned.includes(id)) return { kind: 'pinned', canUnpin: pinned.length > MIN_PINNED, canReorder: true };
  return pinned.length < MAX_PINNED ? { kind: 'pin' } : { kind: 'replace', candidates: pinned };
}

export function tabMenu(pinned: readonly FeatureId[], id: FeatureId) {
  const enabled = pinned.includes(id) && pinned.length > MIN_PINNED;
  const replacement = enabled && pinned.length === MAX_PINNED ? FEATURE_IDS.find(item => !pinned.includes(item)) : undefined;
  return { canUnpin: enabled, canReorder: enabled, replacement };
}

export function visibleTabRoutes(pinned: readonly FeatureId[]): (TabRouteName | 'Hub')[] {
  return [...pinned.map((id) => FEATURE_TAB_ROUTE[id]), HUB_ROUTE];
}

export function startupTabRoute(pinned: readonly FeatureId[]): TabRouteName {
  return FEATURE_TAB_ROUTE[normalizePinnedTabs(pinned)[0]];
}

export function hubAttention(pinned: readonly FeatureId[], flags: { agents: boolean }): boolean {
  return flags.agents && !pinned.includes('agents');
}

export const MAX_TAB_WIDTH = 480;
// [horizontal margin, preferred pill width] for 2–5 visible tabs, including Hub.
const TAB_SIZES = [[72, 72], [38, 68], [24, 64], [16, 56]] as const;

export function tabBarGeometry(count: number, width: number) {
  const tabs = Math.max(2, Math.min(5, Math.round(count) || 2));
  const [margin, pill] = TAB_SIZES[tabs - 2];
  const available = Number.isFinite(width) ? Math.max(0, width) : 0;
  // Preserve 44dp touch targets before spending space on margins.
  const phoneMargin = Math.min(margin, Math.max(0, (available - tabs * 44) / 2));
  const marginHorizontal = Math.max(phoneMargin, (available - MAX_TAB_WIDTH) / 2);
  const cellWidth = (available - 2 * marginHorizontal) / tabs;
  return { marginHorizontal, pillWidth: Math.max(0, Math.min(pill, cellWidth - 8)), cellWidth };
}
