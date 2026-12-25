// D-ChatRich's attachment pieces, shared by D-Home, D-Chat and D-BotChat: the 添付 bottom sheet over the +,
// the strip of what goes with the next message (送る前の添付), the images and file pills in a sent message, and
// the full-screen image view a thumbnail opens.
import React, { useRef, useState } from 'react';
import { Alert, Image, Modal, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, PressableRow, Spinner, Tap, type FloatingPopoverProps } from '../../../components';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { saveLocal } from '../../artifacts/files';
import Download from 'lucide-react-native/icons/download';
import { SPRING_SNAPPY } from '../../../components/motion';
import { THEMES, TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import { badgeOf, describe, FILE_MAX_BYTES, IMAGE_MAX_BYTES, MAX_ATTACHMENTS, type Attachment } from '../logic/attachments';
import { Icon } from './Icon';
import type { PickSource } from './pickers';

const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

/** A control's box in window coordinates (measureInWindow), which a FloatingPopover hangs from. */
export type PopoverAnchor = NonNullable<FloatingPopoverProps['anchor']>;

/** The + of an input bar; it turns into × while the menu is open. */
export function PlusButton({ open, disabled, onPress }: { open: boolean; disabled?: boolean; onPress: (at?: PopoverAnchor) => void }) {
  const { theme } = useTheme();
  const box = useRef<React.ComponentRef<typeof View>>(null);
  const rotation = useAnimatedStyle(() => ({ transform: [{ rotate: withSpring(open ? '45deg' : '0deg', SPRING_SNAPPY) }] }));
  return (
    <View ref={box} collapsable={false}>
      <Tap accessibilityLabel="ファイルや写真を追加" accessibilityState={{ expanded: open, disabled }} disabled={disabled}
        onPress={() => box.current?.measureInWindow((x, y, width, height) => onPress({ x, y, width, height }))} style={[HIT, { opacity: disabled ? 0.5 : 1 }]}>
        <Animated.View style={rotation}>
          <Icon name="plus" size={23} strokeWidth={1.9} color={theme.fg} />
        </Animated.View>
      </Tap>
    </View>
  );
}

/** The mic of an input bar: dictation (speech to text) into the box, never a voice conversation. */
export function MicButton({ disabled, muted, onPress }: { disabled?: boolean; muted?: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel="音声入力" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[HIT, { opacity: disabled ? 0.5 : 1 }]}>
      <Icon name="mic" size={21} strokeWidth={1.9} color={muted ? theme.fg2 : theme.fg} />
    </Tap>
  );
}

/** The attachment bottom sheet (mock attachSheet): 写真 / カメラ / ファイル / コマンド with the per-pick limit note. */
export function AttachMenu({ visible, onClose, onPick, onCommand }: {
  visible: boolean;
  /** Retained for callers that still pass the + button's placement; the menu now rises from the screen's foot. */
  anchor?: PopoverAnchor;
  bottom: number;
  onClose: () => void;
  onPick: (source: PickSource) => void;
  onCommand?: () => void;
}) {
  const { theme } = useTheme();
  const pick = (s: PickSource) => () => {
    onClose();
    onPick(s);
  };
  const rows: { key: string; icon: 'image' | 'camera' | 'paperclip' | 'terminal'; label: string; onPress: () => void }[] = [
    { key: 'library', icon: 'image', label: '写真を選ぶ', onPress: pick('library') },
    { key: 'camera', icon: 'camera', label: 'カメラで撮る', onPress: pick('camera') },
    { key: 'file', icon: 'paperclip', label: 'ファイルを選ぶ', onPress: pick('file') },
    ...(onCommand ? [{ key: 'command', icon: 'terminal' as const, label: 'コマンドを使う', onPress: () => { onClose(); onCommand(); } }] : []),
  ];
  return (
    <BottomSheet visible={visible} onClose={onClose} title="添付">
      <Text style={{ paddingHorizontal: 4, paddingBottom: 6, ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>
        {onCommand
          ? `1回に${MAX_ATTACHMENTS}件、1件あたり画像は${IMAGE_MAX_BYTES / 1024 / 1024}MB、ファイルは${FILE_MAX_BYTES / 1024 / 1024}MBまで`
          : '1回に8件、1件12MB、合計25MBまで'}
      </Text>
      <View accessibilityLabel="追加メニュー">
        {rows.map((r, i) => (
          <PressableRow key={r.key} accessibilityRole="button" accessibilityLabel={r.label} onPress={r.onPress}
            style={{ minHeight: 56, paddingVertical: 9, paddingHorizontal: 4, flexDirection: 'row', alignItems: 'center', gap: 12,
              borderTopWidth: i ? 1 : 0, borderTopColor: theme.line }}>
            <Icon name={r.icon} size={20} strokeWidth={2} color={theme.fg2} />
            <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{r.label}</Text>
          </PressableRow>
        ))}
      </View>
    </BottomSheet>
  );
}

/** 送る前の添付: 60 px tiles (thumbnail, or a file mark with its type) with an × each; `preparing` spinner tiles. */
export function AttachmentStrip({ items, preparing, onRemove }: { items: Attachment[]; preparing: number; onRemove: (id: string) => void }) {
  const { theme } = useTheme();
  if (!items.length && !preparing) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      accessibilityLabel="送る前の添付"
      contentContainerStyle={{ paddingTop: 10, paddingHorizontal: 10, paddingBottom: 2, gap: 10 }}>
      {items.map((a) => (
        <View key={a.id} style={{ width: 60, height: 60, marginTop: 4 }}>
          {a.kind === 'image' ? (
            <Image source={{ uri: a.uri }} accessibilityIgnoresInvertColors
              style={{ width: 60, height: 60, borderRadius: 16, backgroundColor: theme.fill2 }} />
          ) : (
            <View accessible accessibilityLabel={`${a.name}、${describe(a)}`}
              style={{ width: 60, height: 60, borderRadius: 16, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center', gap: 3 }}>
              <Icon name="file-text" size={20} strokeWidth={1.9} color={theme.fg} />
              <Text style={{ fontSize: 10, ...fontStyle('600'), lineHeight: 12, color: theme.fg2 }}>{badgeOf(a.name)}</Text>
            </View>
          )}
          <Tap accessibilityLabel={`${a.kind === 'image' ? '画像' : a.name}を添付から外す`} onPress={() => onRemove(a.id)}
            style={{ position: 'absolute', top: -14, right: -14, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: theme.inv, boxShadow: `0 0 0 2px ${theme.surface}`,
              alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="x" size={13} strokeWidth={2.8} color={theme.invfg} />
            </View>
          </Tap>
        </View>
      ))}
      {Array.from({ length: preparing }, (_, i) => (
        <View key={'p' + i} accessible accessibilityLabel="添付を準備しています"
          style={{ width: 60, height: 60, marginTop: 4, borderRadius: 16, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
          <Spinner size={16} />
        </View>
      ))}
    </ScrollView>
  );
}

/** The attachments of a sent message, right-aligned over its bubble: image thumbnails, then file pills. */
export function MessageAttachments({ items, at, onLongPress }: { items: Attachment[]; at?: number; onLongPress?: () => void }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState<Attachment | null>(null);
  if (!items.length) return null;
  return (
    <View style={{ alignItems: 'flex-end', gap: 6 }}>
      {items.map((a) =>
        a.kind === 'image' && a.uri ? (
          <Tap key={a.id} accessibilityLabel="添付した画像を開く" onPress={() => setOpen(a)} onLongPress={onLongPress}>
            <Image source={{ uri: a.uri }} accessibilityIgnoresInvertColors resizeMode="cover"
              style={{ width: 156, height: 104, borderRadius: 20, backgroundColor: theme.fill2 }} />
          </Tap>
        ) : (
          <View key={a.id} accessible accessibilityLabel={`添付${a.kind === 'image' ? '画像' : 'ファイル'} ${a.name}、${describe(a)}`}
            style={{ maxWidth: '100%' }}>
            <FilePill item={a} />
          </View>
        ),
      )}
      <ImagePreview at={at} image={open} onClose={() => setOpen(null)} />
    </View>
  );
}

export function FilePill({ item }: { item: Pick<Attachment, 'kind' | 'name' | 'size'> }) {
  const { theme } = useTheme();
  return (
    <View style={{ maxWidth: 308, minHeight: 60, paddingLeft: 10, paddingRight: 18, paddingVertical: 8, borderRadius: 20,
      backgroundColor: theme.surface, boxShadow: theme.elevSoft, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={item.kind === 'image' ? 'image' : 'file-text'} size={20} strokeWidth={1.9} color={theme.fg} />
      </View>
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ ...fontStyle('500', true), fontSize: 14, lineHeight: 20, color: theme.fg }}>{item.name}</Text>
        <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{describe(item)}</Text>
      </View>
    </View>
  );
}

/** The dark full-screen view of one image (dialog 添付した画像), closed by × or back. */
export function ImagePreview({ image, at, onClose }: { at?: number; image: Pick<Attachment, 'uri' | 'name' | 'mime'> | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  if (!image) return null;
  const theme = THEMES.dark;
  const save = async () => {
    try {
      await saveLocal(image);
    } catch (err) {
      if (!/cancel/i.test(String(err))) Alert.alert('画像を保存・共有できませんでした');
    }
  };
  return (
    <Modal visible transparent={false} animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View accessibilityViewIsModal accessibilityLabel="添付した画像" style={{ flex: 1, backgroundColor: theme.bg }}>
        <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 12, flexDirection: 'row', justifyContent: 'space-between' }}>
          <Tap accessibilityLabel="画像を閉じる" onPress={onClose}
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.fill2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" size={22} strokeWidth={2} color={theme.fg} />
          </Tap>
          <Tap accessibilityLabel="画像を保存・共有" onPress={() => void save()} style={[HIT, { borderRadius: 22, backgroundColor: theme.fill2 }]}>
            <Download size={21} color={theme.fg} />
          </Tap>
        </View>
        <View style={{ flex: 1, padding: 16 }}>
          <Image source={{ uri: image.uri }} accessibilityIgnoresInvertColors resizeMode="contain" style={{ flex: 1 }} />
        </View>
        <Text numberOfLines={1} style={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24, textAlign: 'center', ...fontStyle(), fontSize: 13, lineHeight: 20, ...TABULAR_NUMS, color: theme.fg2 }}>
          {image.name}{at == null ? '' : ` · ${new Date(at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', hour12: false })}`}
        </Text>
      </View>
    </Modal>
  );
}
