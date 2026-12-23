// モックに出てくる架空のデータ。名前や会話は既存のデモモード（src/hermes/demo）の世界観に合わせている。
const DAY = 864e5;
const WD = '日月火水木金土';
const now0 = new Date();
const fmtDay = (d) => `${d.getMonth() + 1}月${d.getDate()}日`;
const nextFriday = (() => { const d = new Date(now0); d.setDate(d.getDate() + (((5 - d.getDay()) + 7) % 7 || 7)); return d; })();
const FRI = `${fmtDay(nextFriday)}（金）`;

// 色は、アプリの配色（src/theme/tokens.ts と src/components/face-colors.ts）から。最後の2色は、選べる数を増やすための追加。
const PALETTE = ['#7ABADC', '#E5C98B', '#B3D6A9', '#C59CD4', '#8CD0C5', '#EFA29B', '#BAC4EE', '#D5CAC0'];
const HUES = ['青', '砂', '若葉', '藤', '青磁', '珊瑚', 'すみれ', 'グレージュ'];
/** ダークテーマで使う色。データにはライトの色だけを持ち、描くときに読み替える。 */
const NIGHTLY = { '#7ABADC': '#6AA8DA', '#E5C98B': '#D9BC82', '#B3D6A9': '#9CC384', '#C59CD4': '#B28EC8', '#8CD0C5': '#5BB5AA', '#EFA29B': '#DB8086', '#BAC4EE': '#98A5DE', '#D5CAC0': '#ADA49B', '#E2E4E9': '#9AA1AF', '#C5C8D0': '#868E9D' };
/** HTML や SVG に置く色。テーマを切り替えると、描き直さなくても変わる。 */
const skin = (hex) => NIGHTLY[hex] ? `var(--x${hex.slice(1)}, ${hex})` : hex;

// state: wait=返信待ち / news=新しい結果 / work=作業中 / idle=手があいている / sleep=おやすみ
// threads[0] がメインチャット、それ以外がサイドチャット。archived はしまった会話。
// 発言: me=あなた / a=返信 / steps=途中経過 / ask=承認 / q=質問 / files=成果物 / code / table / live / web / day / sum
const MATES = [
  {
    id: 'luna', name: 'ルナ', role: '月面図書館の案内役', color: PALETTE[0], face: 'sora', state: 'wait', fav: true, folder: '図書館',
    line: '観測会を予定表に登録してよいですか？', model: 'luna-mini', think: 2, ctx: 34,
    soul: ['相手の知りたいことを先に、平易な言葉で答える', '本の紹介は、内容と読みどころを簡潔に添える', '不明な点は明示し、司書に確認する'],
    skills: [['demo-notes', '蔵書メモの残し方', 6], ['library-guide', '館内案内のスキル', 3], ['reading-aloud', '天文書の朗読会', 1]],
    threads: [
      { when: '今', msgs: [
        { day: '昨日' },
        { me: '屋外観測の持ち物を教えて。', ts: '19:12' }, { a: '星図、ランタン、温かい飲み物を推奨します。夜間は冷えるため、防寒具もあると安心です。', ts: '19:12' },
        { day: '今日' },
        { me: '金曜の夜に観測会を開きます。月面基地の予定表に登録してください。', ts: '9:36' },
        { steps: [
          { n: 'calendar.search', t: '予定表で金曜の夜の空きを確認', in: '{ "date": "金曜", "from": "18:00" }', out: '17:00 夕方の申し送り\n19:00 空き\n21:00 空き', ms: '1.1秒' },
          { n: 'web.fetch', t: '天気を確認', in: 'https://weather.moon.example/fri', out: '晴れ　雲量 1/10　気温 −4℃', ms: '2.4秒' },
          { n: 'memory.read', t: '招待先を記憶から検索', in: 'library-guide', out: '図書館の利用者 24人（library@moon）', ms: '0.2秒' },
        ], took: '38秒' },
        { a: '金曜の19時からなら、予定の重複はありません。天候も良好の見込みです。\n\nこの内容で登録してよいですか？', ts: '9:37' },
        { ask: { title: '予定表に「観測会」を追加し、24人に招待を送る', cmd: 'demo_calendar.add("観測会",\n  date="金曜", start="19:00", end="21:00",\n  invite="library@moon")', choices: ['once', 'session', 'always', 'deny'] }, ts: '9:37' },
      ] },
      { title: '備品の注文', when: '10分前', state: 'work', msgs: [
        { me: 'ランタンを3つ、通販で注文してください。', ts: '9:24' },
        { a: '月面便の通販サイトを開きました。在庫があります。数量を入力し、注文の直前で確認します。', ts: '9:25' },
        { web: true },
      ] },
      { title: '新刊コーナーの新刊紹介', when: '昨日', unread: 1, msgs: [
        { me: '新刊3冊の紹介文を80字で書いてください。', ts: '16:02' },
        { a: '3冊分を作成しました。最後の1冊は一般向けに、専門用語を避けています。\n\n- **彗星郵便局**　宛先のない手紙を運ぶ配達員の、一晩の記録\n- **静かの海の手紙**　就寝前に読みたい、静かな短編集\n- **夜の図書館**　閉館後の書庫をめぐる、司書の随筆', ts: '16:04' },
        { files: [{ n: '新刊の紹介文.md', k: 'doc', s: '2.1 KB' }, { n: '棚のポップ.png', k: 'image', s: '412 KB' }] },
      ] },
      { title: '開館1周年の企画', when: '3週間前', archived: true, msgs: [{ me: '1周年の企画を考えてください。', ts: '11:20' }, { a: '「年間貸出数の上位10冊」を館内で展示する案はいかがでしょうか。', ts: '11:21' }] },
      { title: '返却ポストの設置場所', when: '先月', archived: true, msgs: [{ me: '返却ポストの設置場所は？', ts: '10:02' }, { a: '入口の右側であれば、閉館後も通路をふさぎません。', ts: '10:03' }] },
    ],
  },
  {
    id: 'research', name: 'リサーチ', role: '星の観測記録の整理', color: PALETTE[1], face: 'tomo', state: 'work', fav: true, folder: '観測',
    line: '彗星の尾を計測中', model: 'luna-pro', think: 4, ctx: 71,
    soul: ['観測した事実と、そこから考えた推測をはっきり分けて書く', '数値には単位を付け、不明な値は「計測できず」と書く', '最後に今回の要点を三行以内でまとめる'],
    skills: [['observation-log', '観測記録を読み返しやすく整理', 8], ['demo-notes', '観測メモの整理', 4], ['comet-tracker', '彗星の尾の変化を追う', 3], ['lunar-aurora', 'オーロラの記録', 1]],
    threads: [
      { when: '今', msgs: [
        { sum: '先週までの会話を要約しました。圧縮前の本文は「以前の依頼を検索」で読めます。' },
        { me: '今週撮影した彗星の写真から、尾の長さを測って表にまとめてください。', att: [{ n: '観測写真（5枚）', k: 'image' }], ts: '9:18' },
        { steps: [
          { n: 'files.search', t: '観測ログから今週の写真を選ぶ', in: 'comet/*.jpg  week=current', out: 'comet_01.jpg\ncomet_02.jpg\ncomet_03.jpg\ncomet_04.jpg\ncomet_05.jpg', ms: '0.6秒' },
          { n: 'image.exif', t: '露出時間がそろっているか確認', in: 'comet_01..05.jpg', out: '5枚とも 30秒', ms: '1.9秒' },
          { n: 'computer.open', t: '月面望遠鏡の計測ツールを起動', in: '計測ツール', out: '起動しました', ms: '6.2秒' },
        ], took: '1分12秒' },
        { a: '写真は5枚あります。露出が揃っているため、そのまま比較できます。1枚ずつ計測中です。', ts: '9:20' },
        { live: true },
      ] },
      { title: '月夜のオーロラ調査', when: '2時間前', msgs: [
        { me: '月面基地からオーロラは見える？ 明るさの記録があれば表にしてください。', ts: '7:41' },
        { a: '淡い緑色のオーロラが観測されています。今月の記録は3回です。', ts: '7:42' },
        { table: { head: ['日付', '明るさ', '露出'], rows: [['3日', '1.8 kR', '15秒'], ['9日', '2.4 kR', '15秒'], ['17日', '計測できず', '30秒']] } },
        { a: '17日は曇天のため計測できていません。**最も明るかったのは9日**です。', ts: '7:42' },
      ] },
      { title: '観測プログラムの修正', when: '昨日', msgs: [
        { me: '集計スクリプトが月をまたぐと停止します。修正してください。', ts: '21:06' },
        { steps: [
          { n: 'terminal', t: 'テストを実行', in: 'pytest tests/test_monthly.py', out: 'FAILED test_month_end - ValueError: day is out of range\n1 failed, 11 passed in 0.84s', ms: '3.0秒', bad: 1 },
          { n: 'edit', t: 'monthly.py を修正', in: 'monthly.py:42', out: '+ from calendar import monthrange\n- end = date(y, m + 1, 0)\n+ end = date(y, m, monthrange(y, m)[1])', ms: '0.4秒' },
          { n: 'terminal', t: 'もう一度テストを実行', in: 'pytest tests/test_monthly.py', out: '12 passed in 0.79s', ms: '2.7秒' },
        ], took: '2分4秒' },
        { a: '原因は月末日の計算でした。翌月の「0日目」を参照していたため、その月の日数を取得する形に変更しました。', ts: '21:09' },
        { code: { lang: 'python', t: 'from calendar import monthrange\n\ndef month_end(y, m):\n    return date(y, m, monthrange(y, m)[1])' } },
        { a: 'テストは12件すべて成功しました。', ts: '21:09' },
        { files: [{ n: 'monthly.py', k: 'doc', s: '3.4 KB' }, { n: 'テスト結果.txt', k: 'doc', s: '1.2 KB' }] },
      ] },
      { title: '去年の流星群レポート', when: '10日前', msgs: [
        { me: '流星群の観測結果をまとめてください。', ts: '15:10' }, { a: '一晩で42個の流星を記録しました。最多は午前2時台の17個です。', ts: '15:12' },
      ] },
    ],
  },
  {
    id: 'letter', name: '広報', role: '基地の朝の予定のとりまとめ', color: PALETTE[2], face: 'ren', state: 'news', folder: '基地',
    line: '今朝の連絡をまとめました', model: 'luna-mini', think: 1, ctx: 18,
    soul: ['冒頭に、その日の要点を1行で書く', '予定は時刻の早い順に並べ、重要なものを目立たせる', '予定が詰まる日は、休憩時間も明記する'],
    skills: [['demo-notes', '朝の連絡メモ', 3], ['morning-digest', '朝の予定を時系列でまとめる', 2]],
    threads: [
      { when: '8:00', msgs: [
        { tag: 'ルーティン「朝のブリーフィング」毎日 8:00' },
        { a: '今日の連絡事項です。午後の星図の貸し出しは、返却が1件遅れています。', ts: '8:00' },
        { letter: { title: '朝のブリーフィング 第13号', rows: [['8:00', '朝礼'], ['10:00', '月面車の点検', 1], ['12:00', '昼食'], ['15:00', '望遠鏡の冷却点検', 1], ['17:00', '夕方の申し送り']] } },
        { q: { text: '夕方の申し送りは、誰に送りますか？', opts: ['当番の3人だけ', '基地の全員', '今日は送らない'], rec: 0 } },
      ] },
      { title: '昼食の献立メモ', when: '1時間前', msgs: [
        { me: '月面基地の昼食は何にする？', ts: '8:31' }, { a: 'ライ麦パンと野菜スープはいかがでしょうか。', ts: '8:31' },
        { me: '週末分も含めて、購入リストにして。', ts: '8:40', st: 'fail' },
      ] },
      { title: '招待状の文面', when: '昨日', msgs: [
        { me: '観測会の招待状を、3つの文体で書いてください。', ts: '18:20' },
        { q: { text: '記載する項目を選択してください', opts: ['持ち物', '雨天時の連絡', '見学者の案内', '地図'], multi: true, step: '1/2' } },
      ] },
    ],
  },
  {
    id: 'mech', name: '整備士', role: '月面車と望遠鏡の保守', color: PALETTE[4], face: 'haru', state: 'work', folder: '基地',
    line: 'ファンの回転を確認中', model: 'luna-pro', think: 3, ctx: 46,
    soul: ['修理の前に、現状を必ず記録する', '稼働中の設備を止める前に、必ず確認を取る'],
    skills: [['telescope-cooling', '望遠鏡の冷却点検', 5], ['rover-check', '月面車の定期点検', 4]],
    threads: [
      { when: '今', msgs: [
        { me: '今夜の観測の前に、望遠鏡の冷却を点検してください。', ts: '9:31' },
        { a: '点検を開始しました。冷却ファン、温度センサー、結露の順に確認します。観測開始の30分前までに完了する見込みです。', ts: '9:31' },
        { log: true },
      ] },
      { title: '月面車のタイヤ', when: '4日前', msgs: [{ me: '左の後輪が滑る。', ts: '14:00' }, { a: '溝が2mmまで摩耗していました。交換用のタイヤは倉庫の3番棚にあります。', ts: '14:06' }] },
    ],
  },
  {
    id: 'garden', name: '温室管理', role: '温室の散水と温度の管理', color: PALETTE[3], face: 'tsumugi', state: 'idle', folder: '基地',
    line: '明日の朝、葉の写真を撮ってお知らせします', model: 'luna-mini', think: 1, ctx: 9,
    soul: ['葉と土の状態を確認してから散水する', '変更した内容は、翌日に結果を確認する'],
    skills: [['watering', '時間帯ごとの散水', 9], ['leaf-check', '葉の色の見分け方', 4]],
    threads: [
      { when: '昨日', msgs: [
        { me: 'トマトの葉が黄色くなっています。', att: [{ n: '葉の写真.jpg', k: 'image' }], ts: '17:40' },
        { a: '下葉から黄変している場合、水の与えすぎが考えられます。今日の散水を**2割減らして**、明日の朝にもう一度見ます。', ts: '17:41' },
        { me: 'お願いします。', ts: '17:42' }, { a: '散水量を変更しました。明日の朝、葉の写真を撮ってお知らせします。', ts: '17:42' },
      ] },
    ],
  },
  {
    id: 'money', name: '経理', role: '備品の購入と予算の管理', color: PALETTE[5], face: 'yui', state: 'sleep', folder: '図書館',
    line: '残りは12,400円です', model: 'luna-mini', think: 2, ctx: 12,
    soul: ['金額は必ず合計と内訳を併記する', '購入の前に、残りの予算を知らせる'],
    skills: [['receipt', 'レシートの読み取り', 7], ['monthly', '月次の締め作業', 2]],
    threads: [
      { when: '3日前', msgs: [
        { me: '今月の備品費、残りはいくら？', ts: '12:15' },
        { a: '残額は**12,400円**です。コーヒー豆と電池で3,200円の予定があるので、自由に使えるのは9,200円です。', ts: '12:15' },
      ] },
    ],
  },
  // グループは、何人かが入った大きなかたまり。lead=リーダー、route=誰が答えるか
  {
    id: 'room', name: '観測会準備室', role: 'グループ', members: ['luna', 'letter', 'mech'], lead: 'luna', route: 'lead', color: '#E2E4E9', face: 'minato', state: 'idle', folder: '',
    line: '広報: 招待状の下書きを作成しました', purpose: '金曜の観測会を滞りなく開催する', ctx: 22, think: 2, model: '', soul: [], skills: [],
    memo: '会場は展望デッキ。椅子は24脚。雨天時は図書館の1階に変更。',
    threads: [{ when: '35分前', msgs: [
      { day: '今日' },
      { me: '観測会が近づいています。残りの準備を分担してください。', ts: '9:02' },
      { sys: ['ルナ', ' が 整備士 と 広報 に割り当てました'] },
      { a: '望遠鏡は18時から冷却を開始します。椅子24脚は展望デッキに運搬します。', by: 'mech', ts: '9:04' },
      { steps: [{ n: 'files.write', t: '招待状の下書きを保存', in: '招待状.md', out: '保存しました', ms: '0.3秒' }], took: '6秒', by: 'letter' },
      { a: '招待状の下書きを作成しました。防寒の案内も入れています。', by: 'letter', ts: '9:05' },
      { files: [{ n: '招待状.md', k: 'doc', s: '1.4 KB' }] },
      { gact: { kind: 'approval', by: 'mech', cmd: 'deck_light.schedule("off", at="19:00")' } },
      { gact: { kind: 'continue' } },
    ] }],
  },
  { id: 'old', extra: true, hidden: true, name: '受付', role: '来館者の受付', color: '#C5C8D0', face: 'minato', state: 'sleep', line: '休止中', folder: '図書館', model: 'luna-mini', think: 1, soul: [], skills: [], threads: [{ when: '2か月前', msgs: [] }] },
  // エージェントが多いときの見え方を確認するための追加
  ...[['気象', '観測', 6, 'ren', 'idle', '今夜は快晴です'], ['航路', '観測', 1, 'haru', 'idle', '次の便は14時です'], ['通信士', '基地', 2, 'sora', 'news', '地上から返信が来ました'], ['翻訳', '図書館', 4, 'tsumugi', 'idle', '3章まで訳しました'], ['倉庫', '基地', 7, 'tomo', 'idle', '電池を20本補充しました'], ['医務室', '基地', 5, 'yui', 'idle', '健診は来週です'], ['写真', '観測', 0, 'haru', 'work', '写真を並べています'], ['音楽', '図書館', 3, 'minato', 'idle', '夜の曲を選びました'], ['工作室', '基地', 6, 'sora', 'sleep', '休止中'], ['宿直', '基地', 1, 'ren', 'idle', '異常ありません'], ['天文台', '観測', 5, 'tomo', 'wait', 'ドームを開けてよいですか？'], ['配送', '基地', 2, 'minato', 'idle', '9件届けました']]
    .map(([name, folder, c, face, state, line], i) => ({ id: `x${i}`, extra: true, crowd: true, name, role: line, color: PALETTE[c], face, state, line, folder, model: 'luna-mini', think: 1, ctx: 10, soul: [], skills: [], threads: [{ when: '今日', msgs: [{ a: line, ts: '9:00' }] }] })),
];
const FOLDERS = ['図書館', '観測', '基地'];

// 作業中のエージェントが順番にメッセージ「いま」
const LIVE_LINES = {
  research: ['彗星の尾を計測中', '写真の露出をそろえています', 'observation-log を読んでいます'],
  mech: ['ファンの回転を確認中', '温度を記録しています', '結露を確認中'],
};
const WORK_LINES = ['内容を読み込み中', '必要なものを集めています', 'まとめています'];

// 返信。キーワードに合えばその文、なければ最後の文を使う
const REPLIES = {
  luna: [[/本|絵本|おすすめ/, '『静かの海の手紙』が返却されました。1時間ほどで読める長さです。取り置きしておきます。'],
    [/予定|会|金曜/, `${FRI}の予定を見直しました。19時からの観測会のほかに、夕方の申し送りが17時に入っています。準備は18時から始めれば間に合います。`],
    [/./, '承知しました。図書館の記録を確認したところ、すぐに用意できます。星図コーナーに置いておきます。']],
  research: [[/./, '観測記録を確認しました。\n\n- 今週の観測は**4回**、うち晴れは3回\n- 尾が最も長く写ったのは木曜の深夜\n- 色の変化は未確認なので、来週もう一度撮ります']],
  letter: [[/./, '明日朝8時の連絡に追加しました。急ぎの場合は、今すぐ送信することもできます。']],
  mech: [[/./, '確認しました。現時点で異常はありません。気になる数値が出た場合は、停止する前に必ず連絡します。']],
  garden: [[/./, '土壌の水分量を確認しました。まだ十分です。次の散水は予定どおり19:30で大丈夫です。']],
  money: [[/./, '記録しました。今月の残額は**12,400円**のままです。月末の締め作業で、内訳と一緒にお知らせします。']],
};
const ROUTES = [
  ['money', /お金|買|予算|発注|経費|いくら|円|レシート|支払/], ['garden', /水やり|温室|植物|トマト|育て|葉|土|花/],
  ['mech', /直|修理|点検|整備|望遠鏡|月面車|サーバ|テスト|バグ|コード|エラー/], ['letter', /朝|たより|メール|知らせ|献立|昼|弁当|送って|申し送り/],
  ['research', /星|観測|調べ|まとめ|写真|測|論文|比較|グラフ|表/], ['luna', /本|図書|案内|予定|カレンダー|会|読み聞かせ|おすすめ/],
];

// 一日の予定（ルーティン）。h は時刻
const EVENTS = [
  { h: 6.5, m: 'garden', t: '温室の散水（朝）', done: 'トマトの散水を2割減らして実施しました。葉の黄色みは広がっていません。', plan: '土壌の水分量を確認し、必要な分だけ散水します。' },
  { h: 8, m: 'letter', t: '朝のブリーフィング', done: '午前は月面車の点検、午後は観測会の準備です。星図の返却が1件遅れています。', plan: '今日の予定と献立を、時刻の早い順にまとめて全員に届けます。' },
  { h: 9.5, m: 'luna', t: '図書館の開館案内', done: '今日は18時まで開館しています。新刊コーナーの新刊は3冊です。', plan: '開館時間と新刊の数をまとめ、入口の案内板に出します。' },
  { h: 12, m: 'money', t: '備品の在庫確認', done: 'コーヒー豆の在庫が残り2袋です。発注の下書きを作成しました。', plan: '在庫の少ない備品を調べ、発注の下書きを作成します。' },
  { h: 15, m: 'mech', t: '望遠鏡の冷却点検', done: 'ファンの回転数、温度センサーともに正常です。結露はありません。', plan: '観測の前に、ファン・温度・結露の順に確認します。' },
  { h: 18, m: 'research', t: '観測のまとめ', done: '今週は彗星を3回、オーロラを1回観測しました。', plan: '今日の観測記録を整理し、前の週との違いを1つ挙げます。' },
  { h: 19.5, m: 'garden', t: '温室の散水（夜）', done: '夜の散水を終えました。温室は22度に保っています。', plan: '室温が下がる前に散水し、保温カーテンを閉めます。' },
  { h: 21, m: 'luna', t: '観測会のお知らせ', done: '出欠の回答は24人中17人です。未回答の人には明朝案内します。', plan: '出欠の回答を集計し、未回答の人に再度案内します。' },
  { h: 23.5, m: 'mech', t: '記録のバックアップ', done: '今日の記録をすべて保存しました。所要時間は4分でした。', plan: '今日の記録を1つにまとめ、別の場所に保存します。' },
].map((e) => ({ on: true, ...e }));

// 記憶。days=何日前に覚えたか、k: mem=仕事の記憶 / you=ユーザー情報 / skill=習得したスキル
const MEM = {
  research: [
    { k: 'mem', days: 1, t: '彗星の尾は夕方より深夜のほうが長く見える。観測時刻と月齢を必ず記録する。', to: ['comet-tracker'] },
    { k: 'mem', days: 3, t: '月夜のオーロラは肉眼では淡く、長秒露光で緑色がはっきり写る。', to: ['lunar-aurora'] },
    { k: 'mem', days: 6, t: '流星群の観測数は時間帯ごとに集計し、見えた数と機材を一覧にする。', to: ['observation-log'] },
    { k: 'mem', days: 11, t: '望遠鏡の冷却は観測開始の30分前に始め、結露が出たらファンを弱める。', to: ['observation-log'] },
    { k: 'mem', days: 16, t: '尾の色の変化は、同じ露出で続けて撮ると比較しやすい。', to: ['comet-tracker'] },
    { k: 'mem', days: 34, t: '未確認の現象は「未確認」と書き、翌週の観測で確認する。', to: ['observation-log', 'demo-notes'] },
    { k: 'you', days: 2, t: '数値と時刻の正確さを大切にしている。', to: ['observation-log'] },
    { k: 'you', days: 9, t: '推測と観測を分けて書いてほしい。', to: ['demo-notes'] },
    { k: 'you', days: 22, t: '週のまとめでは、前の週との違いを1つ挙げてほしい。', to: ['demo-notes'] },
    { k: 'you', days: 40, t: '報告は日本語で簡潔に。', to: ['demo-notes'] },
    { k: 'skill', days: 8, id: 'observation-log', name: '観測記録の整理', use: 8, t: '観測した日時、天気、月齢、使った機材を先に書く。見えた数値と気づいた推測を分けて残す。', to: ['demo-notes', 'comet-tracker', 'lunar-aurora'] },
    { k: 'skill', days: 13, id: 'demo-notes', name: '観測メモ', use: 4, t: '日時と機材を先に書き、そこから考えたことを分けて残す。', to: ['comet-tracker'] },
    { k: 'skill', days: 27, id: 'comet-tracker', name: '彗星の追跡', use: 3, t: '観測時刻と露出をそろえて撮り、尾の長さと色の変化を一覧で比べる。', to: [] },
    { k: 'skill', days: 52, id: 'lunar-aurora', name: 'オーロラの記録', use: 1, t: '明るさが淡いため、長秒露光と肉眼の見え方を並べて記録する。', to: [] },
  ],
  luna: [
    { k: 'mem', days: 2, t: '開館時間は毎日10:00〜18:00（月曜休館）。金曜の夜は19:00から朗読会を開く。', to: ['library-guide', 'reading-aloud'] },
    { k: 'mem', days: 5, t: '屋外観測の持ち物は、星図・ムーンストーンランタン・温かい飲み物。', to: ['reading-aloud'] },
    { k: 'mem', days: 18, t: '案内ツアーは星図コーナーから始めると、館内の移動が少ない。', to: ['library-guide'] },
    { k: 'you', days: 7, t: '簡潔な案内を好む。', to: ['demo-notes'] },
    { k: 'you', days: 30, t: '天文写真集とコーヒーが好き。', to: ['reading-aloud'] },
    { k: 'skill', days: 4, id: 'demo-notes', name: '蔵書メモ', use: 6, t: '1つのメモに1冊だけ記録し、最後に推薦コメントを添える。', to: ['library-guide'] },
    { k: 'skill', days: 21, id: 'library-guide', name: '館内案内', use: 3, t: '来館者にはまず星図コーナーを案内し、閉架書庫は司書室で鍵を借りる。', to: ['reading-aloud'] },
    { k: 'skill', days: 47, id: 'reading-aloud', name: '朗読会', use: 1, t: 'ランタンの下で天文書を朗読する。持ち物は星図と温かい飲み物。', to: [] },
    { k: 'skill', days: 84, id: 'closed-stack', name: '閉架書庫の棚', use: 1, t: '返却期限の過ぎた本は、棚の番号順に戻す。', to: ['library-guide'] },
  ],
};
