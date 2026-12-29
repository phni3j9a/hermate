// The four fixed roots of the app, how other screens link to them, and the ink tab bar's geometry.
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { BotsStackParamList, MainTabParamList, RootStackParamList } from './types';

export const TAB_ROUTES = ['HomeTab', 'TodayTab', 'BoardTab', 'Hub'] as const satisfies readonly (keyof MainTabParamList)[];
export type TabRoute = (typeof TAB_ROUTES)[number];
export const isTabRoute = (name: string | undefined): name is TabRoute => (TAB_ROUTES as readonly string[]).includes(name ?? '');

type MainParams = NonNullable<RootStackParamList['Main']>;

/** navigate('Main', tabLink('TodayTab')) opens one of the roots. */
export const tabLink = (screen: TabRoute): MainParams => ({ screen }) as MainParams;

/** A screen inside Team's stack; Team stays underneath it, even on a cold deep link. */
export const homeLink = (child: NavigatorScreenParams<BotsStackParamList>): MainParams =>
  ({ screen: 'HomeTab', params: { ...child, initial: false } }) as MainParams;

/** The tab bar belongs to the four roots: a conversation inside Team's stack hides it. */
export function tabBarVisible(tab: string, child?: string): boolean {
  return tab !== 'HomeTab' || !child || child === 'BotsHome';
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

// The four roots, with the right end reserved for 依頼.
export function tabBarGeometry(width: number): TabBarGeometry {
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
  const cellWidth = tabsArea / TAB_ROUTES.length;
  const pillWidth = Math.max(0, Math.min(68, cellWidth));
  return { marginHorizontal, pillWidth, cellWidth, requestWidth, gap, padding, barWidth };
}
