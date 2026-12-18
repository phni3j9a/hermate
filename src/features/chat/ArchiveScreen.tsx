// D-Archive: the archived chats, each with a 戻す pill. A row opens its sheet (what it said, its dates, how many
// messages) to open it, put it back in the history or delete it for good (asked again inside the sheet).
import React, { useEffect, useState } from 'react';
import { AccessibilityInfo, FlatList, RefreshControl, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet, EmptyState, HeaderBack, KeyValue, PrimaryButton, PillButton, PressableRow, ScreenHeader, SectionLabel, Spinner, useHeaderPad,
} from '../../components';
import { useAuthState } from '../../hermes/client-context';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import type { RootScreenProps } from '../../navigation/types';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../theme';
import { useSessions } from './hooks/useSessions';
import { sessionTitle, type SessionSummary } from './logic/history';
import { ChatIcon, DialogAction, DialogBody, EmptyMark, HistoryFooter, NoteCard, dayLabel, joinName, useSettled } from './parts';
import { InlineNotice } from './thread/ChatBanner';
import { friendlyError } from './thread/format';

type Pending = { id: string; note: string; done: boolean };

export function ArchiveScreen({ navigation }: RootScreenProps<'Archive'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(58);
  const snap = useAuthState();
  const s = useSessions({ archived: true });
  const rows = s.rows;
  const settled = useSettled(s.loading);

  // the sheet keeps its row while it slides away
  const [sheet, setSheet] = useState<SessionSummary | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const show = (row: SessionSummary) => {
    setSheet(row);
    setSure(false);
    setSheetOpen(true);
  };
  const close = () => setSheetOpen(false);

  // "…を履歴に戻しました" once the server has taken it; a failure puts the row back and shows the error instead
  const [pending, setPending] = useState<Pending | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const act = (row: SessionSummary, word: string, run: (id: string) => Promise<unknown>) => {
    setSheetOpen(false);
    setPending({ id: row.id, note: `「${sessionTitle(row)}」を${word}`, done: false });
    void run(row.id).then(() => setPending((p) => (p?.id === row.id ? { ...p, done: true } : p)));
  };
  useEffect(() => {
    if (!pending?.done) return;
    setPending(null);
    if (rows.some((r) => r.id === pending.id)) return;
    setNote(pending.note);
    AccessibilityInfo.announceForAccessibility(pending.note);
  }, [pending, rows]);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => {
    if (!s.error) setDismissed(null);
  }, [s.error]);
  const failure = s.error && rows.length && s.error !== dismissed ? friendlyError(s.error) : null;

  const [pulling, setPulling] = useState(false);
  const connected = snap.state === 'connected';
  const restore = (row: SessionSummary) => act(row, '履歴に戻しました', (id) => s.setArchived(id, false));

  const empty = s.error ? (
    <EmptyState icon="circle-alert" title="アーカイブを読み込めませんでした" body={friendlyError(s.error)} style={{ paddingBottom: 80 }}>
      <PillButton label="再読み込み" icon="refresh-cw" onPress={() => void s.refresh()} style={{ marginTop: 8 }} />
    </EmptyState>
  ) : !connected ? (
    <EmptyState icon="cloud-off" title="アーカイブを表示できません" body={'サーバーにつながると、\nここに並びます。'} style={{ paddingBottom: 80 }} />
  ) : !settled ? (
    <View accessible accessibilityLabel="アーカイブを読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 80 }}>
      <Spinner size={20} />
    </View>
  ) : (
    <EmptyState mark={<EmptyMark icon="archive" />} title="アーカイブはありません"
      body={'履歴でチャットのメニューから\n「アーカイブ」を選ぶと、ここに移ります。'} style={{ paddingBottom: 80 }}>
      <PrimaryButton label="履歴を開く" tone="quiet" style={{ marginTop: 14, height: 48, paddingHorizontal: 22 }}
        // popTo reuses the Main beneath (navigate would push a second set of tabs); pop returns the Chat stack to Home
        onPress={() => navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'chat', { screen: 'ChatHome', params: { openHistory: true }, pop: true }))} />
    </EmptyState>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: 28 + insets.bottom }}
        refreshControl={
          <RefreshControl refreshing={pulling} enabled={connected}
            onRefresh={() => {
              setPulling(true);
              void s.refresh().finally(() => setPulling(false));
            }}
            colors={[theme.blue]} tintColor={theme.blue} progressBackgroundColor={theme.surface} />
        }
        ListHeaderComponent={
          <>
            {note ? (
              <View accessibilityRole="text" accessibilityLiveRegion="polite"
                style={{ marginVertical: 4, marginHorizontal: 16, height: 44, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill,
                  flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ChatIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />
                <Text numberOfLines={1} style={{ flex: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>{note}</Text>
              </View>
            ) : null}
            {rows.length ? <SectionLabel>{`${rows.length} 件`}</SectionLabel> : null}
          </>
        }
        renderItem={({ item }) => <ArchivedRow row={item} onOpen={() => show(item)} onRestore={() => restore(item)} />}
        ListFooterComponent={
          <>
            {s.hasMore ? <HistoryFooter {...s} /> : null}
            {rows.length ? <NoteCard icon="archive" style={{ marginTop: 12, marginHorizontal: 16 }}>
              {'アーカイブしたチャットは、履歴には出ません。\n消えてはいないので、いつでも戻せます。'}
            </NoteCard> : null}
          </>
        }
        ListEmptyComponent={empty}
      />

      {failure ? (
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 12 + insets.bottom }}>
          <InlineNotice message={failure} onDismiss={() => setDismissed(s.error)} />
        </View>
      ) : null}

      <ScreenHeader title="アーカイブ" left={<HeaderBack onPress={() => navigation.goBack()} />} />

      <BottomSheet visible={sheetOpen} onClose={close} title={sheet ? sessionTitle(sheet) : ''}>
        {sheet ? (
          <>
            {sheet.preview ? (
              <Text numberOfLines={4} style={{ marginTop: 2, paddingHorizontal: 4, ...fontStyle(), fontSize: 14, lineHeight: 22, color: theme.fg2 }}>
                {sheet.preview.replace(/\s+/g, ' ').trim()}
              </Text>
            ) : null}
            <View style={{ marginTop: 12, borderRadius: 16, backgroundColor: theme.fill2, paddingVertical: 2, paddingHorizontal: 14 }}>
              <KeyValue first label="最後のやりとり"><Value>{dayLabel(sheet.lastActive) || '—'}</Value></KeyValue>
              <KeyValue label="始めた日"><Value>{dayLabel(sheet.startedAt) || '—'}</Value></KeyValue>
              <KeyValue label="メッセージ"><Value>{`${sheet.messageCount} 件`}</Value></KeyValue>
            </View>
            {sure ? (
              <>
                <View accessibilityRole="alert" style={{ marginTop: 12 }}>
                  <DialogBody style={{ paddingHorizontal: 4 }}>{'このチャットをサーバーから完全に消します。\n元に戻せません。'}</DialogBody>
                </View>
                <View style={{ marginTop: 10, flexDirection: 'row', gap: 8 }}>
                  <DialogAction label="やめる" onPress={() => setSure(false)} />
                  <DialogAction label="削除する" icon="trash-2" tone="danger" onPress={() => act(sheet, '削除しました', s.remove)} />
                </View>
              </>
            ) : (
              <View style={{ marginTop: 14, gap: 8 }}>
                <View style={{ flexDirection: 'row' }}>
                  <DialogAction label="チャットを開く" icon="message-circle" onPress={() => {
                    close();
                    navigation.popTo('Main', featureLink(getPrefs().pinnedTabs, 'chat', { screen: 'ChatThread', params: { storedSessionId: sheet.id } }));
                  }} />
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <DialogAction label="履歴に戻す" icon="archive-restore" onPress={() => restore(sheet)} />
                  <DialogAction label="削除" icon="trash-2" tone="danger" onPress={() => setSure(true)} />
                </View>
              </View>
            )}
          </>
        ) : null}
      </BottomSheet>
    </View>
  );
}

function Value({ children }: { children: string }) {
  const { theme } = useTheme();
  return <Text numberOfLines={1} style={{ ...TABULAR_NUMS, flexShrink: 1, ...fontStyle(), fontSize: 15, lineHeight: 22, color: theme.fg }}>{children}</Text>;
}

function ArchivedRow({ row, onOpen, onRestore }: { row: SessionSummary; onOpen: () => void; onRestore: () => void }) {
  const { theme } = useTheme();
  const title = sessionTitle(row);
  const sub = [dayLabel(row.lastActive), `メッセージ ${row.messageCount} 件`].filter(Boolean).join(' · ');
  return (
    <View style={{ height: 68, paddingRight: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <PressableRow accessibilityLabel={joinName(title, 'の詳細')} onPress={onOpen}
        style={{ flex: 1, minWidth: 0, height: 68, paddingLeft: 16, justifyContent: 'center', gap: 2 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{title}</Text>
        <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{sub}</Text>
      </PressableRow>
      <PillButton label="戻す" accessibilityLabel={joinName(title, 'を履歴に戻す')} onPress={onRestore}
        leading={<ChatIcon name="archive-restore" size={15} strokeWidth={2.2} />} />
    </View>
  );
}
