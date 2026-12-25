// The floating capsule input bar shared by D-Home, D-Chat and D-BotChat (with D-ChatRich / D-ChatDictate):
// design/mock `.ask` inside the ink dock — + (attachments / commands), the field with its centered placeholder,
// and one agent-coloured action on the right: send / queue clock / stop / mic. Dictation and attachments keep
// their existing behaviour; the ink skin is opt-in via `accentColor` (Bot Chat passes the Agent's colour).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useIsFocused } from '@react-navigation/native';
import { Tap } from '../../../components';
import { SPRING_GENTLE, SPRING_SNAPPY } from '../../../components/motion';
import { DEMO_UNAVAILABLE } from '../../../hermes/demo/backend';
import { useHermesClient } from '../../../hermes/client-context';
import { fontStyle, useTheme } from '../../../theme';
import { MAX_ATTACHMENTS, admit, type Attachment } from '../logic/attachments';
import { COMPOSER_ACTION_LABEL, composerActionDisabled, composerActionState } from '../logic/chat-shell';
import { NEED_SIGN_IN, insertTranscript } from '../logic/dictation';
import { AttachmentStrip, type PopoverAnchor } from './Attachments';
import { DictateBar, type DictationPhase } from './DictateBar';
import { Icon } from './Icon';
import { pickAttachments, type PickSource } from './pickers';

const japanese = /[\u3040-\u30ff\u3400-\u9fff]/;

/** Soft airy floating pill shadow shared across Chat, Bots quick-send and Group composers. */
export function composerShadow(dark: boolean): string {
  return dark
    ? '0 0 0 1px rgba(255, 255, 255, 0.08), 0 2px 8px rgba(0, 0, 0, 0.24), 0 10px 26px rgba(0, 0, 0, 0.34)'
    : '0 0 0 1px rgba(56, 58, 66, 0.05), 0 2px 8px rgba(56, 58, 66, 0.06), 0 8px 24px rgba(56, 58, 66, 0.08)';
}

/** Smooth UI-thread pop-in for the send / stop action button when text or attachments appear. */
export function SpringAction({ children }: { children: React.ReactNode }) {
  const s = useSharedValue(0.76);
  const o = useSharedValue(0);
  useEffect(() => {
    s.value = withSpring(1, SPRING_SNAPPY);
    o.value = withSpring(1, SPRING_SNAPPY);
  }, [s, o]);
  const style = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ scale: s.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** A short note over the bar for a few seconds (refused permission, too large, nothing heard…). */
export function useFlash(ms = 3500) {
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = useCallback((msg: string) => {
    setNote(msg);
    AccessibilityInfo.announceForAccessibility(msg);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), ms);
  }, [ms]);
  return { note, flash };
}

export function FlashNote({ note }: { note: string | null }) {
  const { theme } = useTheme();
  if (!note) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 12, right: 12, bottom: '100%', marginBottom: -4, alignItems: 'flex-start' }}>
      <View style={{ maxWidth: 300, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.surface,
        boxShadow: theme.elev2, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="circle-alert" size={16} strokeWidth={2.2} color={theme.fg2} />
        <Text style={{ flexShrink: 1, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg }}>{note}</Text>
      </View>
    </View>
  );
}

export function useComposerDraft(onNote: (msg: string) => void, hidden = false) {
  const client = useHermesClient();
  const [items, setItems] = useState<Attachment[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [menu, setMenu] = useState(false);
  const [anchor, setAnchor] = useState<PopoverAnchor | undefined>(undefined);
  const [dictation, setDictation] = useState<DictationPhase | null>(null);
  const [dictating, setDictating] = useState(false);
  // every change goes through `live` at once, so a pick that finishes later merges into the list as it is now
  const live = useRef(items);
  const commit = useCallback((next: Attachment[]) => {
    live.current = next;
    setItems(next);
  }, []);
  const note = useRef(onNote);
  note.current = onNote;
  // A tab screen stays mounted when it is left, and a screen's search / drawer / sheet can hide the composer: the
  // microphone must not keep listening anywhere the voice bar is no longer shown.
  const focused = useIsFocused();
  const active = focused && !hidden;
  useEffect(() => {
    if (!active) setDictating(false);
  }, [active]);

  const pick = useCallback(async (source: PickSource) => {
    if (client.getSnapshot().demo) return note.current(DEMO_UNAVAILABLE);
    const room = MAX_ATTACHMENTS - live.current.length;
    if (room <= 0) return note.current(`一度に添付できるのは ${MAX_ATTACHMENTS} 件までです`);
    setPreparing((n) => n + 1);
    try {
      const picked = await pickAttachments(source, room);
      const { items: next, error } = admit(live.current, picked);
      commit(next);
      if (error) note.current(error);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      note.current(japanese.test(msg) ? msg : '添付できませんでした');
    } finally {
      setPreparing((n) => n - 1);
    }
  }, [client, commit]);
  const startDictation = useCallback(() => {
    if (!active) return;
    // the transcription route is HTTP; dev-attach has only the socket
    if (client.getSnapshot().demo) return note.current(DEMO_UNAVAILABLE);
    if (client.getSnapshot().devAttach) return note.current(NEED_SIGN_IN);
    setMenu(false);
    setDictating(true);
  }, [active, client]);

  return {
    items,
    preparing,
    menu,
    // Hidden screens must unmount DictateBar (stopping the recorder) on the same render they cover the composer.
    dictating: dictating && active,
    /** The + button's box (measureInWindow) the menu hangs from; undefined until measured. */
    anchor,
    /** Hero status for the screen (DictationStatus); null while not dictating. */
    dictation, setDictation,
    toggleMenu: useCallback((at?: PopoverAnchor) => {
      if (at) setAnchor(at);
      setMenu((m) => !m);
    }, []),
    closeMenu: useCallback(() => setMenu(false), []),
    pick,
    remove: useCallback((id: string) => commit(live.current.filter((a) => a.id !== id)), [commit]),
    clear: useCallback(() => commit([]), [commit]),
    /** Puts back what a failed send took, unless something new was picked meanwhile. */
    restore: useCallback((list: Attachment[]) => {
      if (!live.current.length) commit(list);
    }, [commit]),
    startDictation,
    endDictation: useCallback((msg?: string) => {
      setDictating(false);
      if (msg) note.current(msg);
    }, []),
  };
}
export type ComposerDraft = ReturnType<typeof useComposerDraft>;

export interface InputBarProps {
  draft: ComposerDraft;
  /** The profile whose speech-to-text transcribes dictation. */
  profile: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder: string;
  inputLabel?: string;
  textOnly?: boolean;
  locked?: boolean;
  onSend: () => void;
  canSend: boolean;
  /** While running, show the queue-clock with text, else stop (design/mock dockTyping). */
  running?: boolean;
  busySend?: boolean;
  canStop?: boolean;
  onStop?: () => void;
  /** Reports TextInput focus changes (used to suppress overlapping live-panel docks only for composer typing). */
  onFocusChange?: (focused: boolean) => void;
  /** Resolved agent colour used for the ink composer's right action. */
  accentColor?: string;
  /** Increment to focus the field (e.g. after choosing コマンドを使う in the + menu). */
  focusRequest?: number;
  /** Override the default draft.remove when removing an attachment (e.g. to also discard its cache copy). */
  onRemoveAttachment?: (id: string) => void;
}

const ACTION_HIT = { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' } as const;

function InkPlusButton({ open, disabled, onPress }: { open: boolean; disabled?: boolean; onPress: (at?: PopoverAnchor) => void }) {
  const { theme } = useTheme();
  const box = useRef<React.ComponentRef<typeof View>>(null);
  return (
    <View ref={box} collapsable={false}>
      <Tap
        accessibilityLabel="添付やコマンドを追加"
        accessibilityState={{ expanded: open, disabled: !!disabled }}
        disabled={disabled}
        onPress={() => box.current?.measureInWindow((x, y, width, height) => onPress({ x, y, width, height }))}
        style={{ width: 48, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}
      >
        <Icon name={open ? 'x' : 'plus'} size={24} strokeWidth={2} color={theme.invfg} />
      </Tap>
    </View>
  );
}

export function InputBar({
  draft, profile, value, onChangeText, placeholder, inputLabel, textOnly, locked, onSend, canSend, running,
  busySend, canStop, onStop, onFocusChange, accentColor, focusRequest, onRemoveAttachment,
}: InputBarProps) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  // Smooth entrance (mock dock .ask): rises 14 dp and fades in; ReduceMotion.System jumps straight to rest.
  const appear = useSharedValue(0);
  useEffect(() => {
    appear.value = withSpring(1, SPRING_GENTLE);
    return () => cancelAnimation(appear);
  }, [appear]);
  const appearStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, appear.value)),
    transform: [{ translateY: (1 - appear.value) * 14 }],
  }));
  const focusChange = useRef(onFocusChange);
  focusChange.current = onFocusChange;
  useEffect(() => () => focusChange.current?.(false), []);
  useEffect(() => {
    if (!draft.dictating) return;
    setFocused(false);
    focusChange.current?.(false);
  }, [draft.dictating]);
  useEffect(() => {
    if (!focusRequest) return;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  const hasDraft = value.trim() !== '' || (!textOnly && draft.items.length > 0);
  const showCenteredPlaceholder = !value && !focused;
  const action = composerActionState({ running: !!running, hasDraft, busySend: !!busySend, canStop: !!canStop, canSend });
  const actionDisabled = composerActionDisabled(action, { canSend, canStop });
  const accent = accentColor ?? theme.invfg;
  const onAccent = accentColor ? (theme.dark ? theme.bg : theme.fg) : theme.inv;
  const runAction = () => {
    if (actionDisabled) return;
    if (action === 'mic') draft.startDictation();
    else if (action === 'stop') onStop?.();
    else onSend();
  };

  return (
    <Animated.View
      pointerEvents={locked ? 'none' : 'auto'}
      style={[{
        marginTop: 6,
        marginHorizontal: 12,
        marginBottom: 8,
        paddingHorizontal: 6,
        paddingVertical: 6,
        borderRadius: 34,
        backgroundColor: theme.inv,
        boxShadow: theme.dark ? undefined : '0 0 0 1.5px rgba(255, 255, 255, 0.14)',
      }, appearStyle]}
    >
      {!textOnly && <AttachmentStrip items={draft.items} preparing={draft.preparing} onRemove={onRemoveAttachment ?? draft.remove} />}
      <View style={{ minHeight: 56, flexDirection: 'row', alignItems: draft.dictating ? 'center' : 'flex-end' }}>
        {draft.dictating ? (
          <DictateBar tone="ink" accentColor={accentColor ? accent : undefined} onPhase={draft.setDictation} profile={profile}
            onText={(t) => onChangeText(insertTranscript(value, t))} onClose={draft.endDictation} />
        ) : (
          <>
            <InkPlusButton disabled={textOnly} open={!textOnly && draft.menu} onPress={draft.toggleMenu} />
            <View style={{ flex: 1, justifyContent: 'center', minWidth: 0 }}>
              <TextInput
                ref={inputRef}
                editable={!locked}
                value={value}
                onChangeText={onChangeText}
                onFocus={() => { setFocused(true); focusChange.current?.(true); }}
                onBlur={() => { setFocused(false); focusChange.current?.(false); }}
                multiline
                placeholder={focused ? placeholder : ''}
                placeholderTextColor={theme.invfg2}
                accessibilityLabel={inputLabel ?? 'メッセージを入力'}
                cursorColor={theme.invfg}
                selectionColor={theme.badge}
                style={{
                  minHeight: 56,
                  maxHeight: 154,
                  paddingVertical: 15,
                  paddingHorizontal: 4,
                  ...fontStyle(),
                  lineHeight: 24,
                  fontSize: 16,
                  color: theme.invfg,
                  textAlignVertical: 'top',
                }}
              />
              {showCenteredPlaceholder ? (
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 6 }]}>
                  <Text numberOfLines={1} style={{ textAlign: 'center', ...fontStyle(), fontSize: 15.5, lineHeight: 22, color: theme.invfg2 }}>
                    {placeholder}
                  </Text>
                </View>
              ) : null}
            </View>
            {!running && hasDraft ? (
              <Tap accessibilityRole="button" accessibilityLabel="音声入力" onPress={draft.startDictation}
                style={{ width: 44, height: 56, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="mic" size={21} strokeWidth={1.9} color={theme.invfg} />
              </Tap>
            ) : null}
            {running && busySend && hasDraft ? (
              <Tap accessibilityRole="button" accessibilityLabel="応答を停止" accessibilityState={{ disabled: !canStop }}
                disabled={!canStop} onPress={onStop}
                style={{ width: 44, height: 56, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: canStop ? 1 : 0.4 }}>
                <View style={{ width: 12, height: 12, borderRadius: 3.5, backgroundColor: theme.invfg }} />
              </Tap>
            ) : null}
            <SpringAction key={action}>
              <Tap
                accessibilityRole="button"
                accessibilityLabel={COMPOSER_ACTION_LABEL[action]}
                accessibilityState={{ disabled: actionDisabled }}
                disabled={actionDisabled}
                onPress={runAction}
                style={ACTION_HIT}
              >
                <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: accent, alignItems: 'center', justifyContent: 'center',
                  opacity: actionDisabled ? 0.5 : 1 }}>
                  {action === 'send' ? <Icon name="arrow-up" size={26} strokeWidth={2.6} color={onAccent} />
                    : action === 'clock' ? <Icon name="clock" size={26} strokeWidth={2.4} color={onAccent} />
                    : action === 'stop' ? <View style={{ width: 14, height: 14, borderRadius: 3.5, backgroundColor: onAccent }} />
                    : <Icon name="mic" size={25} strokeWidth={2.2} color={onAccent} />}
                </View>
              </Tap>
            </SpringAction>
          </>
        )}
      </View>
    </Animated.View>
  );
}
