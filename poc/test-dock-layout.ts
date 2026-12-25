// bun poc/test-dock-layout.ts — cold link, mounted stack and back paths use the same dock rules.
import assert from 'node:assert/strict';
import { getFocusedRouteNameFromRoute } from '@react-navigation/core';
import { tabBarVisible } from '../src/navigation/dock-layout';
import { FEATURE_HUB_ROUTE, FEATURE_TAB_ROUTE } from '../src/navigation/hub-layout';
import { THEMES, contrast } from '../src/theme/tokens';

for (const tab of Object.values(FEATURE_TAB_ROUTE)) assert.ok(tabBarVisible(tab));
for (const [tab, root, children] of [
  ['HomeTab', 'BotsHome', ['BotChat', 'Group']],
  ['Hub', 'HubHome', Object.values(FEATURE_HUB_ROUTE)],
] as const) {
  assert.ok(tabBarVisible(tab));
  for (const screen of children) {
    const link = { name: tab, params: { screen } };
    const visible = (route: typeof link) => tabBarVisible(tab, getFocusedRouteNameFromRoute(route));
    assert.equal(visible(link), false, `cold ${screen}`);
    const routes = [{ name: root }, { name: screen }];
    const pushed = { ...link, state: { routes, index: 1 } };
    const popped = { ...link, state: { routes: routes.slice(0, 1), index: 0 } };
    assert.equal(visible(pushed), false, screen);
    assert.equal(visible(popped), true, `back from ${screen} overrides stale link params`);
  }
}
for (const t of Object.values(THEMES)) {
  assert.ok(contrast(t.invfg, t.inv) >= 4.5 && contrast(t.invfg, t.dockActive) >= 4.5);
}
console.log('OK: pinned entries, conversations and Hub children, back and dock contrast');
