// D-ChatRich's attachment pieces, shared by D-Home, D-Chat and D-BotChat: the 追加メニュー popover over the +,
// the strip of what goes with the next message (送る前の添付), the images and file pills in a sent message, and
// the full-screen image view a thumbnail opens.
import React, { useEffect, useState } from 'react';
import { Animated, BackHandler, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Spinner, Tap, usePresence, type FloatingPopoverProps } from '../../../components';
import { useTheme } from '../../../theme';
import { PopRow } from '../parts';
import { badgeOf, describe, type Attachment } from '../logic/attachments';
import { MONO } from './format';
import { Icon } from './Icon';
import type { PickSource } from './pickers';

const HIT = { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' } as const;

/** A control's box in window coordinates (measureInWindow), which a FloatingPopover hangs from. */
export type PopoverAnchor = NonNullable<FloatingPopoverProps['anchor']>;

/** The + of an input bar; it turns into × while the menu is open. */
export function PlusButton({ open, disabled, onPress }: { open: boolean; disabled?: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel="ファイルや写真を追加" accessibilityState={{ expanded: open, disabled }} disabled={disabled}
      onPress={onPress} style={[HIT, { opacity: disabled ? 0.5 : 1 }]}>
      <View style={{ transform: [{ rotate: open ? '45deg' : '0deg' }] }}>
        <Icon name="plus" size={23} strokeWidth={2} color={theme.fg2} />
      </View>
    </Tap>
  );
}

/** The mic of an input bar: dictation (speech to text) into the box, never a voice conversation. */
export function MicButton({ disabled, onPress }: { disabled?: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel="音声入力" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[HIT, { opacity: disabled ? 0.5 : 1 }]}>
      <Icon name="mic" size={21} strokeWidth={2} color={theme.fg2} />
    </Tap>
  );
}

/** [[popover]] at left 12, `bottom` px above the screen's foot; a clear veil behind it closes it. */
export function AttachMenu({ visible, bottom, onClose, onPick }: {
  visible: boolean;
  /** Fallback placement (callers without an anchor, e.g. BotChat): the menu's foot this far above the screen's foot. */
  bottom: number;
  /** The + button's box (draft.anchor); preferred over `bottom` when known. CONTRACT STUB (Wave 1A). */
  anchor?: PopoverAnchor;
  onClose: () => void;
  onPick: (source: PickSource) => void;
}) {
  const { theme } = useTheme();
  const { mounted, progress } = usePresence(visible, 140);
  useEffect(() => {
    if (!visible) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [visible, onClose]);
  if (!mounted) return null;
  const pick = (s: PickSource) => () => {
    onClose();
    onPick(s);
  };
  return (
    <View pointerEvents={visible ? 'box-none' : 'none'} style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="追加メニューを閉じる" onPress={onClose} style={StyleSheet.absoluteFill} />
      <Animated.View
        accessibilityViewIsModal
        style={{
          position: 'absolute',
          left: 12,
          bottom,
          width: 216,
          padding: 6,
          borderRadius: 22,
          backgroundColor: theme.surface,
          boxShadow: theme.elev2,
          opacity: progress,
          transformOrigin: 'bottom left',
          transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
        }}
      >
        <PopRow icon="image" label="写真を選ぶ" onPress={pick('library')} />
        <PopRow icon="camera" label="カメラで撮る" onPress={pick('camera')} />
        <PopRow icon="paperclip" label="ファイルを選ぶ" onPress={pick('file')} />
      </Animated.View>
    </View>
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
              <Text style={{ fontSize: 10, fontWeight: '600', lineHeight: 12, color: theme.fg2 }}>{badgeOf(a.name)}</Text>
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
export function MessageAttachments({ items }: { items: Attachment[] }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState<Attachment | null>(null);
  if (!items.length) return null;
  return (
    <View style={{ alignItems: 'flex-end', gap: 6 }}>
      {items.map((a) =>
        a.kind === 'image' && a.uri ? (
          <Tap key={a.id} accessibilityLabel="添付した画像を開く" onPress={() => setOpen(a)}>
            <Image source={{ uri: a.uri }} accessibilityIgnoresInvertColors resizeMode="cover"
              style={{ width: 200, height: 150, borderRadius: 20, backgroundColor: theme.fill2 }} />
          </Tap>
        ) : (
          <View key={a.id} accessible accessibilityLabel={`添付${a.kind === 'image' ? '画像' : 'ファイル'} ${a.name}、${describe(a)}`}
            style={{ maxWidth: 308, height: 60, paddingLeft: 10, paddingRight: 18, borderRadius: 20, backgroundColor: theme.fill,
              flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: theme.surface, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={a.kind === 'image' ? 'image' : 'file-text'} size={20} strokeWidth={1.9} color={theme.fg} />
            </View>
            <View style={{ flexShrink: 1 }}>
              <Text numberOfLines={1} style={{ fontFamily: MONO, fontSize: 14, fontWeight: '500', lineHeight: 20, color: theme.fg }}>{a.name}</Text>
              <Text numberOfLines={1} style={{ fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{describe(a)}</Text>
            </View>
          </View>
        ),
      )}
      <ImagePreview image={open} onClose={() => setOpen(null)} />
    </View>
  );
}

/** The dark full-screen view of one image (dialog 添付した画像), closed by × or back. */
function ImagePreview({ image, onClose }: { image: Attachment | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  if (!image) return null;
  return (
    <Modal visible transparent={false} animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <View accessibilityViewIsModal accessibilityLabel="添付した画像" style={{ flex: 1, backgroundColor: '#0e0f12' }}>
        <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 12, flexDirection: 'row' }}>
          <Tap accessibilityLabel="画像を閉じる" onPress={onClose}
            style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#2c2f36', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="x" size={22} strokeWidth={2} color="#ffffff" />
          </Tap>
        </View>
        <View style={{ flex: 1, padding: 16 }}>
          <Image source={{ uri: image.uri }} accessibilityIgnoresInvertColors resizeMode="contain" style={{ flex: 1 }} />
        </View>
        <Text numberOfLines={1} style={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 24, textAlign: 'center', fontSize: 13, lineHeight: 20, color: '#b4b9c4' }}>
          {image.name}
        </Text>
      </View>
    </Modal>
  );
}
