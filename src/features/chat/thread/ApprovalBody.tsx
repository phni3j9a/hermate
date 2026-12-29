// The one way an approval is answered outside its own conversation (the inbox tray, a group): the command with the
// conversation card's hold-to-allow, under a head the place itself draws.
import React, { useMemo } from 'react';
import { useReducedMotion } from '../../../components/motion';
import type { CanonicalPendingPrompt } from '../../../hermes/vendor/gateway-contract.generated';
import { ApprovalPromptCard } from './ConversationCards';

export function ApprovalBody({ id, command, description, choices, active, onAnswer, onOpen }: {
  id: string; command: string; description: string; choices: readonly string[]; active: boolean;
  onAnswer: (choice: string) => Promise<boolean>; onOpen?: () => void;
}) {
  const reduced = useReducedMotion();
  // A refresh replaces the list's objects; the card (and a hold on it) only starts over when the request differs.
  const offered = choices.join('\n');
  const card = useMemo((): CanonicalPendingPrompt => ({
    kind: 'approval', prompt_id: id, execution_generation: 0, command: command === description ? '' : command, description,
    choices: offered ? offered.split('\n') : [],
  }), [id, command, description, offered]);
  return <ApprovalPromptCard bare card={card} active={active} reduced={reduced} onOpen={onOpen} onAnswer={onAnswer} />;
}
