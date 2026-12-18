import React, { useRef, useState } from 'react';
import { Keyboard, ScrollView, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppIcon, Spinner, Tap, useKeyboardHeight } from '../../components';
import { fontStyle, useTheme } from '../../theme';
import { Heading, Note, OutputLog, SectionNotice, StopButton, SubagentSummary } from './ExecutionRows';
import { canInterruptSubagent, canSteerSubagent } from './logic';
import type { SubagentView } from './types';
import type { UseExecutionResult, UseSubagentTailResult } from './useExecution';

export function SubagentDetail({ agent, execution, tail, saving, onSend, onStop, retry }: {
  agent: SubagentView; execution: UseExecutionResult; tail: UseSubagentTailResult; saving: boolean;
  onSend: (text: string) => Promise<boolean>; onStop: () => void; retry: () => void;
}) {
  const { theme } = useTheme();
  const { fontScale } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const bottom = useSafeAreaInsets().bottom;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [text, setText] = useState('');
  const current = execution.subagents.status === 'ready';
  const pending = execution.pendingSteer.has(agent.id);
  const canSend = current && canSteerSubagent(agent);
  const disabled = saving || !canSend || !text.trim();
  const reason = !current ? '状態を確認できるまで送信できません。'
    : agent.status === 'queued' ? '待機中は追加指示を送信できません。'
    : '現在、追加指示を受け付けていません。';
  const revealInput = () => { if (keyboard) scroll.current?.scrollToEnd({ animated: false }); };
  const send = async () => {
    if (disabled) return;
    Keyboard.dismiss();
    if (await onSend(text)) setText('');
  };
  return <>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }}
      onLayout={revealInput} onContentSizeChange={revealInput}
      contentContainerStyle={{ paddingHorizontal: 4, paddingTop: 12, paddingBottom: 4, gap: 12 }}>
      <SubagentSummary agent={agent} action={current && canInterruptSubagent(agent) &&
        <StopButton target="サブエージェント" pending={execution.pendingInterrupt.has(agent.id)}
          disabled={saving} onPress={() => { Keyboard.dismiss(); onStop(); }} />} />
      <SectionNotice section={execution.subagents} label="サブエージェント" retry={retry} />
      {agent.origin === 'subagent' && <View style={{ gap: 4 }}>
        <Heading title="トランスクリプト" />
        <SectionNotice section={tail} label="トランスクリプト" retry={retry} />
        {tail.status === 'ready' && (tail.available && tail.text ? <>
          {tail.truncated && <Note>末尾のみ表示しています。</Note>}
          <OutputLog text={tail.text} live={agent.status === 'running'} />
        </> : <Note>トランスクリプトはまだありません</Note>)}
      </View>}
      <View style={{ gap: 4 }}>
        <Heading title="追加指示" />
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingLeft: 14, paddingRight: 4, paddingVertical: 4,
          borderRadius: 22, backgroundColor: theme.fill }}>
          <TextInput accessibilityLabel="サブエージェントへの追加指示" accessibilityState={{ disabled: !canSend || saving }}
            editable={canSend && !saving} multiline placeholder="指示を入力" placeholderTextColor={theme.fg2} selectionColor={theme.badge}
            value={text} onChangeText={setText} style={{ flex: 1, minHeight: 44, maxHeight: 110 * fontScale + 20,
              paddingVertical: 10, paddingHorizontal: 0, ...fontStyle(), fontSize: 16, lineHeight: 22, color: theme.fg }} />
          <Tap accessibilityLabel="追加指示を送信" accessibilityState={{ busy: pending, disabled }} disabled={disabled} onPress={send}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22,
              backgroundColor: disabled ? theme.fill2 : theme.inv }}>
            {pending ? <Spinner size={18} /> : <AppIcon name="arrow-up" size={20} strokeWidth={2.5} color={disabled ? theme.fg2 : theme.invfg} />}
          </Tap>
        </View>
        {!canSend && <Note>{reason}</Note>}
      </View>
    </ScrollView>
    {keyboard > bottom && <View style={{ height: keyboard - bottom }} />}
  </>;
}
