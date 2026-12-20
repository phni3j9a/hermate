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
/** Each demo Agent's learning-graph skills (skill nodes and their declared related_skills links). */
export interface DemoLearningSkillFixture {
  name: string;
  category: string;
  content: string;
  related: string[];
  /** Demo graph metadata (seconds before now, usage count, lifecycle state, provenance, pin). */
  age?: number;
  useCount?: number;
  state?: string;
  createdBy?: string | null;
  pinned?: boolean;
}

/** Each demo Agent's MEMORY.md / USER.md entries (the §-delimited memory store). */
export interface DemoMemoryFixture {
  memory: string[];
  profile: string[];
  /** Seconds before now for each entry, parallel to `memory` / `profile` (drives recency rings). */
  memoryAges?: number[];
  profileAges?: number[];
  skills: DemoLearningSkillFixture[];
}

const demoLearningSkill = (
  name: string, category: string, description: string, body: string, related: string[],
): DemoLearningSkillFixture => ({
  name, category, related,
  content: `---\nname: ${name}\ndescription: ${description}\ncategory: ${category}\n---\n\n# ${description}\n\n${body}`,
});

const DEMO_DAY = 86_400;

export const memoryFixtures: Record<string, DemoMemoryFixture> = {
  default: {
    memory: [
      '月面図書館の開館時間は毎日 10:00〜18:00（月曜休館）。金曜の夜は 19:00 から星の読み聞かせ会を開く。',
      '星空ピクニックの持ち物は、星図・月の石のランタン・温かいココア。reading-aloud の回は、読み終えた絵本も一緒に返す。',
      '案内ツアーは星図コーナーから始めると館内の移動が少ない。閉架書庫の鍵は司書室の棚にある（library-guide 参照）。',
    ],
    memoryAges: [2 * DEMO_DAY, 12 * DEMO_DAY, 38 * DEMO_DAY],
    profile: [
      '利用者は日本語で話し、やわらかく簡潔な案内を好む。',
      '星の絵本と月面のお菓子（特に月見だんご）が好き。',
    ],
    profileAges: [7 * DEMO_DAY, 55 * DEMO_DAY],
    skills: [
      { name: 'demo-notes', category: 'library', related: ['library-guide', 'reading-aloud'],
        content: skillContents.default['demo-notes'],
        age: 4 * DEMO_DAY, useCount: 6, state: 'active', createdBy: 'agent', pinned: true },
      { ...demoLearningSkill('library-guide', 'library', '月面図書館の館内案内手順',
        '来館者にはまず星図コーナーを案内し、金曜の夜の読み聞かせ会は 19:00 開始と伝える。\n閉架書庫は司書室で鍵を借りる。',
        ['demo-notes', 'reading-aloud']),
        age: 21 * DEMO_DAY, useCount: 3, state: 'active', createdBy: 'agent' },
      { ...demoLearningSkill('reading-aloud', 'events', '星の絵本の読み聞かせ会',
        '月の石のランタンの下で星の絵本を読む。持ち物は星図と温かいココア。\n読み終えたら星図コーナーへ案内する。',
        ['library-guide']),
        age: 47 * DEMO_DAY, useCount: 1, state: 'stale', createdBy: 'learn' },
      { ...demoLearningSkill('closed-stack-map', 'library', '閉架書庫の棚をたどる手順',
        '閉架書庫の鍵は司書室の棚にある。返却期限の過ぎた本は棚の番号順に戻す。',
        ['library-guide']),
        age: 84 * DEMO_DAY, useCount: 0, state: 'archived', createdBy: 'agent' },
    ],
  },
  'research-bot': {
    memory: [
      'ほうき星の尾は夕方より深夜のほうが長く見える。観測時刻と月齢を必ず記録する。',
      '月夜のオーロラは肉眼では淡く、長秒露光で緑色がはっきり写る。',
      '流星群の観測数は時間帯ごとに集計し、見えた数と機材を一覧にする。',
      '望遠鏡の冷却は観測開始の 30 分前に始め、結露が出たらファンを弱める。',
      '観測記録には天気と気温、風速を添え、推測は「推測」と明記する。',
      'ほうき星の尾の色の変化は、同じ露出で続けて撮ると比較しやすい。comet-tracker で一覧にまとめる。',
      '未確認の現象は「未確認」と書き、翌週の観測で確認する。',
      '観測メモの見出しは日付から始め、最後に今回の要点を三行でまとめる。observation-log の書式に合わせる。',
    ],
    memoryAges: [
      1 * DEMO_DAY, 4 * DEMO_DAY, 9 * DEMO_DAY, 16 * DEMO_DAY,
      24 * DEMO_DAY, 33 * DEMO_DAY, 48 * DEMO_DAY, 66 * DEMO_DAY,
    ],
    profile: [
      '利用者は観測の再現性を大切にし、数値と時刻の正確さを求める。',
      '推測と観測を分けて書くことを好む。',
      '報告は日本語で簡潔にまとめてほしい。',
      '観測日誌の見出しは日付と現象名の順が読みやすい。',
      '数値には単位を付け、計測できない値は「計測できず」と書く。',
      '写真は観測メモと一緒に整理し、露出時間を添える。',
      '週次のまとめでは、前週との違いを一つ挙げてほしい。demo-notes の手順で残す。',
    ],
    profileAges: [
      3 * DEMO_DAY, 6 * DEMO_DAY, 11 * DEMO_DAY, 19 * DEMO_DAY,
      29 * DEMO_DAY, 41 * DEMO_DAY, 58 * DEMO_DAY,
    ],
    skills: [
      { name: 'demo-notes', category: 'research', related: ['observation-log', 'comet-tracker'],
        content: skillContents['research-bot']['demo-notes'],
        age: 2 * DEMO_DAY, useCount: 4, state: 'active', createdBy: 'agent' },
      { ...demoLearningSkill('observation-log', 'research', '観測記録を読み返しやすく整理する手順',
        '観測した日時、天気、月齢、使った機材を先に書く。見えた数値と気づいた推測を分けて残す。',
        ['demo-notes', 'comet-tracker', 'lunar-aurora']),
        age: 8 * DEMO_DAY, useCount: 8, state: 'active', createdBy: 'agent', pinned: true },
      { ...demoLearningSkill('comet-tracker', 'research', 'ほうき星の尾の変化を追う観測手順',
        'ほうき星の尾は観測時刻と露出をそろえて撮り、長さと色の変化を一覧で比べる。',
        ['observation-log']),
        age: 27 * DEMO_DAY, useCount: 3, state: 'active', createdBy: 'learn' },
      { ...demoLearningSkill('lunar-aurora', 'research', '月夜のオーロラを記録する手順',
        '月夜のオーロラは明るさが淡いため、長秒露光と肉眼の見え方を並べて記録する。',
        ['observation-log']),
        age: 52 * DEMO_DAY, useCount: 0, state: 'stale', createdBy: 'learn' },
    ],
  },
  'daily-helper': {
    memory: [
      '朝のたよりは毎朝 7:30 までに配信し、日付と月夜の天気を最初に書く。',
      '月面基地の朝礼は 8:00 から。水曜は点検のため 30 分遅れる。',
      '昼食の献立は月曜と木曜が月面スープ、金曜は星空カレー。morning-digest の手順では献立も時刻順に並べる。',
      '夕方の申し送りは 17:00 までにまとめ、担当者の名前を添える。',
    ],
    memoryAges: [1 * DEMO_DAY, 5 * DEMO_DAY, 14 * DEMO_DAY, 31 * DEMO_DAY],
    profile: [
      '基地のみんなは一読で動ける短い朝のたよりを好む。',
      '専門的な略語は避け、時刻の早い順に予定を並べてほしい。下書きは demo-notes に残す。',
    ],
    profileAges: [9 * DEMO_DAY, 44 * DEMO_DAY],
    skills: [
      { name: 'demo-notes', category: 'morning', related: ['morning-digest'],
        content: skillContents['daily-helper']['demo-notes'],
        age: 3 * DEMO_DAY, useCount: 3, state: 'active', createdBy: 'agent', pinned: true },
      { ...demoLearningSkill('morning-digest', 'morning', '朝の予定を時系列でまとめる手順',
        '日付と月夜の天気を先頭に置き、午前と午後の予定を時刻順に並べる。昼食の献立と申し送りも添える。',
        ['demo-notes']),
        age: 36 * DEMO_DAY, useCount: 2, state: 'stale', createdBy: 'agent' },
    ],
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
