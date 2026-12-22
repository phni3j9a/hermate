// D-Bots quick send (dock 122-136, recipient popover 146-152): the floating input bar over the tab bar, riding on the
// keyboard while typing. It goes to the Agent in the middle of Home's stage; the face on its left picks another; sending
// leaves the words for that Bot's chat (quick-send.ts), which sends them once it has opened. The mock's attach and mic
// buttons are not here.
import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import {
  AppIcon, FloatingPopover, PressableRow, TAB_ROW, Tap, agentPalette, faceOf, hapticLight, hapticSelection, useDockFoot, useKeyboardHeight,
  type FloatingPopoverProps,
} from '../../components';
import type { RosterBot } from '../../hermes/bots/roster';
import { fontStyle, useTheme } from '../../theme';
import { Fill } from '../chat/thread/Fill';
import { SpringAction, composerShadow } from '../chat/thread/InputBar';
import { BotAvatar } from './BotAvatar';
import { queueQuickSend } from './quick-send';

type Box = NonNullable<FloatingPopoverProps['anchor']>;

export function QuickSendDock({ bots, bot, onPick, onTyping, onSent }: {
  /** The visible Agents in roster order (at least one). */
  bots: RosterBot[];
  /** The one it goes to. */
  bot: RosterBot;
  onPick: (profile: string) => void;
  /** The bar has the cursor, or words in it. */
  onTyping: (typing: boolean) => void;
  onSent: (profile: string) => void;
}) {
  const { theme } = useTheme();
  const foot = useDockFoot();
  const keyboard = useKeyboardHeight();
  const maxList = Math.round(useWindowDimensions().height * 0.5);
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const [picker, setPicker] = useState<{ open: boolean; anchor?: Box }>({ open: false });
  const bar = useRef<React.ComponentRef<typeof View>>(null);
  const afterKeyboard = useRef(false);
  const typed = text.trim() !== '';
  const placeholder = `${bot.name}にメッセージ`;
  const { head, eyes } = agentPalette(faceOf(bot.face), theme);
  const typing = focused || typed;
  useEffect(() => { onTyping(typing); }, [typing]);

  // The list hangs 6 dp over the bar's left end (mock: left 12, bottom 136); the anchor is narrowed to the face so
  // the panel pops from it.
  const openPicker = () =>
    bar.current?.measureInWindow((x, y, _w, height) => setPicker({ open: true, anchor: { x, y, width: 56, height } }));
  // While typing, the keyboard goes first: the bar comes down to the tab bar, then it is measured.
  const pickRecipient = () => {
    if (!keyboard) return openPicker();
    afterKeyboard.current = true;
    Keyboard.dismiss();
  };
  useEffect(() => {
    if (keyboard || !afterKeyboard.current) return;
    afterKeyboard.current = false;
    requestAnimationFrame(openPicker);
  }, [keyboard]);
  const closePicker = () => setPicker((p) => ({ ...p, open: false }));

  const send = () => {
    const words = text.trim();
    if (!words) return;
    queueQuickSend(bot.row.name, words);
    setText('');
    Keyboard.dismiss();
    hapticLight();
    onSent(bot.row.name);
  };

  const showCenteredPlaceholder = !text && !focused;
  const dockBottom = keyboard || TAB_ROW + foot;
  return (
    <>
      {!keyboard ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: dockBottom + 2, backgroundColor: theme.bg }} />
      ) : null}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: dockBottom,
          backgroundImage: `linear-gradient(${theme.bg0} 0px, ${theme.bg} 34px)`,
        }}
      >
      <View
        ref={bar}
        collapsable={false}
        style={{
          minHeight: 50,
          marginTop: 6,
          marginHorizontal: 14,
          marginBottom: 8,
          paddingHorizontal: 6,
          paddingVertical: 3,
          borderRadius: 26,
          backgroundColor: theme.surface,
          boxShadow: composerShadow(theme.dark),
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        {/* paddingLeft 8: the face takes the mock's + slot, clear of the bar's round end */}
        <Tap accessibilityLabel={`送り先: ${bot.name}。タップで変更`} accessibilityState={{ expanded: picker.open }} onPress={pickRecipient}
          style={{ height: 44, marginRight: 4, paddingLeft: 8, paddingRight: 1, flexDirection: 'row', alignItems: 'center' }}>
          <BotAvatar row={bot.row} meta={bot.meta} size={40} box={30} />
          <AppIcon name="chevron-down" size={12} strokeWidth={2.8} color={theme.fg2} />
        </Tap>
        <TextInput
          value={text}
          onChangeText={setText}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder={focused ? placeholder : ''}
          accessibilityLabel={placeholder}
          placeholderTextColor={theme.fg2}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          returnKeyType="send"
          onSubmitEditing={send}
          style={{ flex: 1, height: 44, paddingVertical: 0, paddingHorizontal: 4, ...fontStyle(), fontSize: 16, color: theme.fg }}
        />
        {showCenteredPlaceholder ? (
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { justifyContent: 'center', paddingHorizontal: 64 }]}>
            <Text numberOfLines={1} style={{ textAlign: 'center', ...fontStyle(), fontSize: 15.5, lineHeight: 22, color: theme.fg2, opacity: 0.8 }}>
              {placeholder}
            </Text>
          </View>
        ) : null}
        {typed ? (
          <SpringAction>
            <Tap accessibilityLabel="送信" onPress={send}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
                <Fill key={head} radius={18} color={head} />
                <AppIcon name="arrow-up" size={20} strokeWidth={2.6} color={eyes} />
              </View>
            </Tap>
          </SpringAction>
        ) : null}
      </View>

      <FloatingPopover visible={picker.open} onClose={closePicker} anchor={picker.anchor} align="left" width={244} accessibilityLabel="送り先">
        <View style={{ padding: 6 }}>
          <Text accessibilityRole="header"
            style={{ paddingTop: 8, paddingHorizontal: 10, paddingBottom: 4, ...fontStyle('600'), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>
            送り先
          </Text>
          <ScrollView style={{ maxHeight: maxList }} showsVerticalScrollIndicator={false}>
            <View accessibilityRole="radiogroup" accessibilityLabel="送り先">
              {bots.map((b) => {
                const on = b.row.name === bot.row.name;
                return (
                  <PressableRow key={b.row.name} accessibilityRole="radio" accessibilityState={{ checked: on }}
                    accessibilityLabel={[b.name, b.tag].filter(Boolean).join('、')}
                    onPress={() => { hapticSelection(); onPick(b.row.name); closePicker(); }}
                    style={{ height: 52, paddingLeft: 8, paddingRight: 10, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <BotAvatar row={b.row} meta={b.meta} size={46} box={36} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 20, color: theme.fg }}>{b.name}</Text>
                      {b.tag ? <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{b.tag}</Text> : null}
                    </View>
                    {on ? <AppIcon name="check" size={18} strokeWidth={2.4} color={theme.fg} /> : null}
                  </PressableRow>
                );
              })}
            </View>
          </ScrollView>
        </View>
      </FloatingPopover>
    </View>
    </>
  );
}
