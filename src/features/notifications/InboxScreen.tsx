// D-Inbox / D-InboxEmpty: routine results with the shared read state, approvals and Bot questions.
import { useIsFocused } from '@react-navigation/native';
import React, { useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheet, EmptyState, HeaderBack, PressableRow, PrimaryButton, ScreenHeader, SecondaryButton,
  SectionLabel, SegmentedControl, Spinner, Tap, useDockPad, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { canonicalIds } from '../../hermes/bots/roster';
import { isCanonical } from '../bots/conversation';
import { clock, dayDiff, runWhen, shortWhen } from '../../hermes/routines/routine-format';
import { fetchRunOutput } from '../../hermes/routines/routines-api';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { useRosterStatus } from '../bots/bots-store';
import { ClarifyCard } from '../chat/thread/PromptCards';
import { Markdown } from '../chat/thread/Markdown';
import { Icon } from '../routines/icons';
import { useStepUp } from '../lock/use-step-up';
import { inboxProfiles, locatePrompt, resolvedElsewhere, type InboxChoice } from './inbox-api';
import {
  approvalWhere, INBOX_FILTERS, inboxView, unreadCount, unreadText, type ApprovalCard, type InboxEntry, type InboxFilter,
} from './inbox-model';
import { heldByBotChat, useInbox } from './use-inbox';

type Note = { text: string; ok: boolean };

export function InboxScreen({ navigation, route }: RootScreenProps<'Inbox'> | MainTabScreenProps<'InboxTab'> | HubStackScreenProps<'HubInbox'>) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const top = useHeaderPad(58);
  const dockPad = useDockPad('dockt');
  const bottom = route.name === 'Inbox' ? 28 + insets.bottom : dockPad;
  const rootNav = navigation as RootScreenProps<'Inbox'>['navigation'];
  const { height } = useWindowDimensions();
  const client = useHermesClient();
  const { profiles, state } = useAuthState();
  const connected = state === 'connected';
  const focused = useIsFocused();
  const tap = route.params?.open;
  const scope = route.params?.profile;
  const inbox = useInbox(scope);
  const rows = useMemo(() => {
    const names = new Set(inboxProfiles(scope, profiles.map(p => p.name)));
    return profiles.filter(p => names.has(p.name));
  }, [profiles, scope]);
  const status = useRosterStatus(rows);
  // approvals come from approval.pending (all waiting sessions); the roster adds the questions (clarify) a Bot asks
  const questions = rows.filter(p => status[p.name]?.question);
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  // the sheets keep their last card / entry so they can fade out with their content
  const [open, setOpen] = useState<'ask' | 'result' | 'other' | null>(null);
  const [card, setCard] = useState<ApprovalCard | null>(null);
  const [openedAt, setOpenedAt] = useState(0);
  const [other, setOther] = useState<{ profile: string; sessionId: string } | null>(null);
  const [roster, setRoster] = useState<string>();
  const [rosterSession, setRosterSession] = useState<string>();
  const [entry, setEntry] = useState<InboxEntry | null>(null);
  const [answering, setAnswering] = useState<InboxChoice | 'clarify' | null>(null);
  const [output, setOutput] = useState<{ id: string; text: string } | null>(null);

  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);

  useEffect(() => {
    if (!entry) return;
    let live = true;
    fetchRunOutput(client, entry.session_id, entry.profile)
      .catch(() => null)
      .then((text) => live && setOutput({ id: entry.session_id, text: text || entry.preview }));
    return () => {
      live = false;
    };
  }, [client, entry]);

  const rowOf = (name: string) => profiles.find(p => p.name === name) ?? { name, path: '' };
  const botOf = (x: { bot: string | null; profile: string }) => {
    const id = x.bot ?? x.profile;
    return rowOf(id).display_name || id;
  };
  const botChatParams = (profile: string, sessionId?: string) =>
    sessionId && !isCanonical(profiles.find(p => p.name === profile), sessionId)
      ? { profile, sessionId }
      : { profile };
  const say = (text: string, ok = true) => setNote({ text, ok });

  const showPrompt = (prompt: ApprovalCard) => {
    setOpenedAt(Date.now());
    setCard(prompt);
    setOpen('ask');
  };

  useEffect(() => {
    // Tabs stay mounted on blur. A pending roster lookup must not redirect a later visit.
    if (!focused) {
      setRoster(undefined);
      setRosterSession(undefined);
      setOpen(null);
      return;
    }
    if ((!tap && !roster) || answering || (tap && !connected)) return;
    let live = true;
    setOpen(null);
    setNote(null);
    // a roster question names its session (the main chat or the side chat that reported it); without a side-chat id
    // the Bot's own canonical chat is used.
    const rows = client.getSnapshot().profiles;
    const own = roster
      ? rosterSession ?? canonicalIds(rows.find(p => p.name === roster) ?? { name: roster, path: '' })[0]
      : undefined;
    const lookup = tap ? locatePrompt(client, { ...tap, profile: scope }, rows.map(p => p.name), heldByBotChat)
      : locatePrompt(client, { kind: 'clarify', profile: roster, session_id: own, prompted: true }, [roster!], heldByBotChat);
    void lookup.then(result => {
      if (!live || !navigation.isFocused()) return;
      if (tap) rootNav.setParams({ open: undefined });
      setRoster(undefined);
      setRosterSession(undefined);
      if (result.status === 'found') showPrompt(result.card);
      else if (!tap && roster) rootNav.navigate('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'BotChat', params: botChatParams(roster, own) }), { pop: true });
      else if (result.status === 'other') {
        setOther(result);
        setOpen('other');
      } else if (result.status === 'gone') say('この依頼は、すでに対応済みでした');
    });
    return () => { live = false; };
  }, [client, connected, focused, tap, scope, roster, rosterSession, answering, navigation]);

  useEffect(() => {
    if (open !== 'ask' || !card || answering || !resolvedElsewhere(card, openedAt, inbox)) return;
    setOpen(null);
    say('ほかの端末で対応済みになりました');
  }, [open, card, answering, openedAt, inbox]);

  const pull = () => {
    setRefreshing(true);
    void inbox.refresh().finally(() => setRefreshing(false));
  };

  const readAll = async () => {
    const n = await inbox.markAllRead().catch(() => 0);
    say(n ? `${n} 件を既読にしました` : '既読にできませんでした。接続を確かめてください。', n > 0);
  };

  const openResult = (e: InboxEntry) => {
    setEntry(e);
    setOpen('result');
    inbox.markRead(e).catch(() => say('既読にできませんでした', false));
  };

  const authorize = useStepUp(card, open, openedAt, scope, tap, connected, answering,
    card && resolvedElsewhere(card, openedAt, inbox));
  const respond = async (choice: InboxChoice | 'clarify', answer = '') => {
    if (!card || answering) return;
    if (choice === 'always' && (!card.choices.includes(choice) || resolvedElsewhere(card, openedAt, inbox)
      || !await authorize('ツールの実行を常に許可する'))) return;
    setAnswering(choice);
    try {
      if (choice === 'clarify') {
        const status = await inbox.answerClarify(card, answer);
        say(status === 'already_resolved' ? 'この質問は、すでに対応済みでした' : '回答しました');
        return;
      }
      const status = await inbox.answer(card, choice);
      say(status === 'already_resolved' ? 'この依頼は、すでに対応済みでした' : `${botOf(card)}の依頼を${choice === 'deny' ? '拒否' : choice === 'always' ? '常に許可' : '許可'}しました`);
    } catch {
      say('回答できませんでした。接続を確かめてください。', false);
    } finally {
      setAnswering(null);
      setOpen(null);
    }
  };

  const fg2 = { color: theme.fg2 };
  const btime = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 12, lineHeight: 22, color: theme.fg2 };
  const btag = { ...fontStyle(), fontSize: 12, color: theme.fg2 };
  const nothingYet = !inbox.items.length && !inbox.approvals.length && !questions.length;
  const view = inboxView(filter, inbox.items, inbox.approvals);

  const visibleQuestions = filter === 'unread' ? [] : questions;
  const waitingCount = view.waiting.length + visibleQuestions.length;
  let body: React.ReactNode;
  if (!inbox.loaded || roster || (tap && connected)) {
    body = (
      <View accessible accessibilityLabel="読み込んでいます" style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Spinner size={24} />
      </View>
    );
  } else if (inbox.error && nothingYet) {
    body = (
      <EmptyState icon="cloud-off" title="読み込めませんでした" body={'接続を確かめて、\nもう一度お試しください。'}>
        <SecondaryButton label="もう一度試す" icon="refresh-cw" disabled={refreshing} onPress={pull}
          style={{ flex: 0, marginTop: 14, paddingHorizontal: 22 }} />
      </EmptyState>
    );
  } else if (nothingYet) {
    body = (
      <EmptyState
        style={{ paddingBottom: 60 }}
        mark={
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ width: 72, height: 72, marginBottom: 10, borderRadius: 24, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="inbox" size={32} strokeWidth={1.8} color={theme.fg2} />
          </View>
        }
        title="まだ届いていません"
        body={'Agent からの質問や承認の依頼、\nルーティンの結果がここに届きます。'}
      >
        <Tap accessibilityLabel="ルーティンを作成" onPress={() => rootNav.navigate('RoutineNew', { profile: route.params?.profile })}
          style={{ marginTop: 14, height: 48, paddingHorizontal: 22, borderRadius: 24, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="plus" size={18} strokeWidth={2.4} />
          <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.fg }}>ルーティンを作成</Text>
        </Tap>
      </EmptyState>
    );
  } else {
    body = (
      <>
        <View style={{ paddingHorizontal: 16 }}>
          <SegmentedControl options={INBOX_FILTERS} value={filter} label="絞り込み" stretch
            onChange={(f) => {
              setFilter(f);
              setNote(null);
            }} />
        </View>

        {waitingCount ? <SectionLabel style={{ marginTop: 4 }}>対応待ち</SectionLabel> : null}
        {visibleQuestions.map(p => {
          const label = `${p.display_name || p.name}からの質問`;
          const question = status[p.name].attentionText || 'チャットで質問を確認してください。';
          return (
            <PressableRow key={p.name} accessibilityLabel={`${label}、${question}`}
              onPress={() => { setRoster(p.name); setRosterSession(status[p.name]?.attentionSessionId); }}
              style={{ minHeight: 68, paddingHorizontal: 16, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <BotAvatar row={p} size={54} box={48} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text numberOfLines={1} style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Icon name="message-circle-question" size={15} strokeWidth={2.2} color={theme.yellow} />
                  <Text numberOfLines={2} style={{ flex: 1, ...fontStyle('600'), fontSize: 15, lineHeight: 22, color: theme.fg }}>{question}</Text>
                </View>
              </View>
            </PressableRow>
          );
        })}
        {view.waiting.map((c) => {
          const bot = botOf(c);
          const what = c.description || c.command;
          return (
            <PressableRow key={c.requestId} accessibilityLabel={`${bot}、承認待ち、${what}`}
              onPress={() => showPrompt(c)}
              style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <BotAvatar row={rowOf(c.bot ?? c.profile)} size={54} box={48} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 0, maxWidth: '70%', fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{bot}</Text>
                  <Text numberOfLines={1} style={[{ flexShrink: 1 }, btag]}>{c.title}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Icon name="shield-alert" size={15} strokeWidth={2.2} color={theme.yellow} />
                  <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle(), fontSize: 14, lineHeight: 20, color: theme.fg }}>
                    <Text style={fontStyle('600')}>承認待ち</Text>
                    <Text style={fg2}>{` · ${what}`}</Text>
                  </Text>
                </View>
              </View>
              <Text style={[{ alignSelf: 'flex-start', paddingTop: 12 }, btime]}>{shortWhen(c.since)}</Text>
            </PressableRow>
          );
        })}

        {view.results.length ? (
          <View style={{ height: 40, marginTop: 4, paddingTop: 4, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text accessibilityRole="header" style={[{ fontSize: 13, ...fontStyle('600') }, fg2]}>ルーティンの結果</Text>
            <Text style={[{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13 }, fg2]}>{unreadText(inbox.items)}</Text>
          </View>
        ) : null}
        {view.results.map((e) => {
          const bot = botOf(e);
          return (
            <PressableRow key={e.session_id} accessibilityLabel={`${e.title}、${bot}${e.unread ? '、未読' : ''}`}
              accessibilityState={{ disabled: e.running }} disabled={e.running} onPress={() => openResult(e)}
              style={{ height: 68, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <BotAvatar row={rowOf(e.bot ?? e.profile)} size={54} box={48} running={e.running} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                  <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 16, ...fontStyle(e.unread ? '700' : '500'), lineHeight: 22, color: theme.fg }}>{e.title}</Text>
                  <Text numberOfLines={1} style={[{ flexShrink: 0, maxWidth: '45%' }, btag]}>{bot}</Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  {e.running ? <Spinner size={13} /> : null}
                  <Text numberOfLines={1} style={[{ flexShrink: 1, ...fontStyle(), fontSize: 14, lineHeight: 20 }, fg2]}>{e.preview}</Text>
                </View>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 2 }}>
                <Text style={btime}>{e.running ? 'いま' : shortWhen(e.delivered_at * 1000)}</Text>
                <View style={{ height: 20, justifyContent: 'center' }}>
                  {e.unread ? <View accessibilityLabel="未読" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.fg }} /> : null}
                </View>
              </View>
            </PressableRow>
          );
        })}

        {view.nothing && !visibleQuestions.length ? (
          <Text style={[{ marginTop: 56, textAlign: 'center', ...fontStyle(), fontSize: 14, lineHeight: 22 }, fg2]}>{view.nothing}</Text>
        ) : null}

        <View style={{ marginTop: 12, paddingHorizontal: 20, flexDirection: 'row', gap: 8 }}>
          <View style={{ height: 20, justifyContent: 'center' }}>
            <Icon name="info" size={15} strokeWidth={2} color={theme.fg2} />
          </View>
          <Text style={[{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20 }, fg2]}>{'既読の状態は、ほかの端末や\nデスクトップとそろいます。'}</Text>
        </View>
      </>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingTop: top, paddingBottom: bottom }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={pull} progressViewOffset={top}
            colors={[theme.fg]} progressBackgroundColor={theme.surface} tintColor={theme.fg2} />
        }
      >
        <View accessibilityLiveRegion="polite">
          {note ? (
            <View style={{ marginTop: 12, marginHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name={note.ok ? 'check' : 'circle-alert'} size={15} strokeWidth={note.ok ? 2.6 : 2.2} color={note.ok ? theme.green : theme.red} />
              <Text style={[{ flexShrink: 1, ...fontStyle(), fontSize: 13, lineHeight: 20 }, fg2]}>{note.text}</Text>
            </View>
          ) : null}
        </View>

        {body}
      </ScrollView>

      <ScreenHeader
        title="受信トレイ"
        left={route.name === 'InboxTab' ? null : route.name === 'HubInbox'
          ? <HeaderBack label="管理に戻る" onPress={() => navigation.dispatch(BACK_TO_HUB)} />
          : <HeaderBack label="Agent の一覧に戻る" onPress={() => navigation.goBack()} />}
        right={
          unreadCount(inbox.items) > 0 ? (
            <Tap accessibilityLabel="すべて既読にする" onPress={() => void readAll()}
              style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.surface, boxShadow: theme.elev, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check-check" size={21} strokeWidth={2} />
            </Tap>
          ) : undefined
        }
      />

      {other ? (
        <BottomSheet visible={open === 'other'} onClose={() => setOpen(null)} title="この端末では回答できません">
          <Text style={[{ ...fontStyle(), fontSize: 15, lineHeight: 24 }, fg2]}>
            {`${botOf({ bot: null, profile: other.profile })}は、パスワードや秘密の値の入力、またはまとめての回答を待っています。デスクトップなど、この依頼に回答できる端末で対応してください。チャット欄には入力しないでください。`}
          </Text>
          <SecondaryButton label="閉じる" onPress={() => setOpen(null)} style={{ flex: 0, marginTop: 16, height: 52, borderRadius: 26 }} />
        </BottomSheet>
      ) : null}

      {card?.kind === 'clarify' ? (
        <BottomSheet visible={open === 'ask'} onClose={() => setOpen(null)} title={`${botOf(card)}からの質問`}>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: height * 0.6 }}>
            <ClarifyCard key={`${card.sessionId}:${card.requestId}:${card.generation}`} disabled={!connected || !!answering}
              prompt={{ ...card, kind: 'clarify', prompt_id: card.requestId, execution_generation: card.generation!,
                question: card.question ?? '', multiSelect: !!card.multiSelect }}
              onAnswer={(_, answer) => respond('clarify', answer)} />
          </ScrollView>
        </BottomSheet>
      ) : card ? (
        <BottomSheet visible={open === 'ask'} onClose={() => setOpen(null)} title={`${botOf(card)}が承認を待っています`}>
          <View style={{ marginTop: 8, borderRadius: 18, backgroundColor: theme.fill2, paddingVertical: 12, paddingHorizontal: 14, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Icon name="terminal" size={19} strokeWidth={2} />
              <Text style={{ flex: 1, fontSize: 15, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>{card.description || '操作の確認'}</Text>
            </View>
            {card.command ? (
              <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 160 }} nestedScrollEnabled>
                <Text selectable style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg }}>{card.command}</Text>
              </ScrollView>
            ) : null}
          </View>
          <View style={{ marginTop: 10, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
            <View style={{ height: 20, justifyContent: 'center' }}>
              <Icon name="clock" size={14} strokeWidth={2.2} color={theme.fg2} />
            </View>
            <Text style={[{ flex: 1, ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20 }, fg2]}>
              {`${approvalWhere(card, botOf(card))} · ${dayDiff(card.since, new Date()) === 0 ? clock(card.since) : runWhen(card.since)} から`}
            </Text>
          </View>
          <View style={{ marginTop: 14, flexDirection: 'row', gap: 8 }}>
            <SecondaryButton label="拒否" disabled={!!answering} onPress={() => void respond('deny')} style={{ height: 52, borderRadius: 26 }} />
            {card.choices.includes('once') ? (
              <PrimaryButton label="今回のみ許可" busy={answering === 'once'} disabled={!!answering}
                onPress={() => void respond('once')} style={{ flex: 1.4 }} />
            ) : null}
          </View>
          {card.choices.includes('always') ? (
            <SecondaryButton label="常に許可" disabled={!!answering}
              onPress={() => void respond('always')} style={{ flex: 0, marginTop: 8 }} />
          ) : null}
        </BottomSheet>
      ) : null}

      {entry ? (
        <BottomSheet visible={open === 'result'} onClose={() => setOpen(null)} title={entry.title}>
          <View style={{ marginTop: 2, paddingHorizontal: 4, height: 28, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 24, height: 24, marginLeft: -2, alignItems: 'center', justifyContent: 'center' }}>
              <BotAvatar row={rowOf(entry.bot ?? entry.profile)} size={30} box={24} />
            </View>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg }}>{botOf(entry)}</Text>
            <Text style={[{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 12, lineHeight: 20 }, fg2]}>{runWhen(entry.delivered_at * 1000)}</Text>
          </View>
          {output?.id === entry.session_id ? (
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 4 }} style={{ marginTop: 6, maxHeight: height * 0.5 }}>
              <Markdown text={output.text} base={{ fontSize: 15, lineHeight: 24 }} onSurface />
            </ScrollView>
          ) : (
            <View accessible accessibilityLabel="読み込んでいます" style={{ height: 72, alignItems: 'center', justifyContent: 'center' }}>
              <Spinner size={20} />
            </View>
          )}
          <PrimaryButton label="チャットで続ける" icon="message-circle" style={{ marginTop: 16 }}
            onPress={() => {
              setOpen(null);
              const profile = entry.bot ?? entry.profile;
              // entry.bot is a job-name tag; a foreign tagged profile must not receive this profile's session id.
              const sessionId = profile === entry.profile ? entry.session_id : undefined;
              rootNav.navigate('Main', featureLink(getPrefs().pinnedTabs, 'home', { screen: 'BotChat', params: botChatParams(profile, sessionId) }), { pop: true });
            }} />
        </BottomSheet>
      ) : null}
    </View>
  );
}
