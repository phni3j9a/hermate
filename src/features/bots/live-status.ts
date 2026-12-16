import { toolArgs } from '../chat/thread/format';
import type { Live } from './live-turn';

const generic = '対応中';
const workspace = 'ワークスペースを確認中';
const delegate = '別のエージェントで調査中';

// Only select a fixed phrase. Never put a preview, command, tool name or other remote text in the label.
export function toolStatusText(name: string, args?: unknown): string {
  switch (name) {
    case 'search_files': return workspace;
    case 'read_file': return 'ファイルを確認中';
    case 'write_file': case 'patch': return 'ファイルを更新中';
    case 'web_search': return 'Webを検索中';
    case 'web_extract': return 'ページを確認中';
    case 'delegate_task': return delegate;
    case 'terminal': {
      const data = toolArgs(args);
      const raw = data && typeof data === 'object' && 'command' in data ? data.command : data;
      const cmd = typeof raw === 'string' ? raw.trim().replace(/^cd\s+[^;&\n]+&&\s*/, '')
        .replace(/^(?:(?:sudo|env|npx|uv run|\w+=(?:"[^"]*"|'[^']*'|\S*))\s+)+/, '') : '';
      if (/^(?:ls|pwd|find|tree|rg|grep|wc|du|git\s+(?:status|log|diff|show|branch))\b/.test(cmd)) return workspace;
      if (/^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|check|typecheck|lint|vitest|jest|tsc)|(?:python3?\s+-m\s+)?pytest|vitest|jest|tsc|(?:go|cargo)\s+test)\b/.test(cmd)) return 'テストを実行中';
      return 'コマンドを実行中';
    }
    case 'execute_code': return 'コマンドを実行中';
    default: return '作業を進めています';
  }
}

export function liveStatusText(l: Live): string {
  if (l.compacting) return '会話を整理中';
  if (l.generating) return toolStatusText(l.generating);
  const tool = l.tools.findLast((t) => !t.done);
  if (tool) return toolStatusText(tool.name, tool.args);
  return l.subagents.length ? delegate : generic;
}

export type Shown = { text: string; since: number; wakeAt?: number };
const minimum = 1000, grace = 700;

/** Evaluated on a target change. The timer applies only that target, and is cancelled on change/unmount. */
export function steadyStatus(shown: Shown, target: string, now: number): Shown {
  if (shown.text === target) return shown;
  const wakeAt = Math.max(shown.since + minimum, target === generic ? now + grace : now);
  return wakeAt > now ? { ...shown, wakeAt } : { text: target, since: now };
}
