import { BRANDS, brandKey } from '../../theme/brand-icons';
import { toolArgs } from '../chat/thread/format';
import type { Live, Loose } from './live-turn';

const generic = '対応しています。';
const workspace = 'ワークスペースを確認しています。';
const delegate = '別のエージェントが調査しています。';
const unknown = '作業を進めています。';
const external = '外部サービスを利用しています。';

function basename(path: unknown) {
  if (typeof path !== 'string' || /[\p{Cc}\p{Cf}]/u.test(path)) return;
  const file = path.split(/[\\/]/).at(-1);
  if (!file || file.length > 40 || !/^[\p{L}\p{N}_. -]+$/u.test(file) || !/[^. ]/.test(file)) return;
  if (/\.env|secret|token|key|cred|passw(or)?d|id_(rsa|ed25519|dsa|ecdsa)|service.?account|\.(pem|p12|p8|pfx|ppk|kdbx?|gpg|pgp|asc|ovpn|keychain|npmrc|netrc|pgpass)|auth\.json|private|cookie|\.jks|\.htpass|\.gitconfig|\.dockerconfig/i.test(file)) return;
  return file;
}

// Validate the raw authority before any decoding or URL normalization can hide userinfo or odd characters.
function hostname(url: unknown) {
  if (typeof url !== 'string') return;
  const match = /^https?:\/\/([a-z0-9.-]+)(?::(\d{1,5}))?(?:[/?#]|$)/i.exec(url);
  if (!match || Number(match[2]) > 65535) return;
  const host = match[1].toLowerCase().replace(/^www\./, '');
  if (host.length > 60 || /secret|token|password|private/.test(host) || !/\.[a-z]{2,}$/.test(host) || /\.(local|localhost|localdomain|internal|intranet|lan|home|corp|private|test|example|invalid|onion|alt|arpa)$/.test(host)) return;
  if (host.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(part) && !part.startsWith('xn--'))) return host;
}

function terminal(raw: unknown) {
  const cmd = typeof raw === 'string' ? raw.trim().replace(/^cd\s+[^;&\n]+&&\s*/, '')
    .replace(/^(?:(?:sudo|env|npx|uv run|\w+=(?:"[^"]*"|'[^']*'|\S*))\s+)+/, '') : '';
  if (/^(?:ls|pwd|find|tree|rg|grep|wc|du|git\s+(?:status|log|branch))\b/.test(cmd)) return workspace;
  if (/^git\s+(?:diff|show)\b/.test(cmd)) return '変更内容を確認しています。';
  if (/^git\s+(?:commit|push|pull|merge|rebase|checkout|switch|fetch)\b/.test(cmd)) return 'Git を操作しています。';
  if (/^(?:(?:npm|pnpm|yarn|bun)\s+(?:install|ci|add)|(?:uv\s+)?pip3?\s+install|uv\s+(?:sync|add))\b/.test(cmd)) return '依存関係を準備しています。';
  const task = cmd.replace(/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?/, '');
  if (/^(?:build|bundle|expo\s+export|(?:cargo|go)\s+build|make|tsc\s+(?:-b|--build))\b/.test(task)) return 'ビルドしています。';
  if (/^(?:test|check|typecheck|lint|(?:python3?\s+-m\s+)?pytest|vitest|jest|tsc|eslint|(?:go|cargo)\s+test)\b/.test(task)
    || /^bun\s+(?:\.\/)?poc\/test-/.test(cmd)) return 'テストを実行しています。';
  return 'コマンドを実行しています。';
}

function service(app: unknown, action: unknown) {
  if (typeof app !== 'string') return external;
  const key = brandKey(app === 'stripe_mcp' ? 'stripe' : app);
  const title = key ? BRANDS[key].name : /^outlook$/i.test(app) ? 'Outlook' : null;
  if (!title) return external;
  // Connector labels append the account alias in parentheses.
  const verb = typeof action === 'string' ? action.split('(', 1)[0].replace(/_/g, ' ') : '';
  if (/\b(get|list|search|read|fetch|query|view|retrieve|find)\b/i.test(verb)) return `${title} を確認しています。`;
  if (/\b(create|update|delete|add|post|send|edit|write|comment|merge)\b/i.test(verb)) return `${title} を更新しています。`;
  return `${title} を操作しています。`;
}

// Only a validated basename, hostname or local brand title may enter a phrase.
export function toolStatusText(name: string, args?: unknown, labels?: Loose['labels']): string {
  if (typeof name !== 'string') return unknown;
  const label = Array.isArray(labels) ? labels[0] : undefined;
  if (label?.kind === 'connector' || label?.kind === 'mcp') return service(label.app, label.action || label.name);
  if (/^(mcp|connectors)__/.test(name)) {
    const [, app, action] = name.split('__');
    return action ? service(app, action) : external;
  }
  const data = toolArgs(args);
  const a = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const action = typeof a.action === 'string' ? a.action : '';
  switch (name) {
    case 'tool_call': {
      const call = Array.isArray(a.calls) ? a.calls[0] : a;
      const inner = label?.name || call?.name;
      if (typeof inner !== 'string' || inner === name) return external;
      const text = toolStatusText(inner);
      return text === unknown ? external : text;
    }
    case 'search_files': return workspace;
    case 'read_file': case 'write_file': case 'patch': {
      const file = basename(a.path ?? a.file_path);
      if (name === 'read_file') return file ? `${file} を読んでいます。` : 'ファイルを確認しています。';
      return file ? `${file} を更新しています。` : 'ファイルを更新しています。';
    }
    case 'web_search': return 'Web で情報を探しています。';
    case 'web_extract': {
      const urls = Array.isArray(a.urls) ? a.urls : [a.url, a.urls];
      for (const url of urls) {
        const host = hostname(url);
        if (host) return `${host} の内容を確認しています。`;
      }
      return 'ページの内容を確認しています。';
    }
    case 'browser_navigate': case 'browser_open': case 'open_preview': return 'ページを開いています。';
    case 'desktop_preview':
      if (action === 'open') return 'ページを開いています。';
      return action === 'close' ? 'ページを閉じています。' : 'ページを確認しています。';
    case 'browser_snapshot': case 'browser_screenshot': case 'read_preview': return 'ページを確認しています。';
    case 'close_preview': return 'ページを閉じています。';
    case 'drive_preview': case 'annotate_preview': return 'ブラウザを操作しています。';
    case 'delegate_task': return delegate;
    case 'terminal': return terminal(a.command ?? a.cmd ?? data);
    case 'execute_code': return 'コードを実行しています。';
    case 'process': case 'process_manage':
      if (action === 'wait' || action === 'poll') return '処理の完了を待っています。';
      return action === 'log' ? '実行ログを確認しています。' : 'プロセスを管理しています。';
    case 'memory': {
      const ops = Array.isArray(a.operations) ? a.operations : [a];
      return ops.some((op) => ['add', 'update', 'patch', 'replace', 'remove', 'delete'].includes(op?.action))
        ? 'メモリーを更新しています。' : 'メモリーを確認しています。';
    }
    case 'todo': case 'todo_list': return Array.isArray(a.todos) || !['', 'read', 'get', 'list'].includes(action)
      ? '作業計画を更新しています。' : '作業計画を確認しています。';
    case 'skills_list': return 'スキル一覧を確認しています。';
    case 'skill_view': return 'スキルの手順を確認しています。';
    case 'skill_manage': return 'スキルを更新しています。';
    case 'cronjob': case 'cronjob_manage':
      if (action === 'run') return 'ルーティンを実行しています。';
      return ['', 'list', 'get'].includes(action) ? 'ルーティンを確認しています。' : 'ルーティンを設定しています。';
    case 'session_search': return '過去の会話を探しています。';
    case 'vision_analyze': return '画像を確認しています。';
    case 'image_generate': return '画像を生成しています。';
    case 'text_to_speech': return '音声を作成しています。';
    case 'video_analyze': return '動画を確認しています。';
    case 'video_generate': return '動画を生成しています。';
    case 'computer_use': return '画面を操作しています。';
    case 'manage_connections': return '連携設定を確認しています。';
    case 'tool_search': case 'tool_describe': return '利用できるツールを探しています。';
    case 'send_message': case 'message_agent': return 'メッセージを送信しています。';
    case 'react_to_message': return 'リアクションを送信しています。';
    case 'mixture_of_agents': return '複数の視点で検討しています。';
    case 'clarify': return '質問を準備しています。';
    case 'read_terminal': return '実行ログを確認しています。';
    case 'close_terminal': return 'ターミナルを閉じています。';
    case 'desktop_project': return 'プロジェクトを確認しています。';
    default:
      if (name.startsWith('browser_')) return 'ブラウザを操作しています。';
      if (name.startsWith('kanban_')) return /^kanban_(list|show|get|read|search|attachments)(_|$)/.test(name)
        ? 'ボードを確認しています。' : 'タスクを更新しています。';
      return unknown;
  }
}

export function liveStatusText(l: Live): string {
  if (l.compacting) return '会話を整理しています。';
  if (l.generating) return toolStatusText(l.generating);
  const tool = l.tools.findLast((t) => t.text);
  let text = tool?.text ?? (l.subagents.length ? delegate : generic);
  if (text === delegate) {
    const child = l.subagents.findLast((s) => s.text)?.text;
    if (child && child !== unknown && child !== delegate) text = `別のエージェントが${/^[A-Za-z]/.test(child) ? ' ' : ''}${child}`;
  }
  return tool?.percent == null ? text : `${text.slice(0, -1)}（${tool.percent}%）。`;
}

export type Shown = { text: string; since: number; wakeAt?: number };
const minimum = 1000, grace = 700;

/** Evaluated on a target change. The timer applies only that target, and is cancelled on change/unmount. */
export function steadyStatus(shown: Shown, target: string, now: number): Shown {
  if (shown.text === target) return shown;
  const wakeAt = Math.max(shown.since + minimum, target === generic ? now + grace : now);
  return wakeAt > now ? { ...shown, wakeAt } : { text: target, since: now };
}
