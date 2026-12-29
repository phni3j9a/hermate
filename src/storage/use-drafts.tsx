import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, type FlatList, type LayoutRectangle, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import type { CellRendererProps } from '@react-native/virtualized-lists';
import { useAuthState } from '../hermes/client-context';
import { composerText, draftKey, FOLLOW_LATEST, readingAt, restoreIndex } from './drafts-logic';
import { scopeOf } from './account-scope';
import { drafts } from './drafts-store';

type Entry = ReturnType<typeof drafts.open>;

export function useDraft(conversation: string, initialPrompt?: string) {
  const snap = useAuthState();
  const { demo } = snap;
  const scope = scopeOf(snap);
  // A new chat opened with its own prompt (Home's send, an A-3 edit) keeps what is typed next on screen until it
  // gets its ID, so the new-conversation draft that Home shares stays untouched.
  const id = conversation === 'new' && initialPrompt !== undefined ? null : draftKey(snap, conversation);
  const entry = useMemo(() => drafts.open(id), [id]);
  const [text, display] = useState(() => composerText(entry.read()?.text, initialPrompt));
  const valueRef = useRef(text);
  const show = useCallback((value: string) => {
    valueRef.current = value;
    display(value);
  }, []);
  const previous = useRef({ entry, conversation, scope });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    const old = previous.current;
    if (entry === old.entry) return;
    previous.current = { entry, conversation, scope };
    // A mounted screen changes conversation only when the same chat gets a new stored ID (its first send, or
    // compaction's target_session_id): the words being typed move with it. Other switches remount the screen.
    if (scope === old.scope) {
      if (valueRef.current) {
        if (old.entry.read()?.text === valueRef.current) old.entry.update({ text: undefined });
        entry.update({ text: valueRef.current });
      }
    } else show(composerText(entry.read()?.text, initialPrompt));
  }, [entry, conversation, scope, initialPrompt, show]);
  const setText = useCallback((value: React.SetStateAction<string>) => {
    const next = typeof value === 'function' ? value(valueRef.current) : value;
    const entry = previous.current.entry;
    // A late send callback from a closed screen must not overwrite what a reopened screen typed since.
    if (mounted.current || (entry.read()?.text ?? '') === valueRef.current) entry.update({ text: next || undefined });
    show(next);
  }, [show]);
  useFocusEffect(useCallback(() => {
    // Home and a blank thread share the new-conversation composer (no key, as in dev-attach: keep the box as is).
    if (id && conversation === 'new') show(entry.read()?.text ?? '');
    if (!demo) return () => { void drafts.flush(); };
  }, [id, entry, conversation, show, demo]));
  return { text, setText, entry };
}

// The three timelines are inverted FlatLists with variable-height cells. Keep the native cell's
// inversion, focus handler and layout reporting, and remember only mounted cells' content coordinates.
export function useReading<T extends { key: string }>(entry: Entry, list: React.RefObject<FlatList<T> | null>,
  rows: readonly T[], ready: boolean, searching: boolean) {
  const cells = useRef(new Map<string, LayoutRectangle>());
  const CellRendererComponent = useCallback(function Cell({ cellKey, onLayout, children, style, onFocusCapture }: CellRendererProps<T>) {
    useLayoutEffect(() => () => { cells.current.delete(cellKey); }, [cellKey]);
    return <View style={style} onFocusCapture={onFocusCapture} onLayout={(event) => {
      cells.current.set(cellKey, event.nativeEvent.layout);
      onLayout?.(event);
    }}>{children}</View>;
  }, []);

  const pending = useRef(true), restoring = useRef(false), dragged = useRef(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const away = useRef(false);
  const latest = useRef(rows);
  latest.current = rows;
  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  function stop() {
    pending.current = restoring.current = false;
    clearTimeout(retry.current);
  }
  function track(y: number) {
    const next = y > FOLLOW_LATEST;
    if (next === away.current) return;
    away.current = next;
    setAwayFromLatest(next);
  }
  useEffect(() => stop, []);
  // Not stopped when rows arrive: an older page loaded by the estimated jump must not cancel the measured one.
  useEffect(() => {
    if (!ready || !rows.length) track(0);
    if (!ready) { stop(); pending.current = true; dragged.current = false; return; }
    if (searching) { stop(); return; }
    if (!pending.current || !rows.length) return;
    pending.current = false;
    const reading = entry.read()?.reading;
    if (!reading || restoreIndex(rows, reading, searching) < 0) return;
    restoring.current = true;
    let attempts = 0;
    const jump = () => {
      const cell = cells.current.get(reading.id);
      if (cell) {
        list.current?.scrollToOffset({ offset: Math.max(0, cell.y + reading.offset), animated: false });
        // Leave time for the list's own scroll-to-index retries to be told apart from a search jump's.
        retry.current = setTimeout(stop, 300);
      } else if (++attempts <= 4) {
        // Pages may arrive or be replaced meanwhile: find the row again, and give up if it is gone.
        const index = restoreIndex(latest.current, reading, false);
        if (index < 0) return stop();
        // Render the estimated neighbourhood first, then use the measured offset.
        list.current?.scrollToIndex({ index, animated: false });
        retry.current = setTimeout(jump, 150);
      } else stop();
    };
    retry.current = setTimeout(jump, 0);
  }, [entry, ready, searching, rows.length, list]);

  function record({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    const y = nativeEvent.contentOffset.y;
    // A restore or search can move the list before the first drag. Use the actual (possibly clamped) offset.
    track(y);
    if (!dragged.current || searching) return;
    const reading = readingAt(y, cells.current);
    if (reading || y <= FOLLOW_LATEST) entry.update({ reading });
  }
  function jumpToLatest() {
    // Cancel any restore retry, and keep the programmatic scroll and its end events from saving a reading again.
    stop();
    dragged.current = false;
    list.current?.scrollToOffset({ offset: 0, animated: true });
    entry.update({ reading: undefined });
  }
  return {
    awayFromLatest,
    jumpToLatest,
    onFailed({ index, averageItemLength }: { index: number; averageItemLength: number }) {
      if (!restoring.current) return false;
      list.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
      return true;
    },
    props: {
      CellRendererComponent,
      onScrollBeginDrag: () => { stop(); dragged.current = true; },
      onScroll: record, onScrollEndDrag: record, onMomentumScrollEnd: record, scrollEventThrottle: 100,
    },
  };
}
