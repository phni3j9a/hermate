// D-BotChat message parts (turn / who / toolrow / mine with its D-ChatRich attachments / daymark / sysline) and the prompt cards of D-Chat
// (承認の依頼) and D-Group (qcard + choice). Plain text only: Markdown is not rendered (shortcut: add a renderer
// when Phase 2 brings rich replies).
import React, { memo, useEffect, useRef, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Terminal from 'lucide-react-native/icons/terminal';
import { SecondaryButton, Spinner, Tap } from '../../components';
import type { Attachment } from '../chat/logic/attachments';
import { MessageAttachments } from '../chat/thread/Attachments';
import type { BotMeta } from '../../hermes/bots/bot-meta';
import type { ChatItem, ToolItem } from '../../hermes/bots/canonical-chat';
import { timeLabel } from '../../hermes/bots/roster';
import type { ProfileRow } from '../../hermes/transport/client';
import type { CanonicalPendingPrompt } from '../../hermes/vendor/gateway-contract.generated';
import { useTheme } from '../../theme';
import { BotAvatar } from './BotAvatar';
import { BotIcon } from './bot-icons';

export type BotItem = Extract<ChatItem, { kind: 'bot' }>;
export type Prompt = CanonicalPendingPrompt;
export interface Who { row?: ProfileRow; meta: BotMeta; name: string }

export function DayMark({ label }: { label: string }) {
  const { theme } = useTheme();
  return <Text style={{ alignSelf: 'center', fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{label}</Text>;
}

export const UserBubble = memo(function UserBubble({ text, attachments }: { text: string; attachments?: Attachment[] }) {
  const { theme } = useTheme();
  const bubble = text.trim() ? (
    <View style={{ alignSelf: 'flex-end', maxWidth: 308, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.fill }}>
      <Text selectable style={{ fontSize: 16, lineHeight: 26, color: theme.fg }}>{text}</Text>
    </View>
  ) : null;
  if (!attachments?.length) return bubble;
  return (
    <View style={{ alignSelf: 'flex-end', maxWidth: 308, alignItems: 'flex-end', gap: 6 }}>
      <MessageAttachments items={attachments} />
      {bubble}
    </View>
  );
});

/** An internal notification (a background process finished…): a quiet line, never a bubble. */
export function Notice({ text }: { text: string }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <BotIcon name="info" size={14} strokeWidth={2.2} color={theme.fg2} />
      <Text numberOfLines={3} style={{ flexShrink: 1, fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{text}</Text>
    </View>
  );
}

function ToolRow({ tool }: { tool: ToolItem }) {
  const { theme } = useTheme();
  // No tool detail screen in 1C, so the row is a plain line (the mock's chevron is dropped).
  return (
    <View accessible accessibilityLabel={tool.done ? tool.label : `${tool.label}、実行中`}
      style={{ alignSelf: 'flex-start', maxWidth: '100%', height: 44, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {!tool.done ? <Spinner size={16} />
        : tool.failed ? <BotIcon name="x" size={16} strokeWidth={2.6} color={theme.red} />
        : <BotIcon name="check" size={16} strokeWidth={2.6} color={theme.green} />}
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{tool.label}</Text>
    </View>
  );
}

/** [[copybtn]]: copy 18 → a green tick for 1.5 s. */
function CopyButton({ text }: { text: string }) {
  const { theme } = useTheme();
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    void Clipboard.setStringAsync(text).then(() => {
      clearTimeout(timer.current); setDone(true);
      timer.current = setTimeout(() => setDone(false), 1500);
    }).catch(() => {});
  };
  return (
    <Tap accessibilityLabel={done ? 'コピーしました' : 'コピー'} onPress={copy} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      {done ? <BotIcon name="check" size={18} strokeWidth={2.6} color={theme.green} /> : <BotIcon name="copy" size={18} color={theme.fg2} />}
    </Tap>
  );
}

export const BotTurn = memo(function BotTurn({ item, who, actions, onRegen, onRoutine }: {
  item: BotItem; who: Who; actions: boolean; onRegen?: () => void; onRoutine: () => void;
}) {
  const { theme } = useTheme();
  const paragraphs = item.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const title = item.routine?.title;
  return (
    <View style={{ gap: 6 }}>
      <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ marginLeft: -2 }}><BotAvatar row={who.row} meta={who.meta} size={32} box={24} running={item.live} /></View>
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, fontWeight: '600', lineHeight: 20, color: theme.fg }}>{who.name}</Text>
        {item.ts ? <Text style={{ fontSize: 12, lineHeight: 20, color: theme.fg2 }}>{timeLabel(item.ts, new Date(item.ts * 1000))}</Text> : null}
      </View>
      {title ? (
        <Tap accessibilityRole="link" accessibilityLabel={`ルーティン「${title}」の結果。ルーティンを開く`} onPress={onRoutine}
          style={{ alignSelf: 'flex-start', maxWidth: '100%', height: 44, marginVertical: -6, justifyContent: 'center' }}>
          <View style={{ height: 30, paddingLeft: 10, paddingRight: 8, borderRadius: 15, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <BotIcon name="calendar-clock" size={14} strokeWidth={2.2} color={theme.fg2} />
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, fontWeight: '500', lineHeight: 20, color: theme.fg }}>{title}</Text>
            <BotIcon name="chevron-right" size={13} strokeWidth={2.4} color={theme.fg2} />
          </View>
        </Tap>
      ) : null}
      {item.tools.map((t) => <ToolRow key={t.key} tool={t} />)}
      {paragraphs.map((p, i) => <Text key={i} selectable style={{ fontSize: 16, lineHeight: 26, color: theme.fg }}>{p}</Text>)}
      {item.live && !paragraphs.length ? (
        <View accessible accessibilityRole="progressbar" accessibilityLabel="応答を生成しています" style={{ height: 26, justifyContent: 'center' }}>
          <Spinner size={16} />
        </View>
      ) : null}
      {actions && (paragraphs.length || onRegen) ? (
        <View style={{ flexDirection: 'row', marginTop: -4, marginBottom: -8, marginLeft: -13 }}>
          {paragraphs.length ? <CopyButton text={paragraphs.join('\n\n')} /> : null}
          {onRegen ? (
            <Tap accessibilityLabel="もう一度生成" onPress={onRegen} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <BotIcon name="rotate-cw" size={18} color={theme.fg2} />
            </Tap>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

/** Runs `answer` once at a time; the card goes away when the screen drops it from its list. */
function useAnswer(answer: (value: string) => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const run = (value: string) => {
    if (busy) return;
    setBusy(true);
    void answer(value).finally(() => setBusy(false));
  };
  return [busy, run] as const;
}

const CARD = { borderRadius: 24, padding: 16, gap: 12 } as const;
const APPROVAL: Record<string, string> = { once: '今回だけ許可', deny: '拒否', session: 'このセッション中は許可', always: '常に許可' };

/** D-Chat 承認の依頼: 拒否 / 今回だけ許可, then このセッション中は許可 · 常に許可 — only the choices the prompt offers. */
export function ApprovalCard({ card, onAnswer }: { card: Prompt; onAnswer: (choice: string) => Promise<void> }) {
  const { theme } = useTheme();
  const [busy, run] = useAnswer(onAnswer);
  const offered = card.choices?.length ? card.choices.filter((c) => c in APPROVAL) : Object.keys(APPROVAL);
  const has = (c: string) => offered.includes(c);
  const quiet = ['session', 'always'].filter(has);
  return (
    <View accessibilityLabel="承認の依頼" style={{ ...CARD, paddingBottom: 2, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.warnbg, alignItems: 'center', justifyContent: 'center' }}>
          <Terminal size={18} strokeWidth={2.3} color={theme.warnfg} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '600', lineHeight: 22, color: theme.fg }}>コマンドの実行を許可しますか？</Text>
          {card.description ? <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{card.description}</Text> : null}
        </View>
      </View>
      {card.command ? (
        // Up to 4 lines rather than the mock's single ellipsised line: what is approved must be readable.
        <Text numberOfLines={4} selectable style={{ fontSize: 13.5, lineHeight: 22, fontFamily: 'monospace', color: theme.fg, backgroundColor: theme.codebg,
          paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, overflow: 'hidden' }}>
          <Text style={{ color: theme.fg2 }}>$ </Text>{card.command}
        </Text>
      ) : null}
      {has('deny') || has('once') ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {has('deny') ? <SecondaryButton label="拒否" disabled={busy} onPress={() => run('deny')} /> : null}
          {has('once') ? (
            <Tap accessibilityLabel="今回だけ許可" accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => run('once')}
              style={{ flex: 1.6, height: 48, borderRadius: 24, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: theme.invfg }}>今回だけ許可</Text>
            </Tap>
          ) : null}
        </View>
      ) : null}
      <View style={{ marginTop: -12, minHeight: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
        {quiet.map((c, i) => (
          <React.Fragment key={c}>
            {i ? <View style={{ width: 3, height: 3, borderRadius: 2, backgroundColor: theme.fg2, opacity: 0.6 }} /> : null}
            <Tap accessibilityLabel={APPROVAL[c]} accessibilityState={{ disabled: busy }} disabled={busy} onPress={() => run(c)}
              style={{ height: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, fontWeight: '600', color: theme.fg }}>{APPROVAL[c]}</Text>
            </Tap>
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

const RECOMMENDED = /\s*\(Recommended\)$/;

/** D-Group qcard: the Bot's question, 48 dp choices, その他, then スキップ (an empty answer) / 回答する. */
export function ClarifyCard({ card, who, onAnswer }: { card: Prompt; who: Who; onAnswer: (answer: string) => Promise<void> }) {
  const { theme } = useTheme();
  const [busy, run] = useAnswer(onAnswer);
  const [picked, setPicked] = useState<string[]>([]);
  const [other, setOther] = useState('');
  const multi = !!card.multi_select;
  const choices = card.choices ?? [];
  const typed = other.trim();
  // Desktop's wire format: a bare choice (no "(Recommended)"), the typed words, or a JSON list when multi-select.
  const parts = [...picked.map((c) => c.replace(RECOMMENDED, '')), ...(typed ? [typed] : [])];
  const answer = !parts.length ? null : multi ? JSON.stringify(parts) : parts[parts.length - 1];
  const pick = (c: string) => {
    if (multi) setPicked((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));
    else { setPicked([c]); setOther(''); }
  };
  return (
    <View accessibilityLabel={`${who.name}からの質問`} style={{ ...CARD, backgroundColor: theme.surface, boxShadow: theme.elev }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <BotAvatar row={who.row} meta={who.meta} size={46} box={36} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{`${who.name}からの質問`}</Text>
          {card.question ? <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '600', lineHeight: 22, color: theme.fg }}>{card.question}</Text> : null}
          {choices.length ? <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{multi ? '当てはまるものをすべて選べます' : '1 つ選んでください'}</Text> : null}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        {choices.map((c) => {
          const on = picked.includes(c), rec = RECOMMENDED.test(c);
          const fg = on ? theme.invfg : theme.fg, sub = on ? theme.invfg2 : theme.fg2;
          return (
            <Tap key={c} accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={{ checked: on, disabled: busy }} disabled={busy} onPress={() => pick(c)}
              style={{ minHeight: 48, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: on ? theme.inv : theme.fill2,
                flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              {multi ? (
                <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: sub, alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <BotIcon name="check" size={13} strokeWidth={3.4} color={fg} /> : null}
                </View>
              ) : null}
              <Text style={{ flex: 1, fontSize: 15, fontWeight: '500', lineHeight: 22, color: fg }}>{c.replace(RECOMMENDED, '')}</Text>
              {rec ? <Text style={{ fontSize: 12, fontWeight: '600', color: sub }}>おすすめ</Text> : null}
            </Tap>
          );
        })}
        <TextInput value={other} editable={!busy} placeholder="その他（回答を入力）" accessibilityLabel="その他の回答" placeholderTextColor={theme.fg2}
          onChangeText={(v) => { setOther(v); if (!multi && v.trim()) setPicked([]); }}
          cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ height: 48, paddingHorizontal: 14, paddingVertical: 0, borderRadius: 16, backgroundColor: theme.fill2, fontSize: 15, color: theme.fg }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <SecondaryButton label="スキップ" disabled={busy} onPress={() => run('')} />
        <Tap accessibilityLabel="回答する" accessibilityState={{ disabled: !answer || busy }} disabled={!answer || busy} onPress={() => answer && run(answer)}
          style={{ flex: 1.6, height: 48, borderRadius: 24, backgroundColor: answer ? theme.inv : theme.fill2, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.6 : 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: answer ? theme.invfg : theme.fg2 }}>回答する</Text>
        </Tap>
      </View>
    </View>
  );
}
