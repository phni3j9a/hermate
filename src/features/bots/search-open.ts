// Shared result navigation for Ask inline results and BotSearchScreen. Root-stack search pops back to Main's
// nested chat / group route; the Bots stack opens its own BotChat / Group screens in place.
import { homeLink, tabLink } from '../../navigation/tabs';
import { openInboxTray } from '../notifications/tray-store';
import type { SearchTarget } from './search-unified';

export interface SearchResultNavigation {
  navigate: (name: any, params?: any) => void;
  popTo: (name: any, params?: any) => void;
}

export interface OpenSearchTargetOptions {
  query?: string;
  /** Open BotChat / Group in the current Bots stack instead of replacing Main's nested route. */
  inBotsStack?: boolean;
}

export function openSearchTarget(
  navigation: SearchResultNavigation,
  target: SearchTarget,
  { query, inBotsStack }: OpenSearchTargetOptions = {},
): void {
  const searchQuery = query?.trim() || undefined;
  const openChat = (params: { profile: string; sessionId?: string; searchQuery?: string }) => {
    if (inBotsStack) {
      navigation.navigate('BotChat', {
        profile: params.profile,
        ...(params.sessionId ? { sessionId: params.sessionId } : { sessionId: undefined }),
        draftId: undefined,
        ...(params.searchQuery ? { searchQuery: params.searchQuery } : {}),
      });
    } else {
      navigation.popTo('Main', homeLink({ screen: 'BotChat', params }));
    }
  };
  switch (target.kind) {
    case 'agent':
      openChat({ profile: target.profile });
      break;
    case 'group':
      if (inBotsStack) navigation.navigate('Group', { groupId: target.groupId });
      else navigation.popTo('Main', homeLink({ screen: 'Group', params: { groupId: target.groupId } }));
      break;
    case 'chat':
      openChat({
        profile: target.profile,
        ...(target.sessionId ? { sessionId: target.sessionId } : {}),
        ...(searchQuery ? { searchQuery } : {}),
      });
      break;
    case 'tab':
      if (inBotsStack) navigation.navigate('Main', tabLink(target.tab));
      else navigation.popTo('Main', tabLink(target.tab));
      break;
    case 'inbox':
      openInboxTray();
      break;
    case 'app':
      navigation.navigate('AppDetail', { slug: target.slug });
      break;
    case 'mcp':
      navigation.navigate('McpDetail', { name: target.name });
      break;
    case 'route':
      if (target.route === 'ModelPicker') navigation.navigate('ModelPicker', { scope: 'app' });
      else navigation.navigate(target.route);
      break;
  }
}
