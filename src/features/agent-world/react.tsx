// React / Skia entry point for the shared agent world (#224 Phase 3).
// Keep ./index.ts pure TS for Bun tests; import React pieces from here.
//
// Team integration:
//   <AgentWorldProvider> is installed once in App.tsx.
//   <TeamView items={items} view={view} onOpen={onOpen} onMenu={onMenu} style={{ flex: 1 }} />
//   list handoff: pass rowTargets={memoizedMapOfRowCentres} and onRowsSettled={setSnapped};
//   render your row placeholder until snapped, then <BotAvatar>; pass rowTargets={null} to return.
// Future scenes (Chat / Hub) use useAgentWorldFocus() + <AgentWorldHost active scene /> and
// the shared scene API from useAgentWorld().scene:
//   expand(id) + setFaceAnchor({ y })   Chat background (e.t=1, header eyes)
//   lineUp(y)                           Hub row
//   setAsking(on, pickedId)             Ask weights / labels
export {
  AgentWorldProvider, useAgentWorld, useAgentWorldFocus,
  type AgentWorldApi, type AgentWorldAsk, type AgentWorldMateInput, type AgentWorldSceneApi,
} from './AgentWorldProvider';
export { AgentWorldHost, type AgentWorldHostProps } from './AgentWorldHost';
export { TeamView, type TeamItem, type TeamRowTarget, type TeamViewProps } from './TeamView';
export type { WorldPhotos } from './renderer';
