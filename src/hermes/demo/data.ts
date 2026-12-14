import type { CanonicalPendingPrompt, RuntimeDescribeResult } from '../vendor/gateway-contract.generated';

export const runtime: RuntimeDescribeResult = {
  instance_id: 'demo', profile_id: 'demo/profiles/default', authority_epoch: 1, capabilities: [],
  session_create: { sources: ['gui'], parameters: [] },
};
export const model = 'Luna Mini', provider = 'moon-demo';
export const bots = [
  ['default', 'ルナ', '月面図書館の案内役です。'],
  ['research-bot', 'リサーチ係', '架空の星の観測記録を整理します。'],
  ['daily-helper', 'おたより係', '月面基地の朝の予定をまとめます。'],
];
export const jobName = '[bot:daily-helper] 朝の基地だより';
export const now = () => Math.floor(Date.now() / 1000);
const message = (role: string, text: string, row_id: number, timestamp: number, submission_id?: string) => ({
  row_kind: 'message', role, text, row_id, timestamp, display_metadata: submission_id ? { submission_id } : undefined,
});
export function conversation(id: string, title: string, texts: string[], profile = 'default', hidden = false, age = 0) {
  const started_at = now() - age;
  const messages = texts.map((text, i) => message(i % 2 ? 'assistant' : 'user', text, i + 1, started_at + i));
  return {
    id, profile, title, hidden, started_at, messages, model, pinned: false, archived: false, revision: 1,
    generation: 1, seq: 0, prompt: null as CanonicalPendingPrompt | null, admission: '',
    append(role: string, text: string, submission?: string) {
      messages.push(message(role, text, messages.length + 1, now(), submission));
      this.revision++;
    },
  };
}
export type Conversation = ReturnType<typeof conversation>;
export function fixtures() {
  const approval = conversation('demo-approval', '星見会の予定を登録', ['月面基地のカレンダーに星見会を追加して。'], 'default', false, 120);
  approval.prompt = { kind: 'approval', prompt_id: 'demo-calendar', execution_generation: 1, choices: ['once', 'deny'],
    command: 'demo_calendar.add("星見会")', description: '架空のカレンダーに「星見会」を追加します。実際の予定は変更されません。' };
  const chats = [
    approval,
    conversation('demo-books', '月面図書館のおすすめ', ['星の絵本を探しています。', '『ほうき星の郵便屋さん』はいかがですか？ 月面図書館の新刊です。'], 'default', false, 600),
    conversation('demo-picnic', '星空ピクニック', ['持ち物を教えて。', '星図、月の石のランタン、温かいココアを用意しましょう。'], 'default', false, 86400),
    conversation('bot-default', '案内所', ['ここはどこ？', '月面図書館へようこそ。架空のデータでチャットを試せます。'], 'default', true, 900),
    conversation('bot-research-bot', '観測日誌', ['わたあめ星の色は？', '夜明けには淡い桃色に見えます。'], 'research-bot', true, 800),
    conversation('bot-daily-helper', '朝の予定', ['今日の予定は？', '朝の点検の後、星見会の準備です。'], 'daily-helper', true, 700),
    conversation('demo-run', jobName, ['予定をまとめて。', '午前は月面車の点検、午後は星見会の準備です。'], 'daily-helper', true, 3600),
  ];
  return new Map(chats.map(c => [c.id, c]));
}
