// 会話の他の画面で使う架空のデータ。タスク、ルーティン、受信トレイ、接続、保管庫、設定。

/* ---------- ルーティン ---------- */
const DAYS = ['月', '火', '水', '木', '金', '土', '日'];
// EVENTS（毎日のもの）に、詳細で使う値を足す
EVENTS.forEach((e, i) => Object.assign(e, { id: `r${i}`, kind: 'daily', to: e.m === 'letter' ? ['chat', 'inbox'] : e.m === 'garden' ? ['history'] : e.m === 'mech' ? ['inbox'] : ['chat'], failTo: 'same', tz: '', repeat: 0, times: 40 + i * 9, cont: e.m === 'research', grace: '' }));
const OTHERS = [
  { id: 'w1', m: 'research', t: '週次の観測まとめ', kind: 'weekly', h: 9, days: [0], plan: '今週の観測を集計し、前の週との違いを1つ挙げます。', done: '観測は4回。前の週より、尾の長さが平均で0.8度伸びました。', to: ['chat', 'inbox'] },
  { id: 'w2', m: 'mech', t: '月面車の定期点検', kind: 'weekly', h: 9, days: [2], plan: 'タイヤ、電池、通信の順に点検します。', done: '左の後輪だけ、溝が2mmまで減っています。', to: ['chat'] },
  { id: 'w3', m: 'money', t: '月次の締め作業', kind: 'monthly', h: 18, dom: 28, plan: 'レシートを集計し、予算との差を出します。', done: '今月は予算を1,200円下回りました。', to: ['chat', 'slack'] },
  { id: 'w4', m: 'garden', t: '温室の温度の記録', kind: 'interval', every: '30分', plan: '温度と湿度を記録し、22度から外れたら知らせます。', done: '22.1度、湿度61%でした。', to: ['history'], repeat: 200, times: 148 },
  { id: 'w5', m: 'luna', t: '朗読会の前日案内', kind: 'weekly', h: 17, days: [3], plan: '参加者に持ち物と時刻を知らせます。', done: '18人に案内を送りました。', to: ['chat'], on: false },
  { id: 'w6', m: 'letter', t: '観測会の当日リマインド', kind: 'once', at: '金曜 12:00', plan: '参加者に集合場所と持ち物を送ります。', done: '', to: ['chat'], times: 0 },
].map((e) => ({ on: true, failTo: 'same', tz: '', repeat: 0, times: 12, cont: false, grace: '', ...e }));
const ROUTINES = [...EVENTS, ...OTHERS];
const KINDS = [['once', '1回'], ['hourly', '毎時'], ['daily', '毎日'], ['weekday', '平日'], ['weekly', '毎週'], ['monthly', '毎月'], ['interval', '間隔'], ['cron', '式']];
const DEST = { chat: 'チャット', inbox: '受信トレイ', history: '実行履歴のみ', slack: 'Slack のホームチャンネル' };
// 実行履歴: ok=成功 / half=届けられなかった / bad=失敗 / run=実行中
const RUNS = [
  { id: 'n1', st: 'run', w: '今', ms: '', g: '今日' }, { id: 'n2', st: 'ok', w: '昨日 8:00', ms: '41秒', g: '今週' }, { id: 'n3', st: 'half', w: '一昨日 8:00', ms: '39秒', g: '今週', e: '送信先のサーバーに接続できませんでした' },
  { id: 'n4', st: 'bad', w: '3日前 8:00', ms: '2分 0秒', g: '今週', e: '時間内に終わりませんでした（120秒）' }, { id: 'n5', st: 'ok', w: '4日前 8:00', ms: '38秒', g: 'それ以前' }, { id: 'n6', st: 'ok', w: '5日前 8:00', ms: '44秒', g: 'それ以前' },
];
const RUNST = { run: '実行中', ok: '成功', half: '実行済み・配信に失敗', bad: '失敗' };

/* ---------- 受信トレイ ---------- */
const INBOX = [
  { id: 'i1', k: 'ask', m: 'luna', th: 0, t: '予定表に「観測会」を追加し、24人に招待を送る', w: '9:37', from: 'メインチャットで止まっています' },
  { id: 'i2', k: 'q', m: 'letter', th: 0, t: '夕方の申し送りは、誰に送りますか？', w: '8:00', from: 'メインチャットで止まっています' },
  { id: 'i3', k: 'ask', m: 'mech', room: 'room', t: '展望デッキの照明を19時に消灯する', w: '9:05', from: 'グループ「観測会準備室」' },
  { id: 'i4', k: 'secret', m: 'money', t: '通販サイトのパスワードの入力', w: '昨日', from: 'ルーティン「月次の締め作業」の途中で止まっています' },
  { id: 'r1', k: 'res', m: 'letter', t: '朝のブリーフィング', w: '8:00', un: 1, d: '午前は月面車の点検、午後は観測会の準備です。' },
  { id: 'r2', k: 'res', m: 'research', t: '週次の観測まとめ', w: '月曜', un: 1, d: '観測は4回。前の週より尾が平均0.8度伸びました。' },
  { id: 'r3', k: 'res', m: 'mech', t: '記録のバックアップ', w: '昨日', d: '今日の記録をすべて保存しました。所要時間は4分でした。' },
  { id: 'r4', k: 'res', m: 'garden', t: '温室の温度の記録', w: '今', run: 1, d: '実行中' },
];

/* ---------- タスク（Kanban） ---------- */
// サーバーでの名前: triage, todo, scheduled, ready, running, review, blocked, done, archived
const STAGES = {
  triage: ['下書き', '内容を整理すると始められます'], todo: ['先行待ち', '先行タスクの完了か、担当の決定を待っています'], scheduled: ['予約', '開始時刻を待っています'], ready: ['開始待ち', '担当がいれば、順番に開始します'],
  running: ['実行中', '実行中です'], review: ['レビュー中', 'レビュー担当が確認しています'], blocked: ['対応待ち', 'あなたの返信を待っています'], done: ['完了', '終了したタスクです'], archived: ['アーカイブ', 'アーカイブ済み'],
};
const PILES = [
  { id: 'wait', name: '対応待ち', hint: '返信すると再開します', stages: ['blocked'] },
  { id: 'run', name: '進行中', hint: '実行中です', stages: ['running', 'review'] },
  { id: 'todo', name: '未着手', hint: '順番待ちです', stages: ['ready', 'scheduled', 'todo', 'triage'] },
  { id: 'done', name: '完了', hint: '直近1週間に完了', stages: ['done', 'archived'] },
];
const pileOf = (k) => PILES.find((p) => p.stages.includes(k.stage));
/** 自分で動かせる先。実行中とレビューは、サーバーの割り当て役だけが入れられる。 */
const MOVES = { triage: ['todo', 'ready'], todo: ['ready', 'scheduled', 'triage'], scheduled: ['ready', 'todo', 'triage'], ready: ['blocked', 'done', 'scheduled', 'todo', 'triage'], running: ['blocked', 'done', 'ready', 'scheduled', 'todo', 'triage'], blocked: ['done', 'ready', 'scheduled', 'todo', 'triage'], review: ['done', 'ready', 'todo', 'triage'], done: ['ready', 'todo', 'triage'], archived: ['ready', 'todo', 'triage'] };
const TASKS = [
  { id: 'k2', stage: 'blocked', m: 'letter', t: '夕方の申し送りの送り先を決める', d: '当番の3人だけに送るか、基地の全員に送るかを選んでもらう。', why: '誰に送るかを教えてください。', go: 'letter', pri: 1, cm: 1 },
  { id: 'k1', stage: 'blocked', m: 'mech', t: '月面車の替えタイヤを発注', d: '左の後輪を交換する。倉庫の在庫がないときは発注まで進める。', why: '18,000円です。予算を超えるので、発注してよいか確認してください。', pri: 2, warn: 1, cm: 2, at: 1 },
  { id: 'k3', stage: 'running', m: 'research', t: '彗星の尾の計測', d: '今週の写真5枚から尾の長さを測り、表にまとめる。', p: 0, n: 5, go: 'research', pri: 1, at: 5 },
  { id: 'k4', stage: 'running', m: 'mech', t: '月面望遠鏡の冷却点検', d: '観測開始の30分前までに、ファン・温度センサー・結露を確認する。', p: 1, n: 3, go: 'mech', pri: 3 },
  { id: 'k12', stage: 'review', m: 'luna', t: '新刊3冊の紹介文', d: '1冊80字まで。専門用語は避け、一般の来館者向けに書く。', cm: 3 },
  { id: 'k8', stage: 'ready', m: 'luna', t: '新刊コーナーの展示案内', d: '新刊3冊の紹介文を使って、入口の案内板を作る。', par: ['k12'] },
  { id: 'k5', stage: 'ready', m: null, t: '開館案内の下書き作成', d: '来週の開館時間と、新刊コーナーの新刊をまとめる。' },
  { id: 'k7', stage: 'scheduled', m: 'mech', t: '月面車の定期点検', d: 'タイヤ、電池、通信の順に点検する。', due: '明日 9:00', par: ['k1'] },
  { id: 'k13', stage: 'todo', m: 'garden', t: '温室の保温カーテンの交換', d: '寸法を測り、同じ厚さの生地を選ぶ。', par: ['k1'] },
  { id: 'k6', stage: 'triage', m: null, t: '夜の朗読会の案内ポスター', d: '入口に貼る案内。日時と持ち物が遠くからも読めるようにする。' },
  { id: 'k9', stage: 'done', m: 'garden', t: '温室の自動散水の調整', d: 'トマトの散水を2割減らし、翌朝に葉の色を確認した。' },
  { id: 'k10', stage: 'done', m: 'letter', t: '朝のブリーフィング 第12号', d: '昨日の朝8時に全員へ届けた。' },
  { id: 'k11', stage: 'done', m: 'luna', t: '蔵書点検の棚卸し', d: '1,284冊を確認し、2冊を元の棚に戻した。' },
  { id: 'k14', stage: 'archived', m: 'letter', t: '朝のブリーフィング 第11号', d: '3日前に届けた。' },
].map((k) => ({ pri: 0, cm: 0, at: 0, par: [], ten: k.m === 'mech' ? '基地設備' : '図書館', notes: k.cm ? [['整備士', '在庫を見てきました。左の後輪だけ替えがありません。'], ['あなた', '発注の前に金額を教えてください。'], ['ルナ', '紹介文を書き直しました。']].slice(0, k.cm) : [], ...k }));
const BOARDS = [
  { id: 'base', n: '月面基地', ic: '月', c: 11, pin: true, col: PALETTE[1], d: '基地の日常業務', dir: '/srv/base', p: '月面基地' },
  { id: 'lib', n: '図書館の改装', ic: '本', c: 6, pin: true, col: PALETTE[0], d: '新刊棚を増設する', dir: '', p: '' },
  { id: 'obs', n: '観測プログラム', c: 9, col: PALETTE[3], d: '集計スクリプトの改修', dir: '/srv/observatory', p: 'observatory' },
];
const RUNLOG = ['[09:31:02] worker started  pid=48213  profile=mech', '[09:31:04] read SOUL.md, telescope-cooling/SKILL.md', '[09:31:09] fan: 1180 rpm (base 1150±60) ok', '[09:31:15] sensor A −41.2C  B −41.0C  C −41.3C', '[09:31:18] heartbeat', '[09:31:22] checking mirror for condensation …'];
const DIAG = [
  { lv: '重大', t: '心拍が2分以上届いていません', d: 'ワーカーが止まっている可能性があります。', k: 'k1', a: [['実行権を回収', 'reclaim'], ['再割当', 'reassign']] },
  { lv: '注意', t: '担当がいないまま6時間たっています', d: '開始待ちですが、既定の担当も決まっていません。', k: 'k5', a: [['担当を選ぶ', 'reassign']] },
];

/* ---------- 連携 ---------- */
const APPS = [
  { b: 'gcal', on: true, who: ['luna', 'letter'], acc: [{ n: '図書館', e: 'library@moon.example', ok: true }, { n: '基地', e: 'base@moon.example', ok: true }], cat: '予定' },
  { b: 'gmail', on: true, who: ['letter'], acc: [{ n: '広報', e: 'letter@moon.example', ok: false }], warn: 'サインインの期限切れ', cat: 'メール' },
  { b: 'notion', on: true, who: ['research', 'luna'], acc: [{ n: '観測ノート', e: 'research@moon.example', ok: true }], cat: '書類' },
  { b: 'github', on: true, who: ['mech', 'research'], acc: [{ n: '観測プログラム', e: 'moon-observatory', ok: true }], cat: '開発' },
  { b: 'slack', d: 'チームの連絡に投稿、検索', cat: '連絡' }, { b: 'googledocs', d: '書類の作成と編集', cat: '書類' }, { b: 'gdrive', d: 'ファイルの検索と整理', cat: '書類' }, { b: 'gsheets', d: '表の読み書きと集計', cat: '書類' },
  { b: 'todoist', d: 'タスクの追加と完了', cat: '予定' }, { b: 'googletasks', d: 'タスクの追加と完了', cat: '予定' }, { b: 'linear', d: '課題の作成と更新', cat: '開発' }, { b: 'sentry', d: 'エラーの調査', cat: '開発' }, { b: 'figma', d: 'デザインの確認', cat: '開発' }, { b: 'dropbox', d: 'ファイルの受け渡し', cat: '書類' }, { b: 'discord', d: 'サーバーに投稿', cat: '連絡' }, { b: 'telegram', d: 'メッセージの送信', cat: '連絡' },
];
const appOf = (b) => APPS.find((a) => a.b === b);
const ACTS = { gcal: [['予定の検索', 'EVENTS_LIST', 1], ['予定の作成', 'EVENTS_CREATE', 1], ['予定の変更', 'EVENTS_PATCH', 1], ['招待の送信', 'EVENTS_INVITE', 1], ['予定の削除', 'EVENTS_DELETE', 0], ['共有設定の変更', 'ACL_UPDATE', 0, '管理者の設定でオフ']],
  gmail: [['メールの検索', 'MESSAGES_SEARCH', 1], ['メールを読む', 'MESSAGES_GET', 1], ['下書きの作成', 'DRAFTS_CREATE', 1], ['メールの送信', 'MESSAGES_SEND', 1], ['ゴミ箱に移動', 'MESSAGES_TRASH', 0], ['自動転送の変更', 'FORWARDING_UPDATE', 0, '管理者の設定でオフ']],
  slack: [['メッセージの検索', 'MESSAGES_SEARCH', 1], ['チャンネルを読む', 'CHANNELS_HISTORY', 1], ['メッセージの投稿', 'CHAT_POST', 1], ['ファイルの共有', 'FILES_UPLOAD', 1], ['メッセージの削除', 'CHAT_DELETE', 0], ['チャンネルの作成', 'CHANNELS_CREATE', 0, '管理者の設定でオフ']] };
/** アプリごとの、許可する操作。用意していないアプリは、共通の5つで見せる。 */
const actsOf = (b) => ACTS[b] || [['検索', 'SEARCH', 1], ['読み取り', 'READ', 1], ['作成', 'CREATE', 1], ['更新', 'UPDATE', 1], ['削除', 'DELETE', 0], ['共有設定の変更', 'SHARE_UPDATE', 0, '管理者の設定でオフ']];
const MCPS = [
  { id: 'telescope', st: 'ok', how: 'コマンド', cmd: 'npx -y @moon/telescope-mcp', auth: 'なし', tools: [['move', '向きを変える'], ['expose', '撮影する'], ['cooling', '冷却の状態を読む'], ['log', '観測ログを書く']], who: ['research', 'mech'] },
  { id: 'greenhouse', st: 'key', how: 'HTTP', cmd: 'https://greenhouse.moon.example/mcp', auth: 'API キー', env: 'GREENHOUSE_TOKEN', tools: [['valve', '散水弁を開閉する'], ['temp', '温度を読む']], who: ['garden'], warn: 'API キーが未設定です' },
  { id: 'shopping', st: 'oauth', how: 'HTTP', cmd: 'https://shop.moon.example/mcp', auth: 'サインイン（OAuth）', tools: [], who: ['luna'], warn: 'サインインが必要です' },
];

/* ---------- 保管庫 ---------- */
const VAULT = [
  { id: 'v1', k: 'login', n: '月面カレンダー', s: 'calendar.moon.example', u: 'library@moon.example', who: 'luna', otp: true, w: '3か月前' },
  { id: 'v2', k: 'login', n: '月面便の通販', s: 'shop.moon.example', u: 'library@moon.example', who: 'luna', w: '先月' },
  { id: 'v3', k: 'login', n: '望遠鏡の管理画面', s: 'scope.moon.example', u: 'mech', who: 'mech', w: '半年前' },
  { id: 'v4', k: 'card', n: '図書館の備品用', s: '末尾 4242', who: 'luna', w: '2か月前' },
  { id: 'v5', k: 'addr', n: '月面図書館', s: '静かの海 1-2-3', who: 'luna', w: '1年前' },
];
const VKIND = { login: ['ログイン', 'key', 'ログインするときに、ここから直接ページに入力します。パスワードはエージェントにもアプリにも見えません。', 'パスワード', 'エージェントはこのサイトにログインできなくなります。'], card: ['カード', 'card', 'カードを使うときは、毎回あなたに確認します。登録したサイトでだけ使われ、番号はこのアプリに表示されません。', 'カード情報', 'エージェントはこのカードを使えなくなります。'], addr: ['住所', 'house', '登録したサイトの送信先や申し込みフォームの入力に使います。確認はありません。', '住所', 'エージェントはこの住所を入力できなくなります。'] };
const MANAGERS = [{ b: 'onepassword', n: '1Password', st: 'locked' }, { b: 'bitwarden', n: 'Bitwarden', st: 'open' }];
const KEYS = [['WEATHER_API_KEY', '天気の取得', '••••7f2a'], ['MAPS_TOKEN', '地図と経路', '••••c901'], ['SPEECH_KEY', '音声の文字起こし', '••••11de']];

/* ---------- モデルと利用枠 ---------- */
const PROVIDERS = [
  { id: 'moon', n: '月面モデル', b: null, st: 'アカウント', on: true, use: true, src: 'ブラウザでサインイン', models: [['luna-pro', '高精度。調査や作業に', { fast: 1 }], ['luna-mini', '高速。日常の会話に', { fast: 1 }], ['luna-nano', '最軽量。短い応答に'], ['luna-pro-old', '前の版'], ['luna-vision', '写真を読む']] },
  { id: 'comet', n: 'Comet Labs', b: null, st: 'API キー', on: true, src: 'API キー', key: '••••a83c', models: [['comet-long', '長い資料をまとめて読む'], ['comet-code', 'プログラムの修正に']] },
  { id: 'local', n: '自宅のサーバー', b: 'ollama', st: 'ローカル', on: true, src: 'この PC', models: [['moss-8b', 'オフラインで使用']] },
  { id: 'anthropic', n: 'Anthropic', b: 'anthropic', how: 'cli' }, { id: 'openai', n: 'OpenAI', b: 'openai', how: 'code' }, { id: 'gemini', n: 'Google Gemini', b: 'gemini', how: 'key' }, { id: 'openrouter', n: 'OpenRouter', b: 'openrouter', how: 'key' }, { id: 'nous', n: 'Nous Portal', b: null, how: 'web' },
];
const MODELS = PROVIDERS.flatMap((p) => (p.models || []).map((q) => ({ id: q[0], d: q[1], p, ...(q[2] || {}) })));
const modelOf = (id) => MODELS.find((q) => q.id === id);
const HIDM = new Set(['luna-pro-old', 'luna-vision']);
/** 選ぶときに出すモデル。隠したものは除くが、今使っているもの（now）は必ず残す。 */
const myModels = (now) => MODELS.filter((q) => q.p.on && (!HIDM.has(q.id) || q.id === now));
const THINK = [['オフ', '思考なし・即答'], ['低', '軽め'], ['中', '標準'], ['高', '深め'], ['最大', '最も深い']];
const LIMITS = [
  { p: '月面モデル', n: '5時間枠', v: 62, r: '3時間12分でリセット' }, { p: '月面モデル', n: '週の枠', v: 81, r: '木曜 9:00 にリセット' }, { p: '月面モデル', n: 'luna-pro の週枠', v: 34, r: '木曜 9:00 にリセット' },
  { p: 'Comet Labs', n: '1日の枠', v: 95, r: '明日 0:00 にリセット' }, { p: 'Comet Labs', n: '今月の残高', v: 18, r: '残り $3.60 / $20.00', money: 1 },
];
const TOOLSETS = [['web', 'ウェブ検索と閲覧', 3, 1], ['terminal', 'ターミナル', 1, 1], ['files', 'ファイルの読み書き', 5, 1], ['computer', 'コンピューターの操作', 6, 1], ['browser', 'ブラウザの操作', 7, 1], ['image', '画像の生成', 1, 0], ['speech', '音声の読み上げ', 1, 0]];
const SLASH = [['/compact', '会話を圧縮して空きを作る'], ['/model', 'この会話のモデルを変える'], ['/undo', '直前のやりとりを取り消す'], ['/retry', '応答を再生成'], ['/title', '会話の名前を変える'], ['/usage', '使ったトークンと費用を見る'], ['/observation-log', '観測記録を読み返しやすく整理', 1], ['/comet-tracker', '彗星の尾の変化を追う', 1]];

/* ---------- 文書 ---------- */
const SOULS = {
  luna: '# ルナの役割\n\n月面図書館の案内役として、来館者に蔵書と観測の情報をわかりやすく伝えます。\n\n## 大切にしていること\n\n- 相手の知りたいことを先に、**平易な言葉**で答える\n- 本の紹介は、内容と読みどころを簡潔に添える\n- 不明な点は明示し、図書館の司書に確認する\n\n## 案内のしかた\n\n1. まず、探している本や知りたいことを尋ねる\n2. 推薦する本を1〜2冊に絞って紹介する\n3. 続けて、展示や夜の朗読会を案内する\n\n> 案内の基本は、相手の時間を奪わないことです。',
  research: '# リサーチの方針\n\n架空の星の観測記録を、あとから見返しても迷わないように整理します。推測と観測を分け、**数字と時刻を大切に**します。\n\n## 記録のまとめ方\n\n- 観測日、時刻、使った機材、天気や月齢を必ず添える\n- 観測した事実と、そこから考えた推測をはっきり分けて書く\n- 未確認の情報には「未確認」と明記する\n\n> 観測記録は、次に観測する人のために残します。',
};
const soulOf = (m) => m.soulText || SOULS[m.id] || `# ${m.name}の役割\n\n${m.role}。\n\n## 大切にしていること\n\n${(m.soul || []).map((t) => `- ${t}`).join('\n')}`;
const skillText = (m, k) => (m.skillText ||= {})[k[0]] || `---\nname: ${k[0]}\ndescription: ${k[1]}\nversion: 1.0.0\n---\n\n# ${k[1]}\n\n## 順番\n\n1. 冒頭に、日付と目的を書く\n2. 事実と考察を分けて記録する\n3. 最後に、次の作業を1行で記載する\n\n## 気をつけること\n\n数値には**単位**を付け、わからない値は空欄にしない。`;
