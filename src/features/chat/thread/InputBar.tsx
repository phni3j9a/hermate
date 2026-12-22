// The floating capsule input bar shared by D-Home, D-Chat and D-BotChat (with D-ChatRich / D-ChatDictate):
// at rest it shows a clean symmetric [+ · centered placeholder · mic] pill; typing or attaching springs in the
// circular send button, and a running reply swaps the right slot for stop.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useIsFocused } from '@react-navigation/native';
import { Tap } from '../../../components';
import { SPRING_SNAPPY } from '../../../components/motion';
import { DEMO_UNAVAILABLE } from '../../../hermes/demo/backend';
import { useHermesClient } from '../../../hermes/client-context';
import { fontStyle, useTheme } from '../../../theme';
import { MAX_ATTACHMENTS, admit, type Attachment } from '../logic/attachments';
import { NEED_SIGN_IN, insertTranscript } from '../logic/dictation';
import { AttachmentStrip, MicButton, PlusButton, type PopoverAnchor } from './Attachments';
import { DictateBar, type DictationPhase } from './DictateBar';
import { Fill } from './Fill';
import { Icon } from './Icon';
import { pickAttachments, type PickSource } from './pickers';

const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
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

export function useComposerDraft(onNote: (msg: string) => void) {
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
  // a tab screen stays mounted when it is left: the microphone must not keep listening behind another screen
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) setDictating(false);
  }, [focused]);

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
    // the transcription route is HTTP; dev-attach has only the socket
    if (client.getSnapshot().demo) return note.current(DEMO_UNAVAILABLE);
    if (client.getSnapshot().devAttach) return note.current(NEED_SIGN_IN);
    setMenu(false);
    setDictating(true);
  }, [client]);

  return {
    items,
    preparing,
    menu,
    dictating,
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
  /** While running, show stop alone unless this composer offers a busy send choice. */
  running?: boolean;
  busySend?: boolean;
  canStop?: boolean;
  onStop?: () => void;
  /** The send disc in the Agent's own colours (agent-palette.ts); ink without it. */
  accent?: { head: string; eyes: string };
  /** Reports TextInput focus changes (used to suppress overlapping live-panel docks only for composer typing). */
  onFocusChange?: (focused: boolean) => void;
}

export function InputBar({ draft, profile, value, onChangeText, placeholder, inputLabel, textOnly, locked, onSend, canSend, running, busySend, canStop, onStop, accent, onFocusChange }: InputBarProps) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const focusChange = useRef(onFocusChange);
  focusChange.current = onFocusChange;
  useEffect(() => () => focusChange.current?.(false), []);
  useEffect(() => {
    if (!draft.dictating) return;
    setFocused(false);
    focusChange.current?.(false);
  }, [draft.dictating]);
  const hasDraft = value.trim() !== '' || (!textOnly && draft.items.length > 0);
  const showCenteredPlaceholder = !value && !focused;
  return (
    <View
      pointerEvents={locked ? 'none' : 'auto'}
      style={{
        marginTop: 6,
        marginHorizontal: 14,
        marginBottom: 8,
        paddingHorizontal: 6,
        paddingVertical: 3,
        borderRadius: 26,
        backgroundColor: theme.surface,
        boxShadow: composerShadow(theme.dark),
      }}
    >
      {!textOnly && <AttachmentStrip items={draft.items} preparing={draft.preparing} onRemove={draft.remove} />}
      <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'flex-end' }}>
        {draft.dictating ? (
          <DictateBar onPhase={draft.setDictation} profile={profile} onText={(t) => onChangeText(insertTranscript(value, t))} onClose={draft.endDictation} />
        ) : (
          <>
            <PlusButton disabled={textOnly} open={!textOnly && draft.menu} onPress={draft.toggleMenu} />
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <TextInput
                editable={!locked}
                value={value}
                onChangeText={onChangeText}
                onFocus={() => { setFocused(true); focusChange.current?.(true); }}
                onBlur={() => { setFocused(false); focusChange.current?.(false); }}
                multiline
                placeholder={focused ? placeholder : ''}
                placeholderTextColor={theme.fg2}
                accessibilityLabel={inputLabel ?? 'メッセージを入力'}
                cursorColor={theme.fg}
                selectionColor={theme.badge}
                style={{
                  minHeight: 44,
                  maxHeight: 154,
                  paddingVertical: 11,
                  paddingHorizontal: 4,
                  ...fontStyle(),
                  lineHeight: 22,
                  fontSize: 16,
                  color: theme.fg,
                  textAlignVertical: 'top',
                }}
              />
              {showCenteredPlaceholder ? (
                <View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 6 }]}>
                  <Text numberOfLines={1} style={{ textAlign: 'center', ...fontStyle(), fontSize: 15.5, lineHeight: 22, color: theme.fg2, opacity: 0.8 }}>
                    {placeholder}
                  </Text>
                </View>
              ) : null}
            </View>
            {running ? (
              <SpringAction>
                <Tap accessibilityLabel="生成を停止" accessibilityState={{ disabled: !canStop }} disabled={!canStop} onPress={onStop} style={HIT}>
                  <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.inv, opacity: canStop ? 1 : 0.5, alignItems: 'center', justifyContent: 'center' }}>
                    <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: theme.invfg }} />
                  </View>
                </Tap>
              </SpringAction>
            ) : null}
            {hasDraft && (!running || busySend) ? (
              <>
                {!running && <MicButton muted onPress={draft.startDictation} />}
                <SpringAction>
                  <Tap accessibilityLabel="送信" accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={onSend} style={HIT}>
                    <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                      {canSend ? <Fill radius={18} color={accent?.head ?? theme.inv} /> : null}
                      <Icon name="arrow-up" size={20} strokeWidth={2.4} color={canSend ? accent?.eyes ?? theme.invfg : theme.fg2} />
                    </View>
                  </Tap>
                </SpringAction>
              </>
            ) : !running ? (
              <MicButton onPress={draft.startDictation} />
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}
