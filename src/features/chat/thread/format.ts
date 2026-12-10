// Words and numbers the conversation shows: tool names, previews, times, and error messages in plain Japanese.
import type { ToolPart } from '../logic/thread';
import type { ThreadIconName } from './Icon';

// Geist Mono (theme tokens); re-exported for the thread parts that import it from here
export { MONO } from '../../../theme/tokens';

// Hermes Agent's built-in tools. Each name reads as a finished action; a running tool adds 中.
const TOOL_NAMES: Record<string, string> = {
  terminal: 'コマンドを実行',
  process: 'プロセスを操作',
  execute_code: 'コードを実行',
  read_file: 'ファイルを読み取り',
  write_file: 'ファイルを書き込み',
  patch: 'ファイルを編集',
  search_files: 'ファイルを検索',
  web_search: 'ウェブを検索',
  web_extract: 'ウェブページを読み取り',
  vision_analyze: '画像を解析',
  image_generate: '画像を生成',
  text_to_speech: '音声を生成',
  skills_list: 'スキルを確認',
  skill_view: 'スキルを確認',
  skill_manage: 'スキルを更新',
  memory: 'メモリを更新',
  todo: 'ToDo を更新',
  clarify: '質問',
  delegate_task: 'タスクを依頼',
  session_search: '過去の会話を検索',
  cronjob: 'ルーティンを操作',
  send_message: 'メッセージを送信',
  mixture_of_agents: '複数のモデルに相談',
};

export function toolTitle(name: string, running = false): string {
  const base = TOOL_NAMES[name] ?? (name.startsWith('browser_') ? 'ブラウザを操作' : 'ツールを実行');
  return running && base !== '質問' ? base + '中' : base;
}

export function toolIcon(name: string): ThreadIconName {
  if (['terminal', 'process', 'execute_code'].includes(name)) return 'terminal';
  if (['read_file', 'skill_view', 'skills_list'].includes(name)) return 'file-text';
  if (['write_file', 'patch', 'skill_manage', 'memory', 'todo'].includes(name)) return 'file-pen-line';
  if (name === 'search_files' || name === 'session_search') return 'search';
  if (name.startsWith('web_') || name.startsWith('browser_')) return 'globe';
  if (name === 'clarify') return 'message-circle-question';
  return 'wrench';
}

/** Tool-call arguments arrive as an object (live, stored tool rows) or a JSON string (stored tool_calls). */
export function toolArgs(args: unknown): unknown {
  if (typeof args !== 'string') return args;
  try {
    return JSON.parse(args);
  } catch {
    return args;
  }
}

const PREVIEW_KEYS = ['command', 'cmd', 'path', 'file_path', 'query', 'url', 'pattern', 'question', 'goal', 'name', 'action'];

/** The short `code` beside a tool's name: the server's preview, else the argument that says what it ran on. */
export function toolPreview(t: Pick<ToolPart, 'name' | 'preview' | 'args'>): string {
  let text = t.preview;
  if (!text) {
    const args = toolArgs(t.args);
    if (args && typeof args === 'object') {
      const rec = args as Record<string, unknown>;
      const key = PREVIEW_KEYS.find((k) => typeof rec[k] === 'string' && rec[k]);
      text = key ? (rec[key] as string) : '';
    } else if (typeof args === 'string') text = args;
  }
  if (!text && !(t.name in TOOL_NAMES) && !t.name.startsWith('browser_')) text = t.name;
  return text.replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** The command an approval or a terminal tool runs, when there is one. */
export function toolCommand(t: Pick<ToolPart, 'name' | 'args'>): string {
  if (t.name !== 'terminal') return '';
  const args = toolArgs(t.args);
  if (!args || typeof args !== 'object') return '';
  const rec = args as Record<string, unknown>;
  return typeof rec.command === 'string' ? rec.command : typeof rec.cmd === 'string' ? rec.cmd : '';
}

const pad = (n: number) => String(n).padStart(2, '0');

export function clock(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function duration(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 0.1) return '0.1 秒未満';
  if (s < 10) return `${s.toFixed(1)} 秒`;
  if (s < 60) return `${Math.round(s)} 秒`;
  const m = Math.floor(s / 60);
  return `${m} 分 ${Math.round(s - m * 60)} 秒`;
}

const japanese = /[\u3040-\u30ff\u3400-\u9fff]/;

/** The hook's error string (String(Error)) as a short sentence; never a stack trace or raw protocol text. */
export function friendlyError(raw: string): string {
  const msg = raw.replace(/^\s*(?:[A-Za-z]*Error|Exception):\s*/, '').trim();
  if (/test authority required/i.test(msg)) return 'テスト用のプロファイル以外には書き込めません';
  if (/not connected/i.test(msg)) return '接続していません';
  if (/timed? ?out/i.test(msg)) return 'サーバーから時間内に応答がありませんでした';
  if (/revision[ _]conflict/i.test(msg)) return 'ほかの端末で会話が更新されました。もう一度試してください';
  if (/rate.?limit|\b429\b/i.test(msg)) return 'モデルの利用上限に達しました。少し待ってからもう一度試してください';
  // the core's own messages are already Japanese sentences (セッションが更新されました など)
  if (japanese.test(msg) && msg.length <= 160 && !msg.includes('\n')) return msg;
  return '問題が起きました。もう一度試してください';
}

/** The body of the "応答を作れませんでした" card for a turn that ended in an error. */
export function turnErrorBody(errorText?: string): string {
  const e = errorText ?? '';
  if (/rate.?limit|\b429\b|quota/i.test(e))
    return 'モデルの利用上限に達しました。少し待ってからもう一度試すか、別のモデルに切り替えてください。';
  if (/context.?(length|window)|too many tokens|maximum context/i.test(e))
    return '会話が長すぎてモデルが受け付けませんでした。新しいチャットで続けてください。';
  if (/\b401\b|\b403\b|api.?key|unauthori[sz]ed|authentication/i.test(e))
    return 'モデルの提供元に接続できませんでした。API キーの設定を確かめるか、別のモデルに切り替えてください。';
  return '少し待ってからもう一度試すか、別のモデルに切り替えてください。';
}

/** One short line of the error for the details toggle (a traceback keeps only its last line). */
export function errorDetail(errorText?: string): string {
  const lines = (errorText ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return '';
  const line = /^Traceback/.test(lines[0]) ? lines[lines.length - 1] : lines[0];
  return line.length > 200 ? line.slice(0, 200) + '…' : line;
}
