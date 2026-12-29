// エージェント：押し合う全体表示と、作業中の顔だけが動く軽い一覧。依頼・探すもここにある。
const rank = (m) => ({ wait: 5, news: 4, work: 3, idle: 2, sleep: 1 })[m.state];
const asking = () => dock.dataset.mode === 'ask';
const weight = (m) => {
  const w = { wait: 1.62, news: 1.2, work: 1.14, idle: m.members ? 1.02 : .9, sleep: .8 }[m.state];
  return asking() && S.scr === 'home' ? (m === S.pick ? 1.7 : .84) : w;
};
const toward = (m, x, y, R, dt, k = 78, c = 13) => {
  if (calm.matches) { m.x = x; m.y = y; m.vx = m.vy = 0; } else for (let i = 0; i < 2; i++) { m.vx += ((x - m.x) * k - m.vx * c) * dt / 2; m.vy += ((y - m.y) * k - m.vy * c) * dt / 2; m.x += m.vx * dt / 2; m.y += m.vy * dt / 2; }
  m.R.t = R;
};
/** 本体どうしが押し合って、枠の中におさまる。 */
function jostle(L, g, dt, held) {
  const A = Math.max(2e4, (g.x1 - g.x0) * (g.y1 - g.y0)); let sum = 0; for (const m of L) sum += m.w * m.w;
  const k = Math.sqrt(A * (L.length > 9 ? .8 : .87) / Math.PI / (sum || 1)), cap = Math.min(g.x1 - g.x0, g.y1 - g.y0) * .4, cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2, h = dt / 3; for (const m of L) m.R.t = Math.min(cap, m.w * k);
  for (let q = 0; q < 3; q++) {
    for (let i = 0; i < L.length; i++) {
      const a = L[i]; if (a.e.x > .6) continue; const r = a.R.x * .94, pull = 1.6 + a.w * a.w * 2.2;
      a.vx += (cx - a.x) * pull * h; a.vy += (cy - a.y) * pull * h;
      for (const [d, s, ax] of [[g.x0 + r - a.x, 1, 'vx'], [a.x + r - g.x1, -1, 'vx'], [g.y0 + r - a.y, 1, 'vy'], [a.y + r - g.y1, -1, 'vy']]) if (d > 0) a[ax] += s * d * 130 * h;
      for (let j = i + 1; j < L.length; j++) {
        const b = L[j]; let dx = b.x - a.x, dy = b.y - a.y; if (dx * dx + dy * dy < .5) { dx = Math.cos(i * 2.4 + j); dy = Math.sin(i * 2.4 + j); } const D = Math.hypot(dx, dy), o = (a.R.x + b.R.x) * .965 - D; if (o <= 0) continue;
        const ma = a.R.x ** 2, mb = b.R.x ** 2, f = o * 150 * h, nx = dx / D, ny = dy / D;
        a.vx -= nx * f * 2 * mb / (ma + mb); a.vy -= ny * f * 2 * mb / (ma + mb); b.vx += nx * f * 2 * ma / (ma + mb); b.vy += ny * f * 2 * ma / (ma + mb);
      }
    }
    for (const m of L) {
      const f = Math.exp(-5.5 * h); m.vx *= f; m.vy *= f; if (held?.m === m && held.moved) { m.vx = (held.x - m.x) * 16; m.vy = (held.y - m.y) * 16; }
      m.x = clamp(m.x + m.vx * h, g.x0 + 10, g.x1 - 10); m.y = clamp(m.y + m.vy * h, g.y0 + 10, g.y1 - 10);
    }
  }
}
let homeTop = 150, homeDrag = null;
const shown = () => mates.filter((m) => !m.away);
const listing = () => V.home === 'list';
/* どちらで見るかは端末に覚えておき、次に開いたときも同じ表示で始める。V.team が選んだほう、V.home が今出しているほう */
const KEEP = { get: (k) => { try { return localStorage.getItem(`hermate.${k}`); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(`hermate.${k}`, v); } catch {} } };
V.home = V.team = KEEP.get('team') === 'list' ? 'list' : 'body';
/** 一覧で、いま canvas に描いている相手。切り替えた直後は全員、会話から戻るときはその1人。空になったら描画を止める。 */
let cast = [], castT = 0;
/** 表示しない人、絞り込みから外れた人を片づける。 */
function sift() {
  const none = S.view === 'empty' || S.view === 'err', F = V.folder;
  for (const m of mates) { const was = m.away; m.away = none || m.hidden || (!asking() && F !== 'all' && (F === 'fav' ? !m.fav : F === 'group' ? !m.members : m.folder !== F)); if (was && !m.away) { m.R.set(4); m.r.fill(6); m.rv.fill(0); m.x = world.W / 2 + Math.random() * 120 - 60; m.y = world.H * .5 + Math.random() * 120 - 60; } if (m.lab) m.lab.hidden = m.away; }
}
const home = {
  region() { const bottom = $('#hits').hidden ? world.H - dock.offsetHeight - (slip.classList.contains('on') ? 58 : 20) : $('#hits').offsetTop - 8; return { x0: 7, y0: homeTop, x1: world.W - 7, y1: bottom }; },
  enter(prev) { if (prev !== 'home') { cast = listing() && !ROOTS[prev] ? mates.filter((m) => m.e.x > .03 || m.R.x > 45) : []; castT = 0; for (const m of mates) if (listing() && !cast.includes(m)) m.R.set(0); } drawHome(); homeTop = $('#s-home .top').offsetHeight + 12; },
  rest: () => listing() && !cast.length,
  top() { $('#homeList').scrollTo({ top: 0, behavior: calm.matches ? 'auto' : 'smooth' }); },
  tick(dt) {
    world.press.t = listing() ? 0 : 1;
    for (const m of mates) if (m.away) { m.R.t = 0; m.vx *= .8; m.vy *= .8; }
    if (listing()) { home.rows(dt); return; }
    const g = home.region(), L = shown(); for (const m of L) m.w = weight(m); jostle(L, g, dt, homeDrag);
    for (const m of L) {
      // 目と文字をひとかたまりとして、本体のまんなかに置く。入りきらないときは名前だけにする
      const R = m.vis, B = m.lab, X = m.x + m.ox, Y = m.y + m.oy; if (!B) continue;
      const eye = R * (m.members ? .52 : .36), H = m.labH || 40, G = eye + R * .11 + H, floor = Math.min(m.r[N / 4], m.r[N / 4 - 6], m.r[N / 4 + 6]) - m.oy, was = B.dataset.s;
      const L3 = R > 96 ? ['big', 'mid', 'small'] : R > 68 && !m.members ? ['mid', 'small'] : ['small'];
      if (m.labS === was && m.labW) B.real[was] = [m.labW, H, B.lt];
      const size = asking() && S.pick && m !== S.pick ? 'small' : L3.find((s) => fits(m, s, was, R, Y, eye, floor, L.length > 9));
      if (B.dataset.s !== size) { if (LSIZE.indexOf(size) > LSIZE.indexOf(was)) B.bad[was] = [R, B.lt, world.t]; B.dataset.s = size; B.className = `lab ${size}`; }
      m.eyeUp.t = clamp((G - eye) / 2 / (R * .34), .3, 1.8); m.crewUp = clamp((G - eye) / 2 / R + .02, .12, .5);
      const [l, r] = spanAt(m, Y - G / 2 + eye + R * .11 + H * .84), w = clamp(r - l - (L.length > 9 ? 8 : 20), L.length > 9 ? 40 : 60, 250), mid = lerp(X, (l + r) / 2, .85); m.labW = w; B.style.width = w + 'px'; B.style.transform = `translate(${mid - w / 2}px,${Y - G / 2 + eye + R * .11}px)`;
      B.style.opacity = m.e.x > .06 || m.mouth.x > .1 || R < 26 ? 0 : '';
      m.look = asking() ? { x: world.W * .4 + (askT.value.length % 16) * 7, y: world.H - 40 } : homeDrag?.moved && homeDrag.m !== m ? { x: homeDrag.x, y: homeDrag.y } : S.view === 'load' ? { x: world.W / 2 + Math.sin(world.t * 2.2) * 200, y: g.y0 } : null;
      m.wide.t = asking() && m === S.pick ? 1 : homeDrag?.m === m ? .8 : 0;
    }
  },
  /** 一覧。体は行の左端へ歩いて並び、着いたら小さな絵（rowFace）に替わる。そのあと canvas には何も描かない。 */
  rows(dt) {
    if (!cast.length) return; castT += dt; let moving = false;
    for (const m of mates) {
      if (m.lab) m.lab.style.opacity = 0; const p = cast.includes(m) && !m.away ? rowSpot(m) : null; if (!p) { m.R.t = 0; continue; }
      toward(m, p.x, p.y, 24, dt, 320, 32); m.eyeUp.t = .1; m.crewUp = 0; m.eyeK.t = 1.15; m.look = null;
      if (Math.hypot(m.x - p.x, m.y - p.y) > 1 || Math.abs(m.R.x - 24) > .8 || m.e.x > .004) moving = true;
    }
    if (!moving || castT > 1.5) { cast = []; $$('#homeList .out').forEach((n) => n.classList.remove('out')); for (const m of mates) m.R.set(0); }
  },
  /** 一覧から動き出す前に、描いていなかった体を行の顔の位置へ置く。 */
  wake() {
    for (const m of mates) { if (cast.includes(m)) continue; const p = rowSpot(m); m.vx = m.vy = 0; m.R.set(p ? 24 : 0); m.r.fill(p ? 24 : 3); m.rv.fill(0); m.tint = m.rgb.slice(); if (p) { m.x = p.x; m.y = p.y; } m.rowEl?.classList.add('out'); }
    cast = mates.slice(); castT = 0;
  },
};
/** 一覧の行で、顔を置く位置。画面の外に出ている行では null。 */
function rowSpot(m) { if (!m.rowEl?.isConnected) return null; const a = app.getBoundingClientRect(), r = m.rowEl.getBoundingClientRect(), y = r.top - a.top + r.height / 2; return r.height && y > homeTop - 6 && y < world.H + 30 ? { x: r.left - a.left + 30, y } : null; }
/** 全体と一覧を切り替える。keep が false のときは、選んだほうとしては覚えない（案内で見せるとき）。 */
function setHome(k, keep = true) {
  if (keep) { V.team = k; KEEP.set('team', k); } if (V.home === k) return;
  if (S.scr !== 'home') { V.home = k; return; }
  if (k === 'body') { home.wake(); cast = []; } else { cast = mates.slice(); castT = 0; }
  V.home = k; buzz(8); drawHome(); refresh(); mates.forEach((m) => m.boing(90));
}
/** 本体の高さ y での左右の端。文字の幅と位置を、実際の輪郭に合わせるために使う。 */
function spanAt(m, y) {
  let l = 1e9, r = -1e9; for (let i = 0; i < N; i++) { const j = (i + 1) % N, a = m.py[i], b = m.py[j]; if ((a <= y) === (b <= y)) continue; const x = lerp(m.px[i], m.px[j], (y - a) / (b - a)); if (x < l) l = x; if (x > r) r = x; }
  return r > l ? [l, r] : [m.x - m.vis * .7, m.x + m.vis * .7];
}
function homeSpots() {
  const g = home.region(), W = world.W, cx = W / 2, cy = (g.y0 + g.y1) / 2, P = [[.42, -.1], [-.55, .62], [.6, .6], [-.62, -.62], [.05, .95], [.75, -.75], [-.8, 0], [.8, .1]];
  mates.forEach((m, i) => { const p = P[i % P.length]; m.x = cx + p[0] * W * .4; m.y = cy + p[1] * (g.y1 - g.y0) * .4; m.R.set(20); m.r.fill(20); });
}
/** その大きさで名前・一行・ボタンを出したときの高さ。語が入りきらない幅なら出さない。 */
const lens = (t) => [...t].reduce((a, c) => a + (c.charCodeAt(0) < 256 ? .6 : 1), 0);
function needH(B, s, w) {
  const big = s === 'big', f = big ? 15 : 13, t = B.children[1], em = B.children[2];
  if (B.lt !== t.textContent) { B.lt = t.textContent; B.ll = lens(B.lt); B.lw = Math.max(0, ...$$('.ph', t).map((n) => lens(n.textContent))); }
  if (B.lw * f > w || lens(B.children[0].textContent) * (big ? 24 : 18) > w + 14) return 999;
  const n = B.ll ? clamp(Math.ceil(B.ll * f / (w - f)), 1, 2) : 0;
  return (big ? 31 : 23) + (n ? 3 + n * f * 1.45 : 0) + (big && !em.hidden && em.textContent ? 51 : 0);
}
/** 名前・一行・ボタンが、本体の下のふちに収まるか。一度はみ出した大きさは、本体が育つまで試さない。 */
const LSIZE = ['big', 'mid', 'small'];
function fits(m, s, was, R, Y, eye, floor, many) {
  if (s === 'small') return true; const B = m.lab, b = B.bad[s], top = eye + R * .11; let w = R * 1.5, h = 0;
  for (let i = 0; i < 3; i++) { h = needH(B, s, w); if (h > 900) return false; const [l, r] = spanAt(m, Y - (top + h) / 2 + top + h * .84); w = clamp(r - l - (many ? 8 : 20), many ? 40 : 60, 250); }
  if (was !== s && b && b[1] === B.lt && R < b[0] * 1.05 && world.t - b[2] < 20) return false;
  const q = B.real[s]; if (q && q[2] === B.lt && Math.abs(q[0] - w) < w * .1) h = Math.max(h, q[1]); return (top + h) / 2 <= floor * (was === s ? 1 : .93);
}
const labSize = new ResizeObserver((L) => { for (const e of L) { const m = mates.find((q) => q.lab === e.target); if (m) { m.labH = e.contentRect.height; m.labS = m.lab.dataset.s; } } });
function labels() {
  $('#labels').replaceChildren(...mates.map((m) => { const b = el('<button class="lab"><b></b><span></span><em></em></button>'); m.lab = b; b.real = {}; b.bad = {}; labSize.observe(b); b.onclick = () => tapMate(m); return b; })); sift();
}
/* ---------- 見出しと一覧 ---------- */
const headline = () => {
  if (asking()) return S.pick ? `${S.pick.name}に依頼します` : '誰に依頼しますか？'; if (S.view === 'load') return '読み込んでいます'; if (S.view === 'off') return '接続していません'; if (S.view === 'empty') return 'エージェントがいません'; if (S.view === 'err') return '読み込めませんでした';
  const L = shown().filter((m) => !m.members), n = (s) => L.filter((m) => m.state === s), w = mates.filter((m) => !m.members && !m.hidden && owes(m)), f = n('news'), k = n('work');
  return w.length > 1 ? `${w.length}人が待っています` : w.length ? `${w[0].name}が待っています` : f.length ? `${f[0].name}から新着があります` : k.length ? `対応待ちはありません。${k.length}人が作業中です` : '全員が待機中です';
};
/** ホームに出す一行。対応待ちはその内容、作業中は「作業中」だけ、ほかは最後の返信。 */
const lineOf = (m) => ['off', 'load'].includes(S.view) ? '' : m.state !== 'wait' && owes(m) ? '対応待ち' : m.state === 'work' && !m.doing ? '作業中' : m.line;
/** いま手を動かしているか。メインでもサイドでも、どれか1つの会話が進んでいれば作業中。 */
const atWork = (m) => S.view === 'ok' && (m.state === 'work' || m.threads.some((t) => !t.archived && t.state === 'work'));
/** 一覧の顔。作業中の相手だけ、目と体を CSS で動かす。行を描き直しても続きから動くように、始まりの位置は時刻で決める。 */
const rowFace = (m, mood) => atWork(m) ? `<span class="busy" style="--at:${(-performance.now() / 1000 - m.ph).toFixed(2)}s">${faceSVG(m, 62, mood === 'happy' ? mood : 'work')}</span>` : faceSVG(m, 62, mood);
const sideNews = (m) => m.threads.some((t, i) => i && !t.archived && (t.unread || t.state === 'work'));
const statusOf = (m) => owes(m) ? `<b class="st wait">対応待ち</b>` : m.state === 'work' ? '<b class="st">作業中</b>' : m.state === 'news' ? '<b class="st">新着</b>' : '';
function drawHome() {
  sift(); $$('#h-view button').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === V.home));
  const many = mates.length > 9, P = $('#homePills'), show = (many || listing() || V.folder !== 'all') && !asking() && S.view === 'ok'; P.hidden = !show;
  if (show) P.innerHTML = pills('folder', [['all', 'すべて'], ['fav', 'お気に入り'], ...FOLDERS.map((f) => [f, f]), ['group', 'グループ']], V.folder, 'フォルダ');
  $('#s-home').classList.toggle('listed', listing()); const B = $('#homeBlank'); B.hidden = !['empty', 'err'].includes(S.view);
  if (!B.hidden) B.innerHTML = S.view === 'empty' ? blank('最初のエージェントを作成してください', '名前と役割を決めるだけで作成できます。<br>記憶とスキルは、エージェントごとに独立しています。', btn('エージェントを作成', { ink: 1, do: 'new', i: 'plus' })) : blank('一覧を表示できません', '接続を確認して、もう一度試してください。', btn('再接続', { ink: 1, do: 'reconnect', i: 'redo' }));
  const H = $('#homeList'); H.hidden = !listing() || !['ok', 'off', 'load'].includes(S.view); if (H.hidden) return;
  H.style.top = `${$('#s-home .top').offsetHeight + 4}px`; homeTop = $('#s-home .top').offsetHeight + 12; const y = H.scrollTop, F = V.folder, all = mates.filter((m) => !m.hidden), sec = [], ask = asking();
  H.classList.toggle('choose', ask); H.style.paddingBottom = ask && !$('#hits').hidden ? `${world.H - $('#hits').offsetTop + 12}px` : '';
  const add = (k, t, L) => { if (L.length) sec.push([k, t, L]); }; const free = bots().filter((m) => !m.hidden);
  if (ask) sec.push(['', '', [...all].sort((a, b) => !!a.members - !!b.members)]); else if (F === 'all') { add('fav', 'お気に入り', all.filter((m) => m.fav)); FOLDERS.forEach((f) => add(f, f, free.filter((m) => m.folder === f && !m.fav))); add('none', 'フォルダなし', free.filter((m) => !m.folder && !m.fav)); add('group', 'グループ', all.filter((m) => m.members && !m.fav)); } else add(F, F === 'fav' ? 'お気に入り' : F === 'group' ? 'グループ' : F, shown());
  H.replaceChildren(); for (const m of mates) m.rowEl = null;
  for (const [k, t, L] of sec) {
    // 依頼中は、見出しをはぶいて全員を並べ、行に触れて相手を選ぶ
    if (ask) { for (const m of L) { const on = S.pick === m, r = el(`<div class="mrow${on ? ' on' : ''}"><button class="mb" data-do="open" data-x="${m.id}" aria-pressed="${on}"><span class="av">${rowFace(m, on ? 'happy' : 'idle')}</span><span class="tx"><b>${esc(m.name)}</b><small>${esc(m.role)}</small></span>${on ? ico(I.ok, 22, 2.8) : ''}</button></div>`); m.rowEl = r; H.append(r); } continue; }
    const shut = V[`fold.${k}`]; H.append(el(`<button class="fold" data-do="fold" data-x="${esc(k)}" aria-expanded="${!shut}"><span>${esc(t)}</span><small>${L.length}</small>${ico(shut ? I.go : I.dn, 17, 2.8)}</button>`)); if (shut) continue;
    for (const m of [...L].sort((a, b) => rank(b) - rank(a))) { const r = el(`<div class="mrow${cast.includes(m) ? ' out' : ''}"><button class="mb" data-do="open" data-x="${m.id}"><span class="av">${rowFace(m, m.dozing ? 'sleep' : m.state)}</span><span class="tx"><b>${esc(m.name)}${m.mute ? ico(I.belloff, 15) : ''}</b><small>${statusOf(m)}${esc((m.state === 'work' && !m.doing ? sideTitle(m) || lastWords(m) : m.line) || '')}</small></span><time>${esc(m.threads[0].when)}</time></button><button class="mm" data-do="menu" data-x="${m.id}" aria-label="${esc(m.name)}のメニュー">${ico(I.more, 22)}</button></div>`); m.rowEl = r; H.append(r); if (sideNews(m)) $('time', r).classList.add('dot'); }
  }
  const hid = [...mates.filter((m) => m.hidden), ...MATES.filter((d) => d.hidden && !by(d.id))]; if (hid.length && F === 'all' && !ask) { const shut = V['fold.hid'] !== false; H.append(el(`<button class="fold" data-do="fold" data-x="hid" aria-expanded="${!shut}"><span>非表示</span><small>${hid.length}</small>${ico(shut ? I.go : I.dn, 17, 2.8)}</button>`)); if (!shut) for (const m of hid) H.append(el(`<div class="mrow"><button class="mb" data-do="unhide" data-x="${m.id}"><span class="av">${faceOf(m.id, 48, 'sleep')}</span><span class="tx"><b>${esc(m.name)}</b><small>タップで一覧に戻す</small></span></button></div>`)); }
  H.scrollTop = y; const on = ask && $('.mrow.on', H); if (on) { const top = on.offsetTop, end = top + on.offsetHeight - H.clientHeight + parseFloat(getComputedStyle(H).paddingBottom); if (H.scrollTop < end) H.scrollTop = end; if (H.scrollTop > top - 6) H.scrollTop = top - 6; }
}
const sideTitle = (m) => { const t = m.threads.find((q, i) => i && q.state === 'work'); return t ? `「${t.title}」` : ''; };
wire($('#s-home'), () => ({ v: {}, redraw() { drawHome(); refresh(); }, on: {
  fold: (k) => { V[`fold.${k}`] = k === 'hid' ? V['fold.hid'] === false : !V[`fold.${k}`]; if (k !== 'hid') { /* たたんだ人の本体は小さくなって消える */ } drawHome(); }, open: (id) => asking() ? tapMate(by(id)) : openAtWait(by(id)), menu: (id) => mateMenu(by(id)), new: () => openNew(), reconnect: () => reconnect(),
  unhide: (id) => { let m = by(id); if (!m) m = join(MATES.find((q) => q.id === id)); m.hidden = false; labels(); drawHome(); say(`${m.name}を一覧に戻しました`); },
} }));
$$('#h-view button').forEach((b) => { b.innerHTML = ico(b.dataset.v === 'list' ? I.list : I.heap, 23); b.title = b.ariaLabel; b.onclick = () => setHome(b.dataset.v); });
$('#b-new').innerHTML = ico(I.plus, 26); $('#b-new').onclick = () => menu('追加', [['エージェントを作成', 'mates', () => openNew(), { s: '形と色を選んで、名前と役割を決める' }], ['グループを作成', 'users', () => goTo('roomnew'), { s: '2〜6人で1つの会話をする' }]]);
/** エージェントを画面に加える。 */
function join(d) { const m = new Mate({ ...d, th: 0 }); const a = mates.length * 2.4; m.x = world.W / 2 + Math.cos(a) * 110; m.y = world.H / 2 + Math.sin(a) * 190; mates.push(m); return m; }
function setCrowd(on) { S.crowd = on; if (on) MATES.filter((d) => d.crowd && !by(d.id)).forEach(join); else for (let i = mates.length - 1; i >= 0; i--) if (mates[i].crowd) mates.splice(i, 1); if (!on) V.folder = 'all'; labels(); drawHome(); refresh(); }

function refresh() {
  const d = new Date(); $('#date').textContent = `${fmtDay(d)} ${WD[d.getDay()]}曜日`; put($('#headline'), headline());
  for (const m of mates) if (m.lab) { const [b, s, e] = m.lab.children, l = asking() ? m.role : lineOf(m); b.textContent = m.name; put(s, l || ''); e.textContent = doOf(m); e.style.display = m.state === 'wait' && !asking() && S.view === 'ok' ? '' : 'none'; m.lab.setAttribute('aria-label', `${m.name}、${m.state === 'wait' ? '対応待ち、' : m.state === 'news' && !owes(m) ? '新着、' : ''}${l}`); m.lab.classList.toggle('side', sideNews(m) && !asking()); }
  if (S.scr === 'home') { homeTop = $('#s-home .top').offsetHeight + 12; if (listing()) drawHome(); paint(); }
  syncTray();
}
/** 大きい相手に出すボタン。何をすれば進むかを、そのまま言う。 */
const doOf = (m) => m.threads.some((t) => t.msgs.some((q) => q.q)) && !m.threads.some((t) => t.msgs.some((q) => q.ask)) ? '回答する' : '確認する';
function hitMate(x, y) { let best = null, bd = 1; for (const m of shown()) { const d = Math.hypot(x - m.x, y - m.y) / (m.R.x * 1.08); if (d < bd) { bd = d; best = m; } } return best; }
{ const h = $('#s-home'); let hold;
  h.addEventListener('pointerdown', (e) => {
    if (listing() || e.target.closest('.hbtn,#hits,.pills,#homeBlank')) return; const [x, y] = at(e), m = hitMate(x, y); if (!m) return; h.setPointerCapture(e.pointerId);
    homeDrag = { m, x, y, sx: x, sy: y, moved: false }; m.poke(Math.atan2(y - m.y, x - m.x), 420); buzz(6);
    hold = setTimeout(() => { if (homeDrag && !homeDrag.moved && !asking()) { homeDrag = null; buzz(14); mateMenu(m); } }, 520);
  });
  h.addEventListener('pointermove', (e) => { if (!homeDrag) return; const [x, y] = at(e); homeDrag.x = x; homeDrag.y = y; if (!homeDrag.moved && Math.hypot(x - homeDrag.sx, y - homeDrag.sy) > 9) { homeDrag.moved = true; clearTimeout(hold); } });
  const up = (e) => { clearTimeout(hold); const d = homeDrag; homeDrag = null; if (!d) return; if (d.moved) { d.m.boing(140); if (d.m.state !== 'sleep') d.m.smile(.8); } else if (e.type === 'pointerup') tapMate(d.m); };
  h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}
function tapMate(m) {
  if (asking()) { S.pick = m; S.pickedByHand = true; m.boing(200); m.smile(.7); askFace(); refresh(); findHits(askT.value.trim()); return; }
  if (S.view === 'off') { openGate('offline'); return; } openAtWait(m);
}
/** 本体に触れるとメインチャット。対応待ちがサイドチャットにあるときだけ、その会話を開く。 */
function openAtWait(m) { const i = m.threads.findIndex((t) => !t.archived && t.msgs.some((q) => q.ask || q.q || q.gact?.kind === 'approval')); m.th = Math.max(0, i); openChat(m); }
addEventListener('pointermove', (e) => { const [x, y] = at(e); world.ptr = { x, y, t: world.t }; }, { passive: true });
addEventListener('pointerdown', (e) => { const [x, y] = at(e); world.ptr = { x, y, t: world.t }; }, { passive: true });

/* ---------- 長押しメニュー ---------- */
function mateMenu(m) {
  const g = !!m.members; menu(m.name, [
    ['会話を開く', 'threads', () => { m.th = 0; openChat(m); }, { s: g ? '' : 'メインチャット' }], !g && ['新しいサイドチャット', 'plus', () => { newSide(m); openChat(m); }],
    [g ? 'グループの詳細' : 'プロフィール', g ? 'users' : 'mates', () => g ? goTo('room', m.id) : openSelf(m)], !g && ['画面を開く', 'screen', () => openLive(m)],
    [m.fav ? 'お気に入りから外す' : 'お気に入りに追加', m.fav ? 'starf' : 'star', () => { m.fav = !m.fav; drawHome(); say(m.fav ? 'お気に入りに追加しました' : 'お気に入りから外しました'); }], ['フォルダへ移動', 'folder', () => folderSheet(m), { r: m.folder || 'なし' }],
    !g && ['複製', 'dup', () => { const c = join({ ...m, id: 'c' + Date.now(), name: `${m.name}のコピー`, state: 'idle', line: 'まだ会話はありません', fav: false, threads: [{ when: '今', msgs: [] }], color: PALETTE[(PALETTE.indexOf(m.color) + 3) % 8], lab: null }); labels(); refresh(); c.boing(300); say(`${c.name}を作成しました`); }], ['一覧に表示しない', 'eyeoff', () => { m.hidden = true; drawHome(); refresh(); say(`${m.name}を非表示にしました`); }],
    [g ? 'グループを解散' : '削除', 'trash', () => dropMate(m), { danger: 1 }],
  ], { face: faceSVG(m, 54), s: m.role });
}
function folderSheet(m) {
  sheet((v) => `<h2>${esc(m.name)}の移動先</h2>${radio('f', [['', 'なし'], ...FOLDERS.map((f) => [f, f])], m.folder || '')}<h3>新しいフォルダ</h3><form class="addn">${`<input id="nf" data-f="nf" placeholder="新しいフォルダの名前" value="${esc(v.nf || '')}" autocomplete="off">`}<button type="button" class="ibtn" data-do="add">作成</button></form>`, { f: (f) => { m.folder = f; drawHome(); say(f ? `「${f}」に移動しました` : 'フォルダから出しました'); closeSheet(); if (S.scr === 'self') drawSelf(m); return false; }, add: (x, c) => { const n = (c.v.nf || '').trim(); if (!n) return; if (!FOLDERS.includes(n)) FOLDERS.push(n); m.folder = n; closeSheet(); drawHome(); say(`「${n}」を作成して移動しました`); } });
}
function dropMate(m) {
  const g = !!m.members; sure(g ? `「${m.name}」を解散しますか？` : `${m.name}を削除しますか？`, g ? 'エージェントはそのまま残ります。元に戻せません。' : `${esc(m.name)}と、その Hermes プロファイルを完全に削除します。会話、記憶、スキルも削除されます。元に戻せません。`, g ? '解散する' : '削除する', async () => {
    toRoot('home'); await wait(calm.matches ? 10 : 260); m.R.t = 0; m.away = true; m.lab.hidden = true; await wait(calm.matches ? 10 : 500); mates.splice(mates.indexOf(m), 1); mates.forEach((q) => { if (q.members) q.members = q.members.filter((x) => x !== m.id); }); labels(); refresh(); say(g ? '解散しました' : '削除しました');
  }, { face: faceSVG(m, 72, 'idle') });
}

/* ---------- 依頼・探す ---------- */
function startAsk() { if (S.scr !== 'home' || hist.length) toRoot('home'); S.pick = null; S.pickedByHand = false; S.side = false; askT.value = ''; setDock('ask'); sift(); drawHome(); askFace(); refresh(); askT.focus(); }
function endAsk() { S.pick = null; askT.value = ''; askT.blur(); size(); setDock('tabs'); drawHome(); refresh(); }
function askFace() { const m = S.pick || by('luna') || mates[0]; $('#askS').innerHTML = faceSVG(m, 50, 'idle'); $('#askS').setAttribute('aria-label', `${m.name}に送る`); }
const size = () => { askT.style.height = 'auto'; askT.style.height = Math.min(104, askT.scrollHeight) + 'px'; };
// 設定や機能も、名前で探せる
const PLACES = [['受信トレイ', 'inbox', '通知 承認 届いた'], ['すべてのルーティン', 'routines', '定期実行 予定 毎朝'], ['連携', 'connect', 'コネクタ アプリ MCP'], ['保管庫', 'vault', 'パスワード ログイン カード 住所 保管庫'], ['外部パスワード管理', 'managers', '1Password Bitwarden'], ['API キー', 'keys', '環境変数'], ['利用枠', 'limits', 'レート制限 使用状況 使用量 残り ゲージ ピン'], ['AI プロバイダー', 'providers', 'モデル サインイン'], ['既定のモデル', 'model', 'モデル', 'app:'], ['表示するモデル', 'models', 'モデル管理 非表示 隠す'], ['チームの表示', 'tools', '設定 一覧 リスト 全体 軽い 重い 動き', 'look'], ['テーマ', 'tools', '設定 外観 ダーク ライト 夜 表示', 'look'], ['作業の画面を自動で開く', 'tools', '設定 表示', 'look'], ['プッシュ通知', 'push', '設定 通知 お知らせ'], ['ロックと本人確認', 'locks', '設定 アプリロック 生体認証 PIN'], ['接続先', 'server', '設定 サーバー サインアウト ログアウト'], ['このアプリについて', 'about', 'バージョン ライセンス']];
const plain = (q) => (q.me || q.a || '').replace(/\*\*/g, '');
function searchAll(v, cat = 'all') {
  const key = v.replace(/[をにはのがでと、。？?！!]/g, ' ').split(/\s+/).filter((k) => k.length > 1 || v.trim().length === 1), out = { people: [], talk: [], arc: [], link: [], place: [] }; if (!key.length) return out; const has = (t) => key.find((k) => t.toLowerCase().includes(k.toLowerCase()));
  for (const m of mates) { if (has(m.name + m.role)) out.people.push({ m }); m.threads.forEach((t, i) => { const txt = t.msgs.map(plain).join(' '), k = has(`${titleOf(m, i)} ${txt}`); if (!k) return; const p = Math.max(0, txt.indexOf(k) - 6); (t.archived ? out.arc : out.talk).push({ m, i, t, k, s: txt.slice(p, p + 40) }); }); }
  for (const a of APPS) if (has(BRANDS[a.b].name + (a.d || ''))) out.link.push({ t: BRANDS[a.b].name, b: a.b, s: a.on ? '接続済み' : a.d, go: 'appd', arg: a.b }); for (const q of MCPS) if (has(q.id)) out.link.push({ t: q.id, s: 'MCP サーバー', go: 'mcp', arg: q.id }); for (const [t, go, w, arg] of PLACES) if (has(t + w)) out.place.push({ t, go, arg }); return out;
}
const markHit = (s, k) => k ? esc(s).split(esc(k)).join(`<mark>${esc(k)}</mark>`) : esc(s);
function findHits(v) {
  const box = $('#hits'); if (!asking() || !v) { box.hidden = true; return; } const o = searchAll(v), L = [...o.talk.slice(0, 2)], P = [...o.link, ...o.place].slice(0, L.length > 1 ? 1 : 2), n = Object.values(o).reduce((a, b) => a + b.length, 0), m = S.pick || by('luna');
  box.hidden = false; box.innerHTML = `${m.members ? '' : `<div class="seg" role="radiogroup" aria-label="どの会話に送るか"><button type="button" role="radio" aria-checked="${!S.side}" data-side="">メインチャットに送る</button><button type="button" role="radio" aria-checked="${!!S.side}" data-side="1">別の会話で送る</button></div>`}`;
  $$('[data-side]', box).forEach((b) => { b.onclick = () => { S.side = !!b.dataset.side; findHits(v); askT.focus({ preventScroll: true }); }; });
  const push = (html, go) => { const b = el(`<button type="button" class="hit">${html}</button>`); b.onclick = go; box.append(b); };
  L.forEach((q) => push(`${faceSVG(q.m, 36)}<span><b>${esc(titleOf(q.m, q.i))}</b><small>${markHit(q.s, q.k)}</small></span>`, () => { q.m.th = q.i; endAsk(); openChat(q.m); })); P.forEach((q) => push(`<span class="tile">${q.b ? brand(q.b, 19) : ico(I.gear, 20)}</span><span><b>${esc(q.t)}</b><small>${esc(q.s || '設定と機能')}</small></span>`, () => { endAsk(); goTo(q.go, q.arg); }));
  if (n > L.length + P.length) push(`<span class="tile">${ico(I.seek, 20)}</span><span><b>ほか${n - L.length - P.length}件をすべて見る</b></span>`, () => { const q = v; endAsk(); openPage('search'); pg.cur.v.q = q; drawPage(); }); homeTop = $('#s-home .top').offsetHeight + 12;
}
askT.addEventListener('input', () => {
  size(); const v = askT.value.trim(); if (!asking()) { dockTyping(v); return; }
  if (!S.pickedByHand) { const hit = v && ROUTES.find(([, re]) => re.test(v)), next = hit ? by(hit[0]) || null : null; if (next !== S.pick) { S.pick = next; if (next) { next.boing(240); buzz(8); } } }
  askFace(); refresh(); findHits(v);
});
askT.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('.ask').requestSubmit(); } if (e.key === 'Escape' && asking()) endAsk(); });
$('#askL').onclick = () => asking() ? endAsk() : attachSheet();
$('.ask').addEventListener('submit', (e) => {
  e.preventDefault(); const v = askT.value.trim(); if (asking()) {
    if (!v) { askT.focus(); return; } const m = S.pick || by('luna'), th = S.side && !m.members ? newSide(m, v.slice(0, 16)) : m.threads[0]; if (!S.side) m.th = 0; th.msgs.push({ me: v, ts: hm(nowH()) }); endAsk(); feed(m, v, () => { m.state = 'work'; m.line = '読んでいます'; refresh(); answer(m, v, null, th); }); return;
  } sendChat(v);
});
/** ことばの粒が飛んで、口に入る。 */
async function feed(m, text, done, from) {
  if (S.scr === 'home' && listing()) { done?.(); buzz(16); say(`${m.name}に依頼しました`); return; }
  const p = el(`<div class="fly">${esc(text.length > 22 ? text.slice(0, 21) + '…' : text)}</div>`); app.append(p); const w = p.offsetWidth, x0 = from ? from[0] - w / 2 : world.W / 2 - w / 2, y0 = from ? from[1] - p.offsetHeight / 2 : world.H - 74, [x1, y1] = m.mouthAt();
  m.look = { x: x0, y: y0 }; m.mouth.t = 1;
  const a = p.animate([{ transform: `translate(${x0}px,${y0}px)` }, { transform: `translate(${lerp(x0, x1 - w / 2, .5)}px,${Math.min(y0, y1) - 40}px) rotate(-7deg)`, offset: .5 }, { transform: `translate(${x1 - w / 2}px,${y1 - 20}px) scale(.08) rotate(6deg)` }], { duration: calm.matches ? 1 : 620, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' });
  await a.finished.catch(() => {}); p.remove(); m.mouth.t = 0; m.boing(420); m.smile(1.2); buzz(16); done?.();
}

/* ---------- 探す（すべての結果） ---------- */
let RECENT = ['流星群', '申し送り', 'トマト'];
PAGES.search = {
  t: '検索', data: false, who: 'all',
  body(c) {
    const q = (c.v.q || '').trim(), cat = c.v.cat || 'all', o = searchAll(q), n = Object.values(o).reduce((a, b) => a + b.length, 0);
    const conv = (L) => rows(L.map((h) => row(titleOf(h.m, h.i), { lead: faceSVG(h.m, 40), sh: `${esc(h.m.name)}　${markHit(h.s, h.k)}`, do: 'talk', x: `${h.m.id}:${h.i}` })));
    return seek('q', '会話、エージェント、連携、設定を検索') + pills('cat', [['all', 'すべて'], ['mate', 'エージェント'], ['link', '連携'], ['place', '設定'], ['arc', 'アーカイブ']], cat, '検索範囲') + (!q ? sect('最近の検索', mini('削除', { do: 'wipe' })) + rows(RECENT.map((r) => row(r, { i: 'clock', do: 're', x: r }))) : !n ? blank('見つかりませんでした', `「${esc(q)}」に一致する項目はありません。`) :
      (['all', 'mate'].includes(cat) && o.people.length ? sect('エージェントとグループ') + rows(o.people.map((h) => row(h.m.name, { lead: faceSVG(h.m, 40), s: h.m.role, do: 'talk', x: `${h.m.id}:0` }))) : '') + (['all', 'mate'].includes(cat) && o.talk.length ? sect('会話') + conv(o.talk) : '') + (['all', 'link'].includes(cat) && o.link.length ? sect('連携') + rows(o.link.map((h) => row(h.t, { lead: tile(h.b ? brand(h.b, 21) : ico(I.server, 21)), s: h.s, go: h.go, arg: h.arg }))) : '') + (['all', 'place'].includes(cat) && o.place.length ? sect('設定と機能') + rows(o.place.map((h) => row(h.t, { lead: tile(ico(I.gear, 21)), go: h.go, arg: h.arg }))) : '') + (['all', 'arc'].includes(cat) && o.arc.length ? sect('アーカイブ') + conv(o.arc) : ''));
  },
  on: { '~q': () => drawPage(), re: (r, c) => { c.v.q = r; drawPage(); }, wipe: () => { RECENT = []; drawPage(); }, talk: (x) => { const [id, i] = x.split(':'), m = by(id); m.th = +i; openChat(m); } },
};
