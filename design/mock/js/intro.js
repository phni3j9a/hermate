// はじめての起動：目だけの起動画面がロゴになり、触りながら3つの操作を覚えて、PC につなぐまで。
// 体験に出てくるのは専用の体で、本物のエージェント（mates）には触れない。
const CAST = ['luna', 'research', 'letter', 'mech', 'garden', 'money'];
const TRY = [
  { q: '今日の予定をまとめて', s: ['予定表を確認', '天気を確認'], a: '10時に打ち合わせ、15時に歯科の予約があります。夕方から雨の予報です。' },
  { q: 'ダウンロードフォルダを整理して', s: ['214件を確認', '種類ごとに分類'], a: '214件を3種類に分けました。削除したファイルはありません。' },
  { q: '毎朝7時にニュースをまとめて', s: ['ルーティンを作成'], a: '毎朝7時にお届けします。最初の配信は明日です。' },
];
const intro = {
  k: '', again: false, first: false, L: [], pick: null, yes: true, n: 0, t0: 0, out: 0, press: 0, ghost: 0, touched: false, held: null,
  tip: new Spring(0, 150, 13), edge: new Spring(0, 110, 17), up: new Spring(0, 260, 14), dn: new Spring(0, 260, 14),
  /** この場面の主役。背景や端末のまわりの色も、ここから決まる。 */
  face: () => intro.L[['big', 'allow', 'done'].includes(intro.k) ? 5 : 0],
};
const inS = $('#s-intro'), inText = $('#introText'), inTap = $('#introTap'), inTalk = $('#introTalk'), inLab = $('#introLab');
const inBox = () => { const y1 = inText.offsetTop - 12, y0 = $('#introBar').offsetTop + (intro.k === 'cover' ? 4 : 54); return { x0: 7, y0, x1: world.W - 7, y1: Math.max(y0 + 90, y1) }; };

/* ---------- 流れ ---------- */
const ORDER = ['cover', 'touch', 'ask', 'work', 'big', 'allow', 'done'];
function openIntro(o = {}) {
  closeSheet(); if (o.again) hist.push(here()); else hist.length = 0;
  Object.assign(intro, { again: !!o.again, first: !o.again, pick: null, yes: true, out: 0, press: 0, held: null });
  intro.L = CAST.map((id) => new Mate({ ...MATES.find((d) => d.id === id), state: 'idle' })); S.m = null; setMe(intro.L[0]); show('intro');
  const k = o.at || (o.again ? 'touch' : 'cover'), m = intro.L[0];
  if (k === 'cover') { m.e.set(1); intro.tip.set(0); intro.edge.set(0); world.face.y = world.H / 2; } else { const q = k === 'allow' || k === 'done' ? intro.L[5] : m; q.x = world.W / 2; q.y = world.H * .4; q.R.set(60); q.r.fill(60); }
  inGo(k);
}
function inGo(k) {
  if (k === 'cover') { intro.out = 0; intro.press = 0; intro.tip.set(0); intro.edge.set(0); intro.L[0].e.set(1); }
  const L = intro.L, m = L[0], c = L[5], open = ['cover', 'ask', 'work'].includes(k) ? m : k === 'allow' || k === 'done' ? c : null, was = intro.k;
  intro.k = k; intro.n++; intro.t0 = world.t; intro.ghost = 0; intro.touched = false; intro.held = null; inS.dataset.k = k;
  for (const q of L) { q.e.t = q === open ? 1 : 0; q.z = q === open ? 9 : 0; q.wide.t = 0; q.mouth.t = 0; q.state = 'idle'; q.eyeInk = null; }
  if (k === 'big' && !['allow', 'done'].includes(was)) L.forEach((q, i) => { if (i) { q.x = i % 2 ? -70 : world.W + 70; q.y = world.H * (.12 + .09 * i); q.R.set(40); q.vx = q.vy = 0; } });
  setMe(intro.face()); paint(); inTalk.innerHTML = ''; inLab.style.opacity = 0; inDraw(); if (k === 'work') inWork(); if (k === 'done') inTalk.innerHTML = `<ul class="did"><li>${ico(intro.yes ? I.ok : I.x, 18, 2.8)}${intro.yes ? '請求書を3件、送信しました' : '請求書は送信していません'}</li></ul>`;
}
const inBack = () => { const i = ORDER.indexOf(intro.k); if (i <= (intro.again ? 1 : 0)) { if (intro.again) goBack(); return; } inGo(ORDER[{ big: 2, done: 4 }[intro.k] ?? i - 1]); };
const inNext = () => { if (intro.k === 'cover') inStart(); else if (intro.k === 'allow' || intro.k === 'done') inEnd(); else inGo(ORDER[ORDER.indexOf(intro.k) + 1]); };
/** 体験を終える。使い方の見直しなら元の画面へ、はじめてなら PC につなぐ画面へ。 */
function inEnd() {
  if (intro.again) { goBack(); return; }
  for (const q of intro.L) { const m = by(q.id); if (!m) continue; m.x = q.x; m.y = q.y; m.vx = m.vy = 0; m.R.set(q.R.x); m.r.set(q.r); m.rv.fill(0); m.e.set(q.e.x); m.tint = q.tint.slice(); m.ox = q.ox; m.oy = q.oy; }
  openGate('welcome', { from: intro.k });
}
/** ロゴの白い顔が、画面いっぱいに広がりながら青に変わり、そのままエージェントになる。 */
function inStart() { if (intro.out) return; buzz(12); inS.dataset.k = 'go'; intro.out = .001; intro.tip.t = intro.edge.t = 0; intro.up.t = intro.dn.t = 0; intro.L[0].nextBlink = world.t + .1; if (calm.matches) inGo('touch'); }

/* ---------- 言葉とボタン ---------- */
const inSay = {
  cover: () => ['', `<svg class="word" viewBox="0 0 4350 744" role="img" aria-label="Hermate"><path fill="currentColor" fill-rule="evenodd" d="${WORDMARK}"/></svg><h2 class="lead" tabindex="-1">${phrase('自分の PC で動くエージェントに、どこからでも依頼。')}</h2><div class="gb">${btn('はじめる', { ink: 1, do: 'start', c: 'big' })}${btn('Hermes を使っている方はサインイン', { do: 'signin', c: 'plain' })}</div>`],
  touch: () => ['触れると、会話が始まります', `<p>${phrase('エージェントに触れてみてください。')}</p>`],
  ask: () => ['ひとことで、依頼できます', `<p>${phrase('試しに、ひとつ選んでください。練習なので、実際には送信しません。')}</p><div class="asks">${TRY.map((t, i) => `<button type="button" data-do="ask" data-x="${i}">${esc(t.q)}</button>`).join('')}</div>`],
  work: () => ['あとは、任せておけます', `<p>${phrase('アプリを閉じても、作業は PC で続きます。')}</p><div class="gb">${btn('次へ', { ink: 1, do: 'next', c: 'big' })}</div>`],
  big: () => ['待っている相手ほど、大きくなります', `<p>${phrase('いちばん大きい相手に触れて、用件を確認します。')}</p>`],
  allow: () => ['確認が必要な操作は、先に聞きます', `<article class="paper askc" aria-label="承認の依頼"><small class="ey">経理が許可を待っています</small><h3>${phrase('請求書を3件、取引先に送信する')}</h3><p class="d">合計 128,400円</p><div class="acts"><button type="button" class="obtn no" data-do="no">拒否</button><button type="button" class="hold" data-t="長押しで許可"><span>長押しで許可</span></button></div><button type="button" class="tapok" data-do="tapok">長押しせずに許可する</button></article>`],
  done: () => ['許可するまで、実行しません', `<p>${phrase('今回だけの許可も、この会話中だけの許可もできます。')}</p><div class="gb">${btn(intro.again ? '使い方を閉じる' : 'PC につなぐ', { ink: 1, do: 'next', c: 'big' })}</div>`],
};
function inDraw() {
  const k = intro.k, [h, more] = inSay[k](), i = { big: 1, allow: 2, done: 2 }[k] || 0, lost = intro.refoc || inText.contains(document.activeElement) || document.activeElement === inTap; intro.refoc = false;
  inText.innerHTML = `${h ? `<h2 tabindex="-1">${phrase(h)}</h2>` : ''}${more}`; $$('h2 .ph, p .ph', inText).forEach((n, j) => n.style.setProperty('--i', j));
  $('#b-introSkip').textContent = intro.again ? '閉じる' : 'スキップ'; $$('#introSteps i').forEach((n, j) => { n.className = j === i ? 'on' : j < i ? 'was' : ''; }); $('#introSteps').setAttribute('aria-label', `3つのうち${i + 1}つ目`);
  const m = k === 'touch' ? intro.L[0] : k === 'big' ? intro.L[5] : null; inTap.hidden = !m; if (m) inTap.setAttribute('aria-label', k === 'big' ? `${m.name}に触れて、用件を確認する` : 'エージェントに触れて、会話を始める');
  if (k === 'big') inLab.innerHTML = `<b>${m.name}</b><span>${phrase('請求書を3件、送信してよいですか？')}</span>`;
  if (lost) $('h2', inText)?.focus({ preventScroll: true });
  if (k === 'allow') { const n = $('.askc', inText), c = intro.L[5]; intro.hold = pressHold($('.hold', n), c, () => inYes(n)); $('.hold', n).addEventListener('pointerdown', () => { intro.touched = true; }); }
}
function inYes(n) { intro.touched = true; intro.refoc = n.contains(document.activeElement); const v = intro.n; eat(intro.L[5], n, () => { if (v === intro.n && S.scr === 'intro') { intro.yes = true; inGo('done'); } }, inS); }
/** 依頼を受けて、調べて、答えるまで。途中で先に進んだら、そこでやめる。 */
async function inWork() {
  const t = intro.pick || TRY[0], m = intro.L[0], n = intro.n, live = () => n === intro.n && S.scr === 'intro', pace = (ms) => wait(calm.matches ? 20 : ms); m.state = 'work';
  inTalk.innerHTML = `<p class="me">${esc(t.q)}</p><ul class="did"></ul>`;
  for (const s of t.s) { await pace(620); if (!live()) return; $('.did', inTalk).append(el(`<li>${ico(I.ok, 18, 2.8)}${esc(s)}</li>`)); }
  await pace(760); if (!live()) return; m.state = 'idle'; m.smile(2.2); buzz(10); const a = el(`<p class="a">${phrase(t.a)}</p>`); $$('.ph', a).forEach((q, j) => q.style.setProperty('--i', j)); inTalk.append(a);
}
wire(inS, () => ({ v: {}, on: {
  start: () => inStart(), next: () => inNext(), signin: () => openGate('signin', { from: 'cover' }),
  ask: async (i, c, b) => { if (intro.pick === 'wait') return; const r = b.getBoundingClientRect(), a = app.getBoundingClientRect(), n = intro.n; intro.pick = 'wait'; b.classList.add('go'); inText.classList.add('sent'); await feed(intro.L[0], TRY[i].q, null, [r.left - a.left + r.width / 2, r.top - a.top + r.height / 2]); inText.classList.remove('sent'); intro.pick = TRY[i]; if (n === intro.n) inGo('work'); },
  no: async () => { if (intro.hold.done) return; intro.hold.done = intro.touched = true; const n = intro.n; intro.refoc = true; await toss($('.askc', inText)); if (n === intro.n) { intro.yes = false; inGo('done'); } },
  tapok: () => { if (!intro.hold.done) sure('この操作を許可しますか？', '<b>請求書を3件、取引先に送信する</b><br>練習なので、実際には送信しません。', '許可する', () => { intro.hold.done = true; inYes($('.askc', inText)); }, { danger: false }); },
} }));
$('#b-introBack').innerHTML = ico(I.back, 26); $('#b-introBack').onclick = () => inBack(); $('#b-introSkip').onclick = () => inEnd();
inTap.onclick = (e) => { const m = intro.face(), [x, y] = at(e); buzz(8); if (e.detail) m.poke(Math.atan2(y - m.y, x - m.x), 420); inGo(intro.k === 'touch' ? 'ask' : 'allow'); };

/* ---------- 指の動き ---------- */
// ロゴは、上と下を押すとくぼむ。集まった体は、つまんで動かせる。横に払うと前後に進む。
let inSwipe = null; const inHit = (x, y) => intro.L.find((m) => Math.hypot(x - m.x, y - m.y) < m.R.x * 1.05);
inS.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button:not(#introTap), .paper')) return; const [x, y] = at(e); inSwipe = { x, y };
  if (intro.k === 'cover' && !intro.out) { (y < world.face.y ? intro.up : intro.dn).t = 1; intro.L[0].wide.t = .6; buzz(6); return; }
  if (intro.k === 'big' && e.target !== inTap) { const m = inHit(x, y); if (m) { m.poke(Math.atan2(y - m.y, x - m.x), 460); m.smile(.9); buzz(6); intro.held = { m, x, y, moved: true }; inSwipe = null; } }
});
inS.addEventListener('pointermove', (e) => { if (intro.held) [intro.held.x, intro.held.y] = at(e); });
for (const k of ['pointerup', 'pointercancel']) inS.addEventListener(k, (e) => {
  intro.held = null; if (intro.up.t || intro.dn.t) { intro.up.t = intro.dn.t = 0; intro.L[0].wide.t = 0; intro.L[0].smile(.7); }
  const s = inSwipe; inSwipe = null; if (!s || k !== 'pointerup') return; const [x, y] = at(e), dx = x - s.x; if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(y - s.y) * 1.8) { if (dx < 0) inNext(); else inBack(); }
});

/* ---------- 描く ---------- */
const TILT7 = Math.tan(7 * Math.PI / 180);
// 上の地、下の地、顔、目。ダークはアイコンの暗い版（design/logo の icon-dark）と同じ
const COVER = [['#7ABADC', '#2B4C61'], ['#EFA29B', '#673F42'], ['#FFFFFF', '#DCDFE4'], ['#383A42', '#21252B']].map((q) => q.map(rgb));
/** 角ごとに半径を持つ多角形を、なめらかにつなぐ。design/logo/geometry.js の round と同じ作り。 */
function rounded(c, P, k = .6) {
  c.beginPath(); P.forEach(([x, y, r], i) => {
    const p = P[(i + P.length - 1) % P.length], q = P[(i + 1) % P.length], lp = Math.hypot(p[0] - x, p[1] - y) || 1, lq = Math.hypot(q[0] - x, q[1] - y) || 1, a = Math.min(r, lp * r / (r + p[2])), b = Math.min(r, lq * r / (r + q[2]));
    const s = [x + (p[0] - x) / lp * a, y + (p[1] - y) / lp * a], e = [x + (q[0] - x) / lq * b, y + (q[1] - y) / lq * b]; if (i) c.lineTo(...s); else c.moveTo(...s);
    c.bezierCurveTo(s[0] + (x - s[0]) * k, s[1] + (y - s[1]) * k, e[0] + (x - e[0]) * k, e[1] + (y - e[1]) * k, ...e);
  }); c.closePath();
}
const coverS = () => { const b = inBox(); return Math.min(world.W * .74 / 800, (b.y1 - b.y0) * .84 / 744, .46); };
/** ロゴ。上の青と下の珊瑚が、白い顔を押して H の形にする。 */
function drawCover(c) {
  const { W, H, face } = world, i = intro, n = world.dark.x, m = i.L[0], s = coverS(), cx = W / 2, cy = face.y, age = world.t - i.t0, k = clamp(i.out, 0, 1), pale = spread(m.tint);
  const [sky, low, white, ink] = COVER.map(([a, b]) => mix(a, b, n)), lit = i.press ? clamp((world.t - i.press) / .12, 0, 1) : 0; // ダークの起動画面は暗い地に明るい目。まばたきの間に入れ替わる
  const night = mix(white, NIGHT, n * (1 - lit)), skinC = mix(night, pale, k), eye = mix(mix(ink, rgb('#DCDFE4'), n * (1 - lit)), mix(INK, mix(m.tint, WHITE, .12), n), k);
  c.fillStyle = css(sky); c.fillRect(0, 0, W, H); const d = TILT7 * W / 2; c.fillStyle = css(low); c.beginPath(); c.moveTo(0, cy + d); c.lineTo(W, cy - d); c.lineTo(W, H); c.lineTo(0, H); c.closePath(); c.fill();
  const tp = i.tip.x, ed = i.edge.x, far = Math.max(cy, H - cy) + 90, br = calm.matches ? 0 : Math.sin(world.t * 1.7) * 5 * s * clamp(age - 2, 0, 1);
  const hw = lerp(W / 2 + 120, 400 * s, ed) + (i.up.x + i.dn.x) * 9 * s, hh = lerp(far, 372 * s, ed), bt = lerp(far, 148 * s, tp), R = 214 * s;
  const cut = (dir, push) => { const from = dir * hh, to = dir * Math.max(98 * s, bt - push * 42 * s + br); if (Math.abs(from) - Math.abs(to) < 2) return []; const X = (dx, y) => cx + dx - y * TILT7, a = 75 * s, P = [[X(-a - 6 * s, from), cy + from, 136 * s], [X(-a, to), cy + to, 74 * s], [X(a, to), cy + to, 74 * s], [X(a + 6 * s, from), cy + from, 136 * s]]; return dir < 0 ? P : P.reverse(); };
  rounded(c, [[cx - hw, cy - hh, R], ...cut(-1, i.up.x), [cx + hw, cy - hh, R], [cx + hw, cy + hh, R], ...cut(1, i.dn.x), [cx - hw, cy + hh, R]]); c.fillStyle = css(skinC); c.fill();
  m.eyeInk = eye; m.drawEyes(c, 1, m.R.x); m.eyeInk = null;
}
/** 触れる場所を、半透明の指で示す。 */
function drawGhost(c, m, dx = .34, dy = .46) {
  const u = world.t - intro.t0 - 1.5; if (u < 0 || calm.matches) return; const T = 2.7, q = u % T, i = Math.floor(u / T), R = m.R.x, x = m.x + m.ox + R * dx, y = m.y + m.oy + R * dy;
  if (q > .5 && intro.ghost <= i) { intro.ghost = i + 1; m.poke(Math.atan2(y - m.y, x - m.x), 300); }
  const a = q < .3 ? q / .3 : q < .95 ? 1 : clamp(1 - (q - .95) / .3, 0, 1), s = q < .5 ? lerp(1.35, .9, clamp(q / .5, 0, 1)) : lerp(.9, 1.2, clamp((q - .7) / .4, 0, 1)), base = world.dark.x > .5 ? INKN : [255, 255, 255];
  if (q > .5 && q < 1.5) { const w = (q - .5) / 1; c.beginPath(); c.arc(x, y, 20 + w * 34, 0, TAU); c.lineWidth = 3 * (1 - w); c.strokeStyle = css(base, .8 * (1 - w)); c.stroke(); }
  if (a > 0) { c.beginPath(); c.arc(x, y, 20 * s, 0, TAU); c.fillStyle = css(base, .62 * a); c.fill(); }
}
/** 目とやりとりを、ひとかたまりとして上の余白のまんなかに置く。答えが出ても動かないように、先に答えの分も数えておく。 */
const inLead = () => { const b = inBox(), small = world.H < 640; return clamp((b.y1 - b.y0 - (intro.k === 'done' ? 120 : small ? 210 : 300)) * .46, 4, 150); };
const introSc = {
  region: () => intro.k === 'big' ? inBox() : null,
  /** 目の位置・高さ・間隔。 */
  face() {
    const b = inBox(), mid = (b.y0 + b.y1) / 2, k = intro.k, H = world.H;
    if (k === 'cover') { const s = coverS(); return intro.out ? [mid, 62, .72] : [world.t - intro.t0 < .75 ? H / 2 : mid, 200 * s, .69]; }
    if (k === 'work' || k === 'done') { const h = H < 640 ? 42 : 56; return [b.y0 + inLead() + h / 2, h]; } return [mid, clamp((b.y1 - b.y0) * .22, 38, 62)];
  },
  tick(dt) {
    const i = intro, { k, L } = i, b = inBox(), W = world.W, cx = W / 2, cy = (b.y0 + b.y1) / 2, m = L[0], c = L[5], age = world.t - i.t0;
    world.press.t = k === 'big' ? 1 : 0; for (const q of [i.tip, i.edge, i.up, i.dn]) q.step(dt); m.eyeB = lerp(m.eyeB, k === 'cover' && !i.out ? 1.19 : 1, ease(6, dt));
    if (k === 'cover') {
      m.x = cx; m.y = cy; m.R.t = 120; if (i.out) { i.out += dt / .5; if (i.out >= 1) inGo('touch'); return; }
      if (age < .5) m.nextBlink = i.t0 + .62; if (age > .66 && !i.press) i.press = world.t; if (age > .72) i.tip.t = 1; if (age > .84) i.edge.t = 1; return;
    }
    if (k === 'big') {
      L.forEach((q, j) => { q.w = q === c ? (age < .9 && !calm.matches ? .95 : 2.05) : [1.12, 1, 1.06, .92, .96][j]; q.eyeUp.t = .1; q.eyeK.t = 1.05; q.look = q === c || age < 1.2 ? null : { x: c.x, y: c.y }; q.awake = true; }); c.wide.t = age > .9 ? .7 : 0;
      jostle(L, b, dt, i.held); const R = c.vis; c.eyeUp.t = age > 1 ? 1.15 : .1; const w = Math.min(R * 1.5, 210); inLab.style.width = w + 'px'; inLab.style.transform = `translate(${c.x + c.ox - w / 2}px,${c.y + c.oy + R * .02}px)`; inLab.style.opacity = age > 1.1 && R > 74 && c.e.x < .05 ? 1 : 0;
    } else {
      const hero = i.face(); for (const q of L) if (q === hero) toward(q, cx, cy, Math.min(W * .3, (b.y1 - b.y0) * .36, 128), dt, 120, 14); else toward(q, q.x < cx ? -110 : W + 110, q.y, 44, dt, 46, 13); hero.eyeUp.t = .1; hero.eyeK.t = 1.05;
      if (k === 'ask') { const f = document.activeElement?.closest?.('.asks button') || $('.asks button:hover', inText); if (f && m.mouth.t < 1) { const r = f.getBoundingClientRect(), a = app.getBoundingClientRect(); m.look = { x: r.left - a.left + r.width / 2, y: r.top - a.top }; } else if (m.mouth.t < 1) m.look = null; } else if (k === 'work') m.look = null;
      if (k === 'allow' && !i.touched && !calm.matches) { const u = (age - 1.6) % 3.2; $('.hold', inText)?.style.setProperty('--v', age > 1.6 && u < .9 ? Math.sin(u / .9 * Math.PI) * .24 : 0); }
    }
    if (k === 'work' || k === 'done') { const h = world.H < 640 ? 42 : 56; inTalk.style.top = `${b.y0 + inLead() + h + (world.H < 640 ? 14 : 34)}px`; }
    if (!inTap.hidden) { const q = i.face(), R = q.vis * 1.04; inTap.style.width = inTap.style.height = R * 2 + 'px'; inTap.style.transform = `translate(${q.x + q.ox - R}px,${q.y + q.oy - R}px)`; }
  },
  over(c) { if (intro.k === 'cover') drawCover(c); else if (intro.k === 'touch') drawGhost(c, intro.L[0]); else if (intro.k === 'big' && world.t - intro.t0 > 1.4) drawGhost(c, intro.L[5], .64, 0); }, // 名前と用件にかからない位置
};

/* ---------- 使い始めてからの案内 ---------- */
const tipB = $('#tip'); const tipOff = () => { tipB.hidden = true; };
/** 最初にチームの画面が開いたときだけ出す、一言の案内。 */
function tipOn() { tipB.innerHTML = `<b>${phrase('最初の依頼は、ここから')}</b><span>${phrase('担当は、内容から選びます。')}</span>`; tipB.hidden = false; }
tipB.onclick = () => startAsk(); app.addEventListener('pointerdown', (e) => { if (!tipB.hidden && !tipB.contains(e.target)) tipOff(); });
/** 最初の依頼を送った直後に、通知をすすめる。端末の許可は、押したあとに初めて求める。 */
const offerPush = (m) => { if (S.demo || !['home', 'chat'].includes(S.scr) || V.push === 'on') return; sheet(`<div class="shface">${m.members ? faceSVG(m, 84) : faceSVG(m, 84, 'idle')}</div><h2>${phrase('終わったら、通知しますか？')}</h2><p class="d">${phrase('アプリを閉じても、作業は PC で続きます。返信が届いたときと、許可が必要なときにお知らせします。')}</p><div class="acts"><button class="obtn" data-do="close">あとで</button><button class="ibtn" style="flex:1" data-do="yes">通知を受け取る</button></div>${note('通知は、Hermate のリレーと Google を経由して届きます。設定でいつでも変更できます。')}`, {
  yes: () => { closeSheet(); setTimeout(() => sure('Hermate に通知の送信を許可しますか？', 'ここで、端末の確認画面が開きます。', '許可', () => { V.push = 'on'; say('通知をオンにしました'); }, { danger: false, no: '許可しない' }), calm.matches ? 30 : 420); },
}); };
JUMP.intro = (at) => openIntro(at === 'again' ? { again: true } : { at });
