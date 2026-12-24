// Pure, bounded recent-operation log for the Bot Screen viewer. Only display lifecycle transitions and the fixed
// sanitised computer_use phrases enter the list: never raw tool arguments, URLs, filenames or server payloads.
// No React / React Native imports so the feature test runs under bun.

export interface RecentOperation {
  /** Coarse event kind used only to collapse identical consecutive frames. */
  key: string;
  text: string;
  /** Epoch ms of the latest occurrence. */
  at: number;
}

export const RECENT_OPERATION_LIMIT = 6;

export interface DisplayOpState {
  running: boolean;
  holder: 'agent' | 'human';
  /** This viewer currently holds the human lease. */
  ours: boolean;
}

/** A real display transition → one concise Japanese line. The first observed status is never treated as history. */
export function displayOperation(prev: DisplayOpState | null, next: DisplayOpState, botName: string): { key: string; text: string } | null {
  if (!prev) return null;
  if (!prev.running && next.running) return { key: 'display-start', text: '画面を起動しました' };
  if (prev.running && !next.running) return { key: 'display-stop', text: '画面を停止しました' };
  if (prev.holder !== 'human' && next.holder === 'human') {
    return next.ours
      ? { key: 'lease-take', text: '操作を引き継ぎました' }
      : { key: 'lease-other', text: 'ほかの人が操作を引き継ぎました' };
  }
  if (prev.holder === 'human' && next.holder === 'agent') return { key: 'lease-back', text: `操作を${botName}に戻しました` };
  return null;
}

/** Newest first, capped; identical consecutive events update the timestamp instead of flooding the list. */
export function pushRecentOperation(list: RecentOperation[], text: string, key: string, at: number, limit = RECENT_OPERATION_LIMIT): RecentOperation[] {
  const cap = Math.max(1, limit);
  if (!text) return list;
  if (list[0]?.key === key && list[0]?.text === text) {
    return [{ ...list[0], at }, ...list.slice(1)];
  }
  return [{ key, text, at }, ...list].slice(0, cap);
}

/** Tool-event reducer: only computer_use start/generating/complete; replay, arguments and other tools are ignored. */
export function toolOperation(event: { type: string; name?: unknown; replayed?: boolean }): { key: string; text: string } | null {
  if (event.replayed) return null;
  if (event.name !== 'computer_use') return null;
  if (event.type === 'tool.start' || event.type === 'tool.generating') return { key: 'computer-use-start', text: '画面を操作しています。' };
  if (event.type === 'tool.complete') return { key: 'computer-use-complete', text: '画面の操作が終わりました。' };
  return null;
}
