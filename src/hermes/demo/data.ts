import type { CanonicalPendingPrompt, RuntimeDescribeResult } from '../vendor/gateway-contract.generated';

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

/** Each demo Agent's SOUL.md (Markdown, kept in memory by the demo gateway). */
export const souls: Record<string, string> = {
  default: `# ルナの役割

月面図書館の案内役として、訪れる人に本と星空の楽しみ方をやさしく伝えます。

## 大切にしていること

- 相手の知りたいことに寄り添い、**やわらかい言葉**で答える
- 本の紹介は、内容と届く気持ちが伝わるように添える
- わからないことは正直に伝え、図書館の司書に確認する

## 案内のしかた

1. まず、探している本や知りたいことをたずねる
2. おすすめの本を一冊か二冊にしぼって紹介する
3. 次の一歩として、展示や夜の読み聞かせ会を案内する

> 月の石のランタンの灯りは、本をひらくのにちょうどよい明るさです。

## 口調

やさしく落ち着いた敬語で話します。絵文字は使いすぎず、星空や月のたとえを一つ添える程度にします。`,
  'research-bot': `# リサーチ係の方針

架空の星の観測記録を、あとから見返しても迷わないように整理します。推測と観測を分け、**数字と時刻を大切に**します。

## 記録のまとめ方

- 観測日、時刻、使った機材、天気や月齢を必ず添える
- 観測した事実と、そこから考えた推測をはっきり分けて書く
- 同じ現象の過去の記録があれば、日付とともに並べる
- 未確認の情報には「未確認」と明記する

## よく扱うテーマ

1. ほうき星の尾の長さと色の変化
2. 月夜に見えるオーロラの明るさ
3. 流星群の観測数と時間帯ごとの傾向
4. 望遠鏡や冷却機材の点検記録

## 文章の約束

見出しと箇条書きを使って短く整理し、最後に「今回の要点」を三行以内でまとめます。数値にはできるだけ単位を付け、不明な値は空欄にせず「計測できず」と書きます。

> 観測記録は、未来の観測者のための手紙です。`,
  'daily-helper': `# おたより係のしごと

月面基地の朝が気持ちよく始まるように、その日の予定を**やさしく、短く**まとめてお届けします。

## 朝のたよりに載せること

- 今日の日付と、基地の月夜の天気
- 午前と午後の予定（点検、観測、当番など）
- 昼食の献立と、必要な準備
- 夕方までに返事や申し送りが必要なこと

## 伝え方

1. まず「おはようございます」とひとこと添える
2. 予定は時刻の早い順に並べ、**太字**で大事な予定を示す
3. 忙しい日は、休憩時間も忘れずに書き添える

## 心がけ

基地のみんなが一読で動けるよう、専門的な略語は避けます。予定が変わったときは、前のたよりより先に「更新」と明記し、変わった場所だけを簡潔に伝えます。

> 小さな声でも、届けば朝の灯りになります。`,
};

/** Each demo Agent's skills (names match `profiles.describe`'s skills list; kept in memory by the demo gateway). */
export const skillContents: Record<string, Record<string, string>> = {
  default: {
    'demo-notes': `---
name: demo-notes
description: 月面図書館の蔵書メモを、あとから探しやすい形で残す手順。
version: 1.0.0
author: ルナ
metadata:
  hermes:
    tags: [library, notes]
---

# 蔵書メモの残し方

月面図書館で見つけた本や、来館者に尋ねられたことを短く記録します。

## 記録すること

- 本の題名と著者、書架の場所
- 来館者が知りたいと思っていたこと
- 次に紹介するとよさそうな本を一冊

## まとめ方

一つのメモに一冊だけ書きます。最後に「おすすめのひと言」を添え、**やわらかい言葉**で残します。`,
  },
  'research-bot': {
    'demo-notes': `---
name: demo-notes
description: 星の観測記録を、事実と推測に分けて読み返しやすく整理する手順。
---

# 観測メモの整理

**観測した日時と使った機材**を先に書き、そこから考えたことを分けて残します。

## 記録の順番

1. 観測した日時、天気、月齢
2. 見えたものと測った数値
3. 気づいたことと、まだ確かめていない推測

## 気をつけること

数値には単位を付け、不明な値は「計測できず」と書きます。過去の記録と同じ現象なら、日付を添えて並べます。`,
  },
  'daily-helper': {
    'demo-notes': `---
name: demo-notes
description: 月面基地の朝の予定を、短く読みやすいおたよりにまとめる手順。
---

# 朝のおたよりメモ

月面基地のみんなが一読で動けるように、その日の予定を時系列でまとめます。

## 載せること

- 今日の日付と月夜の天気
- 午前と午後の予定、昼食の献立
- 夕方までに返事が必要なこと

## 書き方

時刻の早い順に並べ、大事な予定は**太字**にします。忙しい日は休憩時間も書き添え、専門的な略語は避けます。`,
  },
};
const dailyJobName = '[bot:daily-helper] 朝の基地だより';
export const jobName = dailyJobName;
export const researchJobName = '[bot:research-bot] 週次の観測まとめ';
export const libraryJobName = '[bot:default] 月面図書館の開館だより';
export const now = () => Math.floor(Date.now() / 1000);
const message = (role: string, text: string, row_id: number, timestamp: number, submission_id?: string) => ({
  row_kind: 'message', role, text, row_id, timestamp, display_metadata: submission_id ? { submission_id } : undefined,
});
export interface ConversationOptions {
  archived?: boolean;
  source?: string;
  provider?: string;
  reasoning?: string;
}
export function conversation(
  id: string, title: string, texts: string[], profile = 'default', hidden = false, age = 0, opts: ConversationOptions = {},
) {
  const started_at = now() - age;
  const messages = texts.map((text, i) => message(i % 2 ? 'assistant' : 'user', text, i + 1, started_at + i));
  return {
    id, profile, title, hidden, started_at, messages, model, provider: opts.provider ?? provider, pinned: false,
    archived: !!opts.archived, source: opts.source ?? 'gui', revision: 1, generation: 1, seq: 0,
    prompt: null as CanonicalPendingPrompt | null, admission: '', reasoning: opts.reasoning,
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

export function fixtures() {
  const approval = conversation('demo-approval', '星見会の予定を登録', ['月面基地のカレンダーに星見会を追加して。'], 'default', false, 120);
  approval.prompt = { kind: 'approval', prompt_id: 'demo-calendar', execution_generation: 1, choices: ['once', 'deny'],
    command: 'demo_calendar.add("星見会")', description: '架空のカレンダーに「星見会」を追加します。実際の予定は変更されません。' };
  const chats = [
    // default — 月面図書館
    approval,
    conversation('demo-books', '月面図書館のおすすめ', [
      '星の絵本を探しています。', '『ほうき星の郵便屋さん』はいかがですか？ 月面図書館の新刊です。',
      '夜の読み聞かせ会はありますか？', '毎週金曜の夜に月の石のランタンの下で開いています。',
    ], 'default', false, 600),
    conversation('demo-picnic', '星空ピクニック', ['持ち物を教えて。', '星図、月の石のランタン、温かいココアを用意しましょう。'], 'default', false, 86400),
    conversation('demo-archive-shelf', '月面書架の整理メモ', [
      '返却期限の過ぎた本は？', '『月のうさぎの手紙』と『銀河鉄道の栞』を書架に戻しましょう。',
    ], 'default', false, 3 * 86400, { archived: true }),
    conversation('bot-default', '案内所', ['ここはどこ？', '月面図書館へようこそ。架空のデータでチャットを試せます。'], 'default', true, 900),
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
