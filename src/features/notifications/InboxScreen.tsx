// D-Inbox / D-InboxEmpty: routine results with the shared read state, approvals and Bot questions.
import { useIsFocused } from '@react-navigation/native';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AppIcon, BottomSheet, EmptyState, HeaderBack, HeaderCircleButton, PressableRow, PrimaryButton, ScreenHeader,
  SecondaryButton, Spinner, Tap, useDockPad, useHeaderPad,
} from '../../components';
import { useAuthState, useHermesClient } from '../../hermes/client-context';
import { displayName } from '../../hermes/bots/bot-meta';
import { isCanonical } from '../bots/conversation';
import { runWhen, shortWhen } from '../../hermes/routines/routine-format';
import { fetchRunOutput } from '../../hermes/routines/routines-api';
import { TEST_PROFILE_ONLY } from '../../hermes/transport/client';
import { getPrefs } from '../../storage/prefs-store';
import { featureLink } from '../../navigation/hub-layout';
import { BACK_TO_HUB } from '../../navigation/hub-mode';
import type { HubStackScreenProps, MainTabScreenProps, RootScreenProps } from '../../navigation/types';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
import { BotAvatar } from '../bots/BotAvatar';
import { useRosterStatus } from '../bots/bots-store';
import { Markdown } from '../chat/thread/Markdown';
import { useStepUp } from '../lock/use-step-up';
import { inboxProfiles, locatePrompt, resolvedElsewhere } from './inbox-api';
import {
  approvalKey, approvalWhere, findApproval, inboxAnswerBlocked, inboxFilterOptions, inboxView, otherWaitingSessions, unreadCount,
  type ApprovalCard, type InboxEntry, type InboxFilter,
} from './inbox-model';
import { heldByBotChat, useInbox } from './use-inbox';

type Note = { text: string; ok: boolean };
type AnswerChoice = 'once' | 'deny';

function CardAction({ label, onPress, disabled, busy, primary, grow }: {
  label: string; onPress: () => void; disabled?: boolean; busy?: boolean; primary?: boolean; grow?: boolean;
}) {
  const { theme } = useTheme();
  const fg = primary ? theme.invfg : theme.fg;
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      disabled={disabled || busy} onPress={onPress}
      style={[
        {
          height: 48, paddingHorizontal: 15, borderRadius: 24, flexDirection: 'row', alignItems: 'center',
          justifyContent: 'center', gap: 6, opacity: disabled || busy ? 0.55 : 1,
          backgroundColor: primary ? theme.inv : (theme.dark ? theme.fill2 : theme.surface),
        },
        grow ? { flex: 1 } : null,
      ]}>
      {busy ? <Spinner size={14} color={fg} /> : null}
      <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 15, lineHeight: 20, color: fg }}>{label}</Text>
    </Tap>
  );
}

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
  const [open, setOpen] = useState<'result' | 'other' | null>(null);
  const [other, setOther] = useState<{ profile: string; sessionId: string } | null>(null);
  const [entry, setEntry] = useState<InboxEntry | null>(null);
  const [answering, setAnswering] = useState<{ key: string; choice: AnswerChoice } | null>(null);
  const [output, setOutput] = useState<{ id: string; text: string } | null>(null);
  const activeAnswer = useRef<string | null>(null);
  const inboxRef = useRef(inbox);
  inboxRef.current = inbox;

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
    return displayName(rowOf(id));
  };
  const botChatParams = (profile: string, sessionId?: string) =>
    sessionId && !isCanonical(profiles.find(p => p.name === profile), sessionId)
      ? { profile, sessionId }
      : { profile };
  const openChatFor = (profile: string, sessionId?: string) => {
    rootNav.navigate('Main', featureLink(getPrefs().pinnedTabs, 'home', {
      screen: 'BotChat', params: botChatParams(profile, sessionId),
    }), { pop: true });
  };
  const say = (text: string, ok = true) => setNote({ text, ok });

  useEffect(() => {
    // Tabs stay mounted on blur. A pending notification lookup must not redirect a later visit.
    if (!focused) {
      setOpen(null);
      return;
    }
    if (!tap || !connected || answering) return;
    let live = true;
    setOpen(null);
    setNote(null);
    const rows = client.getSnapshot().profiles;
    const lookup = locatePrompt(client, { ...tap, profile: scope }, rows.map(p => p.name), heldByBotChat);
    void lookup.then(result => {
      if (!live || !navigation.isFocused()) return;
      rootNav.setParams({ open: undefined });
      if (result.status === 'found') {
        const c = result.card;
        // openChatFor uses stored chat ids for conversation identity; the notification carries one when known.
        openChatFor(c.profile, tap.session_id ?? c.sessionId);
      } else if (result.status === 'other') {
        setOther(result);
        setOpen('other');
      } else if (result.status === 'gone') {
        say('この依頼は、すでに対応済みでした');
      }
    });
    return () => { live = false; };
  }, [client, connected, focused, tap, scope, navigation, answering]);

  const pull = () => {
    setRefreshing(true);
    void inbox.refresh().finally(() => setRefreshing(false));
  };

  const readAll = async () => {
    const n = await inbox.markAllRead().catch(() => 0);
    say(n ? `${n}件を既読にしました` : '既読にできませんでした。接続を確かめてください。', n > 0);
  };

  const openResult = (e: InboxEntry) => {
    setEntry(e);
    setOpen('result');
    if (!TEST_PROFILE_ONLY) inbox.markRead(e).catch(() => say('既読にできませんでした', false));
  };

  const authorize = useStepUp(scope, tap, connected, client);
  const answerCard = async (target: ApprovalCard, choice: AnswerChoice) => {
    if (activeAnswer.current) return;
    const blocked = inboxAnswerBlocked(TEST_PROFILE_ONLY, connected);
    if (blocked) {
      say(blocked, false);
      return;
    }
    if (!target.choices.includes(choice)) return;
    const key = approvalKey(target);
    const clickedAt = Date.now();
    const currentCard = () => {
      const live = inboxRef.current;
      return findApproval(live.approvals, target);
    };
    if (!currentCard()) {
      say('この依頼は、すでに対応済みでした');
      return;
    }
    activeAnswer.current = key;
    setAnswering({ key, choice });
    try {
      if (choice === 'once') {
        const ok = await authorize('ツールの実行を今回だけ許可する', () =>
          activeAnswer.current === key && connected && !TEST_PROFILE_ONLY && !!currentCard()
          && !resolvedElsewhere(target, clickedAt, inboxRef.current));
        if (!ok) return;
      }
      const latest = currentCard();
      if (!latest || resolvedElsewhere(target, clickedAt, inboxRef.current)) {
        say('この依頼は、すでに対応済みでした');
        return;
      }
      if (!latest.choices.includes(choice)) {
        say('この依頼は、すでに対応済みでした');
        return;
      }
      const result = await inboxRef.current.answer(latest, choice);
      say(result === 'already_resolved' ? 'この依頼は、すでに対応済みでした' : `${botOf(latest)}の依頼を${choice === 'deny' ? '拒否' : '許可'}しました`);
    } catch {
      say('回答できませんでした。接続を確かめてください。', false);
    } finally {
      if (activeAnswer.current === key) activeAnswer.current = null;
      setAnswering((cur) => (cur?.key === key ? null : cur));
    }
  };

  const fg2 = { color: theme.fg2 };
  const btime = { ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const eyebrow = { ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const cardTitle = { ...fontStyle('700'), fontSize: 17, lineHeight: 25, color: theme.fg };
  const metaText = { ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 };
  const serverRequests = otherWaitingSessions(inbox.waiting, inbox.failed, inbox.approvals, ({ profile, id }) => {
    const st = status[profile];
    return !!st?.question && (st.attentionSessionId ? st.attentionSessionId === id : isCanonical(rowOf(profile), id));
  });
  const pendingInputs = questions.length + serverRequests.length;
  const nothingYet = !inbox.items.length && !inbox.approvals.length && !pendingInputs;
  const view = inboxView(filter, inbox.items, inbox.approvals, pendingInputs);
  const filterOptions = inboxFilterOptions(inbox.items, inbox.approvals, pendingInputs);
  const visibleQuestions = filter === 'unread' ? [] : questions;
  const busy = !!answering;
  let body: React.ReactNode;
  if (!inbox.loaded || (tap && connected)) {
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
            <AppIcon name="inbox" size={32} strokeWidth={1.8} color={theme.fg2} />
          </View>
        }
        title="受信はまだありません"
        body="エージェントからの質問、承認の依頼、ルーティンの結果がここに届きます。"
      >
        <PrimaryButton label="ルーティンを作成" icon="plus" onPress={() => rootNav.navigate('RoutineNew', { profile: route.params?.profile })}
          style={{ marginTop: 16, paddingLeft: 22, paddingRight: 28 }} />
      </EmptyState>
    );
  } else {
    body = (
      <>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginTop: 4 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 4, gap: 6 }}>
          {filterOptions.map((o) => {
            const on = o.value === filter;
            return (
              <Tap key={o.value} accessibilityRole="radio" accessibilityState={{ checked: on }}
                accessibilityLabel={o.count === undefined ? o.label : `${o.label} ${o.count}件`}
                onPress={() => {
                  setFilter(o.value);
                  setNote(null);
                }}
                style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, flexDirection: 'row', alignItems: 'center',
                  backgroundColor: on ? theme.inv : theme.fill }}>
                <Text numberOfLines={1} style={{ ...fontStyle('600'), fontSize: 14, lineHeight: 20, color: on ? theme.invfg : theme.fg }}>{o.label}</Text>
                {o.count !== undefined ? (
                  <Text style={{ marginLeft: 5, ...fontStyle('600'), ...TABULAR_NUMS, fontSize: 12, lineHeight: 20, color: on ? theme.invfg : theme.fg, opacity: 0.8 }}>
                    {o.count}
                  </Text>
                ) : null}
              </Tap>
            );
          })}
        </ScrollView>

        <View style={{ paddingHorizontal: 16 }}>
          {TEST_PROFILE_ONLY && view.waiting.length > 0 ? <Text style={metaText}>テストモードでは回答できません。</Text> : null}
          {visibleQuestions.map((p) => {
            const st = status[p.name] ?? {};
            const bot = displayName(p);
            const question = st.attentionText || 'チャットで質問を確認してください。';
            const where = st.attentionSessionId ? 'サイドチャットで止まっています' : 'メインチャットで止まっています';
            const openChat = () => openChatFor(p.name, st.attentionSessionId);
            return (
              <View key={`q:${p.name}`} style={{ marginTop: 10, borderRadius: 26, backgroundColor: theme.fill }}>
                <Tap accessibilityLabel={`${bot}からの質問、${question}、${where}`} onPress={openChat}
                  style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 14, paddingHorizontal: 16 }}>
                  <BotAvatar row={p} size={52} box={52} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={1} style={eyebrow}>{`${bot}からの質問`}</Text>
                    <Text style={cardTitle}>{question}</Text>
                    <Text style={metaText}>{where}</Text>
                  </View>
                </Tap>
                <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14, flexDirection: 'row', gap: 8 }}>
                  <CardAction label="チャットで回答" primary grow onPress={openChat} />
                </View>
              </View>
            );
          })}

          {filter !== 'unread' && serverRequests.map(({ profile, id }) => (
            <View key={`input:${profile}:${id}`} style={{ marginTop: 10, padding: 16, borderRadius: 26, backgroundColor: theme.fill, flexDirection: 'row', gap: 12 }}>
              <BotAvatar row={rowOf(profile)} size={52} box={52} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={eyebrow}>{displayName(rowOf(profile))}・入力を待っています</Text>
                <Text style={metaText}>サーバーのターミナルで確認してください。パスワードや秘密の値はチャット欄に入力しないでください。</Text>
              </View>
            </View>
          ))}

          {view.waiting.map((c) => {
            const bot = botOf(c);
            const what = c.description || c.command || '操作の確認';
            const meta = `${approvalWhere(c, bot)}・${shortWhen(c.since)}`;
            const key = approvalKey(c);
            const thisBusy = answering?.key === key;
            const readOnly = busy || TEST_PROFILE_ONLY || !connected;
            const openChat = () => {
              if (!busy) openChatFor(c.profile, c.sessionId);
            };
            return (
              <View key={key} style={{ marginTop: 10, borderRadius: 26, backgroundColor: theme.fill }}>
                <Tap accessibilityLabel={`${bot}、許可を待っています、${what}、${meta}`} onPress={openChat} disabled={busy}
                  style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingTop: 14, paddingHorizontal: 16 }}>
                  <BotAvatar row={rowOf(c.bot ?? c.profile)} size={52} box={52} />
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={1} style={eyebrow}>{`${bot}・許可を待っています`}</Text>
                    <Text style={cardTitle}>{what}</Text>
                    {c.command && c.command !== what ? (
                      <Text selectable style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 20, color: theme.fg }}>{c.command}</Text>
                    ) : null}
                    <Text style={metaText}>{meta}</Text>
                  </View>
                </Tap>
                <View style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: 14, flexDirection: 'row', gap: 8 }}>
                  <CardAction label="拒否" disabled={readOnly || !c.choices.includes('deny')} busy={thisBusy && answering?.choice === 'deny'}
                    onPress={() => void answerCard(c, 'deny')} />
                  <CardAction label="今回だけ許可" grow disabled={readOnly || !c.choices.includes('once')} busy={thisBusy && answering?.choice === 'once'}
                    onPress={() => void answerCard(c, 'once')} />
                  <CardAction label="開く" primary disabled={busy} onPress={openChat} />
                </View>
              </View>
            );
          })}

          {view.results.length ? (
            <>
              <View style={{ marginTop: 20, minHeight: 44, flexDirection: 'row', alignItems: 'center' }}>
                <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 24, color: theme.fg }}>ルーティンの結果</Text>
              </View>
              {view.results.map((e, i) => {
                const bot = botOf(e);
                return (
                  <PressableRow key={e.session_id} accessibilityLabel={`${e.title}、${bot}${e.running ? '、実行中' : e.unread ? '、未読' : ''}`}
                    accessibilityState={{ disabled: e.running }} disabled={e.running} onPress={() => openResult(e)}
                    style={{ minHeight: 64, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 12,
                      borderTopWidth: i ? 1 : 0, borderTopColor: theme.line, opacity: e.running ? 0.55 : 1 }}>
                    <BotAvatar row={rowOf(e.bot ?? e.profile)} size={40} box={40} running={e.running} />
                    <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                      <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 24, color: theme.fg }}>{e.title}</Text>
                      <Text numberOfLines={2} style={{ ...fontStyle(), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{`${bot}　${e.preview}`}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', justifyContent: 'center' }}>
                      {e.running ? <Spinner size={20} /> : e.unread ? (
                        <View accessibilityLabel="未読" style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.fg }} />
                      ) : (
                        <Text style={btime}>{shortWhen(e.delivered_at * 1000)}</Text>
                      )}
                    </View>
                  </PressableRow>
                );
              })}
            </>
          ) : null}

          {view.nothing ? (
            <View style={{ paddingTop: 34, paddingHorizontal: 6, paddingBottom: 26 }}>
              <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 22, lineHeight: 31, color: theme.fg }}>{view.nothing}</Text>
              {filter === 'waiting' ? (
                <Text style={{ marginTop: 8, ...fontStyle(), fontSize: 15, lineHeight: 26, color: theme.fg2 }}>すべて順調に進んでいます。</Text>
              ) : null}
            </View>
          ) : null}

          <View style={{ marginTop: 12, paddingHorizontal: 4, flexDirection: 'row', gap: 8 }}>
            <View style={{ height: 20, justifyContent: 'center' }}>
              <AppIcon name="info" size={15} strokeWidth={2} color={theme.fg2} />
            </View>
            <Text style={[{ flex: 1, ...fontStyle(), fontSize: 13, lineHeight: 20 }, fg2]}>既読の状態は、他の端末やデスクトップと同期されます。</Text>
          </View>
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
              <AppIcon name={note.ok ? 'check' : 'circle-alert'} size={15} strokeWidth={note.ok ? 2.6 : 2.2} color={note.ok ? theme.green : theme.red} />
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
          !TEST_PROFILE_ONLY && unreadCount(inbox.items) > 0 ? (
            <HeaderCircleButton icon="check-check" iconSize={22} label="すべて既読にする" onPress={() => void readAll()} />
          ) : undefined
        }
      />

      {other ? (
        <BottomSheet visible={open === 'other'} onClose={() => setOpen(null)} title="この端末では回答できません">
          <Text style={[{ ...fontStyle(), fontSize: 15, lineHeight: 24 }, fg2]}>
            {`${botOf({ bot: null, profile: other.profile })}は、パスワードや秘密の値の入力、またはまとめての回答を待っています。サーバーのターミナルで入力すると続きます。チャット欄には入力しないでください。`}
          </Text>
          <SecondaryButton label="閉じる" onPress={() => setOpen(null)} style={{ flex: 0, marginTop: 16, height: 52, borderRadius: 26, paddingHorizontal: 22 }} />
        </BottomSheet>
      ) : null}

      {entry ? (
        <BottomSheet visible={open === 'result'} onClose={() => setOpen(null)} title={entry.title}>
          <View style={{ marginTop: 2, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <BotAvatar row={rowOf(entry.bot ?? entry.profile)} size={54} box={48} />
            <Text numberOfLines={1} style={{ flex: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>
              {`${botOf(entry)}・${runWhen(entry.delivered_at * 1000)}`}
            </Text>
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
          <View style={{ marginTop: 16, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <SecondaryButton label="実行の詳細" disabled={!entry.job_id}
              onPress={() => {
                setOpen(null);
                if (entry.job_id) rootNav.navigate('RoutineRuns', { jobId: entry.job_id, profile: entry.profile });
              }}
              style={{ flex: 0, height: 52, borderRadius: 26, paddingHorizontal: 18 }} />
            <PrimaryButton label="チャットで続ける" style={{ flex: 1 }}
              onPress={() => {
                setOpen(null);
                const profile = entry.bot ?? entry.profile;
                // entry.bot is a job-name tag; a foreign tagged profile must not receive this profile's session id.
                const sessionId = profile === entry.profile ? entry.session_id : undefined;
                openChatFor(profile, sessionId);
              }} />
          </View>
        </BottomSheet>
      ) : null}
    </View>
  );
}
