// The + popover of the Agent composer: the existing attachment picks plus a command entry (design/mock
// attachSheet: 写真・カメラ・ファイル・コマンド). Attachment drawing components stay untouched; this only wraps
// the same `draft.pick` sources and adds the `/` entry.
import React from 'react';
import { View, useWindowDimensions } from 'react-native';
import { FloatingPopover } from '../../../components';
import { PopRow } from '../parts';
import type { PopoverAnchor } from './Attachments';
import type { PickSource } from './pickers';

export interface ComposerMenuProps {
  visible: boolean;
  /** The + button's box (measureInWindow); preferred over `bottom` when known. */
  anchor?: PopoverAnchor;
  /** Fallback placement above the screen's foot (same convention as AttachMenu). */
  bottom: number;
  onClose: () => void;
  onPick: (source: PickSource) => void;
  onCommand: () => void;
}

export function ComposerMenu({ visible, anchor, bottom, onClose, onPick, onCommand }: ComposerMenuProps) {
  const { height } = useWindowDimensions();
  const pick = (source: PickSource) => () => {
    onClose();
    onPick(source);
  };
  const command = () => {
    onClose();
    onCommand();
  };
  return (
    <FloatingPopover
      visible={visible}
      onClose={onClose}
      width={228}
      accessibilityLabel="添付とコマンド"
      anchor={anchor ? { ...anchor, height: Math.max(anchor.height, height - anchor.y) } : { x: 12, y: height - bottom + 6, width: 44, height: bottom }}
    >
      <View style={{ padding: 6 }}>
        <PopRow icon="image" label="写真を選ぶ" onPress={pick('library')} />
        <PopRow icon="camera" label="カメラで撮る" onPress={pick('camera')} />
        <PopRow icon="paperclip" label="ファイルを選ぶ" onPress={pick('file')} />
        <PopRow icon="terminal" label="コマンドを使う" onPress={command} />
      </View>
    </FloatingPopover>
  );
}
