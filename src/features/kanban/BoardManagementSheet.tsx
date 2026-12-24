// Board management sheet: every live board with pin toggle, up/down reorder
// inside its pinned group, switch to board, and (writable only) edit / archive /
// hard-delete actions + «新しいボード». Pin/reorder stay available read-only;
// archive/hard delete are confirmed by the parent's ConfirmDialog before calling
// the API and `default` never offers them.
import React, { useMemo } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import {
  AppIcon, BottomSheet, PressableRow, PrimaryButton, Tap, type IconName,
} from '../../components';
import type { KanbanBoardPrefs } from '../../hermes/kanban/scope';
import type { KanbanBoardMeta } from '../../hermes/kanban/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { Note } from '../connectors/parts';
import {
  boardColor, boardTaskCount, canMoveBoard, isBoardPinned,
} from './kanban-phase4-logic';

export interface BoardManagementSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Live boards in the user's display order (pinned first). */
  boards: KanbanBoardMeta[];
  currentSlug: string;
  prefs: KanbanBoardPrefs;
  canWrite: boolean;
  onSelect: (slug: string) => void;
  onTogglePin: (slug: string) => void;
  onMove: (slug: string, direction: -1 | 1) => void;
  onNew: () => void;
  onEdit: (board: KanbanBoardMeta) => void;
  onArchive: (board: KanbanBoardMeta) => void;
  onHardDelete: (board: KanbanBoardMeta) => void;
}

export function BoardManagementSheet({
  visible, onClose, boards, currentSlug, prefs, canWrite,
  onSelect, onTogglePin, onMove, onNew, onEdit, onArchive, onHardDelete,
}: BoardManagementSheetProps) {
  const { theme } = useTheme();
  const height = useWindowDimensions().height;
  const slugs = useMemo(() => boards.map((b) => b.slug), [boards]);
  const scrollMax = Math.max(170, Math.min(height * 0.58, height - 280));
  const onColor = theme.dark ? '#21252B' : '#383A42';

  return (
    <BottomSheet visible={visible} onClose={onClose} title="ボード管理">
      <View style={{ gap: 10, paddingTop: 4 }}>
        {!canWrite ? (
          <Note icon="info">テストモード中はボードの作成・編集・削除はできません。固定と並べ替えは利用できます。</Note>
        ) : null}
        <ScrollView style={{ maxHeight: scrollMax }} showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 8 }}>
          {boards.length ? boards.map((board, index) => {
            const name = board.name || board.slug;
            const on = board.slug === currentSlug;
            const pinned = isBoardPinned(prefs, board.slug);
            const moves = canMoveBoard(slugs, prefs, board.slug);
            const count = boardTaskCount(board);
            const color = boardColor(board.color);
            const subtitle = [
              board.description?.trim() ?? '',
              board.project_name ? `プロジェクト: ${board.project_name}` : '',
              on ? '表示中' : '',
            ].filter(Boolean).join('・');
            return (
              <View key={board.slug} style={{ borderTopWidth: index > 0 ? 1 : 0, borderTopColor: theme.line, paddingVertical: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <PressableRow haptic="selection" accessibilityRole="radio" accessibilityState={{ checked: on }}
                    accessibilityLabel={`${name}、${count} 件${pinned ? '、固定中' : ''}${on ? '、表示中' : ''}、タップで切り替え`}
                    onPress={() => onSelect(board.slug)}
                    style={{ flex: 1, minWidth: 0, minHeight: 56, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    {board.icon ? (
                      <View style={{
                        width: 28, height: 28, borderRadius: 10,
                        backgroundColor: color ?? theme.fill, alignItems: 'center', justifyContent: 'center',
                      }}>
                        <Text style={{ ...fontStyle('800'), fontSize: 14, lineHeight: 18, color: color ? onColor : theme.fg }}>
                          {board.icon}
                        </Text>
                      </View>
                    ) : color ? (
                      <View style={{ width: 16, height: 16, borderRadius: 6, backgroundColor: color, marginHorizontal: 6 }} />
                    ) : (
                      <View style={{ width: 28, alignItems: 'center', justifyContent: 'center' }}>
                        <AppIcon name="layout-grid-circles" size={20} strokeWidth={2} color={theme.fg2} />
                      </View>
                    )}
                    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                      <Text numberOfLines={1} style={{ ...fontStyle(on ? '700' : '500'), fontSize: 16, lineHeight: 23, color: theme.fg }}>{name}</Text>
                      {subtitle ? (
                        <Text numberOfLines={1} style={{ ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{subtitle}</Text>
                      ) : null}
                    </View>
                    <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 13, lineHeight: 19, color: theme.fg2 }}>{`${count} 件`}</Text>
                    {on ? <AppIcon name="check" size={17} strokeWidth={2.4} color={theme.fg} /> : null}
                  </PressableRow>
                  <Tap haptic="selection" accessibilityRole="button" accessibilityLabel={pinned ? `${name} の固定を解除` : `${name} を固定`}
                    accessibilityState={{ selected: pinned }} onPress={() => onTogglePin(board.slug)}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                    <AppIcon name="pin" size={18} strokeWidth={2.2} color={pinned ? theme.fg : theme.fg2} />
                  </Tap>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 0, paddingLeft: 0 }}>
                  <Tap accessibilityLabel={`${name} を上に移動`} accessibilityState={{ disabled: !moves.up }} disabled={!moves.up}
                    onPress={() => onMove(board.slug, -1)}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: moves.up ? 1 : 0.3 }}>
                    <View style={{ transform: [{ rotate: '180deg' }] }}>
                      <AppIcon name="chevron-down" size={18} strokeWidth={2.2} color={theme.fg2} />
                    </View>
                  </Tap>
                  <Tap accessibilityLabel={`${name} を下に移動`} accessibilityState={{ disabled: !moves.down }} disabled={!moves.down}
                    onPress={() => onMove(board.slug, 1)}
                    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: moves.down ? 1 : 0.3 }}>
                    <AppIcon name="chevron-down" size={18} strokeWidth={2.2} color={theme.fg2} />
                  </Tap>
                  {canWrite ? (
                    <>
                      <BoardAction icon="pencil" label="編集" accessibilityLabel={`${name} を編集`}
                        onPress={() => onEdit(board)} />
                      {board.slug !== 'default' ? (
                        <>
                          <BoardAction icon="archive" label="アーカイブ" accessibilityLabel={`${name} をアーカイブ`}
                            onPress={() => onArchive(board)} />
                          <BoardAction icon="trash-2" label="完全削除" danger accessibilityLabel={`${name} を完全に削除`}
                            onPress={() => onHardDelete(board)} />
                        </>
                      ) : null}
                    </>
                  ) : null}
                </View>
              </View>
            );
          }) : (
            <Text style={{ padding: 12, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
              ボードがありません。
            </Text>
          )}
        </ScrollView>
        {canWrite ? (
          <View style={{ flexDirection: 'row' }}>
            <PrimaryButton label="新しいボード" icon="plus" onPress={onNew} style={{ flex: 1, height: 50, borderRadius: 25 }} />
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}

function BoardAction({ icon, label, accessibilityLabel, onPress, danger }: {
  icon: IconName; label: string; accessibilityLabel?: string; onPress: () => void; danger?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Tap haptic="light" accessibilityLabel={accessibilityLabel ?? label} onPress={onPress}
      style={{ height: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <AppIcon name={icon} size={15} strokeWidth={2.1} color={danger ? theme.red : theme.fg2} />
      <Text style={{ fontSize: 13, ...fontStyle('700'), lineHeight: 18, color: danger ? theme.red : theme.fg }}>{label}</Text>
    </Tap>
  );
}
