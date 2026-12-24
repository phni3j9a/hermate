// Controlled share / import sheet for the memory map (#235). The HML wire
// codec (share-code.ts) stays untouched; the sheet warns which real data the
// code carries, copies this map's code, and decodes a pasted code read-only.
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';

import { AppIcon, BottomSheet, CopyButton, FieldNote, Tap } from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import { decodeShareCode, ShareCodeError } from './share-code';
import type { StarmapGraph } from './types';

export interface ShareSheetProps {
  visible: boolean;
  onClose: () => void;
  shareCode: string;
  onImport: (graph: StarmapGraph) => void;
}

export function ShareSheet({ visible, onClose, shareCode, onImport }: ShareSheetProps) {
  const { theme } = useTheme();
  const [value, setValue] = useState('');
  const [error, setError] = useState<null | string>(null);
  const loadFired = useRef(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const startPendingRef = useRef(false);

  // Android's multiline input ends up with the caret at the end of its value
  // when the text state is applied, so the sheet opens showing the tail of the
  // code. Move the caret (and scroll position) to the start once the text is
  // laid out, without focusing; don't pin `selection` so later typing and
  // pasting keep their own caret.
  const placeAtStart = () => {
    if (!startPendingRef.current || Platform.OS !== 'android') return;
    inputRef.current?.setSelection(0, 0);
  };

  useEffect(() => {
    if (!visible) return;
    startPendingRef.current = Platform.OS === 'android';
    setValue(shareCode ?? '');
    setError(null);
    if (Platform.OS !== 'android') return;
    let cancelled = false;
    let frame = 0;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const poll = (attempt: number) => {
      frame = requestAnimationFrame(() => {
        if (cancelled) return;
        if (!inputRef.current) {
          if (attempt < 10) poll(attempt + 1);
          return;
        }
        placeAtStart();
      });
    };
    poll(0);
    for (const ms of [80, 200, 400]) {
      timers.push(setTimeout(() => { if (!cancelled) placeAtStart(); }, ms));
    }
    timers.push(setTimeout(() => { if (!cancelled) startPendingRef.current = false; }, 500));
    return () => {
      cancelled = true;
      startPendingRef.current = false;
      cancelAnimationFrame(frame);
      timers.forEach(clearTimeout);
    };
  }, [visible, shareCode]);

  const own = (shareCode ?? '').trim();
  const code = value.trim();
  const canLoad = code !== '' && code !== own;

  const load = () => {
    if (!code) {
      setError('読み込むマップコードを貼り付けてください。');
      return;
    }
    try {
      const next = decodeShareCode(code);
      setError(null);
      onClose();
      onImport(next);
    } catch (err) {
      setError(err instanceof ShareCodeError ? err.message : 'マップコードを読み取れませんでした。');
    }
  };

  const pressLoad = () => {
    if (!canLoad || loadFired.current) return;
    loadFired.current = true;
    load();
    setTimeout(() => { loadFired.current = false; }, 350);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title="地図を共有・読み込み" avoidKeyboard>
      <View style={{ paddingTop: 10, paddingBottom: 4, gap: 10 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
          {'この地図のコードをコピーして共有できます。貼り付けたコードの地図と一覧は読み取り専用で表示します。'}
        </Text>
        <View style={{
          flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 12, borderRadius: 16,
          backgroundColor: theme.fill,
        }}>
          <View style={{ paddingTop: 1 }}>
            <AppIcon name="triangle-alert" size={17} strokeWidth={2.1} color={theme.warn} />
          </View>
          <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg }}>
            {'コードには、この Agent のスキル名、メモリーの先頭行（最大64文字）、カテゴリ、使用回数、相対的な時期、リンクが含まれます。会話の本文や SKILL.md の残りの本文は含まれません。'}
          </Text>
        </View>
        <TextInput
          ref={inputRef}
          multiline
          value={value}
          onLayout={placeAtStart}
          onContentSizeChange={placeAtStart}
          onFocus={() => { startPendingRef.current = false; }}
          onChangeText={(next) => {
            startPendingRef.current = false;
            setValue(next);
            setError(null);
          }}
          accessibilityLabel="マップコード"
          placeholder="マップコードを貼り付け…"
          placeholderTextColor={theme.fg2}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="done"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={() => { if (canLoad) pressLoad(); }}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          textAlignVertical="top"
          style={{
            minHeight: 96, maxHeight: 160, padding: 12, borderRadius: 16,
            backgroundColor: theme.fill, ...fontStyle('400', true),
            fontSize: 12, lineHeight: 18, color: theme.fg,
          }}
        />
        {error ? (
          <FieldNote alert icon={<AppIcon name="circle-alert" size={15} strokeWidth={2.2} color={theme.red} />}>
            {error}
          </FieldNote>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {value.trim() !== '' ? (
            <CopyButton
              value={value}
              label="マップコードをコピー"
              copiedLabel="コピー済み"
              accessibilityLabel="マップコードをコピー"
              style={{ flexShrink: 1 }}
            />
          ) : null}
          <Tap
            accessibilityRole="button"
            accessibilityLabel="このマップコードを読み込む"
            accessibilityState={{ disabled: !canLoad }}
            disabled={!canLoad}
            focusable={false}
            onPress={pressLoad}
            style={{
              flex: 1, height: 48, borderRadius: 24,
              backgroundColor: canLoad ? theme.inv : theme.fill,
              flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}
          >
            <AppIcon name="check" size={18} strokeWidth={2.2} color={canLoad ? theme.invfg : theme.fg2} />
            <Text style={{ ...fontStyle('600'), fontSize: 16, lineHeight: 22, color: canLoad ? theme.invfg : theme.fg2 }}>
              読み込む
            </Text>
          </Tap>
        </View>
      </View>
    </BottomSheet>
  );
}
