// Import is separate from copying the live HML code. Never pre-fill the input
// with personal data or merge an incoming map with the Agent's graph.
import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { AppIcon, BottomSheet, FieldNote, Tap } from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import { decodeShareCode, ShareCodeError } from './share-code';
import type { StarmapGraph } from './types';

export interface ShareSheetProps {
  visible: boolean;
  onClose: () => void;
  onImport: (graph: StarmapGraph) => void;
}

export function ShareSheet({ visible, onClose, onImport }: ShareSheetProps) {
  const { theme } = useTheme();
  const [value, setValue] = useState('');
  const [error, setError] = useState<null | string>(null);
  useEffect(() => {
    if (!visible) {
      setValue('');
      setError(null);
    }
  }, [visible]);

  const code = value.trim();
  const load = () => {
    if (!code) return;
    try {
      onImport(decodeShareCode(code));
    } catch (err) {
      setError(err instanceof ShareCodeError ? err.message : '共有コードを読み取れませんでした。');
    }
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title="地図を読み込む" avoidKeyboard>
      <View style={{ paddingTop: 10, paddingBottom: 4, gap: 12 }}>
        <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
          共有された地図を読み取り専用で表示します。自分の記憶は変更されません。
        </Text>
        <TextInput
          multiline
          value={value}
          onChangeText={(next) => { setValue(next); setError(null); }}
          accessibilityLabel="共有コード"
          placeholder="HML…"
          placeholderTextColor={theme.fg2}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="done"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={load}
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
        <Tap accessibilityLabel="読み込む" disabled={!code} accessibilityState={{ disabled: !code }}
          onPress={load} style={{ height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
            backgroundColor: code ? theme.inv : theme.fill }}>
          <Text style={{ ...fontStyle('700'), fontSize: 16, color: code ? theme.invfg : theme.fg2 }}>読み込む</Text>
        </Tap>
      </View>
    </BottomSheet>
  );
}
