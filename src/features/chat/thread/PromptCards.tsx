// The waiting question card at the foot of an Agent conversation.
import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Spinner, Tap } from '../../../components';
import { TABULAR_NUMS, fontStyle, useTheme } from '../../../theme';
import type { PendingPrompt } from '../logic/thread';
import { Fill } from './Fill';
import { choiceLabel, clarifyAnswer } from './format';
import { Icon } from './Icon';


function Card({ label, children, padBottom = 16 }: { label: string; children: React.ReactNode; padBottom?: number }) {
  const { theme } = useTheme();
  return (
    <View accessibilityLabel={label}
      style={{ borderRadius: 24, backgroundColor: theme.surface, boxShadow: theme.elev, paddingTop: 16, paddingHorizontal: 16, paddingBottom: padBottom, gap: 12 }}>
      {children}
    </View>
  );
}

/** The 48 dp pills of a card: `primary` is the inv action, the other the fill2 one. */
function CardButton({ label, onPress, primary, flex, disabled, busy }: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  flex: number;
  disabled?: boolean;
  busy?: boolean;
}) {
  const { theme } = useTheme();
  const on = primary && !disabled;
  return (
    <Tap
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={{ flex, height: 48, borderRadius: 24, backgroundColor: theme.fill2,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
    >
      {on ? <Fill radius={24} color={theme.inv} /> : null}
      {busy ? <Spinner size={14} /> : null}
      <Text style={{ fontSize: 15, lineHeight: 20, ...fontStyle('600'), textAlign: 'center', color: on ? theme.invfg : disabled && primary ? theme.fg2 : theme.fg }}>{label}</Text>
    </Tap>
  );
}

function Choice({ label: raw, on, box, onPress, disabled }: { label: string; on: boolean; box: boolean; onPress: () => void; disabled: boolean }) {
  const { theme } = useTheme();
  const { label, recommended } = choiceLabel(raw);
  return (
    <Tap
      accessibilityRole={box ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={recommended ? `${label}、おすすめ` : label}
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: 48, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 16, backgroundColor: theme.fill2,
        flexDirection: 'row', alignItems: 'center', gap: 10 }}
    >
      {on ? <Fill radius={16} color={theme.inv} /> : null}
      {box ? (
        <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 2, borderColor: on ? theme.invfg2 : theme.fg2, alignItems: 'center', justifyContent: 'center' }}>
          {on ? <Icon name="check" size={13} strokeWidth={3.4} color={theme.invfg} /> : null}
        </View>
      ) : null}
      <Text style={{ flex: 1, minWidth: 0, fontSize: 15, ...fontStyle('500'), lineHeight: 22, color: on ? theme.invfg : theme.fg }}>{label}</Text>
      {recommended ? <Text style={{ fontSize: 12, ...fontStyle('600'), lineHeight: 18, color: on ? theme.invfg2 : theme.fg2 }}>おすすめ</Text> : null}
    </Tap>
  );
}

type Draft = { picks: number[]; other: string };
const EMPTY: Draft = { picks: [], other: '' };
export function ClarifyCard({ prompts, prompt: single, disabled, onAnswer }: {
  prompts?: PendingPrompt[];
  prompt?: PendingPrompt;
  disabled: boolean;
  /** false = that answer did not go through: the card stops there and keeps the rest. */
  onAnswer: (p: PendingPrompt, answer: string) => Promise<boolean | void>;
}) {
  const { theme } = useTheme();
  const questions = prompts ?? (single ? [single] : []);
  const [current, setCurrent] = useState('');
  const [drafts, setDrafts] = useState(() => new Map<string, Draft>());
  const [busy, setBusy] = useState(false);
  const step = Math.max(0, questions.findIndex(p => p.prompt_id === current));
  const prompt = questions[step];
  if (!prompt) return null;
  const draft = drafts.get(prompt.prompt_id) ?? EMPTY;
  const { picks, other } = draft;
  const update = (d: Draft) => setDrafts(prev => new Map(prev).set(prompt.prompt_id, d));
  const multi = prompt.multiSelect && prompt.choices.length > 0;
  const answer = clarifyAnswer(prompt.choices, picks, other);
  const off = disabled || busy;
  const next = async (skip: boolean) => {
    if (off) return;
    if (skip) update(EMPTY);
    if (step + 1 < questions.length) {
      setCurrent(questions[step + 1].prompt_id);
      return;
    }
    // A refreshed snapshot can insert a new question before the current one. Never silently skip it.
    const unseen = questions.find(q => q !== prompt && !drafts.has(q.prompt_id));
    if (unseen) { setCurrent(unseen.prompt_id); return; }
    setBusy(true);
    try {
      for (const q of questions) {
        const d = drafts.get(q.prompt_id) ?? EMPTY;
        if ((await onAnswer(q, skip && q === prompt ? '' : clarifyAnswer(q.choices, d.picks, d.other))) === false) break;
      }
    } finally {
      setBusy(false);
    }
  };
  const hint = !prompt.choices.length ? '回答を入力してください' : multi ? '当てはまるものをすべて選べます' : '1 つ選んでください';
  return (
    <Card label="質問">
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ width: 36, height: 36, marginTop: 3, borderRadius: 18, backgroundColor: theme.blue_t, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="message-circle-question" size={18} strokeWidth={2.3} color={theme.fg} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" selectable style={{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }}>
            {prompt.question || '質問があります'}
          </Text>
          <Text style={{ ...fontStyle(), fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{hint}</Text>
        </View>
        {questions.length > 1 ? <Text style={{ ...TABULAR_NUMS, ...fontStyle(), fontSize: 13, lineHeight: 22, color: theme.fg2 }}>{`${step + 1} / ${questions.length}`}</Text> : null}
      </View>
      <View accessibilityRole={multi ? undefined : 'radiogroup'} style={{ gap: 6 }}>
        {prompt.choices.map((label, i) => (
          <Choice
            key={i}
            label={label}
            box={multi}
            on={picks.includes(i)}
            disabled={off}
            onPress={() => {
              update(multi ? { other, picks: picks.includes(i) ? picks.filter(x => x !== i) : [...picks, i] } : { other: '', picks: [i] });
            }}
          />
        ))}
        <TextInput
          value={other}
          onChangeText={(v) => {
            update({ other: v, picks: !multi && v.trim() ? [] : picks });
          }}
          editable={!off}
          multiline
          placeholder={prompt.choices.length ? 'その他（回答を入力）' : '回答を入力'}
          placeholderTextColor={theme.fg2}
          accessibilityLabel={prompt.choices.length ? 'その他の回答' : '回答'}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          style={{ minHeight: 48, maxHeight: 120, paddingHorizontal: 14, paddingVertical: 13, borderRadius: 16, backgroundColor: theme.fill2,
            ...fontStyle(), fontSize: 15, lineHeight: 20, color: theme.fg, textAlignVertical: 'top' }}
        />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <CardButton label={step ? '戻る' : 'スキップ'} flex={1} onPress={() => step ? setCurrent(questions[step - 1].prompt_id) : void next(true)} disabled={off} />
        <CardButton label={questions.length === 1 ? '回答する' : step + 1 === questions.length ? '確定して続行' : '次へ'} primary flex={1.6}
          onPress={() => void next(false)} disabled={off || (!answer && step === 0)} busy={busy} />
      </View>
    </Card>
  );
}
