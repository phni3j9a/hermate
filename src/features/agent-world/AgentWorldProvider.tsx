// One world and one scene registry for the lifetime of the application.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, useWindowDimensions } from 'react-native';
import { useReducedMotion as useInitialMotion } from 'react-native-reanimated';
import { useIsFocused } from '@react-navigation/native';
import { useLockCovered } from '../lock/lock-store';
import { useTheme } from '../../theme';
import { useReducedMotion } from '../../components/motion';
import { clamp, ease } from './constants';
import { toward } from './jostle';
import type { MateInit } from './mate';
import type { FaceAnchor, MateState } from './types';
import { AgentWorld } from './world';
import { SceneStack } from './director';
import type { SceneEntry } from './WorldSceneLayer';
import { browserStore } from '../browser/store';

export type AgentWorldMateInput = MateInit & { id: string; name: string; state: MateState };
export interface AgentWorldAsk { asking: boolean; pickedId: string | null; }

/** Clear scene-level controls for the shared world (future Chat / Hub / Ask screens). */
export interface AgentWorldSceneApi {
  /** Expand one mate to fill the screen (e.t = amount) and bring it to front; null collapses all. */
  expand(id: string | null, amount?: number): void;
  /** Move the eye anchor (e.g. { y: headerEyeY } for Chat); null restores the default. */
  setFaceAnchor(anchor: Partial<FaceAnchor> | null): void;
  /** Arrange visible non-group mates in one row at y (Hub); null stops the arrangement. */
  lineUp(y: number | null, ids?: readonly string[]): void;
  /** Team: Ask mode weights (picked = 1.7, others = .84) and label mode. */
  setAsking(asking: boolean, pickedId?: string | null): void;
}

export interface AgentWorldApi {
  world: AgentWorld;
  scene: AgentWorldSceneApi;
  ask: AgentWorldAsk;
  /** Merge roster items into the shared Mate set by id, preserving placement/springs. */
  syncMates(items: readonly AgentWorldMateInput[]): void;
  /** Wake the drawing host (also used after direct world mutations / gesture input). */
  invalidate(): void;
}

interface HostBridge {
  applyDirector(dt: number): boolean;
  layers: SceneStack<SceneEntry>;
  subscribe(listener: () => void): () => void;
}

interface ContextValue { api: AgentWorldApi; bridge: HostBridge; }
const Ctx = createContext<ContextValue | null>(null);

interface LineupTarget { y: number; ids?: readonly string[]; }

export function AgentWorldProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  const reduced = useReducedMotion(useInitialMotion());
  const { width, height } = useWindowDimensions();
  const worldRef = useRef<AgentWorld | null>(null);
  if (!worldRef.current) {
    worldRef.current = new AgentWorld({ width, height, dark: theme.dark, reducedMotion: reduced });
  }
  const world = worldRef.current;
  const listenersRef = useRef(new Set<() => void>());
  const [layers] = useState(() => new SceneStack<SceneEntry>());
  const faceTargetRef = useRef<Partial<FaceAnchor> | null>(null);
  const lineupRef = useRef<LineupTarget | null>(null);
  const askRef = useRef<AgentWorldAsk>({ asking: false, pickedId: null });
  const [ask, setAskState] = useState<AgentWorldAsk>(askRef.current);

  const invalidate = useCallback(() => {
    for (const listener of [...listenersRef.current]) listener();
  }, []);

  const subscribe = useCallback((listener: () => void) => {
    listenersRef.current.add(listener);
    return () => { listenersRef.current.delete(listener); };
  }, []);

  useEffect(() => {
    world.setDark(theme.dark);
    invalidate();
  }, [theme.dark, world, invalidate]);

  useEffect(() => {
    world.setReducedMotion(reduced);
    invalidate();
  }, [reduced, world, invalidate]);

  const syncMates = useCallback((items: readonly AgentWorldMateInput[]) => {
    const previous = new Map(world.mates.map(m => [m.id, m]));
    for (const item of items) {
      const old = previous.get(item.id);
      const wasAway = old?.away;
      const mate = old ?? world.addMate(item);
      if (old) old.updateFrom(item);
      if (!old && mate.away) mate.R.set(0);
      if (!mate.away && (wasAway || !old)) {
        const a = world.mates.indexOf(mate) * 2.4;
        mate.revive(world.W / 2 + Math.cos(a) * 60, world.H / 2 + Math.sin(a) * 60);
      }
      previous.delete(item.id);
    }
    for (const mate of previous.values()) world.removeMate(mate);
    invalidate();
  }, [world, invalidate]);

  const applyDirector = useCallback((dt: number) => {
    const w = worldRef.current;
    if (!w) return false;
    const reducedNow = w.reducedMotion;
    const target = faceTargetRef.current;
    const tx = target?.x ?? w.W / 2;
    const ty = target?.y ?? 90;
    w.face.h = target?.h ?? 42;
    w.face.gap = target?.gap ?? 31;
    if (reducedNow) {
      w.face.x = tx;
      w.face.y = ty;
    } else {
      const rate = ease(9, dt);
      w.face.x += (tx - w.face.x) * rate;
      w.face.y += (ty - w.face.y) * rate;
    }

    const lineup = lineupRef.current;
    if (lineup) {
      const ids = lineup.ids ? new Set(lineup.ids) : null;
      const list = w.mates.filter((m) => !m.away && !m.members && (!ids || ids.has(m.id)));
      const n = list.length;
      for (let i = 0; i < n; i++) {
        const m = list[i];
        const R = n > 9 ? 26 : 34 + (i % 3) * 5;
        toward(m, 38 + (w.W - 76) * (n > 1 ? i / (n - 1) : 0.5), lineup.y - R * 0.2 + (i % 2) * 7, R, dt, 130, 17);
        m.eyeUp.t = 0.95;
        m.eyeK.t = 1;
      }
    }
    return Math.abs(w.face.x - tx) + Math.abs(w.face.y - ty) > 0.05;
  }, []);

  const expand = useCallback((id: string | null, amount = 1) => {
    const w = worldRef.current;
    if (!w) return;
    w.press.t = id === null ? 1 : 0;
    for (const m of w.mates) {
      if (id !== null && m.id === id) {
        if (m.away) {
          m.away = false;
          m.revive(w.W / 2 + Math.random() * 80 - 40, w.H * 0.5 + Math.random() * 80 - 40);
        }
        m.e.t = clamp(amount, 0, 1.1);
        m.z = 9;
      } else {
        m.e.t = 0;
        m.z = 0;
      }
    }
    invalidate();
  }, [invalidate]);

  const setFaceAnchor = useCallback((anchor: Partial<FaceAnchor> | null) => {
    faceTargetRef.current = anchor ? { ...faceTargetRef.current, ...anchor } : null;
    invalidate();
  }, [invalidate]);

  const lineUp = useCallback((y: number | null, ids?: readonly string[]) => {
    lineupRef.current = y === null ? null : { y, ids: ids ? [...ids] : undefined };
    if (y !== null && worldRef.current) worldRef.current.press.t = 0;
    invalidate();
  }, [invalidate]);

  const setAsking = useCallback((asking: boolean, pickedId: string | null = null) => {
    const next: AgentWorldAsk = { asking, pickedId: asking ? pickedId : null };
    if (askRef.current.asking === next.asking && askRef.current.pickedId === next.pickedId) return;
    askRef.current = next;
    setAskState(next);
    invalidate();
  }, [invalidate]);

  const scene = useMemo<AgentWorldSceneApi>(
    () => ({ expand, setFaceAnchor, lineUp, setAsking }),
    [expand, setFaceAnchor, lineUp, setAsking],
  );
  const api = useMemo<AgentWorldApi>(
    () => ({ world, scene, ask, syncMates, invalidate }),
    [world, scene, ask, syncMates, invalidate],
  );
  const bridge = useMemo<HostBridge>(
    () => ({ applyDirector, layers, subscribe }),
    [applyDirector, layers, subscribe],
  );
  const value = useMemo<ContextValue>(() => ({ api, bridge }), [api, bridge]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

function useContextValue(): ContextValue {
  const value = useContext(Ctx);
  if (!value) throw Error('AgentWorld hooks must be used inside AgentWorldProvider');
  return value;
}

/** Shared world + imperative scene API + Ask state for the current screen. */
export function useAgentWorld(): AgentWorldApi {
  return useContextValue().api;
}

/** Screen registration and host share this bridge, not the frame-by-frame picture. */
export function useAgentWorldBridge(): HostBridge {
  return useContextValue().bridge;
}

function subscribeApp(notify: () => void) {
  const sub = AppState.addEventListener('change', notify);
  return () => sub.remove();
}
const appActive = () => AppState.currentState === 'active';
const browserOpen = () => {
  const { shownSessionId, sheetSessionId } = browserStore.getSnapshot();
  return !!(shownSessionId || sheetSessionId);
};

export function useWorldVisibility() {
  const active = useSyncExternalStore(subscribeApp, appActive);
  const browser = useSyncExternalStore(browserStore.subscribe, browserOpen);
  const covered = useLockCovered();
  return { active, browser, covered };
}

/** An unfocused, locked or covered route must not mutate the shared cast either. */
export function useAgentWorldFocus(): boolean {
  const focused = useIsFocused();
  const { active, browser, covered } = useWorldVisibility();
  return focused && active && !browser && !covered;
}
