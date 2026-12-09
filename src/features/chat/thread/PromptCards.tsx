// D-Chat's two waiting cards at the foot of the conversation: the approval (isAsk) and the question (isQ).
import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Spinner, Tap } from '../../../components';
import { useTheme } from '../../../theme';
import type { ApprovalChoice } from '../logic/api';
import type { PendingPrompt } from '../logic/thread';
import { Fill } from './Fill';
import { MONO } from './format';
import { Icon } from './Icon';

const CHOICES: ApprovalChoice[] = ['once', 'session', 'always', 'deny'];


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
      <Text style={{ fontSize: 15, fontWeight: '600', textAlign: 'center', color: on ? theme.invfg : disabled && primary ? theme.fg2 : theme.fg }}>{label}</Text>
    </Tap>
  );
}

export function ApprovalCard({ prompt, disabled, onAnswer }: {
  prompt: PendingPrompt;
  /** Not connected: the answer could not reach the server. */
  disabled: boolean;
  onAnswer: (p: PendingPrompt, choice: ApprovalChoice) => Promise<void>;
}) {
  const { theme } = useTheme();
  const [busy, setBusy] = useState<ApprovalChoice | null>(null);
  // the server lists what it offers (e.g. no "always" for a hard-coded rule); nothing listed = all four
  const offered = CHOICES.filter((c) => prompt.choices.includes(c));
  const has = (c: ApprovalChoice) => (offered.length ? offered.includes(c) : true);
  const off = disabled || busy !== null;
  const answer = (c: ApprovalChoice) => {
    if (off) return;
    setBusy(c);
    void onAnswer(prompt, c).finally(() => setBusy(null));
  };
  const quiet = (['session', 'always'] as const).filter(has);
  return (
    <Card label="承認の依頼" padBottom={quiet.length ? 2 : 16}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.warnbg, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="terminal" size={18} strokeWidth={2.3} color={theme.warnfg} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '600', lineHeight: 22, color: theme.fg }}>コマンドの実行を許可しますか？</Text>
          {prompt.description ? <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{prompt.description}</Text> : null}
        </View>
      </View>
      {prompt.command ? (
        // the whole command, wrapped: what is approved must be readable in full (the mock cuts it with an ellipsis)
        <View style={{ paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.codebg }}>
          <Text selectable style={{ fontFamily: MONO, fontSize: 13.5, lineHeight: 22, color: theme.fg }}>
            <Text style={{ color: theme.fg2 }}>{'$ '}</Text>
            {prompt.command}
          </Text>
        </View>
      ) : null}
      {has('deny') || has('once') ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {has('deny') ? <CardButton label="拒否" flex={1} onPress={() => answer('deny')} disabled={disabled} busy={busy === 'deny'} /> : null}
          {has('once') ? <CardButton label="今回だけ許可" primary flex={1.6} onPress={() => answer('once')} disabled={disabled} busy={busy === 'once'} /> : null}
        </View>
      ) : null}
      {quiet.length ? (
        <View style={{ marginTop: -12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
          {quiet.map((c, i) => (
            <React.Fragment key={c}>
              {i > 0 ? <View style={{ width: 3, height: 3, borderRadius: 2, backgroundColor: theme.fg2, opacity: 0.6 }} /> : null}
              <Tap
                accessibilityLabel={c === 'session' ? 'このセッション中は許可' : '常に許可'}
                accessibilityState={{ disabled: off, busy: busy === c }}
                disabled={off}
                onPress={() => answer(c)}
                style={{ height: 44, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6, opacity: disabled ? 0.5 : 1 }}
              >
                {busy === c ? <Spinner size={12} /> : null}
                <Text style={{ fontSize: 13, fontWeight: '600', color: theme.fg }}>{c === 'session' ? 'このセッション中は許可' : '常に許可'}</Text>
              </Tap>
            </React.Fragment>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

function Choice({ label, on, box, onPress, disabled }: { label: string; on: boolean; box: boolean; onPress: () => void; disabled: boolean }) {
  const { theme } = useTheme();
  return (
    <Tap
      accessibilityRole={box ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={label}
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
      <Text style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: '500', lineHeight: 22, color: on ? theme.invfg : theme.fg }}>{label}</Text>
    </Tap>
  );
}

export function ClarifyCard({ prompt, disabled, onAnswer }: {
  prompt: PendingPrompt;
  disabled: boolean;
  onAnswer: (p: PendingPrompt, answer: string) => Promise<void>;
}) {
  const { theme } = useTheme();
  const [pick, setPick] = useState<number | null>(null);
  const [picks, setPicks] = useState<number[]>([]);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState<'skip' | 'send' | null>(null);
  const multi = prompt.multiSelect && prompt.choices.length > 0;
  const typed = other.trim();
  const chosen = multi ? picks.slice().sort((a, b) => a - b).map((i) => prompt.choices[i]) : pick !== null ? [prompt.choices[pick]] : [];
  // one answer string: the chosen rows (comma-joined when several), or what was typed under その他
  const answer = multi ? [...chosen, typed].filter(Boolean).join(', ') : typed || chosen[0] || '';
  const off = disabled || busy !== null;
  const send = (value: string, kind: 'skip' | 'send') => {
    if (off) return;
    setBusy(kind);
    void onAnswer(prompt, value).finally(() => setBusy(null));
  };
  const hint = !prompt.choices.length ? '回答を入力してください' : multi ? '当てはまるものをすべて選べます' : '1 つ選んでください';
  return (
    <Card label="質問">
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ width: 36, height: 36, marginTop: 3, borderRadius: 18, backgroundColor: theme.blue_t, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="message-circle-question" size={18} strokeWidth={2.3} color={theme.fg} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" selectable style={{ fontSize: 16, fontWeight: '600', lineHeight: 22, color: theme.fg }}>
            {prompt.question || '質問があります'}
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 20, color: theme.fg2 }}>{hint}</Text>
        </View>
      </View>
      <View accessibilityRole={multi ? undefined : 'radiogroup'} style={{ gap: 6 }}>
        {prompt.choices.map((label, i) => (
          <Choice
            key={i}
            label={label}
            box={multi}
            on={multi ? picks.includes(i) : pick === i}
            disabled={off}
            onPress={() => {
              if (multi) setPicks((v) => (v.includes(i) ? v.filter((x) => x !== i) : [...v, i]));
              else {
                setPick(i);
                setOther('');
              }
            }}
          />
        ))}
        <TextInput
          value={other}
          onChangeText={(v) => {
            setOther(v);
            if (!multi && v.trim()) setPick(null);
          }}
          editable={!off}
          multiline
          placeholder={prompt.choices.length ? 'その他（回答を入力）' : '回答を入力'}
          placeholderTextColor={theme.fg2}
          accessibilityLabel={prompt.choices.length ? 'その他の回答' : '回答'}
          cursorColor={theme.fg}
          selectionColor={theme.badge}
          style={{ minHeight: 48, maxHeight: 120, paddingHorizontal: 14, paddingVertical: 13, borderRadius: 16, backgroundColor: theme.fill2,
            fontSize: 15, color: theme.fg, textAlignVertical: 'top' }}
        />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <CardButton label="スキップ" flex={1} onPress={() => send('', 'skip')} disabled={disabled} busy={busy === 'skip'} />
        <CardButton label="回答する" primary flex={1.6} onPress={() => send(answer, 'send')} disabled={disabled || !answer} busy={busy === 'send'} />
      </View>
    </Card>
  );
}
