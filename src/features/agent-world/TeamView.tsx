// Team all-view layer (#224 Phase 3): shared world host + RN label overlay + RNGH gestures.
// Design/layout follows design/mock/js/home.js, engine.js and style.css/pages.css.
import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import {
  GestureDetector, useExclusiveGestures, useLongPressGesture, usePanGesture, useTapGesture,
} from 'react-native-gesture-handler';
import type { SkImage } from '@shopify/react-native-skia';
import { buzz } from '../../components/motion';
import { fontStyle, useTheme } from '../../theme';
import type { ProfileRow } from '../../hermes/transport/client';
import { readBotMeta, type BotMeta } from '../../hermes/bots/bot-meta';
import { useBotAvatar } from '../bots/use-bot';
import { AgentWorldHost } from './AgentWorldHost';
import { useAgentWorld, useAgentWorldFocus, type AgentWorldMateInput } from './AgentWorldProvider';
import {
  LABEL_LINE_SIZE, LABEL_NAME_SIZE, LABEL_REPLY_TEXT, TeamScene, lineOf,
  type LabelLayout, type Mate, type Region, type RowTarget, type ViewState,
} from './index';
import { LABEL_LINE_HEIGHT } from './labels';
import { useSkiaPhoto } from './photo';
import type { WorldPhotos } from './renderer';
import type { FeedLookSource } from './team-feed';

export type TeamItem = AgentWorldMateInput & {
  /**
   * Mate descriptors are resolved by the screen: pass both `color` (agentColor(..., false))
   * and `darkColor` (agentColor(..., true)), plus `face` or saved `outline`. Filtered-out
   * agents stay in `items` with `away: true` so their Mate identity survives.
   * Photo-avatar source: useBotAvatar(row, meta) resolves the saved image URI (or pass uri).
   */
  row?: ProfileRow;
  meta?: BotMeta;
  uri?: string;
};

export type TeamRowTarget = RowTarget;

export interface TeamViewProps {
  /** Full roster descriptors; filtered-out agents stay in the list with away: true. */
  items: readonly TeamItem[];
  view?: ViewState;
  onOpen: (id: string) => void;
  onMenu: (id: string) => void;
  /** Body/label bounds in TeamView-local coordinates (defaults to the mock margins). */
  region?: Region | (() => Region);
  /**
   * List handoff: row-centre coordinates (TeamView-local) for each visible row's BotAvatar.
   * Keep TeamView mounted behind the list. While non-null labels/gestures pause and bodies
   * walk via toward(); once settled the host hides and stops its rAF, and onRowsSettled(true)
   * tells the list to swap its placeholder for <BotAvatar>. Pass a memoized Map (coordinates
   * in TeamView-local space, e.g. {x: 36, y: rowCenterY, radius: 24}) and don't update it on
   * scroll. Set rowTargets back to null to resume the all-view; onRowsSettled(false) fires.
   */
  rowTargets?: ReadonlyMap<string, TeamRowTarget> | null;
  onRowsSettled?: (settled: boolean) => void;
  /** A scroll during the transition hands ownership to the moving list immediately. */
  skipHandoff?: boolean;
  /** Ask mode: the picked Mate grows (1.7 vs .84) and labels show roles; a hand pick always wins. */
  asking?: boolean;
  pickedId?: string | null;
  /** Ask feed flight: the target Mate watches the flying pill (world-local point). */
  feedLook?: FeedLookSource | null;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Label ink over the pastel agent colours: mock --on (4.5:1+ on all 8 light and dark colours). */
const LIGHT_LABEL_INK = '#383A42';
const DARK_LABEL_INK = '#21252B';
const REPLY_INK_TEXT = '#FAFAFA';
const PHOTO_SCRIM_DARK = 'rgba(250, 250, 250, 0.84)';
const PHOTO_SCRIM_LIGHT = 'rgba(250, 250, 250, 0.80)';

function sameRowTargets(a: ReadonlyMap<string, RowTarget>, b: ReadonlyMap<string, RowTarget>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y || y.x !== x.x || y.y !== x.y || (y.radius ?? 24) !== (x.radius ?? 24)) return false;
  }
  return true;
}

function AvatarBinding({ id, row, meta, uri, onPhoto }: {
  id: string; row?: ProfileRow; meta?: BotMeta; uri?: string;
  onPhoto: (id: string, image: SkImage | null) => void;
}) {
  // Keep the hook call unconditional; passing undefined skips the RPC when an explicit uri wins.
  const resolved = useBotAvatar(uri ? undefined : row, uri ? undefined : meta);
  useSkiaPhoto(id, uri ?? resolved, onPhoto);
  return null;
}

interface TeamLabelProps {
  item: TeamItem;
  line: string;
  labelInk: string;
  themeDark: boolean;
  hasPhoto: boolean;
  syncs: React.MutableRefObject<Map<string, (layout: LabelLayout) => void>>;
  onOpen: (id: string) => void;
  onMenu: (id: string) => void;
}

type LabelBox = Pick<LabelLayout, 'tier' | 'height' | 'lineCount' | 'showReply'>;
const SMALL_BOX: LabelBox = { tier: 'small', height: 23, lineCount: 0, showReply: false };

function TeamLabel({ item, line, labelInk, themeDark, hasPhoto, syncs, onOpen, onMenu }: TeamLabelProps) {
  const id = item.id;
  const position = useSharedValue({ x: 0, y: 0, width: 0, opacity: 0 });
  const boxRef = useRef<LabelBox>(SMALL_BOX);
  const [box, setBox] = useState<LabelBox>(SMALL_BOX);

  // Only width/position animate per frame; text metrics update React state only when
  // the tier or actual preview line count changes (no native text measurement loop).
  const sync = useCallback((layout: LabelLayout) => {
    const { x, y, width, opacity } = layout;
    position.value = { x, y, width, opacity };
    const { tier, height, lineCount, showReply } = layout;
    if (boxRef.current.tier !== tier || boxRef.current.height !== height) {
      boxRef.current = { tier, height, lineCount, showReply };
      setBox(boxRef.current);
    }
  }, [position]);

  useLayoutEffect(() => {
    syncs.current.set(id, sync);
    return () => {
      if (syncs.current.get(id) === sync) syncs.current.delete(id);
    };
  }, [id, sync, syncs]);

  const motion = useAnimatedStyle(() => ({
    opacity: position.value.opacity,
    width: position.value.width,
    transform: [{ translateX: position.value.x }, { translateY: position.value.y }],
  }));

  const { tier, showReply, height, lineCount } = box;
  const nameSize = LABEL_NAME_SIZE[tier];
  const lineSize = LABEL_LINE_SIZE[tier];
  // Heights mirror labelHeight(): big name 31, mid/small name 23 (small uses 18px glyphs),
  // preview lines 3 + lines × lineHeight, reply pill 40 + 11 margin.
  const nameLH = tier === 'big' ? 31 : tier === 'mid' ? 23 : 18;
  const lineLH = LABEL_LINE_HEIGHT[tier];

  const stateWord = item.state === 'wait' ? '返信待ち'
    : item.state === 'news' ? '新着'
      : item.state === 'work' ? '作業中'
        : item.state === 'sleep' ? '休止中' : '待機中';
  const spoken = [item.name, stateWord, line, showReply ? LABEL_REPLY_TEXT : ''].filter(Boolean).join('、');

  return (
    <Animated.View
      accessible
      focusable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint="ダブルタップで開く。長押し、またはメニュー操作でメニューを開く"
      accessibilityActions={[
        { name: 'activate', label: showReply ? LABEL_REPLY_TEXT : '開く' },
        { name: 'menu', label: 'メニューを開く' },
      ]}
      onAccessibilityAction={(event) => {
        const action = event.nativeEvent.actionName;
        if (action === 'longpress' || action === 'menu') onMenu(id);
        else if (action === 'activate' || action === 'tap') onOpen(id);
      }}
      onAccessibilityTap={() => onOpen(id)}
      pointerEvents="none"
      style={[
        styles.label,
        {
          height,
          borderRadius: hasPhoto ? 12 : 0,
          paddingHorizontal: hasPhoto ? 4 : 0,
          backgroundColor: hasPhoto ? (themeDark ? PHOTO_SCRIM_DARK : PHOTO_SCRIM_LIGHT) : 'transparent',
        },
        motion,
      ]}
    >
      <Text
        allowFontScaling={false}
        numberOfLines={1}
        ellipsizeMode="tail"
        style={[styles.name, fontStyle('800'), {
          height: nameLH, lineHeight: nameLH, fontSize: nameSize,
          letterSpacing: -nameSize * 0.01, color: labelInk,
        }]}
      >
        {item.name}
      </Text>
      {lineCount > 0 ? (
        <Text
          allowFontScaling={false}
          numberOfLines={lineCount}
          ellipsizeMode="tail"
          style={[styles.line, fontStyle('700'), {
            height: lineLH * lineCount, lineHeight: lineLH, fontSize: lineSize,
            marginTop: 3, color: labelInk,
          }]}
        >
          {line}
        </Text>
      ) : null}
      {showReply ? (
        <View style={[styles.reply, { height: 40, marginTop: 11, borderRadius: 20, backgroundColor: labelInk }]}>
          <Text
            allowFontScaling={false}
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.replyText, fontStyle('700')]}
          >
            {LABEL_REPLY_TEXT}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  );
}

export function TeamView({
  items, view = 'ok', onOpen, onMenu, region, rowTargets = null, onRowsSettled, skipHandoff,
  asking: askingProp, pickedId: pickedIdProp, feedLook = null, style, testID,
}: TeamViewProps) {
  const active = useAgentWorldFocus();
  const { world, ask, scene: worldScene, syncMates, invalidate } = useAgentWorld();
  const asking = askingProp ?? ask.asking;
  const askedId = pickedIdProp !== undefined ? pickedIdProp : ask.pickedId;
  const pickedId = asking ? askedId ?? null : null;
  const { theme } = useTheme();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [rowsSnapped, setRowsSnapped] = useState(false);
  const sizeRef = useRef(size); sizeRef.current = size;

  const onOpenRef = useRef(onOpen); onOpenRef.current = onOpen;
  const onMenuRef = useRef(onMenu); onMenuRef.current = onMenu;
  const onRowsSettledRef = useRef(onRowsSettled); onRowsSettledRef.current = onRowsSettled;
  const regionRef = useRef(region); regionRef.current = region;

  const resolveRegion = useCallback((): Region => {
    const r = regionRef.current;
    if (r) return typeof r === 'function' ? r() : r;
    const { width, height } = sizeRef.current;
    return { x0: 7, y0: 6, x1: Math.max(24, width - 7), y1: Math.max(66, height - 8) };
  }, []);
  const sceneRef = useRef<TeamScene | null>(null);
  if (!sceneRef.current) sceneRef.current = new TeamScene({ region: resolveRegion });
  const scene = sceneRef.current;

  const listing = rowTargets != null;
  const hideAll = view === 'empty' || view === 'error';
  const hasShown = !hideAll && items.some((item) => !item.away);
  const interactive = active && !listing && hasShown;
  const interactiveRef = useRef(interactive); interactiveRef.current = interactive;

  useLayoutEffect(() => {
    scene.feedLook = feedLook;
    return () => { if (scene.feedLook === feedLook) scene.feedLook = null; };
  }, [feedLook, scene]);

  const photosRef = useRef<Map<string, SkImage>>(new Map());
  const labelSyncsRef = useRef(new Map<string, (layout: LabelLayout) => void>());

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  // Shared roster + world state plumbing. Only the focused Team scene mutates the shared
  // world: empty/error hides every body (mock sift()); offline makes non-group bodies doze.
  useLayoutEffect(() => {
    if (!active) return;
    const synced = items.map((item) => ({
      ...item,
      away: item.away === true || hideAll,
      dozing: item.members ? item.dozing === true : (view === 'offline' || item.dozing === true),
    }));
    syncMates(synced);
  }, [items, view, hideAll, active, syncMates]);
  useLayoutEffect(() => {
    if (!active) return;
    if (world.view !== view) { world.view = view; invalidate(); }
  }, [view, active, world, invalidate]);
  useLayoutEffect(() => { if (active) invalidate(); }, [region, scene, active, invalidate]);
  useLayoutEffect(() => {
    if (!active) return;
    if (ask.asking !== asking || ask.pickedId !== pickedId) worldScene.setAsking(asking, pickedId);
  }, [active, asking, pickedId, ask.asking, ask.pickedId, worldScene]);
  useLayoutEffect(() => {
    if (!active) return;
    const picked = pickedId ? world.mates.find((m) => m.id === pickedId) ?? null : null;
    if (scene.asking !== asking || scene.picked !== picked) {
      scene.asking = asking;
      scene.picked = picked;
      invalidate();
    }
  }, [asking, pickedId, items, active, world, scene, invalidate]);
  useLayoutEffect(() => {
    if (!active) return;
    return () => {
      worldScene.setAsking(false, null);
      if (scene.asking || scene.picked) {
        scene.asking = false;
        scene.picked = null;
        invalidate();
      }
    };
  }, [active, worldScene, scene, invalidate]);

  // List-row handoff (mock home.rows): labels/gestures pause, bodies walk via toward(),
  // then the host reports resting and the list shows its own BotAvatars with rAF stopped.
  useLayoutEffect(() => {
    if (!active) return;
    const next = rowTargets ?? null;
    const prev = scene.rows;
    if (!next && !prev) return;
    if (next && prev && sameRowTargets(prev, next)) { scene.rows = next; return; }
    scene.setRows(next);
    setRowsSnapped(false);
    onRowsSettledRef.current?.(false);
    invalidate();
  }, [active, rowTargets, scene, invalidate]);

  const onRest = useCallback((resting: boolean) => {
    if (!resting || !sceneRef.current?.rows) return;
    setRowsSnapped(true);
    onRowsSettledRef.current?.(true);
  }, []);

  const syncLabels = useCallback(() => {
    const syncs = labelSyncsRef.current;
    if (!syncs.size) return;
    for (const m of world.mates) {
      if (m.away) continue;
      const layout = scene.labelFor(m);
      if (layout) syncs.get(m.id)?.(layout);
    }
  }, [world, scene]);

  const onPhoto = useCallback((id: string, image: SkImage | null) => {
    const map = photosRef.current;
    if (image) {
      if (map.get(id) === image) return;
      map.set(id, image);
    } else {
      if (!map.has(id)) return;
      map.delete(id);
    }
    invalidate();
  }, [invalidate]);

  // Pointer hit: the topmost label box first (mock labels have pointer-events:none, so the
  // RN gesture layer hit-tests both labels and the rendered 96-point contours here).
  const hitAt = useCallback((x: number, y: number): Mate | null => {
    for (let i = world.mates.length - 1; i >= 0; i--) {
      const m = world.mates[i];
      if (m.away || !m.id) continue;
      const l = scene.labelFor(m);
      if (l && l.opacity > 0.5 && x >= l.x && x <= l.x + l.width && y >= l.y && y <= l.y + l.height) return m;
    }
    return world.hitTest(x, y);
  }, [world, scene]);

  const updatePtr = useCallback((x: number, y: number) => {
    world.ptr.x = x; world.ptr.y = y; world.ptr.t = world.t;
  }, [world]);

  const pressRef = useRef<Mate | null>(null);
  const panActiveRef = useRef(false);
  useLayoutEffect(() => {
    if (interactive) return;
    pressRef.current = null;
    panActiveRef.current = false;
    scene.drag = null;
  }, [interactive, scene]);

  // RNGH gestures: tap (open), drag (jostle), long press (menu) are exclusive, and each starts
  // from the pointer-down target captured by the highest-priority Tap onBegin. Tap max 8 dp /
  // 450 ms vs pan min 9 dp / long press 500 ms prevents accidental taps after drags/long presses.
  const tap = useTapGesture({
    runOnJS: true,
    enabled: interactive,
    maxDuration: 450,
    maxDistance: 8,
    onBegin: (e) => {
      if (!interactiveRef.current) return;
      updatePtr(e.x, e.y);
      const target = hitAt(e.x, e.y);
      pressRef.current = target;
      if (target) {
        scene.dragStart(world, e.x, e.y, target);
        buzz('light', world.reducedMotion);
        invalidate();
      }
    },
    onActivate: (e) => {
      if (!interactiveRef.current) return;
      const target = pressRef.current;
      pressRef.current = null;
      if (scene.drag) scene.drag = null;
      updatePtr(e.x, e.y);
      if (target && !target.away && world.mates.includes(target)) onOpenRef.current(target.id);
    },
  });

  const pan = usePanGesture({
    runOnJS: true,
    enabled: interactive,
    minDistance: 9,
    maxPointers: 1,
    onActivate: (e) => {
      if (!interactiveRef.current) return;
      panActiveRef.current = true;
      updatePtr(e.x, e.y);
      const d = scene.drag;
      if (d) { d.moved = true; scene.dragMove(e.x, e.y); }
      invalidate();
    },
    onUpdate: (e) => {
      if (!interactiveRef.current) return;
      updatePtr(e.x, e.y);
      if (scene.drag) { scene.dragMove(e.x, e.y); invalidate(); }
    },
    onFinalize: (e) => {
      const wasActive = panActiveRef.current;
      panActiveRef.current = false;
      const d = scene.drag;
      if (d) {
        if (wasActive && d.moved) scene.dragEnd(e.canceled === true);
        else scene.drag = null;
        invalidate();
      }
      if (wasActive) pressRef.current = null;
    },
  });

  const longPress = useLongPressGesture({
    runOnJS: true,
    enabled: interactive,
    minDuration: 500,
    maxDistance: 8,
    onActivate: (e) => {
      if (!interactiveRef.current) return;
      const target = pressRef.current ?? hitAt(e.x, e.y);
      pressRef.current = null;
      if (scene.drag) scene.drag = null;
      updatePtr(e.x, e.y);
      if (target && !target.away && world.mates.includes(target)) onMenuRef.current(target.id);
      invalidate();
    },
  });

  const gesture = useExclusiveGestures(tap, longPress, pan);

  const labelInk = theme.dark ? DARK_LABEL_INK : LIGHT_LABEL_INK;
  const visible = hideAll ? [] : items.filter((item) => !item.away);

  const hasPhoto = (item: TeamItem): boolean =>
    !!item.uri || !!(item.row?.has_avatar && (item.meta ?? readBotMeta(item.row)).imageKind !== 'shape');

  return (
    <View
      testID={testID}
      onLayout={onLayout}
      pointerEvents={interactive ? 'box-none' : 'none'}
      accessibilityElementsHidden={!active || listing}
      importantForAccessibility={!active || listing ? 'no-hide-descendants' : 'auto'}
      style={[styles.root, style]}
    >
      {size.width > 0 && size.height > 0 ? (
        <GestureDetector gesture={gesture}>
          <View style={StyleSheet.absoluteFill} collapsable={false}>
            <AgentWorldHost
              active={active}
              scene={scene}
              width={size.width}
              height={size.height}
              hidden={listing && (rowsSnapped || skipHandoff)}
              photosRef={photosRef}
              onFrame={syncLabels}
              onRest={onRest}
            />
            {!listing ? (
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                {visible.map((item) => (
                  <TeamLabel
                    key={item.id}
                    item={item}
                    line={asking ? item.role ?? '' : lineOf(item, view)}
                    labelInk={labelInk}
                    themeDark={theme.dark}
                    hasPhoto={hasPhoto(item)}
                    syncs={labelSyncsRef}
                    onOpen={onOpen}
                    onMenu={onMenu}
                  />
                ))}
              </View>
            ) : null}
          </View>
        </GestureDetector>
      ) : null}
      {items.map((item) => hasPhoto(item)
        ? <AvatarBinding key={item.id} id={item.id} row={item.row} meta={item.meta} uri={item.uri} onPhoto={onPhoto} />
        : null)}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  label: {
    position: 'absolute',
    left: 0,
    top: 0,
    alignItems: 'center',
    overflow: 'hidden',
  },
  name: {
    width: '100%',
    textAlign: 'center',
  },
  line: {
    width: '100%',
    textAlign: 'center',
  },
  reply: {
    maxWidth: '100%',
    alignSelf: 'center',
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replyText: {
    color: REPLY_INK_TEXT,
    fontSize: 15,
    lineHeight: 20,
    textAlign: 'center',
  },
});
