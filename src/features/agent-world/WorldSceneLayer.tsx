// A route contributes only a scene and drawing inputs. The surface, clock and
// window coordinate system stay in the shell, never inside a scrolling route.
import React, { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { SkCanvas, SkImage } from '@shopify/react-native-skia';
import { readBotMeta, type BotMeta } from '../../hermes/bots/bot-meta';
import type { ProfileRow } from '../../hermes/transport/client';
import { agentLook, sceneProfiles } from '../bots/team-model';
import { useBotAvatar } from '../bots/use-bot';
import { useAgentWorld, useAgentWorldBridge } from './AgentWorldProvider';
import { useSkiaPhoto } from './photo';
import type { WorldPhotos } from './renderer';
import type { Region } from './types';
import type { AgentWorld, WorldScene } from './world';

interface Drawing {
  ground?: string;
  /** Wash the base paper with the selected agent's colour, including the return to Team. */
  chatGround?: { id: string; color: string };
  under?: (canvas: SkCanvas) => void;
  over?: (canvas: SkCanvas) => void;
  clip?: Region;
  photos?: WorldPhotos;
  onFrame?: () => void;
  /** Capture immutable overlay inputs now, apply them only if this picture is published. */
  captureFrame?: () => (() => void) | undefined;
  onRest?: (resting: boolean) => void;
}

export interface SceneEntry {
  scene: WorldScene;
  lock?: boolean;
  /** Dedicated world for an intro/onboarding scene; leaves the shared roster untouched. */
  world?: AgentWorld;
  drawing: Drawing;
}

interface AvatarSource {
  id: string; row?: ProfileRow; meta?: BotMeta; uri?: string;
}

interface LayerProps extends Omit<Drawing, 'photos'> {
  avatars?: readonly AvatarSource[];
  active: boolean;
  scene: WorldScene;
  lock?: boolean;
  /** Register a scene on its own world instead of the shared roster (Intro). */
  world?: AgentWorld;
  profiles?: readonly ProfileRow[];
  extraNames?: readonly string[];
}

export const hasPhoto = ({ uri, row, meta }: AvatarSource) =>
  !!uri || !!(row?.has_avatar && (meta ?? readBotMeta(row)).imageKind !== 'shape');

function AvatarBinding({ id, row, meta, uri, onPhoto }: AvatarSource & {
  onPhoto: (id: string, image: SkImage | null) => void;
}) {
  const resolved = useBotAvatar(uri ? undefined : row, uri ? undefined : meta);
  useSkiaPhoto(id, uri ?? resolved, onPhoto);
  return null;
}

export function WorldSceneLayer({ active, scene, lock, world: sceneWorld, profiles, extraNames, avatars, ...drawing }: LayerProps) {
  const { syncMates, invalidate } = useAgentWorld();
  const { layers } = useAgentWorldBridge();
  const photos = useRef(new Map<string, SkImage>());
  const onPhoto = useCallback((id: string, image: SkImage | null) => {
    if ((photos.current.get(id) ?? null) === image) return;
    if (image) photos.current.set(id, image);
    else photos.current.delete(id);
    invalidate();
  }, [invalidate]);
  const rows = useMemo(() => active && !sceneWorld && profiles ? sceneProfiles(profiles, extraNames) : null,
    [active, profiles, extraNames, sceneWorld]);

  useLayoutEffect(() => {
    if (rows) syncMates(rows.map(row => ({
      id: row.name, name: row.name, state: 'idle', ...agentLook(row),
    })));
  }, [rows, syncMates]);

  const entry = useMemo<SceneEntry>(() => ({ scene, lock, world: sceneWorld, drawing: {} }), [scene, lock, sceneWorld]);
  const { ground, chatGround, under, over, clip, onFrame, captureFrame, onRest } = drawing;
  useLayoutEffect(() => {
    if (!active) return;
    entry.drawing = { ground, chatGround, under, over, clip, onFrame, captureFrame, onRest, photos: photos.current };
    invalidate();
  }, [active, entry, invalidate, ground, chatGround?.id, chatGround?.color, under, over, clip?.x0, clip?.y0, clip?.x1, clip?.y1, onFrame, captureFrame, onRest]);
  useLayoutEffect(() => {
    if (!active) return;
    const remove = layers.register(entry);
    invalidate();
    return () => { remove(); invalidate(); };
  }, [active, entry, layers, invalidate]);

  if (!active) return null;
  const sources = avatars ?? rows?.map(row => ({ id: row.name, row }));
  return sources?.map(source => hasPhoto(source)
    ? <AvatarBinding key={source.id} {...source} onPhoto={onPhoto} /> : null) ?? null;
}
