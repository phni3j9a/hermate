// Shared result navigation for Ask inline results and BotSearchScreen. Root-stack search pops back to Main's
// nested chat / group route; the Bots stack opens its own BotChat / Group screens in place.
import { featureLink, type FeatureId } from '../../navigation/hub-layout';
import type { SearchTarget } from './search-unified';

export interface SearchResultNavigation {
  navigate: (name: any, params?: any) => void;
  popTo: (name: any, params?: any) => void;
}

export interface OpenSearchTargetOptions {
  query?: string;
  pinnedTabs: readonly FeatureId[];
  /** Open BotChat / Group in the current Bots stack instead of replacing Main's nested route. */
  inBotsStack?: boolean;
}

export function openSearchTarget(
  navigation: SearchResultNavigation,
  target: SearchTarget,
  { query, pinnedTabs, inBotsStack }: OpenSearchTargetOptions,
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
      navigation.popTo('Main', featureLink(pinnedTabs, 'home', { screen: 'BotChat', params }));
    }
  };
  switch (target.kind) {
    case 'agent':
      openChat({ profile: target.profile });
      break;
    case 'group':
      if (inBotsStack) navigation.navigate('Group', { groupId: target.groupId });
      else navigation.popTo('Main', featureLink(pinnedTabs, 'home', { screen: 'Group', params: { groupId: target.groupId } }));
      break;
    case 'chat':
      openChat({
        profile: target.profile,
        ...(target.sessionId ? { sessionId: target.sessionId } : {}),
        ...(searchQuery ? { searchQuery } : {}),
      });
      break;
    case 'feature':
      if (inBotsStack) navigation.navigate('Main', featureLink(pinnedTabs, target.feature));
      else navigation.popTo('Main', featureLink(pinnedTabs, target.feature));
      break;
    case 'app':
      navigation.navigate('AppDetail', { slug: target.slug });
      break;
    case 'mcp':
      navigation.navigate('McpDetail', { name: target.name });
      break;
    case 'route':
      switch (target.route) {
        case 'Vault': navigation.navigate('Vault'); break;
        case 'Managers': navigation.navigate('Managers'); break;
        case 'ApiKeys': navigation.navigate('ApiKeys'); break;
        case 'Providers': navigation.navigate('Providers'); break;
        case 'ModelManage': navigation.navigate('ModelManage'); break;
        case 'Server': navigation.navigate('Server'); break;
        case 'Push': navigation.navigate('Push'); break;
        case 'About': navigation.navigate('About'); break;
        case 'TabBarEditor': navigation.navigate('TabBarEditor'); break;
      }
      break;
  }
}
