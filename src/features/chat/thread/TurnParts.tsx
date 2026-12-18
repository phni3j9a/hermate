// The quiet tool row inside a turn ([[toolrow]]), shared with the group chat.
import React from 'react';
import { Text } from 'react-native';
import { Spinner, Tap } from '../../../components';
import { fontStyle, useTheme } from '../../../theme';
import type { ToolPart } from '../logic/thread';
import { toolPreview, toolTitle } from './format';
import { Icon } from './Icon';

export function ToolRow({ tool, onOpen }: { tool: ToolPart; onOpen: () => void }) {
  const { theme } = useTheme();
  const label = toolTitle(tool.name, tool.status === 'running');
  const preview = toolPreview(tool);
  const state = tool.status === 'running' ? '実行中' : tool.status === 'error' ? '失敗' : '完了';
  return (
    <Tap
      accessibilityLabel={`${label}${preview ? ' ' + preview : ''}、${state}。詳細を開く`}
      onPress={onOpen}
      style={{ alignSelf: 'flex-start', maxWidth: '100%', height: 44, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      {tool.status === 'running' ? (
        <Spinner size={16} />
      ) : tool.status === 'error' ? (
        <Icon name="x" size={16} strokeWidth={2.6} color={theme.red} />
      ) : (
        <Icon name="check" size={16} strokeWidth={2.6} color={theme.green} />
      )}
      <Text style={{ flexShrink: 0, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      {preview ? (
        <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg }}>{preview}</Text>
      ) : null}
      <Icon name="chevron-right" size={14} strokeWidth={2.4} color={theme.fg2} />
    </Tap>
  );
}
