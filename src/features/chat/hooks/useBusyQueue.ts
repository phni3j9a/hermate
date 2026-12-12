import { useEffect, useMemo, useRef, useState } from 'react';
import { uuid, type ChatTransport } from '../logic/api';
import { busyControl, queueRows, type BusyAction, type QueueRow } from '../logic/queue';
import type { Ledger } from '../logic/submission';
import { friendlyError } from '../thread/format';

type Options = {
  transport: ChatTransport;
  sessionId: string | null;
  profile?: string;
  pending: unknown;
  runningGeneration: number | null;
  ledger: Ledger;
  disabled: boolean;
  refresh: () => void;
};
type Dialog =
  | { kind: 'choice'; generation: number | null; undelivered?: boolean }
  | { kind: 'edit'; row: QueueRow; text: string }
  | { kind: 'cancel'; row: QueueRow };

export function useBusyQueue({ transport, sessionId, profile, pending, runningGeneration, ledger, disabled, refresh }: Options) {
  const rows = useMemo(() => queueRows(pending, runningGeneration), [pending, runningGeneration]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const lock = useRef<BusyAction | null>(null);
  useEffect(() => {
    setDialog(null);
    setError(null);
    setWorking(false);
    return () => { lock.current = null; };
  }, [transport, sessionId, profile]);

  function show(next: Dialog | null) {
    if (lock.current) return;
    setError(null);
    setDialog(next);
  }
  async function run(action: BusyAction) {
    if (!sessionId || disabled || lock.current) return false;
    lock.current = action;
    setWorking(true);
    setError(null);
    try {
      const r = await busyControl(transport, sessionId, action, profile, ledger);
      if (lock.current !== action) return false;
      if (!r.ok) {
        setError(r.message);
        if (dialog?.kind === 'choice') setDialog(r.undelivered ? { ...dialog, undelivered: true } : null);
        if (r.stale) refresh();
        return false;
      }
      setDialog(null);
      return true;
    } catch (e) {
      if (lock.current === action) {
        if (dialog?.kind === 'choice') setDialog(null);
        setError(friendlyError(String(e)));
        refresh();
      }
      return false;
    } finally {
      if (lock.current === action) {
        lock.current = null;
        setWorking(false);
      }
    }
  }
  const canSteer = dialog?.kind === 'choice' && !dialog.undelivered && runningGeneration !== null && dialog.generation === runningGeneration;
  const latest = dialog && dialog.kind !== 'choice' ? rows.find((r) => r.admissionId === dialog.row.admissionId) : undefined;
  const editError = dialog?.kind === 'edit' && !latest?.canEdit
    ? latest?.status === 'started' ? 'すでに開始されたため編集できません' : '予約が変更または終了したため編集できません'
    : null;
  return {
    rows, dialog, error: editError ?? error, working, disabled: disabled || !sessionId || working,
    dismiss: () => show(null),
    choose: () => show({ kind: 'choice', generation: runningGeneration }),
    canSteer,
    steer: async (text: string) => canSteer && run({ kind: 'steer', generation: runningGeneration, text }),
    edit: (row: QueueRow) => show({ kind: 'edit', row, text: row.text }),
    change: (text: string) => { if (dialog?.kind === 'edit') show({ ...dialog, text }); },
    canSave: dialog?.kind === 'edit' && !editError && !!dialog.text.trim() && dialog.text.trim() !== dialog.row.text,
    save: () => {
      if (dialog?.kind === 'edit' && latest?.canEdit && dialog.text.trim())
        void run({ kind: 'replace', row: latest, text: dialog.text.trim(), submissionId: uuid() });
    },
    promote: (row: QueueRow) => {
      const current = rows.find((r) => r.admissionId === row.admissionId);
      if (current && row.runningGeneration !== null) void run({ kind: 'promote', row: current, generation: row.runningGeneration });
    },
    cancel: (row: QueueRow) => show({ kind: 'cancel', row }),
    confirm: () => {
      if (dialog?.kind !== 'cancel') return;
      setDialog(null);
      if (!latest || disabled) return setError(disabled ? '今は取り消せません' : '予約はすでに終了しています');
      const { row } = dialog;
      void run({ kind: 'cancel', row: latest, interruptGeneration: row.cancelInterrupts ? row.generation ?? undefined : undefined });
    },
  };
}
export type BusyQueueState = ReturnType<typeof useBusyQueue>;
