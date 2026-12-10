// The rounded input bar ([[bar]]) of D-Home, D-Chat and D-BotChat with D-ChatRich / D-ChatDictate: what goes
// with the next message above the row, then + · the box · mic · send (or stop). While dictating, the
// recording bar takes the row's place. useComposerDraft holds the picked attachments and the dictation switch.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { Tap } from '../../../components';
import { useHermesClient } from '../../../hermes/client-context';
import { useTheme } from '../../../theme';
import { MAX_ATTACHMENTS, admit, type Attachment } from '../logic/attachments';
import { NEED_SIGN_IN, insertTranscript } from '../logic/dictation';
import { AttachmentStrip, MicButton, PlusButton, type PopoverAnchor } from './Attachments';
import { DictateBar, type DictationPhase } from './DictateBar';
import { Fill } from './Fill';
import { Icon } from './Icon';
import { pickAttachments, type PickSource } from './pickers';

const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;
const japanese = /[\u3040-\u30ff\u3400-\u9fff]/;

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
        <Text style={{ flexShrink: 1, fontSize: 13, lineHeight: 20, color: theme.fg }}>{note}</Text>
      </View>
    </View>
  );
}

export function useComposerDraft(onNote: (msg: string) => void) {
  const client = useHermesClient();
  const [items, setItems] = useState<Attachment[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [menu, setMenu] = useState(false);
  // CONTRACT STUB (Wave 1A): the + button's box in window coordinates (AttachMenu hangs from it), and what dictation is doing
  const [anchor, setAnchor] = useState<PopoverAnchor | undefined>(undefined);
  const [dictation] = useState<DictationPhase | null>(null);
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
  }, [commit]);
  const startDictation = useCallback(() => {
    // the transcription route is HTTP; dev-attach has only the socket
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
    dictation,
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
  onSend: () => void;
  canSend: boolean;
  /** A reply is running: the stop button replaces send. */
  running?: boolean;
  canStop?: boolean;
  onStop?: () => void;
}

export function InputBar({ draft, profile, value, onChangeText, placeholder, inputLabel, onSend, canSend, running, canStop, onStop }: InputBarProps) {
  const { theme } = useTheme();
  return (
    <View style={{ marginTop: 8, marginHorizontal: 12, marginBottom: 6, padding: 4, borderRadius: 26, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <AttachmentStrip items={draft.items} preparing={draft.preparing} onRemove={draft.remove} />
      <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'flex-end' }}>
        {draft.dictating ? (
          <DictateBar profile={profile} onText={(t) => onChangeText(insertTranscript(value, t))} onClose={draft.endDictation} />
        ) : (
          <>
            <PlusButton open={draft.menu} onPress={draft.toggleMenu} />
            <TextInput
              value={value}
              onChangeText={onChangeText}
              multiline
              placeholder={placeholder}
              placeholderTextColor={theme.fg2}
              accessibilityLabel={inputLabel ?? 'メッセージを入力'}
              cursorColor={theme.fg}
              selectionColor={theme.badge}
              style={{ flex: 1, minHeight: 44, maxHeight: 154, paddingVertical: 11, paddingHorizontal: 2, fontSize: 16, color: theme.fg, textAlignVertical: 'top' }}
            />
            <MicButton onPress={draft.startDictation} />
            {running ? (
              <Tap accessibilityLabel="生成を停止" accessibilityState={{ disabled: !canStop }} disabled={!canStop} onPress={onStop} style={HIT}>
                <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.inv, opacity: canStop ? 1 : 0.5, alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: theme.invfg }} />
                </View>
              </Tap>
            ) : (
              <Tap accessibilityLabel="送信" accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={onSend} style={HIT}>
                <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                  {canSend ? <Fill radius={18} color={theme.inv} /> : null}
                  <Icon name="arrow-up" size={20} strokeWidth={2.4} color={canSend ? theme.invfg : theme.fg2} />
                </View>
              </Tap>
            )}
          </>
        )}
      </View>
    </View>
  );
}
