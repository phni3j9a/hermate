// The one way an approval is answered outside its own conversation (the inbox tray, a group): the request with the
// conversation card's hold-to-allow, under a head the place itself draws.
import React, { useMemo, useState } from 'react';
import { Text } from 'react-native';
import { Spinner, Tap } from '../../../components';
import { useReducedMotion } from '../../../components/motion';
import type { ProfileRow } from '../../../hermes/transport/client';
import { agentColor, fontStyle, useTheme } from '../../../theme';
import { pickApprovalDetails, type ApprovalDetails, type ApprovalPrompt } from '../../approvals/approval-card';
import { agentLook } from '../../bots/team-model';
import { ApprovalPromptCard } from './ConversationCards';

export function ApprovalBody({ row, id, command, description, details, choices, active, onDetails, onAnswer, onOpen }: {
  /** Who asks: the hold fills in their colour. */
  row?: ProfileRow;
  id: string; command: string; description: string;
  /** Why, where, what it changes, and the jobs to pick from. */
  details?: ApprovalDetails;
  choices: readonly string[]; active: boolean;
  /** Reads what the list left out; without it there is nothing more to read. */
  onDetails?: () => Promise<void>;
  /** `include`: the jobs that stay, when the request lists some. */
  onAnswer: (choice: string, include?: number[]) => Promise<boolean>; onOpen?: () => void;
}) {
  const { theme } = useTheme();
  const reduced = useReducedMotion();
  const [reading, setReading] = useState(false);
  const accent = row && agentColor(agentLook(row).color, theme.dark);
  // A refresh replaces the list's objects; the card (and a hold on it) only starts over when the request differs.
  const offered = choices.join('\n'), facts = JSON.stringify(pickApprovalDetails(details));
  const card = useMemo((): ApprovalPrompt => ({
    ...JSON.parse(facts) as ApprovalDetails,
    kind: 'approval', prompt_id: id, execution_generation: 0, command: command === description ? '' : command, description,
    choices: offered ? offered.split('\n') : [],
  }), [id, command, description, offered, facts]);
  const read = () => {
    if (reading) return;
    setReading(true);
    void onDetails?.().finally(() => setReading(false));
  };
  return (
    <ApprovalPromptCard bare card={card} accentColor={accent} active={active && !reading} reduced={reduced} onOpen={onOpen}
      onAnswer={(choice, _visual, include) => onAnswer(choice, include)}
      extra={onDetails ? (
        <Tap accessibilityRole="button" accessibilityLabel="承認の詳細を確認" accessibilityState={{ disabled: reading, busy: reading }} disabled={reading}
          onPress={read}
          style={{ minHeight: 44, marginTop: 4, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, paddingRight: 8 }}>
          {reading ? <Spinner size={13} /> : null}
          <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg }}>{reading ? '詳細を確認中' : '詳細を確認'}</Text>
        </Tap>
      ) : undefined} />
  );
}
