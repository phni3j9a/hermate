import type { CanonicalPendingPrompt, RuntimeDescribeResult, TranscriptMessage } from '../vendor/gateway-contract.generated';

export const runtime: RuntimeDescribeResult = {
  instance_id: 'demo', profile_id: 'demo/profiles/default', authority_epoch: 1, capabilities: [],
  session_create: { sources: ['gui'], parameters: [] },
};
export const model = 'Luna Mini', provider = 'moon-demo';
export const bots: [name: string, displayName: string, description: string][] = [
  ['default', 'ルナ', '月面図書館の案内役です。'],
  ['research-bot', 'リサーチ係', '架空の星の観測記録を整理します。'],
  ['daily-helper', 'おたより係', '月面基地の朝の予定をまとめます。'],
];
const dailyJobName = '[bot:daily-helper] 朝の基地だより';
export const jobName = dailyJobName;
export const researchJobName = '[bot:research-bot] 週次の観測まとめ';
export const libraryJobName = '[bot:default] 月面図書館の開館だより';
export const now = () => Math.floor(Date.now() / 1000);
const message = (role: string, text: string, row_id: number, timestamp: number, submission_id?: string): DemoRow => ({
  row_kind: 'message', role, text, row_id, timestamp, display_metadata: submission_id ? { submission_id } : undefined,
});
export type DemoRow = TranscriptMessage & { row_kind: string; role: string; row_id: number; timestamp: number };
export type DemoRowFields = { role: string; row_kind?: string; timestamp?: number; [key: string]: unknown };
/** Append a transcript row with the next sequential row_id (branches and paging rely on the numbering). */
export function appendRow(c: { messages: DemoRow[]; revision: number }, fields: DemoRowFields): DemoRow {
  const row_id = c.messages.reduce((max, m) => Math.max(max, m.row_id), 0) + 1;
  const { row_kind = 'message', timestamp = now(), ...rest } = fields;
  const row = { row_kind, ...rest, row_id, timestamp } as DemoRow;
  c.messages.push(row);
  c.revision++;
  return row;
}
export interface ConversationOptions {
  archived?: boolean;
  source?: string;
  provider?: string;
  reasoning?: string;
  serviceTier?: string;
  yolo?: boolean;
  cwd?: string;
}
const profileCwd: Record<string, string> = {
  default: '/demo/moon-library',
  'research-bot': '/demo/observatory',
  'daily-helper': '/demo/base-kitchen',
};
export function conversation(
  id: string, title: string, texts: string[], profile = 'default', hidden = false, age = 0, opts: ConversationOptions = {},
) {
  const started_at = now() - age;
  const messages: DemoRow[] = texts.map((text, i) => message(i % 2 ? 'assistant' : 'user', text, i + 1, started_at + i));
  return {
    id, profile, title, hidden, started_at, messages, model, provider: opts.provider ?? provider, pinned: false,
    archived: !!opts.archived, source: opts.source ?? 'gui', cwd: opts.cwd ?? profileCwd[profile] ?? '/demo/moon-library',
    revision: 1, generation: 1, seq: 0,
    prompt: null as CanonicalPendingPrompt | null, admission: '', reasoning: opts.reasoning,
    serviceTier: opts.serviceTier ?? 'normal', yolo: !!opts.yolo,
    append(role: string, text: string, submission?: string) {
      const next = messages.reduce((max, m) => Math.max(max, m.row_id), 0) + 1;
      messages.push(message(role, text, next, now(), submission));
      this.revision++;
    },
  };
}
export type Conversation = ReturnType<typeof conversation>;

export interface DemoJobFixture {
  id: string;
  profile: string;
  name: string;
  schedule: { kind: string; expr: string };
  prompt: string;
  deliver: string;
  runId: string;
  repeat: { times: number | null; completed: number };
}
export const jobFixtures: DemoJobFixture[] = [
  { id: 'demo-morning', profile: 'daily-helper', name: dailyJobName, schedule: { kind: 'cron', expr: '0 8 * * *' },
    prompt: '予定をまとめて。', deliver: 'bot-chat,inbox', runId: 'demo-run', repeat: { times: null, completed: 0 } },
  { id: 'demo-research-weekly', profile: 'research-bot', name: researchJobName, schedule: { kind: 'cron', expr: '0 18 * * 5' },
    prompt: '今週の観測記録をまとめて。', deliver: 'bot-chat,inbox', runId: 'demo-research-run', repeat: { times: null, completed: 0 } },
  { id: 'demo-library-notice', profile: 'default', name: libraryJobName, schedule: { kind: 'cron', expr: '30 9 * * 1' },
    prompt: '今週の開館予定をまとめて。', deliver: 'bot-chat,inbox', runId: 'demo-library-run', repeat: { times: null, completed: 0 } },
];
export interface DemoInboxFixture {
  session_id: string;
  job_id: string;
  job_name: string;
  profile: string;
  unread: boolean;
}
export const inboxFixtures: DemoInboxFixture[] = [
  { session_id: 'demo-run', job_id: 'demo-morning', job_name: dailyJobName, profile: 'daily-helper', unread: true },
  { session_id: 'demo-research-run', job_id: 'demo-research-weekly', job_name: researchJobName, profile: 'research-bot', unread: true },
  { session_id: 'demo-library-run', job_id: 'demo-library-notice', job_name: libraryJobName, profile: 'default', unread: false },
];

// #184: per-profile plugin fixtures for `plugins.manage` (fresh arrays per profile; toggles mutate one profile).
export interface DemoPluginRow {
  name: string;
  key: string;
  version: string;
  description: string;
  source: string;
  status: string;
  portable: boolean;
  install_dir: string;
  has_desktop_half: boolean;
  servers: { name: string; state: string; sentence: string }[];
  tools: string[];
  update_available: boolean;
}

const DEMO_PLUGIN_SEEDS: readonly Omit<DemoPluginRow, 'install_dir'>[] = [
  { name: 'moon-library-kit', key: 'moon-library-kit', version: '1.2.0',
    description: '月面図書館の蔵書検索と金曜の読み聞かせ会の案内を追加します。', source: 'bundled',
    status: 'enabled', portable: false, has_desktop_half: false, servers: [],
    tools: ['library_search'], update_available: false },
  { name: 'observatory-log', key: 'observatory-log', version: '0.9.3',
    description: '月面天文台の観測記録を保存し、星図のメモをまとめます。', source: 'bundled',
    status: 'enabled', portable: false, has_desktop_half: false, servers: [],
    tools: ['observation_log', 'star_chart'], update_available: false },
  { name: 'kitchen-timer', key: 'kitchen-timer', version: '1.0.1',
    description: '月面基地の調理タイマーと朝の献立メモを追加します。', source: 'bundled',
    status: 'not enabled', portable: false, has_desktop_half: false,
    servers: [{ name: 'kitchen', state: 'no_interactive_session', sentence: '調理タイマーはまだ有効になっていません。' }],
    tools: ['kitchen_timer'], update_available: false },
  { name: 'slack-bridge', key: 'slack-bridge', version: '2.1.0',
    description: 'Slack のメンションを通知と受信トレイへ転送します。', source: 'user',
    status: 'enabled', portable: false, has_desktop_half: false, servers: [],
    tools: ['slack_notify'], update_available: false },
  { name: 'notion-sync', key: 'notion-sync', version: '1.4.2',
    description: 'Notion のメモを取り込んで会話から参照できるようにします。', source: 'user',
    status: 'disabled', portable: false, has_desktop_half: false, servers: [],
    tools: ['notion_search', 'notion_read'], update_available: true },
  { name: 'star-chart-viewer', key: 'star-chart-viewer', version: '0.4.0',
    description: '星図をチャット内に表示するサンプルのエントリープラグインです。', source: 'entrypoint',
    status: 'enabled', portable: false, has_desktop_half: false, servers: [],
    tools: ['render_star_chart'], update_available: false },
];

/** Fresh mutable plugin rows for one demo profile. */
export function demoPluginFixtures(): DemoPluginRow[] {
  return DEMO_PLUGIN_SEEDS.map((plugin) => ({
    ...plugin,
    servers: plugin.servers.map((server) => ({ ...server })),
    tools: [...plugin.tools],
    install_dir: plugin.source === 'bundled'
      ? `demo/plugins/bundled/${plugin.key}` : `demo/plugins/user/${plugin.key}`,
  }));
}


export function fixtures() {
  const approval = conversation('demo-approval', '星見会の予定を登録', ['月面基地のカレンダーに星見会を追加して。'], 'default', false, 120);
  approval.prompt = { kind: 'approval', prompt_id: 'demo-calendar', execution_generation: 1, choices: ['once', 'deny'],
    command: 'demo_calendar.add("星見会")', description: '架空のカレンダーに「星見会」を追加します。実際の予定は変更されません。' };
  // #168: the default Agent's canonical history includes reasoning and one succeeded and one failed tool call.
  const guide = conversation('bot-default', '案内所', ['ここはどこ？', '月面図書館へようこそ。架空のデータでチャットを試せます。'], 'default', true, 900);
  appendRow(guide, { role: 'user', text: '金曜の夜の催しを調べて。' });
  appendRow(guide, { role: 'assistant', text: '', reasoning: '月面図書館の案内板と蔵書目録を確認して、金曜の催しをまとめます。', tool_calls: [
    { id: 'demo-guide-read', function: { name: 'read_file', arguments: JSON.stringify({ path: '月面図書館/案内.md' }) } },
    { id: 'demo-guide-missing', function: { name: 'terminal', arguments: JSON.stringify({ command: 'cat /moon/library/閉架目録.txt' }) } },
  ] });
  appendRow(guide, { role: 'tool', tool_call_id: 'demo-guide-read', name: 'read_file', context: '案内板を確認',
    args: { path: '月面図書館/案内.md' }, text: '月面図書館は毎週金曜の夜に読み聞かせ会を開いています。' });
  appendRow(guide, { role: 'tool', tool_call_id: 'demo-guide-missing', name: 'terminal', context: '閉架目録を確認',
    args: { command: 'cat /moon/library/閉架目録.txt' }, text: '閉架目録は見つかりませんでした', is_error: true, exit_code: 2 });
  appendRow(guide, { role: 'assistant', text: '金曜の夜は、月の石のランタンの下で読み聞かせ会が開かれます。閉架目録は見つかりませんでした。\n\nMEDIA:/demo/moon-library/reading-room/friday-reading.pdf' });
  // #182: a successful memory tool call in history so the inline "記憶を更新しました" note is demoable.
  const picnic = conversation('demo-picnic', '星空ピクニック', ['持ち物を教えて。', '星図、月の石のランタン、温かいココアを用意しましょう。'], 'default', false, 86400);
  const picnicMemoryArgs = {
    target: 'memory',
    operations: [{ action: 'add', content: '星空ピクニックの持ち物は、星図・月の石のランタン・温かいココア。' }],
  };
  appendRow(picnic, { role: 'assistant', text: '', timestamp: picnic.started_at + 2, tool_calls: [
    { id: 'demo-picnic-memory', function: { name: 'memory', arguments: JSON.stringify(picnicMemoryArgs) } },
  ] });
  appendRow(picnic, { role: 'tool', tool_call_id: 'demo-picnic-memory', name: 'memory', context: '持ち物メモを保存',
    args: picnicMemoryArgs, timestamp: picnic.started_at + 3, text: JSON.stringify({ success: true, done: true, target: 'memory',
      message: 'Entry added.', entry_count: 4, usage: { memory: 62 }, note: 'Write saved.' }) });
  appendRow(picnic, { role: 'assistant', text: '持ち物をメモに保存しました。', timestamp: picnic.started_at + 4 });
  // #184: assistant message containing every artifact kind the Artifacts hub derives in demo mode.
  const artifactsShowcase = conversation('demo-artifacts', '成果物サンプル', [
    'サンプルのファイル・画像・コード・データ・リンクをまとめて。',
    [
      '月面図書館の案内資料と観測データのサンプルです。',
      '',
      'MEDIA:/demo/moon-library/monthly-guide.pdf',
      'MEDIA:/demo/moon-library/star-map.png',
      'MEDIA:/demo/observatory/observations.csv',
      '',
      '```python',
      'def greet(name: str) -> str:',
      '    return f"こんにちは、{name}さん"',
      '```',
      '',
      '```json',
      '{"theme": "moon", "readings": 3}',
      '```',
      '',
      '詳しくは[月面天文台の観測記録](https://observatory.example.org/moon-map)と https://observatory.example.org/notes をご覧ください。',
    ].join('\n'),
  ], 'default', false, 12 * 86400);
  const chats = [
    // default — 月面図書館
    approval,
    conversation('demo-books', '月面図書館のおすすめ', [
      '星の絵本を探しています。', '『ほうき星の郵便屋さん』はいかがですか？ 月面図書館の新刊です。',
      '夜の読み聞かせ会はありますか？', '毎週金曜の夜に月の石のランタンの下で開いています。',
    ], 'default', false, 600),
    picnic,
    artifactsShowcase,
    conversation('demo-archive-shelf', '月面書架の整理メモ', [
      '返却期限の過ぎた本は？', '『月のうさぎの手紙』と『銀河鉄道の栞』を書架に戻しましょう。',
    ], 'default', false, 3 * 86400, { archived: true }),
    guide,
    // research-bot — 架空の星の観測記録
    conversation('bot-research-bot', '観測日誌', ['わたあめ星の色は？', '夜明けには淡い桃色に見えます。'], 'research-bot', true, 800),
    conversation('demo-research-comet', 'ほうき星の観測メモ', [
      '昨夜のほうき星の尾はどれくらい？', '月面望遠鏡では尾が三日月の幅まで伸びて見えました。',
      '観測に使う機材は？', '冷却した月面望遠鏡と星図アプリを使いました。',
    ], 'research-bot', false, 1200),
    conversation('demo-research-aurora', '月夜のオーロラ調査', [
      '月面基地からオーロラは見える？', '架空の月夜には淡い緑の光のカーテンが現れます。',
    ], 'research-bot', false, 7200),
    conversation('demo-research-archive', '去年の流星群レポート', [
      '流星群の観測結果をまとめて。', '一晩で四十二個の流星を記録しました。',
    ], 'research-bot', false, 10 * 86400, { archived: true }),
    // daily-helper — 月面基地の朝の予定
    conversation('bot-daily-helper', '朝の予定', ['今日の予定は？', '朝の点検の後、星見会の準備です。'], 'daily-helper', true, 700),
    conversation('demo-helper-bento', 'お弁当の献立メモ', [
      '月面基地の昼食は何にする？', '星のかたちのパンと月面スープはいかがでしょう。',
    ], 'daily-helper', false, 3600),
    conversation('demo-helper-shifts', 'シフト表の相談', [
      '週末の当番を交代できる？', '土曜は観測係、日曜は図書館係にお願いできます。',
    ], 'daily-helper', false, 2 * 86400),
    conversation('demo-helper-archive', '先月の点検メモ', [
      '先月の設備点検の結果は？', '空気循環と照明はすべて正常でした。',
    ], 'daily-helper', false, 20 * 86400, { archived: true }),
    // routine runs (cron sessions are hidden from the session lists and Inbox entries point at their results)
    conversation('demo-run', dailyJobName, ['予定をまとめて。', '午前は月面車の点検、午後は星見会の準備です。'], 'daily-helper', true, 3600, { source: 'cron' }),
    conversation('demo-research-run', researchJobName, [
      '今週の観測記録をまとめて。', '今週はほうき星を三回、月夜のオーロラを一度観測しました。',
    ], 'research-bot', true, 4 * 3600, { source: 'cron' }),
    conversation('demo-library-run', libraryJobName, [
      '今週の開館予定をまとめて。', '月曜は休館、火曜から金曜は星の絵本コーナーを開放します。',
    ], 'default', true, 5 * 3600, { source: 'cron' }),
  ];
  return new Map(chats.map(c => [c.id, c]));
}
