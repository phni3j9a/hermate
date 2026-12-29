// Japanese headline for every Team-screen state (design/mock/js/home.js headline()).
import type { MateState, ViewState } from './types';

/** `owes`: something of its own waits on the person outside its conversations (a blocked task). */
export type HeadlineMate = { name: string; state: MateState; owes?: boolean; away?: boolean; members?: readonly string[]; };
export interface HeadlineInput {
  mates: readonly HeadlineMate[];
  view?: ViewState;
  asking?: boolean;
  pick?: { name: string } | null;
}

export function headline(input: HeadlineInput): string {
  const { mates, asking, pick } = input;
  if (asking) return pick ? `${pick.name}に依頼します` : '誰に依頼しますか？';
  const view = input.view ?? 'ok';
  if (view === 'loading') return '読み込んでいます';
  if (view === 'offline') return '接続していません';
  if (view === 'empty') return 'エージェントがいません';
  if (view === 'error') return '読み込めませんでした';
  const L = mates.filter((m) => !m.away && !m.members);
  const w = L.filter((m) => m.state === 'wait' || m.owes);
  const f = L.filter((m) => m.state === 'news');
  const k = L.filter((m) => m.state === 'work');
  if (w.length > 1) return `${w.length}人が待っています`;
  if (w.length === 1) return `${w[0].name}が待っています`;
  if (f.length > 0) return `${f[0].name}から新着があります`;
  if (k.length > 0) return `対応待ちはありません。${k.length}人が作業中です`;
  return '全員が待機中です';
}
