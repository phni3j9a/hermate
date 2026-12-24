// Shared agent world provider (#224 Phase 3).
// One AgentWorld + one Mate per id persists across focused screens; each screen's host
// draws it and the scenes share the imperative director below:
//   scene.expand(id)         Chat background: e.t = 1, z = 9 (others collapse)
//   scene.setFaceAnchor({ y })  move the expanded eyes to the header anchor
//   scene.lineUp(y)          Hub: arrange non-group mates in a row at y
//   scene.setAsking(on, id)  Team weights / labels while choosing a recipient
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useTheme } from '../../theme';
import { useReducedMotion } from '../../components/motion';
import { clamp, ease } from './constants';
import { toward } from './jostle';
import { Mate, type MateInit } from './mate';
import type { FaceAnchor, MateState } from './types';
import { AgentWorld, type WorldScene } from './world';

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
  syncMates(items: readonly AgentWorldMateInput[]): boolean;
  /** Wake the active drawing host (also used after direct world mutations / gesture input). */
  invalidate(): void;
}

interface HostBridge {
  applyDirector(dt: number): void;
  activateScene(hostId: string, scene: WorldScene | null): void;
  deactivateScene(hostId: string): void;
  subscribe(listener: () => void): () => void;
}

interface ContextValue { api: AgentWorldApi; bridge: HostBridge; }
const Ctx = createContext<ContextValue | null>(null);

interface FaceTarget { x?: number; y?: number; h?: number; gap?: number; }
interface LineupTarget { y: number; ids?: readonly string[]; }

export function AgentWorldProvider({ children }: { children: React.ReactNode }) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const worldRef = useRef<AgentWorld | null>(null);
  if (!worldRef.current) {
    worldRef.current = new AgentWorld({ width: 390, height: 780, dark: theme.dark, reducedMotion: reduced });
  }
  const world = worldRef.current;
  const matesRef = useRef(new Map<string, Mate>());
  const listenersRef = useRef(new Set<() => void>());
  const activeHostRef = useRef<{ hostId: string; scene: WorldScene | null } | null>(null);
  const faceTargetRef = useRef<FaceTarget | null>(null);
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

  const syncMates = useCallback((items: readonly AgentWorldMateInput[]): boolean => {
    const w = worldRef.current;
    if (!w) return false;
    const mates = matesRef.current;
    let changed = false;
    const seen = new Set<string>();
    for (const input of items) {
      if (!input || !input.id) continue;
      seen.add(input.id);
      let m = mates.get(input.id);
      if (!m) {
        m = new Mate(input);
        if (input.x === undefined && !input.away) {
          // Mock join(): appear around the centre.
          const a = w.mates.length * 2.4;
          m.x = w.W / 2 + Math.cos(a) * 110;
          m.y = w.H / 2 + Math.sin(a) * 190;
        }
        w.addMate(m);
        mates.set(input.id, m);
        if (input.away) {
          m.R.set(0);
          m.r.fill(3);
          m.rv.fill(0);
        }
        changed = true;
        continue;
      }
      const wasAway = m.away;
      if (m.updateFrom(input)) changed = true;
      if (wasAway && !m.away) {
        // Mock sift(): a filtered-out body re-enters near the middle without losing its identity.
        m.revive(
          w.W / 2 + Math.random() * 120 - 60,
          w.H * 0.5 + Math.random() * 120 - 60,
        );
        changed = true;
      }
    }
    for (const [id, m] of [...mates]) {
      if (seen.has(id)) continue;
      w.removeMate(m);
      mates.delete(id);
      changed = true;
    }
    if (changed) invalidate();
    return changed;
  }, [invalidate]);

  const activateScene = useCallback((hostId: string, scene: WorldScene | null) => {
    activeHostRef.current = { hostId, scene };
    worldRef.current?.setScene(scene);
    invalidate();
  }, [invalidate]);

  const deactivateScene = useCallback((hostId: string) => {
    if (activeHostRef.current?.hostId !== hostId) return;
    activeHostRef.current = null;
    worldRef.current?.setScene(null);
    invalidate();
  }, [invalidate]);

  const applyDirector = useCallback((dt: number) => {
    const w = worldRef.current;
    if (!w) return;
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
        m.vx = 0; m.vy = 0;
      } else {
        m.e.t = 0;
        m.z = 0;
      }
    }
    invalidate();
  }, [invalidate]);

  const setFaceAnchor = useCallback((anchor: Partial<FaceAnchor> | null) => {
    if (anchor === null) {
      faceTargetRef.current = null;
    } else {
      const next: FaceTarget = { ...(faceTargetRef.current ?? {}) };
      if (anchor.x !== undefined) next.x = anchor.x;
      if (anchor.y !== undefined) next.y = anchor.y;
      if (anchor.h !== undefined) next.h = anchor.h;
      if (anchor.gap !== undefined) next.gap = anchor.gap;
      faceTargetRef.current = next;
    }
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
    () => ({ applyDirector, activateScene, deactivateScene, subscribe }),
    [applyDirector, activateScene, deactivateScene, subscribe],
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

/** Host-internal bridge (AgentWorldHost only). */
export function useAgentWorldBridge(): HostBridge {
  return useContextValue().bridge;
}

/** Screen focus + AppState active: screens pass this to <AgentWorldHost active={...} />. */
export function useAgentWorldFocus(): boolean {
  const focused = useIsFocused();
  const [active, setActive] = useState(() => AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return focused && active;
}
