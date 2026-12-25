// Only the Team and Hub tabs own stacks. Resolve their focused child (including cold links)
// with React Navigation rather than relying on a specific stack depth.
export function tabBarVisible(tab: string, child?: string): boolean {
  if (!child) return true;
  if (tab === 'HomeTab') return child === 'BotsHome';
  if (tab === 'Hub') return child === 'HubHome';
  return true;
}
