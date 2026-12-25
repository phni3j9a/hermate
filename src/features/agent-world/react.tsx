// React / Skia entry point for the shared agent world (#224 Phase 3).
// Keep ./index.ts pure TS for Bun tests; import React pieces from here.
//
// Team integration:
//   <AgentWorldProvider> is installed once in App.tsx.
//   <TeamView items={items} view={view} bounds={bodySize} onOpen={onOpen} onMenu={onMenu} style={{ flex: 1 }} />
//   list handoff: pass rowTargets={memoizedMapOfRowCentres} and onRowsSettled={setSnapped};
//   render your row placeholder until snapped, then <BotAvatar>; pass rowTargets={null} to return.
export {
  AgentWorldProvider, useAgentWorld, useAgentWorldFocus,
  type AgentWorldApi, type AgentWorldAsk, type AgentWorldMateInput, type AgentWorldSceneApi,
} from './AgentWorldProvider';
export { WorldSceneLayer } from './WorldSceneLayer';
export { TeamView, type TeamItem, type TeamRowTarget, type TeamViewProps } from './TeamView';
export type { WorldPhotos } from './renderer';
