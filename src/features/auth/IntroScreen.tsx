// D-Intro (#262): the seven-step first-run practice from design/mock/js/intro.js.
// Dedicated six-body world inside the shared Skia host; no real cast, conversation or server is touched.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AppState, Pressable, ScrollView, Text, View, useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { GestureDetector, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Svg, { Path } from 'react-native-svg';
import type { SkCanvas } from '@shopify/react-native-skia';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, Tap } from '../../components';
import { buzz, useReducedMotion } from '../../components/motion';
import type { RootScreenProps } from '../../navigation/types';
import { agentColor, fontStyle, useTheme } from '../../theme';
import { AgentWorld, type Region } from '../agent-world';
import { WorldSceneLayer, useAgentWorld, useAgentWorldFocus } from '../agent-world/react';
import { useTeamFeed } from '../agent-world/use-team-feed';
import type { Rect } from '../chat/logic/chat-motion';
import { GateButton, GatePlainButton } from './gate-parts';
import {
  INTRO_BACK_LABEL, INTRO_BODIES, INTRO_CAST, INTRO_COVER_LEAD, INTRO_HEADINGS, INTRO_SIGN_IN_LABEL, INTRO_START_LABEL,
  INTRO_TRIES, INTRO_WORK_NEXT_LABEL, introBackAction, introBigLabel,
  introBox, introDoneButtonLabel, introDoneText, introHeroIndex, introMouth, introNextAction, introOutcomeTiming,
  introSkipAction, introSkipLabel, introStepIndex, introStepLabel, introTalkTop, introTapLabel, introTextTop,
  introWorkDelay, type IntroPhase,
} from './intro-logic';
import { IntroScene } from './intro-scene';
import { drawIntroOver } from './intro-render';
import { AllowCard, IntroCardMotion, Reveal } from './intro-parts';
import { HERMATE_WORDMARK, WORDMARK_VIEWBOX } from './intro-wordmark';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

interface CardAnimState {
  kind: 'eat' | 'toss';
  key: number;
  rect: Rect;
  mouth: { x: number; y: number };
  label: string;
  fill: number;
}

const DEFAULT_TEXT_HEIGHT: Record<IntroPhase, number> = {
  cover: 300, touch: 150, ask: 290, work: 170, big: 150, allow: 360, done: 220,
};

function defaultTextHeight(phase: IntroPhase, short: boolean): number {
  const base = DEFAULT_TEXT_HEIGHT[phase];
  return short ? Math.round(base * 0.82) : base;
}

export function IntroScreen({ navigation, route }: RootScreenProps<'Intro'>) {
  const again = !!route.params?.again;
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const active = useAgentWorldFocus();
  const { invalidate } = useAgentWorld();

  const compact = height <= 620;
  const short = height <= 700;
  const narrow = width <= 345;
  const bottomPad = (compact ? 14 : 24) + insets.bottom;
  const barTop = insets.top + 2;

  const [phase, setPhase] = useState<IntroPhase>(() => (again ? 'touch' : 'cover'));
  const [going, setGoing] = useState(false);
  const [pick, setPick] = useState<number | null>(null);
  const [yes, setYes] = useState(true);
  const [textHeights, setTextHeights] = useState<Partial<Record<IntroPhase, number>>>({});
  const [sending, setSending] = useState<number | null>(null);
  const sendingRef = useRef<number | null>(null);
  const [workSteps, setWorkSteps] = useState(0);
  const [workAnswer, setWorkAnswer] = useState(false);
  const [cardAnim, setCardAnim] = useState<CardAnimState | null>(null);
  const [allowKey, setAllowKey] = useState(0);
  const [allowBusy, setAllowBusy] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  const maxTextHeight = Math.max(120, height - bottomPad - (barTop + 56));
  const rawTextHeight = textHeights[phase] ?? defaultTextHeight(phase, short);
  const textHeight = Math.min(rawTextHeight, maxTextHeight);
  const textOverflow = rawTextHeight > maxTextHeight + 0.5;
  const textTop = introTextTop(height, bottomPad, textHeight);
  const box = introBox(width, barTop, textTop, phase);
  const boxRef = useRef<Region>(box);
  boxRef.current = box;

  const phaseRef = useRef(phase); phaseRef.current = phase;
  const activeRef = useRef(active); activeRef.current = active;
  const reducedRef = useRef(reduced); reducedRef.current = reduced;

  // Dedicated world: six practice bodies only. The shared roster/world is never mutated.
  const worldRef = useRef<AgentWorld | null>(null);
  if (!worldRef.current) {
    const w = new AgentWorld({
      width: width > 0 ? width : 390, height: height > 0 ? height : 780,
      dark: theme.dark, reducedMotion: reduced,
    });
    for (const c of INTRO_CAST) w.addMate({ ...c });
    w.press.set(0);
    worldRef.current = w;
  }
  const world = worldRef.current;

  useLayoutEffect(() => { invalidate(); }, [barTop, textTop, width, invalidate]);

  const handlersRef = useRef<{ onPhase: (next: IntroPhase) => void }>({ onPhase: () => {} });
  const sceneRef = useRef<IntroScene | null>(null);
  if (!sceneRef.current) {
    sceneRef.current = new IntroScene({
      box: () => boxRef.current,
      onPhase: (next) => handlersRef.current.onPhase(next),
    });
  }
  const scene = sceneRef.current;

  const feed = useTeamFeed(world, invalidate);
  scene.setFeedLook(feed.lookRef);

  const labelPos = useSharedValue({ x: 0, y: 0, width: 0, opacity: 0 });
  const tapPos = useSharedValue({ x: 0, y: 0, size: 0 });
  const syncOverlay = useCallback(() => {
    if (scene.phase !== 'big' && scene.phase !== 'touch') return;
    scene.refreshOverlay(world);
    const l = scene.label;
    if (l) labelPos.value = l;
    const t = scene.tap;
    if (t) tapPos.value = t;
  }, [scene, world, labelPos, tapPos]);

  const drawOver = useCallback((canvas: SkCanvas) => drawIntroOver(canvas, world, scene), [world, scene]);

  // World lifecycle: scene, theme and reduced motion.
  useLayoutEffect(() => {
    world.setScene(scene);
    return () => { world.setScene(null); };
  }, [world, scene]);
  useLayoutEffect(() => { world.setDark(theme.dark); invalidate(); }, [theme.dark, world, invalidate]);
  useLayoutEffect(() => { world.setReducedMotion(reduced); invalidate(); }, [reduced, world, invalidate]);

  const goPhase = useCallback((next: IntroPhase) => {
    if (next === 'work') { setWorkSteps(0); setWorkAnswer(false); }
    setGoing(false);
    setPhase(next);
  }, []);
  handlersRef.current.onPhase = (next) => goPhase(next);

  // Mock openIntro/inGo on first mount and every phase change.
  const prevPhaseRef = useRef<IntroPhase | null>(null);
  const initialRef = useRef(true);
  const runTokenRef = useRef(0);
  useLayoutEffect(() => {
    scene.enter(world, phase, prevPhaseRef.current, initialRef.current);
    initialRef.current = false;
    prevPhaseRef.current = phase;
    runTokenRef.current++;
    invalidate();
  }, [phase, world, scene, invalidate]);

  // Cancel in-flight effects when a phase is left.
  const animTokenRef = useRef(0);
  const animTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const clearAnimTimers = useCallback(() => {
    for (const t of animTimers.current) clearTimeout(t);
    animTimers.current = [];
  }, []);
  useLayoutEffect(() => {
    if (phase !== 'ask') { feed.cancel('abort'); sendingRef.current = null; setSending(null); }
    if (phase !== 'allow') {
      clearAnimTimers();
      animTokenRef.current++;
      setCardAnim(null);
      setAllowBusy(false);
      scene.eating = false;
      scene.mouthOpen = false;
      scene.holdProgress = 0;
    }
  }, [phase, feed.cancel, clearAnimTimers, scene]);

  // Backgrounding / losing focus must not let a flying pill or eat timer send the lesson onward.
  useEffect(() => {
    if (active) return;
    feed.cancel('abort');
    sendingRef.current = null;
    setSending(null);
    clearAnimTimers();
    animTokenRef.current++;
    setCardAnim(null);
    setAllowBusy(false);
    scene.eating = false;
    scene.mouthOpen = false;
    scene.holdProgress = 0;
    setAllowKey((k) => k + 1);
  }, [active, feed.cancel, clearAnimTimers, scene]);

  useEffect(() => () => {
    clearAnimTimers();
    animTokenRef.current++;
  }, [clearAnimTimers]);

  // Work: steps every 620 ms, answer 760 ms later; reduced motion shows everything at once.
  const currentTry = INTRO_TRIES[pick ?? 0] ?? INTRO_TRIES[0]!;
  const visibleSteps = reduced ? currentTry.s.length : Math.min(workSteps, currentTry.s.length);
  const answerVisible = reduced ? phase === 'work' : workAnswer;
  scene.working = phase === 'work' && !answerVisible;

  useEffect(() => {
    if (phase !== 'work' || reduced || !active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (workSteps < currentTry.s.length) {
      timer = setTimeout(() => setWorkSteps((n) => Math.min(currentTry.s.length, n + 1)), introWorkDelay('step', false));
    } else if (!workAnswer) {
      timer = setTimeout(() => setWorkAnswer(true), introWorkDelay('answer', false));
    }
    return () => { if (timer) clearTimeout(timer); };
  }, [phase, reduced, active, workSteps, workAnswer, currentTry.s.length, pick]);

  useEffect(() => {
    if (phase !== 'work' || !answerVisible) return;
    const m = world.mates[0];
    if (!m) return;
    m.smile(2.2);
    buzz('light', reduced);
    invalidate();
  }, [phase, answerVisible, reduced, world, invalidate]);

  // Navigation actions.
  const startWork = useCallback((index: number) => {
    setPick(index);
    setSending(null);
    goPhase('work');
  }, [goPhase]);

  const finishAsk = useCallback((index: number, token: number) => {
    if (token !== runTokenRef.current || phaseRef.current !== 'ask' || !activeRef.current || !mountedRef.current || AppState.currentState !== 'active') {
      if (token === runTokenRef.current) { sendingRef.current = null; setSending(null); }
      return;
    }
    sendingRef.current = null;
    setSending(null);
    startWork(index);
  }, [startWork]);

  const startCover = useCallback(() => {
    if (phaseRef.current !== 'cover') return;
    if (!scene.startCover(world)) return;
    buzz('light', reducedRef.current);
    if (!reducedRef.current) setGoing(true);
    invalidate();
  }, [scene, world, invalidate]);

  const end = useCallback(() => {
    if (introSkipAction(again) === 'close') { navigation.goBack(); return; }
    const poses = world.mates.map(m => ({ x: m.x, y: m.y, radius: m.R.x, expansion: m.e.x, ring: Array.from(m.r) }));
    navigation.navigate('Welcome', { fromIntro: true, poses });
  }, [again, navigation, world]);

  // Welcome's back action, including Android back, returns to the start of the first-run introduction.
  useEffect(() => navigation.addListener('blur', () => {
    if (!again) goPhase('cover');
  }), [again, navigation, goPhase]);

  const next = useCallback(() => {
    const action = introNextAction(phaseRef.current);
    if (action === 'start') { startCover(); return; }
    if (action === 'end') { end(); return; }
    goPhase(action);
  }, [startCover, end, goPhase]);

  const back = useCallback(() => {
    const action = introBackAction(phaseRef.current, again);
    if (action === 'close') { navigation.goBack(); return; }
    if (action) goPhase(action);
  }, [again, navigation, goPhase]);

  const signIn = useCallback(() => { navigation.navigate('SignIn'); }, [navigation]);

  const nextRef = useRef(next); nextRef.current = next;
  const backRef = useRef(back); backRef.current = back;

  // Root origin for converting window coordinates (presses / cards) to world coordinates.
  const rootRef = useRef<React.ComponentRef<typeof View>>(null);
  const rootOriginRef = useRef({ x: 0, y: 0 });
  const onRootLayout = () => {
    rootRef.current?.measureInWindow((x, y) => { rootOriginRef.current = { x, y }; });
  };

  // Ask: measured button centre → flying pill → work.
  const askRefs = useRef<Array<React.ComponentRef<typeof Pressable> | null>>([]);
  const startAsk = useCallback((index: number, rect: Rect | null) => {
    if (!mountedRef.current || phaseRef.current !== 'ask' || sendingRef.current === null) return;
    if (reducedRef.current) {
      sendingRef.current = null;
      setSending(null);
      world.mates[0]?.smile(1.2);
      invalidate();
      startWork(index);
      return;
    }
    const token = runTokenRef.current;
    const origin = rect
      ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      : { x: width / 2, y: Math.max(boxRef.current.y0 + 80, height - bottomPad - 120) };
    const started = feed.start('luna', INTRO_TRIES[index]!.q, origin, false, () => finishAsk(index, token));
    if (!started) {
      sendingRef.current = null;
      setSending(null);
      if (mountedRef.current && phaseRef.current === 'ask' && activeRef.current && AppState.currentState === 'active') startWork(index);
    }
  }, [startWork, feed, finishAsk, width, height, bottomPad, world, invalidate]);
  const chooseAsk = (index: number) => {
    if (!mountedRef.current || phaseRef.current !== 'ask' || sendingRef.current !== null) return;
    sendingRef.current = index;
    setSending(index);
    if (reducedRef.current) { startAsk(index, null); return; }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finishMeasure = (rect: Rect | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      startAsk(index, rect);
    };
    timer = setTimeout(() => finishMeasure(null), 120);
    const node = askRefs.current[index];
    if (!node?.measureInWindow) { finishMeasure(null); return; }
    node.measureInWindow((x, y, w, h) => {
      const o = rootOriginRef.current;
      finishMeasure(w > 0 && h > 0 ? { x: x - o.x, y: y - o.y, width: w, height: h } : null);
    });
  };

  const fallbackCardRect = (): Rect => {
    const y = Math.min(height - 80, Math.max(barTop + 70, textTop + 60));
    return { x: 24, y, width: Math.max(120, width - 48), height: 190 };
  };

  // Allow: eat (hold or confirm) / toss (deny). Reduced motion skips the choreography.
  const onAllowAction = useCallback((rect: Rect | null, label: string, fill: number) => {
    if (!mountedRef.current || phaseRef.current !== 'allow' || !activeRef.current) return;
    if (reducedRef.current) {
      const money = world.mates[5];
      money?.smile(2.2);
      buzz('light', true);
      setYes(true);
      goPhase('done');
      return;
    }
    const token = ++animTokenRef.current;
    const r = rect ?? fallbackCardRect();
    const mouth = introMouth(world.face);
    setAllowBusy(true);
    scene.eating = true;
    scene.mouthOpen = false;
    setCardAnim({ kind: 'eat', key: token, rect: r, mouth, label, fill });
    clearAnimTimers();
    const timing = introOutcomeTiming(false);
    const money = world.mates[5];
    invalidate();
    animTimers.current.push(setTimeout(() => {
      if (token !== animTokenRef.current || phaseRef.current !== 'allow') return;
      scene.mouthOpen = true; scene.holdProgress = 0; invalidate();
    }, timing.mouthOpenMs));
    animTimers.current.push(setTimeout(() => {
      if (token !== animTokenRef.current || phaseRef.current !== 'allow') return;
      scene.eating = false; scene.mouthOpen = false;
      if (money) { money.mouth.t = 0; money.smile(2.2); }
      buzz('light', reducedRef.current);
      setCardAnim(null);
      invalidate();
    }, timing.landMs));
    animTimers.current.push(setTimeout(() => {
      if (token !== animTokenRef.current || phaseRef.current !== 'allow') return;
      setYes(true);
      goPhase('done');
    }, timing.doneMs));
  }, [goPhase, clearAnimTimers, invalidate, scene, world, textTop, barTop, height, width]);

  const onDenyAction = useCallback((rect: Rect | null, label: string) => {
    if (!mountedRef.current || phaseRef.current !== 'allow' || !activeRef.current) return;
    if (reducedRef.current) { setYes(false); goPhase('done'); return; }
    const token = ++animTokenRef.current;
    const r = rect ?? fallbackCardRect();
    setAllowBusy(true);
    setCardAnim({ kind: 'toss', key: token, rect: r, mouth: { x: 0, y: 0 }, label, fill: 0 });
    clearAnimTimers();
    const timing = introOutcomeTiming(false);
    animTimers.current.push(setTimeout(() => {
      if (token !== animTokenRef.current || phaseRef.current !== 'allow') return;
      setYes(false);
      goPhase('done');
    }, timing.tossMs));
  }, [goPhase, clearAnimTimers, textTop, barTop, height, width]);

  const onHoldProgress = useCallback((value: number) => {
    scene.holdProgress = value;
    invalidate();
  }, [scene, invalidate]);

  const onTapHero = useCallback((px?: number, py?: number) => {
    const p = phaseRef.current;
    if (p !== 'touch' && p !== 'big') return;
    const hero = world.mates[introHeroIndex(p)];
    if (hero && px !== undefined && py !== undefined) {
      hero.poke(Math.atan2(py - hero.y, px - hero.x), 420, reducedRef.current);
    }
    buzz('light', reducedRef.current);
    invalidate();
    goPhase(p === 'touch' ? 'ask' : 'allow');
  }, [world, invalidate, goPhase]);
  // On Android a stationary press can fail Pan without ever activating it. Let Tap own short presses.
  const tap = useTapGesture({
    runOnJS: true, enabled: active, maxDistance: 12,
    onActivate: (e) => {
      if (scene.hitsHero(world, e.x, e.y)) onTapHero(e.x, e.y);
    },
  });
  const pan = usePanGesture({
    runOnJS: true, enabled: active, maxPointers: 1, minDistance: 12,
    onBegin: (e) => {
      if (scene.pointerDown(world, e.x, e.y)) buzz('light', reducedRef.current);
      invalidate();
    },
    onUpdate: (e) => {
      scene.pointerMove(world, e.x, e.y);
      invalidate();
    },
    onFinalize: (e) => {
      const action = scene.pointerUp(world, e.x, e.y, e.canceled === true);
      if (action === 'next') nextRef.current();
      else if (action === 'back') backRef.current();
      invalidate();
    },
  });
  const gesture = useCompetingGestures(tap, pan);

  const onTextLayout = (phaseKey: IntroPhase) => (e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    setTextHeights((prev) => (Math.abs((prev[phaseKey] ?? -1) - h) < 0.5 ? prev : { ...prev, [phaseKey]: h }));
  };

  // Overlay styles (per-frame updates stay on the UI thread).
  const labelStyle = useAnimatedStyle(() => ({
    opacity: labelPos.value.opacity,
    width: labelPos.value.width,
    transform: [{ translateX: labelPos.value.x }, { translateY: labelPos.value.y }],
  }));
  const tapStyle = useAnimatedStyle(() => ({
    width: tapPos.value.size,
    height: tapPos.value.size,
    transform: [{ translateX: tapPos.value.x }, { translateY: tapPos.value.y }],
  }));

  const accent = agentColor(INTRO_CAST[5].color, theme.dark);
  const labelInk = theme.dark ? '#21252B' : '#383A42';
  const onAccent = theme.dark ? '#21252B' : '#383A42';

  const headingSize = phase === 'work' && short ? 21 : compact ? 21 : short ? 24 : 30;
  const headingStyle = {
    ...fontStyle('700'), fontSize: headingSize, lineHeight: Math.round(headingSize * 1.32),
    letterSpacing: narrow ? -0.04 * headingSize : -0.02 * headingSize, color: theme.fg,
  } as const;
  const bodySize = compact ? 14 : 16;
  const bodyLine = compact ? Math.round(bodySize * 1.55) : phase === 'work' && short ? 24 : 27;
  const bodyStyle = {
    ...fontStyle('400'), fontSize: phase === 'work' && short ? 14 : bodySize, lineHeight: bodyLine,
    marginTop: compact ? 6 : phase === 'work' && short ? 4 : 10, color: theme.fg,
  } as const;

  const containerW = Math.max(0, width - 48);
  const wordWidth = short ? Math.min(containerW * 0.54, 200) : Math.min(containerW * 0.68, 262);
  const wordHeight = wordWidth * (744 / 4350);
  const coverBlockOpacity = going ? 0 : 1;
  const barVisible = phase !== 'cover' && !going;
  const tapLabel = introTapLabel(phase);
  const bigLabel = introBigLabel();
  const moneyName = INTRO_CAST[5].name;

  const copyContent = (
      <View
        onLayout={onTextLayout(phase)}
        pointerEvents="box-none"
        style={{ width: '100%', minHeight: (phase === 'touch' || phase === 'big') && !compact ? 150 : undefined }}>
        {phase === 'cover' ? (
          <View pointerEvents={going ? 'none' : 'box-none'} style={{ opacity: coverBlockOpacity }}>
            <Reveal delay={reduced ? 0 : 1000} reduced={reduced} pointerEvents="none">
              <Svg width={wordWidth} height={wordHeight} viewBox={WORDMARK_VIEWBOX}
                accessible accessibilityRole="image" accessibilityLabel="Hermate">
                <Path d={HERMATE_WORDMARK} fill={theme.fg} fillRule="evenodd" />
              </Svg>
            </Reveal>
            <Reveal delay={reduced ? 0 : 1150} reduced={reduced} pointerEvents="none">
              <Text style={{
                ...fontStyle('700'), marginTop: short ? 12 : 18,
                fontSize: short ? 18 : 21, lineHeight: short ? 28 : 32.5, letterSpacing: 0, color: theme.fg,
              }}>{INTRO_COVER_LEAD}</Text>
            </Reveal>
            <Reveal delay={reduced ? 0 : 1450} reduced={reduced}>
              <View style={{ marginTop: short ? 14 : 26, gap: 8 }}>
                <GateButton label={INTRO_START_LABEL} onPress={startCover} />
                <GatePlainButton label={INTRO_SIGN_IN_LABEL} onPress={signIn} />
              </View>
            </Reveal>
          </View>
        ) : null}

        {phase === 'touch' ? (
          <>
            <Reveal delay={reduced ? 0 : 120} reduced={reduced} pointerEvents="none">
              <Text accessibilityRole="header" style={headingStyle}>{INTRO_HEADINGS.touch}</Text>
              <Text style={bodyStyle}>{INTRO_BODIES.touch}</Text>
            </Reveal>
          </>
        ) : null}

        {phase === 'ask' ? (
          <>
            <Reveal delay={reduced ? 0 : 120} reduced={reduced} pointerEvents="none">
              <Text accessibilityRole="header" style={headingStyle}>{INTRO_HEADINGS.ask}</Text>
              <Text style={bodyStyle}>{INTRO_BODIES.ask}</Text>
            </Reveal>
            <View style={{ marginTop: short ? 12 : 22, gap: 9, alignItems: 'flex-end' }}>
              {INTRO_TRIES.map((t, i) => (
                <Reveal key={t.q} delay={reduced ? 0 : 420 + i * 80} reduced={reduced}>
                  <Pressable
                    ref={(node) => { askRefs.current[i] = node; }}
                    accessibilityRole="button"
                    accessibilityLabel={t.q}
                    accessibilityState={{ disabled: sending !== null }}
                    disabled={sending !== null}
                    onPressIn={(e) => {
                      if (phaseRef.current !== 'ask') return;
                      const o = rootOriginRef.current;
                      scene.askLook = { x: e.nativeEvent.pageX - o.x, y: e.nativeEvent.pageY - o.y };
                      invalidate();
                    }}
                    onPressOut={() => { scene.askLook = null; invalidate(); }}
                    onPress={() => chooseAsk(i)}
                    style={{
                      alignSelf: 'flex-end', maxWidth: '100%', minHeight: compact ? 46 : 52,
                      paddingVertical: compact ? 9 : 11, paddingHorizontal: compact ? 17 : 20,
                      borderRadius: 26, borderBottomRightRadius: 8,
                      backgroundColor: theme.inv,
                      opacity: sending === null ? 1 : sending === i ? 0 : 0.25,
                    }}>
                    <Text style={{ ...fontStyle('700'), fontSize: compact ? 14 : 16, lineHeight: compact ? 21 : 24, textAlign: 'left', color: theme.invfg }}>
                      {t.q}
                    </Text>
                  </Pressable>
                </Reveal>
              ))}
            </View>
          </>
        ) : null}

        {phase === 'work' ? (
          <>
            <Reveal delay={reduced ? 0 : 120} reduced={reduced} pointerEvents="none">
              <Text accessibilityRole="header" style={headingStyle}>{INTRO_HEADINGS.work}</Text>
              <Text style={bodyStyle}>{INTRO_BODIES.work}</Text>
            </Reveal>
            <Reveal delay={reduced ? 0 : 420} reduced={reduced}>
              <View style={{ marginTop: short ? 14 : 24 }}>
                <GateButton label={INTRO_WORK_NEXT_LABEL} onPress={next} />
              </View>
            </Reveal>
          </>
        ) : null}

        {phase === 'big' ? (
          <Reveal delay={reduced ? 0 : 120} reduced={reduced} pointerEvents="none">
            <Text accessibilityRole="header" style={headingStyle}>{INTRO_HEADINGS.big}</Text>
            <Text style={bodyStyle}>{INTRO_BODIES.big}</Text>
          </Reveal>
        ) : null}

        {phase === 'allow' ? (
          <>
            <Reveal delay={reduced ? 0 : 120} reduced={reduced} pointerEvents="none">
              <Text accessibilityRole="header" style={headingStyle}>{INTRO_HEADINGS.allow}</Text>
            </Reveal>
            <Reveal delay={reduced ? 0 : 420} reduced={reduced}>
              <AllowCard
                key={`allow-${allowKey}`}
                active={active}
                reduced={reduced}
                hidden={!!cardAnim || allowBusy}
                compact={compact}
                accent={accent}
                origin={() => rootOriginRef.current}
                onHoldProgress={onHoldProgress}
                onAllow={onAllowAction}
                onDeny={onDenyAction}
              />
            </Reveal>
          </>
        ) : null}

        {phase === 'done' ? (
          <>
            <Reveal delay={reduced ? 0 : 120} reduced={reduced} pointerEvents="none">
              <Text accessibilityRole="header" style={headingStyle}>{INTRO_HEADINGS.done}</Text>
              <Text style={bodyStyle}>{INTRO_BODIES.done}</Text>
            </Reveal>
            <Reveal delay={reduced ? 0 : 420} reduced={reduced}>
              <View style={{ marginTop: short ? 14 : 24 }}>
                <GateButton label={introDoneButtonLabel(again)} onPress={next} />
              </View>
            </Reveal>
          </>
        ) : null}
      </View>
  );

  return (
    <View ref={rootRef} onLayout={onRootLayout} style={{ flex: 1, overflow: 'hidden' }}>
      {/* Shared Skia host, dedicated six-body world. */}
      <WorldSceneLayer active={active} scene={scene} world={world} ground={theme.bg}
        over={drawOver} onFrame={syncOverlay} />

      {/* Canvas / body gesture layer, below the copy and controls. */}
      <GestureDetector gesture={gesture}>
        <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }} collapsable={false} />
      </GestureDetector>

      {/* The circular touch target on the hero body (touch: start talking, big: ask for the request). */}
      {tapLabel ? (
        <AnimatedPressable
          pointerEvents="none"
          accessibilityRole="button"
          accessibilityLabel={tapLabel}
          onPress={() => onTapHero()}
          style={[{
            position: 'absolute', zIndex: 2, left: 0, top: 0, borderRadius: 9999,
            backgroundColor: 'transparent',
          }, tapStyle]}
        />
      ) : null}

      {/* Big: name + question on the largest body (decorative; the tap target carries the label). */}
      {phase === 'big' ? (
        <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
          style={[{
            position: 'absolute', zIndex: 1, left: 0, top: 0, alignItems: 'center',
          }, labelStyle]}>
          <Text style={{ ...fontStyle('800'), fontSize: 22, lineHeight: 29, textAlign: 'center', color: labelInk }}>{moneyName}</Text>
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, textAlign: 'center', color: labelInk }}>{bigLabel.question}</Text>
        </Animated.View>
      ) : null}

      {/* Work / done talk above the bottom copy (aria-live polite). */}
      {(phase === 'work' || phase === 'done') ? (
        <View pointerEvents="none" accessibilityLiveRegion="polite"
          style={{
            position: 'absolute', zIndex: 2, left: 24, right: 24, top: introTalkTop(box, phase, height),
            alignItems: phase === 'done' ? 'center' : 'stretch', gap: short ? 10 : 16,
          }}>
          {phase === 'work' ? (
            <>
              <Reveal reduced={reduced} pointerEvents="none">
                <View style={{
                  alignSelf: 'flex-end', maxWidth: '84%', borderRadius: 24, borderBottomRightRadius: 7,
                  backgroundColor: theme.inv, paddingVertical: compact ? 8 : 11, paddingHorizontal: compact ? 15 : 18,
                }}>
                  <Text style={{ ...fontStyle('700'), fontSize: compact ? 14 : 16, lineHeight: compact ? 23 : 26, color: theme.invfg }}>
                    {currentTry.q}
                  </Text>
                </View>
              </Reveal>
              <View style={{ gap: compact ? 2 : 7 }}>
                {currentTry.s.slice(0, visibleSteps).map((step, i) => (
                  <Reveal key={`${pick ?? 0}-${i}`} reduced={reduced} pointerEvents="none">
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <AppIcon name="check" size={18} strokeWidth={2.8} color={theme.fg} />
                      <Text style={{ flexShrink: 1, ...fontStyle('700'), fontSize: compact ? 14 : 15, lineHeight: compact ? 21 : 23, color: theme.fg }}>
                        {step}
                      </Text>
                    </View>
                  </Reveal>
                ))}
              </View>
              {answerVisible ? (
                <Reveal reduced={reduced} pointerEvents="none">
                  <Text style={{ ...fontStyle('400'), fontSize: short ? 16 : 18, lineHeight: short ? 25.6 : 31.5, color: theme.fg }}>
                    {currentTry.a}
                  </Text>
                </Reveal>
              ) : null}
            </>
          ) : (
            <Reveal reduced={reduced} pointerEvents="none">
              <View accessibilityLabel={introDoneText(yes)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <AppIcon name={yes ? 'check' : 'x'} size={18} strokeWidth={2.8} color={theme.fg} />
                <Text style={{ ...fontStyle('700'), fontSize: compact ? 14 : 17, lineHeight: compact ? 21 : 24, color: theme.fg }}>
                  {introDoneText(yes)}
                </Text>
              </View>
            </Reveal>
          )}
        </View>
      ) : null}

      {/* Bottom copy: scrolls only when a small screen / large font cannot fit it. */}
      {textOverflow ? (
        <ScrollView
          showsVerticalScrollIndicator={false}
          bounces={false}
          style={{ position: 'absolute', zIndex: 3, left: 24, right: 24, bottom: bottomPad, height: textHeight }}
          contentContainerStyle={{ flexGrow: 0 }}>
          {copyContent}
        </ScrollView>
      ) : (
        <View pointerEvents="box-none" style={{ position: 'absolute', zIndex: 3, left: 24, right: 24, bottom: bottomPad }}>
          {copyContent}
        </View>
      )}

      {/* Top bar: back, three lesson marks, skip / close. Hidden on cover and during the logo transition. */}
      <View pointerEvents={barVisible ? 'box-none' : 'none'}
        style={{
          position: 'absolute', zIndex: 4, left: 8, right: 8, top: barTop, height: 48,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
          opacity: barVisible ? 1 : 0,
        }}
        accessibilityElementsHidden={!barVisible}
        importantForAccessibility={barVisible ? 'auto' : 'no-hide-descendants'}>
        <Tap accessibilityLabel={INTRO_BACK_LABEL} onPress={back}
          style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', marginRight: 44 }}>
          <AppIcon name="arrow-left" size={26} strokeWidth={2.2} color={theme.fg} />
        </Tap>
        <View accessible accessibilityRole="image" accessibilityLabel={introStepLabel(phase)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 9, height: 26 }}>
          {[0, 1, 2].map((i) => {
            const step = introStepIndex(phase);
            return (
              <View key={i} pointerEvents="none" style={{
                width: i === step ? 9 : 7, height: i === step ? 24 : 14, borderRadius: 4,
                backgroundColor: theme.fg, opacity: i > step ? 0.32 : 1,
                transform: [{ rotate: '7deg' }],
              }} />
            );
          })}
        </View>
        <Tap accessibilityLabel={introSkipLabel(again)} onPress={end}
          style={{ minWidth: 92, minHeight: 48, paddingHorizontal: 14, borderRadius: 24, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ ...fontStyle('700'), fontSize: 15, lineHeight: 22, textAlign: 'right', color: theme.fg }}>
            {introSkipLabel(again)}
          </Text>
        </Tap>
      </View>

      {/* Eat / toss card clone above the copy and bar. */}
      {cardAnim && !reduced ? (
        <IntroCardMotion
          key={cardAnim.key}
          kind={cardAnim.kind}
          rect={cardAnim.rect}
          mouth={cardAnim.mouth}
          label={cardAnim.label}
          fill={cardAnim.fill}
          accent={accent}
          onAccent={onAccent}
          compact={compact}
          reduced={reduced}
        />
      ) : null}

      {/* Flying ask pill (Reanimated, no per-frame React updates). */}
      {feed.node}
    </View>
  );
}
