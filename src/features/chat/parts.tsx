// Pieces the chat list screens share (history drawer, search, archive, model picker): the extra Lucide marks they
// draw, a pressable whose pressed colour is a layer, popover rows, dialog buttons and a keyboard-aware dialog.
// Kept in the chat feature because src/components is shared; the marks can move into AppIcon when others need them.
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import Archive from 'lucide-react-native/icons/archive';
import ArchiveRestore from 'lucide-react-native/icons/archive-restore';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import ArrowUpLeft from 'lucide-react-native/icons/arrow-up-left';
import CornerLeftUp from 'lucide-react-native/icons/corner-left-up';
import Ellipsis from 'lucide-react-native/icons/ellipsis';
import FolderSearch from 'lucide-react-native/icons/folder-search';
import History from 'lucide-react-native/icons/history';
import Info from 'lucide-react-native/icons/info';
import Pencil from 'lucide-react-native/icons/pencil';
import Pin from 'lucide-react-native/icons/pin';
import PinOff from 'lucide-react-native/icons/pin-off';
import Star from 'lucide-react-native/icons/star';
import TextSearch from 'lucide-react-native/icons/text-search';
import Trash2 from 'lucide-react-native/icons/trash-2';
import { hapticSelection, PillButton, Spinner, Tap, usePresence } from '../../components';
import { toggleFavoriteModel, type ModelRef } from '../../storage/prefs-store';
import { fontStyle, useTheme } from '../../theme';
import { Fill } from './thread/Fill';
import { useKeyboardHeight } from './thread/hooks';
import { Icon, type ThreadIconName } from './thread/Icon';

const MORE = {
  archive: Archive,
  'archive-restore': ArchiveRestore,
  'arrow-right': ArrowRight,
  'arrow-up-left': ArrowUpLeft,
  'corner-left-up': CornerLeftUp,
  ellipsis: Ellipsis,
  'folder-search': FolderSearch,
  history: History,
  info: Info,
  pencil: Pencil,
  pin: Pin,
  'pin-off': PinOff,
  'text-search': TextSearch,
  'trash-2': Trash2,
} satisfies Record<string, LucideIcon>;

export type ChatIconName = ThreadIconName | keyof typeof MORE;

export function ChatIcon({ name, size = 24, strokeWidth = 2, color }: { name: ChatIconName; size?: number; strokeWidth?: number; color?: string }) {
  const { theme } = useTheme();
  if (name in MORE) {
    const Mark = MORE[name as keyof typeof MORE];
    return <Mark size={size} strokeWidth={strokeWidth} color={color ?? theme.fg} />;
  }
  return <Icon name={name as ThreadIconName} size={size} strokeWidth={strokeWidth} color={color} />;
}

type RowProps = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  /** Corner radius of the pressed layer. */
  radius: number;
  /** Colour under the content (a chosen row); the pressed layer goes over it. */
  base?: string;
  children: React.ReactNode;
};

/**
 * `.hm-row` for a rounded row: the pressed `fill` (and a chosen colour) are mounted layers, never a flip of the
 * row's own backgroundColor, which Android Fabric answers by dropping the radius.
 */
export function RoundRow({ radius, base, style, children, accessibilityRole = 'button', ...rest }: RowProps) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole={accessibilityRole} style={style} {...rest}>
      {({ pressed }) => (
        <>
          {base ? <Fill radius={radius} color={base} /> : null}
          {pressed ? <Fill radius={radius} color={theme.fill} /> : null}
          {children}
        </>
      )}
    </Pressable>
  );
}

/** The ★ of a model row (model picker, モデルの表示とお気に入り): 44 dp, toggles the favourite and nothing else. */
export function StarToggle({ model, on, label }: { model: ModelRef; on: boolean; label: string }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityRole="switch" accessibilityLabel={`${label} をお気に入りに追加`} accessibilityState={{ checked: on }}
      onPress={() => { hapticSelection(); void toggleFavoriteModel(model); }}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: on ? 1 : 0.55 }}>
      <Star size={20} strokeWidth={2} color={on ? theme.yellow : theme.fg2} fill={on ? theme.yellow : 'none'} />
    </Tap>
  );
}

/** A row of a popover menu (poprow): 48 dp, icon then words. */
export function PopRow({ icon, iconColor, label, onPress, trailing, accessibilityLabel, multiline }: {
  multiline?: boolean;
  icon?: ChatIconName;
  iconColor?: string;
  label: string;
  onPress: () => void;
  trailing?: React.ReactNode;
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  return (
    <RoundRow radius={16} accessibilityLabel={accessibilityLabel ?? label} onPress={onPress}
      style={{ minHeight: 48, paddingVertical: multiline ? 8 : 0, paddingHorizontal: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {icon ? <ChatIcon name={icon} size={19} strokeWidth={2} color={iconColor ?? theme.fg} /> : null}
      <Text numberOfLines={multiline ? 2 : 1} style={{ flex: 1, fontSize: 15, lineHeight: 22, ...fontStyle('500'), color: theme.fg }}>{label}</Text>
      {trailing}
    </RoundRow>
  );
}

/** The 48 dp pills of a dialog or sheet: secondary (fill2), danger (red_t, red icon) and primary (inv; fill2 while off). */
export function DialogAction({ label, icon, tone = 'secondary', disabled, onPress, accessibilityLabel }: {
  label: string;
  icon?: ChatIconName;
  tone?: 'secondary' | 'danger' | 'primary';
  disabled?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const primary = tone === 'primary';
  const bg = tone === 'danger' ? theme.red_t : primary && !disabled ? theme.inv : theme.fill2;
  const fg = primary ? (disabled ? theme.fg2 : theme.invfg) : theme.fg;
  return (
    <Tap
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ flex: 1, height: 48, borderRadius: 24, backgroundColor: bg, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}
    >
      {icon ? <ChatIcon name={icon} size={17} strokeWidth={2.2} color={tone === 'danger' ? theme.red : fg} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, lineHeight: 22, ...fontStyle('600'), color: fg, textAlign: 'center' }}>{label}</Text>
    </Tap>
  );
}

/**
 * The mock's dialog (`[[dialog]]` + `[[shade]]`), centred in the room above the keyboard so a field in it stays in
 * view. `alert` marks a confirmation (announced as an alert).
 */
export function ChatDialog({ visible, onClose, title, alert, children }: {
  visible: boolean;
  onClose: () => void;
  title: string;
  alert?: boolean;
  children: React.ReactNode;
}) {
  const { theme } = useTheme();
  const keyboard = useKeyboardHeight();
  const { mounted, progress } = usePresence(visible, 160);
  if (!mounted) return null;
  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
      </Animated.View>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 28, paddingBottom: keyboard }]}>
        <Animated.View
          accessibilityRole={alert ? 'alert' : undefined}
          accessibilityViewIsModal
          style={{
            paddingTop: 22,
            paddingHorizontal: 20,
            paddingBottom: 16,
            borderRadius: 28,
            backgroundColor: theme.surface,
            boxShadow: theme.elev2,
            gap: 8,
            opacity: progress,
            transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }],
          }}
        >
          <Text accessibilityRole="header" style={{ fontSize: 18, ...fontStyle('600'), lineHeight: 26, color: theme.fg }}>{title}</Text>
          {children}
        </Animated.View>
      </View>
    </Modal>
  );
}

/** The body text of a dialog or sheet (dialogbody). Write phrase breaks in with `\n`. */
export function DialogBody({ children, style }: { children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={style}>
      <Text style={{ ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>{children}</Text>
    </View>
  );
}

/** A quiet note card on the page (fill, 18 radius, icon + words in `note` type). */
export function NoteCard({ icon, children, style }: { icon: ChatIconName; children: string; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ borderRadius: 18, backgroundColor: theme.fill, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row', gap: 10 }, style]}>
      <View style={{ height: 20, justifyContent: 'center' }}>
        <ChatIcon name={icon} size={16} strokeWidth={2} color={theme.fg2} />
      </View>
      <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{children}</Text>
    </View>
  );
}

export function HistoryFooter({ loading, loadingMore, loadMore }: { loading: boolean; loadingMore: boolean; loadMore: () => void }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 12 }}>
      <PillButton label={loadingMore ? '読み込み中' : 'もっと読み込む'} leading={loadingMore ? <Spinner size={16} /> : undefined}
        disabled={loading || loadingMore} onPress={loadMore} />
    </View>
  );
}

/**
 * True once a list hook has finished its first load since mount. Its first render says `loading: false` with no
 * rows before the load starts, which must not read as "empty".
 */
export function useSettled(loading: boolean): boolean {
  const seen = useRef(false);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (loading) seen.current = true;
    else if (seen.current) setSettled(true);
  }, [loading]);
  return settled;
}

/** EmptyState's 72 dp mark for a mark AppIcon does not have (emptymark). */
export function EmptyMark({ icon }: { icon: ChatIconName }) {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
      <ChatIcon name={icon} size={32} strokeWidth={1.8} color={theme.fg2} />
    </View>
  );
}

/** A name followed by Japanese words, with a space after a name that ends in a Latin letter or digit. */
export function joinName(name: string, words: string): string {
  return name + (name.charCodeAt(name.length - 1) < 128 ? ' ' : '') + words;
}

export { dayLabel } from './logic/history';
