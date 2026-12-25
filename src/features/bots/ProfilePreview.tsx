// The edit forms keep their draft (and any unsaved photo) local. Only the focused
// preview supplies a pose and appearance to the same Mate as the profile sheet.
import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { mateAppearance } from '../agent-world/mate';
import type { Region } from '../agent-world';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import type { ResolvedAvatarLook } from './avatar-draft';
import { ProfileScene, profilePromptLook } from './profile-scene';
import { agentLook } from './team-model';

export function ProfilePreview({ profile, look, image, ground, size, textLength, label }: {
  profile: string; look: ResolvedAvatarLook; image?: string; ground: string;
  size: number; textLength?: number; label: string;
}) {
  const { world, invalidate } = useAgentWorld();
  const focused = useAgentWorldFocus();
  const scene = useMemo(() => new ProfileScene(profile), [profile]);
  const ref = useRef<React.ComponentRef<typeof View>>(null);
  const [slot, setSlot] = useState<Region>();
  const { width, height } = useWindowDimensions();
  const measure = useCallback(() => {
    ref.current?.measureInWindow((x, y, w, h) => {
      if (w > 0 && h > 0) setSlot({ x0: x, x1: x + w, y0: y, y1: y + h });
    });
  }, []);
  useLayoutEffect(() => { if (focused) measure(); }, [focused, measure, width, height]);
  useLayoutEffect(() => {
    if (!focused || !slot) return;
    if (!scene.target(world)) world.addMate({ id: profile, x: world.W / 2, y: slot.y1 });
    const draft = agentLook({ name: profile, path: '' }, {
      custom: true, shape: look.face, color: look.color, outline: look.outline,
    });
    scene.draft = { id: profile, look: mateAppearance(draft) };
    scene.preview = slot;
    scene.enter(world);
    invalidate();
  }, [focused, slot, scene, world, look.face, look.color, look.outline, invalidate]);
  useLayoutEffect(() => {
    if (!focused || !slot) return;
    scene.setLookPoint(textLength == null ? null : profilePromptLook(slot.y1, textLength));
    invalidate();
  }, [focused, slot, textLength, scene, invalidate]);
  return (
    <View ref={ref} onLayout={measure} collapsable={false} accessible accessibilityRole="image"
      accessibilityLabel={label} style={{ width: size, height: size }}>
      <WorldSceneLayer active={focused && !!slot} scene={scene} clip={slot} ground={ground}
        avatars={image ? [{ id: profile, uri: image }] : []} />
    </View>
  );
}
