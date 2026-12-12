import type { ThreadItem } from './thread';

export type BranchTarget = {
  rowId: number;
  editThrough?: number;
  first?: boolean;
  branchThrough?: number;
};

const stored = (item: ThreadItem) => /^row:[1-9]\d*$/.test(item.id) && Number.isSafeInteger(Number(item.id.slice(4)));

/** Boundaries are inclusive. A missing predecessor is not the beginning if there is another page. */
export function branchTargets(items: ThreadItem[], hasOlder: boolean) {
  const targets = new Map<string, BranchTarget>();
  let previous: number | undefined, turn: BranchTarget | undefined;
  let first = !hasOlder;
  for (const item of items) {
    if (item.type === 'user') turn = undefined;
    if (!stored(item)) continue;
    const rowId = item.branchBlocked ? undefined : Number(item.id.slice(4));
    if (rowId && item.type === 'user' && item.status === 'sent' && !item.skill) {
      turn = { rowId, editThrough: previous, first };
      targets.set(item.id, turn);
    }
    if (turn) turn.branchThrough = rowId;
    previous = rowId;
    first = false;
  }
  return targets;
}

/** Live events have no durable ids. Match the entire run of sent prompts after the last known
 * stored row, not just the selected text (a regenerate can repeat it). Never guess on a mismatch. */
export function liveTarget(items: ThreadItem[], id: string, fresh: ThreadItem[]) {
  const edge = items.findLastIndex(stored);
  const start = edge < 0 ? -1 : fresh.findIndex((i) => i.id === items[edge].id);
  if (edge >= 0 && start < 0) return;
  const live = items.slice(edge + 1).filter((i) => i.type === 'user' && i.status === 'sent');
  const saved = fresh.slice(start + 1).filter((i) => i.type === 'user');
  const index = live.findIndex((i) => i.id === id);
  if (index < 0 || live.length !== saved.length || live.some((i, n) => i.type !== 'user' || i.text !== saved[n].text)) return;
  return branchTargets(fresh, false).get(saved[index].id);
}

export function branchError(error: unknown): string {
  const reason = String((error as { data?: { reason?: string } })?.data?.reason ?? error);
  if (/session_busy|unknown_execution/i.test(reason)) return '実行中は分岐できません。応答が終わってからお試しください';
  if (/revision[ _]conflict|stale_generation|セッションが更新されました/i.test(reason)) return '会話が更新されました。読み込み直してからお試しください';
  if (/invalid_params/i.test(reason)) return '圧縮済み・未保存などでこの位置からは分岐できません';
  if (/No HTTP session|セッション情報を取得できません/i.test(reason)) return 'セッション情報を取得できません';
  if (/permission_denied|profile_mismatch/.test(reason)) return 'この会話を分岐する権限がありません';
  if (/not_found/.test(reason)) return '元の会話が見つかりません';
  return '会話を分岐できませんでした。もう一度お試しください';
}
