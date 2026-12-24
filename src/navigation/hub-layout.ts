import type { HubStackParamList, MainTabParamList, RootStackParamList } from './types';

export const FEATURE_IDS = ['home', 'today', 'board', 'inbox', 'connect', 'limits', 'setup'] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];
export const MIN_PINNED = 1;
export const MAX_PINNED = 4;
export const DEFAULT_PINNED_TABS: readonly FeatureId[] = ['home', 'today', 'board'];

export const HUB_SECTION_IDS = ['limits', 'connect', 'vault', 'brains', 'app'] as const;
export type HubSectionId = (typeof HUB_SECTION_IDS)[number];
export const DEFAULT_HUB_CARD_ORDER: readonly HubSectionId[] = HUB_SECTION_IDS;

export type TabRouteName = 'HomeTab' | 'TodayTab' | 'BoardTab' | 'InboxTab' | 'ConnectTab' | 'LimitsTab' | 'SetupTab';
export const FEATURE_TAB_ROUTE = {
  home: 'HomeTab', today: 'TodayTab', board: 'BoardTab', inbox: 'InboxTab',
  connect: 'ConnectTab', limits: 'LimitsTab', setup: 'SetupTab',
} as const satisfies Record<FeatureId, TabRouteName>;
export const FEATURE_HUB_ROUTE = {
  home: 'HubTeam', today: 'HubToday', board: 'HubBoard', inbox: 'HubInbox',
  connect: 'HubConnect', limits: 'HubLimits', setup: 'HubSetup',
} as const satisfies Record<FeatureId, Exclude<keyof HubStackParamList, 'HubHome'>>;
export const HUB_ROUTE = 'Hub';

// Keep both HubHome and the feature's list underneath a deep link, even on cold start.
export function featureLink<F extends FeatureId>(pinned: readonly FeatureId[], feature: F,
  child?: MainTabParamList[(typeof FEATURE_TAB_ROUTE)[F]]): NonNullable<RootStackParamList['Main']> {
  // Nested navigators keep their root underneath the child on a cold deep link; direct screens take their params as-is.
  const nested = !!child && typeof child === 'object' && 'screen' in child;
  const params = child ? (nested ? { ...child, initial: false } : child) : undefined;
  return (pinned.includes(feature)
    ? { screen: FEATURE_TAB_ROUTE[feature], params }
    : { screen: HUB_ROUTE, params: { screen: FEATURE_HUB_ROUTE[feature], params, initial: false } }
  ) as NonNullable<RootStackParamList['Main']>;
}

export function featureOfRoute(name: string): FeatureId | undefined {
  return FEATURE_IDS.find((id) => FEATURE_TAB_ROUTE[id] === name);
}

// Saved layouts from before the Phase 2 navigation rename used the old feature ids.
const LEGACY_FEATURE_IDS: Record<string, FeatureId> = {
  chat: 'home', bots: 'home', agents: 'home', connectors: 'connect',
  kanban: 'board', rateLimits: 'limits', settings: 'setup',
};
const LEGACY_DEFAULT_PAIRS: readonly (readonly [string, string])[] = [
  ['chat', 'bots'], ['agents', 'connectors'],
];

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

// The old defaults were exactly ['chat', 'bots'] or ['agents', 'connectors'] (in either order).
function isLegacyDefaultPins(raw: unknown): boolean {
  if (!Array.isArray(raw) || raw.length !== 2) return false;
  const [a, b] = raw;
  return LEGACY_DEFAULT_PAIRS.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
}

export function normalizePinnedTabs(raw: unknown): FeatureId[] {
  if (isLegacyDefaultPins(raw)) return [...DEFAULT_PINNED_TABS];
  const ids = knownFeatures(raw);
  return ids.length ? ids.slice(0, MAX_PINNED) : [...DEFAULT_PINNED_TABS];
}

const isHubSectionId = (raw: unknown): raw is HubSectionId =>
  typeof raw === 'string' && (HUB_SECTION_IDS as readonly string[]).includes(raw);

export function normalizeHubCardOrder(raw: unknown): HubSectionId[] {
  const ids = Array.isArray(raw) ? raw.filter(isHubSectionId) : [];
  return [...new Set([...ids, ...DEFAULT_HUB_CARD_ORDER])];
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
  const next = [...list];
  if (!next.length) return next;
  const clamp = (i: number) => Math.max(0, Math.min(list.length - 1, i));
  const [item] = next.splice(clamp(from), 1);
  next.splice(clamp(to), 0, item);
  return next;
}

export function visibleTabRoutes(pinned: readonly FeatureId[]): (TabRouteName | 'Hub')[] {
  return [...pinned.map((id) => FEATURE_TAB_ROUTE[id]), HUB_ROUTE];
}

export function startupTabRoute(pinned: readonly FeatureId[]): TabRouteName {
  return FEATURE_TAB_ROUTE[normalizePinnedTabs(pinned)[0]];
}

export function hubAttention(pinned: readonly FeatureId[], flags: { home: boolean; inbox: boolean }): boolean {
  return !pinned.includes('home') && (flags.home || (flags.inbox && !pinned.includes('inbox')));
}

export const MAX_TAB_WIDTH = 480;

export interface TabBarGeometry {
  marginHorizontal: number;
  pillWidth: number;
  cellWidth: number;
  requestWidth: number;
  gap: number;
  padding: number;
  barWidth: number;
}

// 2–5 visible tabs including 管理; reserve the right end for 依頼.
export function tabBarGeometry(count: number, width: number): TabBarGeometry {
  const tabs = Math.max(2, Math.min(5, Math.round(count) || 2));
  const available = Number.isFinite(width) ? Math.max(0, width) : 0;
  // Keep every tab and the request pill tappable at phone widths; tighten the surrounding space first.
  const outer = available >= 360 ? 12 : available >= 300 ? 8 : 0;
  const padding = available >= 360 ? 8 : 4;
  const gap = available >= 360 ? 6 : 4;
  const requestWidth = available >= 360
    ? Math.min(78, Math.round(available * 0.2))
    : Math.max(48, Math.round(available * 0.16));
  const desired = Math.max(0, available - 2 * outer);
  const barWidth = Math.min(desired, MAX_TAB_WIDTH);
  const marginHorizontal = available > barWidth ? (available - barWidth) / 2 : 0;
  const tabsArea = Math.max(0, barWidth - 2 * padding - requestWidth - gap);
  const cellWidth = tabsArea / tabs;
  const pillWidth = Math.max(0, Math.min(68, cellWidth));
  return { marginHorizontal, pillWidth, cellWidth, requestWidth, gap, padding, barWidth };
}
