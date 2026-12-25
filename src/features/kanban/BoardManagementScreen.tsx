// D-Boards: every live board as its own mock page (heading, subtitle and fixed
// bottom 「ボードを作成」). Each row picks the board and returns to it; its ... menu
// opens a bottom sheet titled by the board name for pin / order (kept in the
// pinned group, read-only allowed), edit, archive and hard delete (confirmed;
// `default` and the last remaining board are protected). A board write from the
// pushed form is picked up when this page regains focus.
import React, { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import {
  AppIcon, BottomSheet, ConfirmDialog, EmptyState, MockPage, PressableRow, PrimaryButton, Tap,
} from '../../components';
import type { KanbanBoardMeta } from '../../hermes/kanban/types';
import type { RootScreenProps } from '../../navigation/types';
import { fontStyle, readableInk, TABULAR_NUMS, useTheme } from '../../theme';
import { useToast } from '../bots/Toast';
import { Note, Notice } from '../connectors/parts';
import { describeKanbanFailure } from './kanban-logic';
import {
  boardColor, boardTaskCount, canMoveBoard, isBoardPinned, moveBoardOrder, orderKanbanBoards, toggleBoardPin,
} from './kanban-phase4-logic';
import { KanbanLoading, PaperRow } from './parts';
import { useKanban } from './use-kanban';

export function BoardManagementScreen({ navigation, route }: RootScreenProps<'BoardManagement'>) {
  const { theme } = useTheme();
  const toast = useToast();
  const params = route.params;
  const kanban = useKanban({ board: params.board, profile: params.profile, assignee: '' });
  const {
    boards, boardSlug, boardPrefs, readOnly, state, error, connected, reload, setBoardPrefs,
  } = kanban;
  const canWrite = connected && !readOnly;

  const [menuSlug, setMenuSlug] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<KanbanBoardMeta | null>(null);
  const [hardDeleteTarget, setHardDeleteTarget] = useState<KanbanBoardMeta | null>(null);

  const orderedBoards = useMemo(
    () => orderKanbanBoards((boards ?? []).filter((board) => board && board.archived !== true), boardPrefs),
    [boards, boardPrefs],
  );
  const slugs = useMemo(() => orderedBoards.map((board) => board.slug), [orderedBoards]);
  const menuBoard = menuSlug ? orderedBoards.find((board) => board.slug === menuSlug) ?? null : null;

  const pageParams = () => ({
    board: boardSlug || params.board,
    ...(params.profile ? { profile: params.profile } : {}),
    ...(params.assignee ? { assignee: params.assignee } : {}),
  });

  const choose = async (slug: string) => {
    try {
      if (slug !== boardSlug) await kanban.setBoard(slug);
    } catch {
      toast.show('ボードの選択を保存できませんでした');
      return;
    }
    if (navigation.isFocused?.() !== false) navigation.goBack();
  };
  const togglePin = (slug: string) => {
    setBoardPrefs(toggleBoardPin(slugs, boardPrefs, slug));
  };
  const moveBoard = (slug: string, direction: -1 | 1) => {
    setBoardPrefs(moveBoardOrder(slugs, boardPrefs, slug, direction));
  };
  const openNew = () => {
    navigation.navigate('BoardForm', pageParams());
  };
  const openEdit = (board: KanbanBoardMeta) => {
    navigation.navigate('BoardForm', { ...pageParams(), editSlug: board.slug });
  };

  const removable = (slug: string) => canWrite && state === 'ready' && slug !== 'default'
    && orderedBoards.length > 1 && slugs.includes(slug);
  const archiveBoard = async (target: KanbanBoardMeta) => {
    if (!removable(target.slug)) return;
    try {
      await kanban.deleteBoard(target.slug);
      toast.show(`ボード「${target.name || target.slug}」をアーカイブしました`);
    } catch (e) {
      toast.show(describeKanbanFailure(e));
    }
  };
  const hardDeleteBoard = async (target: KanbanBoardMeta) => {
    if (!removable(target.slug)) return;
    try {
      await kanban.deleteBoard(target.slug, { hardDelete: true });
      toast.show(`ボード「${target.name || target.slug}」を完全に削除しました`);
    } catch (e) {
      toast.show(describeKanbanFailure(e));
    }
  };

  const unsupportedMessage = error?.message ?? 'このサーバーは Kanban に対応していません';
  const noSession = unsupportedMessage.includes('この接続');

  let body: React.ReactNode;
  if (!connected && state === 'loading') {
    body = (
      <EmptyState icon="cloud-off" title="サーバーにつながっていません" body="つながると、ボードを表示します。"
        style={{ paddingHorizontal: 4, paddingBottom: 24 }} />
    );
  } else if (state === 'unsupported') {
    body = (
      <EmptyState icon="cloud-off" title={unsupportedMessage}
        body={noSession ? 'HTTP セッションのある接続で Kanban を利用できます。' : 'サーバーで Kanban プラグインが有効になっている必要があります。'}
        style={{ paddingHorizontal: 4, paddingBottom: 24 }} />
    );
  } else if (state === 'auth') {
    body = (
      <EmptyState icon="circle-alert" title="サインインが必要です" body={error?.message}
        style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
        <PrimaryButton label="再読み込み" icon="refresh-cw" onPress={() => void reload()}
          style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else if (state === 'error') {
    body = (
      <EmptyState icon="circle-alert" title="ボードを読み込めませんでした" body={error?.message}
        style={{ paddingHorizontal: 4, paddingBottom: 24 }}>
        <PrimaryButton label="もう一度試す" icon="refresh-cw" onPress={() => void reload()}
          style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else if (state === 'loading') {
    body = <KanbanLoading />;
  } else if (orderedBoards.length === 0) {
    body = (
      <>
        {canWrite ? null : (
          <Note icon="info" style={{ marginBottom: 10 }}>
            テストモード中はボードの作成・編集・削除はできません。固定と並べ替えは利用できます。
          </Note>
        )}
        <EmptyState icon="layout-grid-circles" title="ボードがありません"
          body={canWrite ? '「ボードを作成」から新しいボードを作成できます。' : 'ボードが作成されると、ここに表示されます。'}
          style={{ paddingHorizontal: 4, paddingVertical: 28 }} />
      </>
    );
  } else {
    body = (
      <>
        {error && state === 'ready' ? (
          <Notice tone="error" text={error.message || 'ボードを再読み込みできませんでした'} action="再試行"
            onAction={() => void reload()} style={{ marginBottom: 10 }} />
        ) : null}
        {canWrite ? null : (
          <Note icon="info" style={{ marginBottom: 10 }}>
            テストモード中はボードの作成・編集・削除はできません。固定と並べ替えは利用できます。
          </Note>
        )}
        <View accessibilityLabel="ボード一覧">
          {orderedBoards.map((board, index) => {
            const name = board.name || board.slug;
            const on = board.slug === boardSlug;
            const pinned = isBoardPinned(boardPrefs, board.slug);
            const count = boardTaskCount(board);
            const color = boardColor(board.color, theme);
            const subtitle = [
              board.description?.trim() ?? '',
              board.project_name ? `プロジェクト: ${board.project_name}` : '',
              on ? '表示中' : '',
            ].filter(Boolean).join('・');
            return (
              <View key={board.slug} style={{
                flexDirection: 'row', alignItems: 'center',
                borderTopWidth: index > 0 ? 1 : 0, borderTopColor: theme.line,
              }}>
                <PressableRow haptic="selection" accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${name}、${count} 件${pinned ? '、固定中' : ''}${on ? '、表示中' : ''}、タップで切り替え`}
                  onPress={() => void choose(board.slug)}
                  style={{ flex: 1, minWidth: 0, minHeight: 68, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  {board.icon ? (
                    <View style={{
                      width: 28, height: 28, borderRadius: 10,
                      backgroundColor: color ?? theme.fill, alignItems: 'center', justifyContent: 'center',
                    }}>
                      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 18, color: color ? readableInk(color) : theme.fg }}>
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
                  {pinned ? <AppIcon name="pin" size={16} strokeWidth={2.2} color={theme.fg} /> : null}
                </PressableRow>
                <Tap haptic="selection" accessibilityRole="button" accessibilityLabel={`${name}の操作`}
                  accessibilityState={{ expanded: menuSlug === board.slug }}
                  onPress={() => setMenuSlug(board.slug)}
                  style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }}>
                  <AppIcon name="ellipsis" size={22} strokeWidth={2.2} color={theme.fg2} />
                </Tap>
              </View>
            );
          })}
        </View>
      </>
    );
  }

  const menuName = menuBoard ? (menuBoard.name || menuBoard.slug) : '';
  const menuPinned = menuBoard ? isBoardPinned(boardPrefs, menuBoard.slug) : false;
  const menuMoves = menuBoard ? canMoveBoard(slugs, boardPrefs, menuBoard.slug) : { up: false, down: false };
  // The server refuses `default`; the last live board is also kept so the scope never empties.
  const protectedBoard = !!menuBoard && !removable(menuBoard.slug);

  return (
    <View style={{ flex: 1 }}>
      <MockPage
        title="ボード"
        subtitle="固定したボードが上に並びます"
        onBack={() => navigation.goBack()}
        act={canWrite && state === 'ready' ? {
          label: 'ボードを作成',
          icon: <AppIcon name="plus" size={20} strokeWidth={2.4} color={theme.invfg} />,
          onPress: openNew,
        } : null}
      >
        {body}
      </MockPage>

      <BottomSheet visible={!!menuBoard} onClose={() => setMenuSlug(null)} title={menuName}>
        {menuBoard ? (
          <ScrollView style={{ marginTop: 8 }}>
            {menuBoard.description?.trim() ? (
              <Text style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2, marginBottom: 8 }}>
                {menuBoard.description.trim()}
              </Text>
            ) : null}
            <PaperRow first title={menuPinned ? '固定を解除' : '固定する'} icon={menuPinned ? 'pin-off' : 'pin'}
              chevron={false} onPress={() => { setMenuSlug(null); togglePin(menuBoard.slug); }} />
            <PaperRow title="上に移動" icon="arrow-up" chevron={false} disabled={!menuMoves.up}
              onPress={() => { setMenuSlug(null); moveBoard(menuBoard.slug, -1); }} />
            <PaperRow title="下に移動" icon="arrow-down" chevron={false} disabled={!menuMoves.down}
              onPress={() => { setMenuSlug(null); moveBoard(menuBoard.slug, 1); }} />
            {canWrite ? (
              <>
                <PaperRow title="編集" icon="pencil" chevron={false}
                  onPress={() => { setMenuSlug(null); openEdit(menuBoard); }} />
                <PaperRow title="アーカイブ" icon="archive" chevron={false} disabled={protectedBoard}
                  onPress={() => { setMenuSlug(null); setArchiveTarget(menuBoard); }} />
                <PaperRow title="完全削除" icon="trash-2" chevron={false} danger disabled={protectedBoard}
                  onPress={() => { setMenuSlug(null); setHardDeleteTarget(menuBoard); }} />
              </>
            ) : null}
          </ScrollView>
        ) : null}
      </BottomSheet>

      <ConfirmDialog
        visible={!!archiveTarget}
        title={archiveTarget ? `「${archiveTarget.name || archiveTarget.slug}」をアーカイブしますか？` : 'ボードをアーカイブ'}
        body="ボードは消去されずアーカイブされます。タスクと添付ファイルはディスクに残り、復元できます。"
        confirmLabel="アーカイブ"
        confirmIcon="archive"
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => {
          const target = archiveTarget;
          setArchiveTarget(null);
          if (target) void archiveBoard(target);
        }} />

      <ConfirmDialog
        visible={!!hardDeleteTarget}
        title={hardDeleteTarget ? `「${hardDeleteTarget.name || hardDeleteTarget.slug}」を完全に削除しますか？` : 'ボードを完全に削除'}
        body="この操作は取り消せません。ボードのタスク・添付ファイル・履歴はサーバーから完全に削除されます。"
        confirmLabel="完全に削除"
        confirmIcon="trash-2"
        onCancel={() => setHardDeleteTarget(null)}
        onConfirm={() => {
          const target = hardDeleteTarget;
          setHardDeleteTarget(null);
          if (target) void hardDeleteBoard(target);
        }} />

      {toast.node}
    </View>
  );
}
