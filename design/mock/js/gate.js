// 入口：PC につなぐ、サインイン、つながった直後、ロック、接続できないとき。
const gate = { k: 'welcome', heap: false, v: {}, ground: () => ({ welcome: S.dark ? NIGHT : WHITE, ready: S.dark ? NIGHT : WHITE, signin: tinted(by('luna') || mates[0]), lock: S.dark ? mix((by('luna') || mates[0]).rgb, NIGHT, .82) : (by('luna') || mates[0]).rgb, offline: S.dark ? NIGHT : STONE })[gate.k] };
const HOSTV = 'https://my-pc.moon.example';
function openGate(k, v = {}) {
  const drop = k === 'welcome' || k === 'ready'; closeSheet(); if (drop || k === 'signin') hist.length = 0; gate.k = k; gate.v = v; gate.heap = drop; S.m = null; for (const m of mates) { m.e.t = 0; m.z = 0; m.dozing = k === 'offline' || k === 'lock'; }
  if (drop) { gate.t0 = world.t; const stay = k === 'ready' ? ['luna'] : v.from ? CAST : []; mates.forEach((m, i) => { m.away = false; m.t0 = world.t + (stay.includes(m.id) ? 0 : i * .13); if (!calm.matches && !stay.includes(m.id)) { m.x = world.W * (.2 + .6 * ((i * 37) % 10) / 10); m.y = -90 - i * 74; m.vx = 0; m.vy = 240; m.R.set(46); } }); }
  const f = k === 'signin' || k === 'lock' ? by('luna') || mates[0] : null; if (f) { S.m = f; f.z = 9; if (k === 'lock') { f.e.set(1); f.e.t = 1; world.face.y = world.H * .42; } } setMe(f); show('gate'); drawGate(); $('#gateSlab').scrollTop = 0;
}
const goHome = () => { mates.forEach((m) => { m.dozing = false; }); S.view = 'ok'; app.dataset.view = 'ok'; stateMark(); toRoot('home'); homeSpots(); mates.forEach((m) => m.smile(1.5)); };
function drawGate() {
  const { k, v } = gate, T = $('#gateText'), P = $('#gateSlab'), y = P.scrollTop; $('#s-gate').dataset.k = k; VS = v; let t = '', p = '';
  if (k === 'welcome') t = `<h2>${phrase('エージェントは、あなたの PC で動きます')}</h2><p>${phrase('接続先は、自分の Hermes だけです。Hermate 開発元のサーバーは経由しません。')}</p><div class="gb">${intro.first ? btn('PC の準備を始める', { ink: 1, do: 'guide', c: 'big' }) + btn('準備済みの PC にサインイン', { do: 'signin', c: 'big' }) : btn('サインイン', { ink: 1, do: 'signin', c: 'big' }) + btn('別の PC を準備する', { do: 'guide', c: 'big' })}${btn('接続せずにデモを試す', { do: 'demo', c: 'plain' })}</div>`;
  if (k === 'ready') t = `<h2>${phrase(`${bots().length}人のエージェントに接続しました`)}</h2><div class="paper rdy">${tog('lock', 'アプリをロックする', { i: 'lock', s: '開くときに、指紋か端末の PIN で確認します' })}</div><div class="gb">${btn('はじめる', { ink: 1, do: 'go', c: 'big' })}</div>`;
  if (k === 'lock') t = `<h2>${v.ok ? 'ロックを解除しました' : 'ロック中'}</h2><div class="gb">${v.ok ? '' : btn('ロックを解除', { ink: 1, do: 'unlock', c: 'big', i: 'unlock' })}</div>`;
  if (k === 'offline') t = v.busy ? `<h2>再接続しています</h2><p>${phrase('自宅の Hermes に接続しています。')}</p><div class="gb">${btn('キャンセル', { do: 'stop', c: 'big' })}</div>` : v.ok ? `<h2>接続が戻りました</h2><p>${phrase('会話とエージェントの状態を更新しました。')}</p>` : v.old ? `<h2>${phrase('もう一度サインインしてください')}</h2><p>${phrase('サインインの有効期限が切れました。会話やエージェントは、サーバーに残っています。')}</p><div class="gb">${btn('サインイン', { ink: 1, do: 'again', c: 'big' })}</div>`
    : `<h2>${phrase('サーバーに接続できません')}</h2><p>${phrase('ネットワークか VPN が切れているか、サーバーが止まっている可能性があります。')}</p><div class="paper chk"><b>確認すること</b><ul><li>この端末がネットワークに接続しているか</li><li>VPN（Tailscale など）がオンになっているか</li><li>サーバーで Hermes が動いているか</li></ul></div><p class="when">最後の接続　今日 9:38</p><div class="gb">${btn('再接続', { ink: 1, do: 'link', c: 'big', i: 'redo' })}<div class="acts">${btn('前回の内容を見る', { do: 'old', c: 'grow' })}${btn('接続先を確認', { do: 'server', c: 'grow' })}</div></div>`;
  if (k === 'signin') {
    const u = (v.url ?? '').trim(), st = v.st, eye = `<button type="button" class="mm" data-do="see" aria-label="${v.see ? 'パスワードを隠す' : 'パスワードを表示'}">${ico(v.see ? I.eyeoff : I.eye, 22)}</button>`;
    p = `<h2>サインイン</h2>${field('url', 'サーバー', { ph: HOSTV, mono: 1, mode: 'url', end: u ? '' : '<button type="button" class="mm tx" data-do="paste">貼り付け</button>', hint: st ? '' : 'PC の AI が表示した結果を、そのまま貼り付けることもできます。' })}${{ http: notice('localhost と 127.0.0.1 以外は https:// が必要です。LAN や Tailscale の IP に HTTP では接続できません。Tailscale Serve などで HTTPS を設定してください。', { i: 'warn' }), path: notice(`パスやクエリを含めず、サーバーの URL だけを入力してください。例: ${HOSTV}`, { i: 'warn' }), down: notice('サーバーに接続できません。URL、HTTPS の設定、VPN やネットワークの接続を確認してください。', { i: 'warn' }), look: '<div class="loading"><i><u></u></i><span>サーバーに接続しています</span></div>' }[st] || ''}
      ${st === 'ok' ? `<p class="okline">${ico(I.ok, 18, 2.8)}Hermes Agent 1.1.2・接続できます</p>${v.multi ? '<label class="fl">パスワードの確認先</label>' + seg('how', [['basic', 'Hermes'], ['ldap', '月面基地の名簿']], v.how || 'basic', 'パスワードの確認先') + '<div style="height:14px"></div>' : ''}${field('user', 'ユーザー名', { ph: 'moonbase' })}${field('pw', 'パスワード', { type: v.see ? 'text' : 'password', end: eye })}${v.err ? notice(v.err, { i: 'warn' }) : ''}${btn(v.busy ? 'サインインしています…' : 'サインイン', { ink: 1, do: 'in', c: 'wide big', off: v.busy })}<div class="or"><span>または</span></div>${v.ext ? `<div class="loading"><i><u></u></i><span>ブラウザでのログインを待っています</span></div>${btn('外部ログインをキャンセル', { do: 'extno', c: 'wide' })}` : btn('GitHub でサインイン', { do: 'ext', c: 'wide', i: 'ext' })}
      <div class="folds">${fold('adv', '詳細設定', '', () => `${field('tok', 'セッショントークン', { type: 'password', mono: 1, hint: 'トークンは接続先の Hermes に送信されます。' })}${btn('トークンで接続', { do: 'token', c: 'wide' })}`)}</div>` : ''}
      ${rows(row('PC 側の準備方法', { i: 'doc', s: 'セットアップガイド', do: 'guide' }), row('接続せずにデモを試す', { i: 'play', do: 'demo' }), row('プライバシーポリシー', { i: 'shield', do: 'pp' }))}${note('ユーザー名・パスワード・会話は、接続先の Hermes に送信されます。信頼できる自分のサーバーにだけ接続してください。サインイン情報は、端末の安全な領域に保存します。')}`;
  }
  T.innerHTML = t; T.hidden = !t; P.hidden = !p; const f = document.activeElement, id = P.contains(f) ? f.id : null, at1 = id ? f.selectionStart : 0; P.innerHTML = p; P.scrollTop = y; if (id) { const g = $('#' + CSS.escape(id), P); g?.focus({ preventScroll: true }); try { g?.setSelectionRange(at1, at1); } catch {} } $('#b-gateBack').hidden = k !== 'signin' && !(k === 'welcome' && intro.first);
}
$('#b-gateBack').innerHTML = ico(I.back, 26); const gateBack = () => { if (gate.k === 'welcome' && intro.first || gate.k === 'signin' && gate.v.from === 'cover') openIntro(); else if (gate.k === 'signin') openGate('welcome'); }; $('#b-gateBack').onclick = gateBack;
let urlT = 0; const urlKind = (u) => { try { const q = new URL(u), loc = ['localhost', '127.0.0.1'].includes(q.hostname); if (!['http:', 'https:'].includes(q.protocol)) return ''; if (q.protocol === 'http:' && !loc) return 'http'; if (q.pathname.length > 1 || q.search || q.hash || q.username) return 'path'; return q.hostname.includes('.') || loc ? 'ok' : ''; } catch { return ''; } };
const signedIn = async () => { gate.v.busy = true; gate.v.err = ''; drawGate(); await wait(calm.matches ? 30 : 900); const m = S.m; m.smile(2); m.boing(300); S.demo = false; await wait(calm.matches ? 10 : 500); if (S.scr !== 'gate' || gate.k !== 'signin') return; if (intro.first) { openGate('ready'); return; } goHome(); say('自宅の Hermes に接続しました'); };
wire($('#s-gate'), () => ({ v: gate.v, redraw: drawGate, on: {
  signin: () => openGate('signin'), guide: () => goTo('guide'), demo: () => { S.demo = true; goHome(); say('デモを開始しました。すべて架空のデータです'); if (intro.first) tipOn(); intro.first = false; },
  lock: (on, c, b) => { if (!on) { c.v.lock = false; return true; } b.checked = false; verify('アプリのロックをオンにします。', () => { c.v.lock = true; drawGate(); }); return false; }, go: (x, c) => { V.applock = !!c.v.lock; V.push = 'off'; goHome(); tipOn(); },
  paste: (x, c) => { c.v.url = HOSTV; c.v.user ||= 'moonbase'; drawGate(); say('URL とユーザー名を入力しました'); c.on['~url'](HOSTV); }, pp: () => say('ブラウザで開きます（モックではここまで）'), fold: (k, c) => { c.v[k] = !c.v[k]; drawGate(); },
  '~url': (u) => { clearTimeout(urlT); const k = urlKind(u.trim()), v = gate.v; v.err = ''; const nx = k === 'ok' ? 'look' : k; urlT = setTimeout(async () => { v.st = nx; drawGate(); if (nx !== 'look') return; await wait(calm.matches ? 30 : 800); if (gate.v !== v || v.url !== u) return; v.st = /down|test/.test(u) ? 'down' : 'ok'; if (v.st === 'ok') S.m?.smile(1.2); drawGate(); }, 420); },
  see: (x, c) => { c.v.see = !c.v.see; drawGate(); }, in: (x, c) => { if (!(c.v.user || '').trim() || !c.v.pw) { c.v.err = 'ユーザー名とパスワードを入力してください。'; drawGate(); return; } if (/^(wrong|1234)$/.test(c.v.pw)) { c.v.err = 'ユーザー名かパスワードが違います。'; S.m.stuck = true; setTimeout(() => { S.m && (S.m.stuck = false); }, 1600); drawGate(); return; } signedIn(); },
  ext: async (x, c) => { c.v.ext = true; drawGate(); await wait(calm.matches ? 300 : 2600); if (c.v.ext && gate.v === c.v && S.scr === 'gate') { c.v.ext = false; signedIn(); } }, extno: (x, c) => { c.v.ext = false; drawGate(); }, token: (x, c) => { if (!(c.v.tok || '').trim()) { say('セッショントークンを確認してください'); return; } signedIn(); },
  unlock: () => { const was = V.bio; V.bio = true; verify('Hermate のロックを解除します。', unlock); V.bio = was; },
  link: () => relink(), stop: (x, c) => { c.v.busy = false; drawGate(); }, again: () => openGate('signin', { url: HOSTV, st: 'ok', user: 'moonbase' }), old: () => { setView('off'); toRoot('home'); }, server: () => goTo('server'),
} }));
async function unlock() { const m = S.m; gate.v.ok = 1; m.dozing = false; m.sleep.t = 0; m.wide.t = 1; m.smile(1.6); drawGate(); buzz(14); await wait(calm.matches ? 40 : 1000); if (S.scr !== 'gate') return; mates.forEach((q) => { q.dozing = S.view === 'off'; }); if (hist.length) goBack(); else toRoot('home'); }
async function relink() { const v = gate.v; v.busy = 1; mates.forEach((m) => { m.wide.t = .4; }); drawGate(); await wait(calm.matches ? 50 : 1700); if (!v.busy || gate.v !== v) return; v.busy = 0; v.ok = 1; mates.forEach((m, i) => setTimeout(() => { m.dozing = false; m.wide.t = 0; m.boing(200); m.smile(1.6); }, i * 90)); drawGate(); await wait(calm.matches ? 60 : 1600); if (S.scr === 'gate' && gate.v === v) goHome(); }
/** 入口に描く PC。エージェントは、この画面の中におさまる。 */
const pcBox = () => { const y1 = $('#gateText').offsetTop - 16, y0 = app.classList.contains('flagged') ? 60 : intro.first ? parseFloat(getComputedStyle(app).getPropertyValue('--top')) + 44 : 30, H = Math.max(120, y1 - y0), h = Math.min(H - 30, (world.W - 56) * .92), w = Math.min(world.W - 56, h * 1.42), x = (world.W - w) / 2, y = y0 + (H - h - 22) / 2; return { x, y, w, h }; };
const gateRegion = () => { if (gate.k === 'welcome') { const { x, y, w, h } = pcBox(), p = 12; return { x0: x + p, y0: y + p, x1: x + w - p, y1: y + h - p }; } const y1 = $('#gateText').offsetTop - 14; return { x0: 7, y0: Math.min(app.classList.contains('flagged') ? 60 : 30, y1 - 100), x1: world.W - 7, y1 }; };
const gateSc = {
  region: () => gate.heap ? gateRegion() : null, face: () => gate.k === 'lock' ? [world.H * .42] : null,
  under(c) {
    if (gate.k !== 'welcome') return; const { x, y, w, h } = pcBox(), n = world.dark.x, frame = mix(INK, [92, 99, 112], n), r = 26, u = clamp((world.t - gate.t0) / .55, 0, 1), dy = gate.v.from && !calm.matches ? (1 - u) ** 3 * 260 : 0; c.save(); c.translate(0, dy);
    c.beginPath(); c.roundRect(x - 22, y + h + 4, w + 44, 18, [5, 5, 15, 15]); c.fillStyle = css(mix(frame, WHITE, .24 - .1 * n)); c.fill(); c.beginPath(); c.roundRect(x + w / 2 - 34, y + h + 4, 68, 6, [0, 0, 6, 6]); c.fillStyle = css(mix(frame, WHITE, .04)); c.fill();
    c.beginPath(); c.roundRect(x, y, w, h + 4, [r, r, 8, 8]); c.fillStyle = css(frame); c.fill(); c.beginPath(); c.roundRect(x + 9, y + 9, w - 18, h - 14, [r - 8, r - 8, 6, 6]); c.fillStyle = css(mix(WHITE, NIGHT, n)); c.fill(); c.restore();
  },
  /** つながった直後は、降りてきた順に名前を出す。 */
  over(c) { if (gate.k !== 'ready') return; c.textAlign = 'center'; c.fillStyle = css(mix(INK, INKN, world.dark.x)); for (const m of mates) { const a = clamp((world.t - m.t0 - .9) * 3, 0, 1); if (m.away || !a || m.R.x < 24) continue; const z = clamp(m.vis * .25, 13, 19); c.globalAlpha = a; c.font = `800 ${z}px "LINE Seed JP", "Hiragino Sans", "Noto Sans JP", sans-serif`; c.fillText(m.name, m.x + m.ox, m.y + m.oy + m.vis * (m.members ? .62 : .5), m.vis * 1.6); } c.globalAlpha = 1; },
  tick(dt) {
    const k = gate.k, L = mates.filter((m) => !m.away); if (gate.heap) { const named = k === 'ready'; L.forEach((m) => { m.w = m.members ? 1.05 : [1.3, 1.1, 1, 1.2, .9, .95][mates.indexOf(m) % 6]; m.awake = true; m.eyeUp.t = named ? .6 : .1; m.crewUp = named ? .22 : 0; m.eyeK.t = 1.05; m.look = null; }); if (world.t - gate.t0 < 1.5 && !calm.matches) for (const m of L) if (m.y < 0) m.vy += 1500 * dt; jostle(L, gateRegion(), dt, gate.held); return; }
    if (k === 'signin') { const m = S.m, y = $('#gateSlab').offsetTop, f = document.activeElement, a = app.getBoundingClientRect(), inn = f && $('#gateSlab').contains(f) && f.matches('input'); for (const q of mates) if (q === m) toward(q, world.W / 2, y - 62, 82, dt, 130, 15); else toward(q, q.x < world.W / 2 ? -100 : world.W + 100, q.y, 40, dt, 40, 12); m.eyeUp.t = .3; m.eyeK.t = 1; const r = inn ? f.getBoundingClientRect() : null, hush = inn && f.type === 'password'; m.dozing = hush; m.awake = !hush; m.look = r ? { x: r.left - a.left + 24 + Math.min(230, f.value.length * 9), y: r.top - a.top + 20 } : gate.v.st === 'look' ? { x: world.W / 2 + Math.sin(world.t * 2.6) * 140, y: y + 80 } : null; return; }
    if (k === 'lock') { for (const q of mates) if (q !== S.m) { q.vx *= .9; q.vy *= .9; } return; }
    const n = L.length, y = world.H - 8; L.forEach((m, i) => { const R = n > 9 ? 34 : 40 + (i % 3) * 6; toward(m, 34 + (world.W - 68) * (n > 1 ? i / (n - 1) : .5), y - R * .55 - (i % 2) * 12, R, dt, 90, 13); m.eyeUp.t = .4; m.eyeK.t = 1; m.look = gate.v.busy ? { x: world.W / 2 + Math.sin(world.t * 2.4) * 160, y: 60 } : null; });
  },
};
$('#s-gate').addEventListener('pointerdown', (e) => { if (!gate.heap || e.target.closest('button, .paper')) return; const [x, y] = at(e), m = hitMate(x, y); if (m) { m.poke(Math.atan2(y - m.y, x - m.x), 460); m.smile(1.1); buzz(6); gate.held = { m, x, y, moved: true }; } });
$('#s-gate').addEventListener('pointermove', (e) => { if (gate.held) [gate.held.x, gate.held.y] = at(e); }); for (const k of ['pointerup', 'pointercancel']) $('#s-gate').addEventListener(k, () => { gate.held = null; });

/* ---------- PC に用意してもらう ---------- */
const SETUP = (m) => `${m === 'fresh' ? 'この PC に Hermes Agent v1.1.2 以上をインストールし、スマホの Hermate から接続できるようにしてください。' : '既存の Hermes Agent の設定や動作を壊さずに、スマホの Hermate から接続できるようにしてください。Hermes Agent が v1.1.2 より古い場合は、v1.1.2 以上への更新を提案してください。'}

まず OS、Hermes のバージョンと導入状況、既存設定、Tailscale の利用可否を読み取り専用で確認してください。インストールやファイル・サービスの変更前に、作業内容を説明して私の承認を得てください。

Hermes Gateway の Webapp listener を有効にしてください（webapp.enabled: true、host: 127.0.0.1、port: 9120）。Gateway の認証を必ず有効にしてください。

次の優先順で接続方法を提案してください。
1. Tailscale Serve: tailscale serve --bg 9120
2. Cloudflare Tunnel または Caddy/Nginx の HTTPS リバースプロキシ
3. USB でのローカルテスト限定: adb reverse tcp:9120 tcp:9120

最後に、サーバー URL、ログイン方法とユーザー名、スマホ側の準備だけを出力してください。`;
// 依頼文は見せるために短くしてある。全文は src/features/auth/onboarding.ts の setupPrompt
PAGES.guide = {
  t: 'PC に導入する', s: 'PC の AI エージェントが準備を進めます', who: 'mech', data: false, write: false, init: (c) => { c.v.mode = 'fresh'; }, act: () => ({ t: 'URL を入力してサインイン', do: 'next' }),
  body: (c) => `${seg('mode', [['fresh', '新規に導入'], ['existing', '導入済み']], c.v.mode, 'PC の状態')}<ol class="stepsn"><li>下の依頼文をコピーして、PC の AI エージェント（Claude Code、Codex、Cursor、Gemini CLI など）に貼り付けます</li><li>承認しながら待つと、URL とユーザー名が表示されます</li><li>その URL でサインインします</li></ol><div class="acts">${btn('依頼文をコピー', { ink: 1, do: 'copy', i: 'copy', c: 'grow' })}${btn('PC に送る', { do: 'share', i: 'ext', c: 'grow' })}</div>${c.v.sent ? notice('準備の間は、アプリを閉じても構いません。次に開いたときは、URL の入力から続けられます。', { i: 'clock' }) : ''}${code(SETUP(c.v.mode), { lang: 'PC の AI に貼る依頼文' })}`,
  on: { copy: (x, c) => { copyText(null, SETUP(c.v.mode)); c.v.sent = true; drawPage(); }, share: (x, c) => { c.v.sent = true; drawPage(); say('共有先を選んでください（モックではここまで）'); }, next: () => openGate('signin') },
};
for (const k of ['welcome', 'signin', 'ready', 'lock', 'offline']) JUMP[k] = () => { if (k === 'lock' && S.scr !== 'gate') hist.push(here()); openGate(k); };
JUMP.expired = () => openGate('offline', { old: 1 });
