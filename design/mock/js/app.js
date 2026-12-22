// 画面の組み立てと、すべての操作。
{
const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => [...r.querySelectorAll(q)];
const app = $('#app'), dock = $('#dock'), log = $('#log'), askT = $('#askT');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const buzz = (n) => { if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(n); };
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

/** 日本語を文節で折り返す。助詞や送りがなの前で行が変わらない。 */
const cutter = Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'word' }) : null, cutMemo = new Map();
function phrase(t) {
  if (!cutter) return esc(t); if (cutMemo.has(t)) return cutMemo.get(t);
  const out = []; for (const { segment: s } of cutter.segment(t)) { const p = out[out.length - 1]; p !== undefined && !/[、。？！]$/.test(p) && !(s.length > 2 && /の$/.test(p) && /^[ぁ-ん]+$/.test(s)) && (/^[ぁ-んー、。？！?!・」』）\s]+$/.test(s) || /[「『（]$/.test(p) || /[0-9:]$/.test(p) || /^[中係目間前後]$/.test(s) || (/^[一-龠]$/.test(s) && /[一-龠]$/.test(p))) ? out[out.length - 1] += s : out.push(s); }
  const h = out.map((s) => `<span class="ph">${esc(s)}</span>`).join(''); if (cutMemo.size > 400) cutMemo.clear(); cutMemo.set(t, h); return h;
}
const put = (n, t) => { if (n.dataset.t !== t) { n.dataset.t = t; n.innerHTML = phrase(t); } };

const ico = (d, s = 24, w = 2.3) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  mates: '<path d="M12.6 3c4.6.4 8.6 4.2 8.3 8.6-.3 4.6-3.6 9.2-8.6 9.2S3 16.600 3.200 12 8 2.600 12.600 3Z"/><path d="M9.500 10.300v3M14.700 10.300v3"/>',
  today: '<path d="M2.500 19.500c2-4.800 5.600-7.200 9.500-7.200s7.500 2.400 9.500 7.200"/><circle cx="12" cy="6" r="2.300" fill="currentColor"/>',
  board: '<rect x="3.500" y="8.500" width="17" height="12" rx="3"/><path d="M6.500 5.200h11"/>',
  tools: '<path d="M8 3v5M16 3v5M5.500 8h13v3.500a6.500 6.500 0 0 1-13 0V8ZM12 18v3"/>',
  back: '<path d="m14.500 5-7 7 7 7"/>', go: '<path d="m9.500 5 7 7-7 7"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', up: '<path d="M12 19V5.500M5.500 12 12 5.500l6.500 6.500"/>',
  threads: '<path d="M20.500 11.500c0 3.600-3.400 6.500-7.500 6.500-.8 0-1.700-.1-2.400-.3L6 20l.9-3.800C5.400 15 4.500 13.300 4.500 11.500 4.500 7.900 8 5 12.500 5s8 2.900 8 6.500Z"/>', list: '<path d="M8.500 6.500h12M8.500 12h12M8.500 17.500h12M4 6.500h.01M4 12h.01M4 17.500h.01"/>',
  play: '<path d="M8 5.500v13l10.500-6.500L8 5.500Z" fill="currentColor"/>', clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>', ok: '<path d="m5 12.500 4.500 4.500L19 7.500"/>', lock: '<rect x="5" y="10.500" width="14" height="10" rx="3"/><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500"/>', clip: '<path d="m20 11-8.300 8.300a5 5 0 0 1-7-7L13 4a3.300 3.300 0 0 1 4.700 4.700l-8.300 8.200a1.700 1.700 0 0 1-2.400-2.300L14.500 7"/>',
};
const mates = MATES.map((d) => new Mate({ ...d, th: 0 })); world.mates = mates;
const by = (id) => mates.find((m) => m.id === id);
const S = { scr: 'home', root: 'home', m: null, dark: false, pick: null, pickedByHand: false, scope: 'once', chips: [], bio: true, push: true, vault: false };
const thread = (m) => m.threads[m.th];

/* ---------- 色と画面の切り替え ---------- */
const TONE = () => S.dark ? { home: NIGHT, board: [30, 28, 34], tools: [30, 28, 34] } : { home: WHITE, board: [217, 213, 205], tools: [217, 213, 205] };
const SKY = [[0, [27, 26, 44]], [4.6, [44, 40, 74]], [6, [240, 158, 138]], [7.4, [255, 214, 165]], [9.5, [170, 222, 243]], [15.2, [142, 206, 241]], [17.2, [255, 180, 108]], [18.4, [232, 108, 92]], [20, [62, 47, 92]], [22, [27, 26, 44]], [24, [27, 26, 44]]];
const sky = (h) => { h = ((h % 24) + 24) % 24; for (let i = 1; i < SKY.length; i++) if (h <= SKY[i][0]) return mix(SKY[i - 1][1], SKY[i][1], (h - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0])); return SKY[0][1]; };
let fieldKey = '';
function setField(c) {
  const k = css(c); if (k === fieldKey) return; fieldKey = k; const st = document.documentElement.style;
  st.setProperty('--field', k); st.setProperty('--field-ink', lum(c) > .5 ? '#17140f' : '#f6f2eb');
}
function paint() {
  const T = TONE(), s = S.scr, m = S.m; let g = T[s] || world.groundTo, f = null, bar = '';
  if (s === 'home') f = S.dark ? mix([...mates].sort((a, b) => rank(b) - rank(a))[0].rgb, NIGHT, .8) : [...mates].sort((a, b) => rank(b) - rank(a))[0].rgb;
  if (s === 'today') { g = sky(td.rot); f = g; bar = lum(g) > .5 ? '#17140f' : '#f6f2eb'; }
  if (s === 'self' || s === 'new') { g = s === 'new' && !born ? T.home : S.dark ? mix(m.rgb, NIGHT, .78) : mix(m.rgb, WHITE, .62); }
  if (s === 'mem') { f = [16, 14, 20]; bar = '#f6f2eb'; }
  if (!f && m && s !== 'board' && s !== 'tools') f = S.dark ? mix(m.rgb, NIGHT, .82) : m.rgb;
  world.groundTo = g; setField(f || (S.dark ? mix(g, NIGHT, .4) : g)); app.style.setProperty('--bar', bar || 'var(--fg)');
}
function setMe(m) { app.style.setProperty('--me', m ? m.color : '#ffcb3d'); }
const TABS = [['home', 'なかま', 'mates'], ['today', 'きょう', 'today'], ['board', 'しごと', 'board'], ['tools', 'どうぐ', 'tools']];
function show(name) {
  const prev = S.scr; S.scr = name; app.dataset.scr = name; $$('.scr').forEach((s) => s.classList.toggle('on', s.id === `s-${name}` || (name === 'mem' && s.id === 's-mem')));
  if (TABS.some((t) => t[0] === name)) S.root = name;
  world.scene = SC[name]; world.press.t = name === 'home' ? 1 : 0;
  for (const m of mates) { m.look = null; m.awake = false; m.wide.t = 0; if (name !== 'today') m.rot.t = 0; m.eyeUp.t = 1; m.eyeK.t = 1; }
  const D = { home: 'tabs', today: 'tabs', board: 'tabs', tools: 'tabs', chat: 'chat' }[name] || 'none'; setDock(D);
  $$('.tabs button[data-t]').forEach((b) => b.toggleAttribute('aria-current', false) || b.dataset.t !== S.root || b.setAttribute('aria-current', 'page'));
  if (SC[name].enter) SC[name].enter(prev); paint(); tourMark(); refresh();
}
function toRoot(name) {
  for (const m of mates) { m.e.t = 0; m.z = 0; } S.m = null; setMe(null); show(name);
  try { history.replaceState(null, '', '#' + name); } catch {}
}
let sayT; function say(t) { const b = $('#say'); b.textContent = t; b.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => b.classList.remove('on'), 2600); }

/* ---------- なかま（おしくらまんじゅう） ---------- */
const rank = (m) => ({ wait: 5, news: 4, work: 3, idle: 2, sleep: 1 })[m.state];
const weight = (m) => {
  const w = { wait: 1.62, news: 1.2, work: 1.14, idle: .9, sleep: .8 }[m.state];
  return dock.dataset.mode === 'ask' && S.scr === 'home' ? (m === S.pick ? 1.7 : .84) : w;
};
const toward = (m, x, y, R, dt, k = 78, c = 13) => {
  if (calm.matches) { m.x = x; m.y = y; m.vx = m.vy = 0; } else for (let i = 0; i < 2; i++) { m.vx += ((x - m.x) * k - m.vx * c) * dt / 2; m.vy += ((y - m.y) * k - m.vy * c) * dt / 2; m.x += m.vx * dt / 2; m.y += m.vy * dt / 2; }
  m.R.t = R;
};
let homeTop = 150, homeDrag = null;
const home = {
  region() { const bottom = $('#hits').hidden ? world.H - dock.offsetHeight - 20 : $('#hits').offsetTop - 8; return { x0: 7, y0: homeTop, x1: world.W - 7, y1: bottom }; },
  enter() { homeTop = $('#s-home .top').offsetHeight + 12; },
  tick(dt) {
    const g = home.region(), A = Math.max(2e4, (g.x1 - g.x0) * (g.y1 - g.y0)); let sum = 0;
    for (const m of mates) { m.w = weight(m); sum += m.w * m.w; }
    const k = Math.sqrt(A * .87 / Math.PI / sum), cap = Math.min(g.x1 - g.x0, g.y1 - g.y0) * .4, cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2;
    for (const m of mates) m.R.t = Math.min(cap, m.w * k);
    const h = dt / 3;
    for (let q = 0; q < 3; q++) {
      for (let i = 0; i < mates.length; i++) {
        const a = mates[i]; if (a.e.x > .6) continue; const r = a.R.x * .94, pull = 1.6 + a.w * a.w * 2.2;
        a.vx += (cx - a.x) * pull * h; a.vy += (cy - a.y) * pull * h;
        for (const [d, s, ax] of [[g.x0 + r - a.x, 1, 'vx'], [a.x + r - g.x1, -1, 'vx'], [g.y0 + r - a.y, 1, 'vy'], [a.y + r - g.y1, -1, 'vy']]) if (d > 0) a[ax] += s * d * 130 * h;
        for (let j = i + 1; j < mates.length; j++) {
          const b = mates[j], dx = b.x - a.x, dy = b.y - a.y, D = Math.hypot(dx, dy) || 1, o = (a.R.x + b.R.x) * .965 - D; if (o <= 0) continue;
          const ma = a.R.x ** 2, mb = b.R.x ** 2, f = o * 150 * h, nx = dx / D, ny = dy / D;
          a.vx -= nx * f * 2 * mb / (ma + mb); a.vy -= ny * f * 2 * mb / (ma + mb); b.vx += nx * f * 2 * ma / (ma + mb); b.vy += ny * f * 2 * ma / (ma + mb);
        }
      }
      for (const m of mates) {
        const f = Math.exp(-5.5 * h); m.vx *= f; m.vy *= f;
        if (homeDrag?.m === m && homeDrag.moved) { m.vx = (homeDrag.x - m.x) * 16; m.vy = (homeDrag.y - m.y) * 16; }
        m.x = clamp(m.x + m.vx * h, g.x0 + 10, g.x1 - 10); m.y = clamp(m.y + m.vy * h, g.y0 + 10, g.y1 - 10);
      }
    }
    const asking = dock.dataset.mode === 'ask';
    for (const m of mates) {
      // 目と文字をひとかたまりとして、からだのまんなかに置く。入りきらないときは名前だけにする
      const R = m.vis, L = m.lab, X = m.x + m.ox, Y = m.y + m.oy; if (!L) continue;
      const eye = R * .36, H = m.labH || 40, G = eye + R * .11 + H, floor = Math.min(m.r[N / 4], m.r[N / 4 - 6], m.r[N / 4 + 6]) - m.oy, was = L.dataset.s;
      const full = R > 96 ? 'big' : R > 68 ? 'mid' : 'small'; if (was === full && m.labS === full) m.fullH = H;
      const size = (asking && S.pick && m !== S.pick) || (eye + R * .11 + (m.fullH || 0)) / 2 > floor * (was === 'small' ? .9 : .99) ? 'small' : full;
      if (L.dataset.s !== size) { L.dataset.s = size; L.className = `lab ${size}`; }
      m.eyeUp.t = clamp((G - eye) / 2 / (R * .34), .3, 1.8);
      const [l, r] = spanAt(m, Y - G / 2 + eye + R * .11 + H * .84), w = clamp(r - l - 20, 60, 250), mid = lerp(X, (l + r) / 2, .85); L.style.width = w + 'px'; L.style.transform = `translate(${mid - w / 2}px,${Y - G / 2 + eye + R * .11}px)`;
      L.style.opacity = m.e.x > .06 || m.mouth.x > .1 ? 0 : '';
      m.look = asking ? { x: world.W * .4 + (askT.value.length % 16) * 7, y: world.H - 40 } : homeDrag?.moved && homeDrag.m !== m ? { x: homeDrag.x, y: homeDrag.y } : null;
      m.wide.t = asking && m === S.pick ? 1 : homeDrag?.m === m ? .8 : 0;
    }
  },
};
/** からだの高さ y での左右の端。文字の幅と位置を、実際の輪郭に合わせるために使う。 */
function spanAt(m, y) {
  let l = 1e9, r = -1e9; for (let i = 0; i < N; i++) { const j = (i + 1) % N, a = m.py[i], b = m.py[j]; if ((a <= y) === (b <= y)) continue; const x = lerp(m.px[i], m.px[j], (y - a) / (b - a)); if (x < l) l = x; if (x > r) r = x; }
  return r > l ? [l, r] : [m.x - m.vis * .7, m.x + m.vis * .7];
}
function homeSpots() {
  const g = home.region(), W = world.W, cx = W / 2, cy = (g.y0 + g.y1) / 2, P = [[.42, -.1], [-.55, .62], [.6, .6], [-.62, -.62], [.05, .95], [.75, -.75], [-.8, 0], [.8, .1]];
  mates.forEach((m, i) => { const p = P[i % P.length]; m.x = cx + p[0] * W * .4; m.y = cy + p[1] * (g.y1 - g.y0) * .4; m.R.set(20); m.r.fill(20); });
}
const labSize = new ResizeObserver((L) => { for (const e of L) { const m = mates.find((q) => q.lab === e.target); if (m) { m.labH = e.contentRect.height; m.labS = m.lab.dataset.s; } } });
function labels() {
  $('#labels').replaceChildren(...mates.map((m) => { const b = el('<button class="lab"><b></b><span></span><em></em></button>'); m.lab = b; labSize.observe(b); b.onclick = () => tapMate(m); return b; }));
}
const headline = () => {
  const n = (s) => mates.filter((m) => m.state === s), w = n('wait'), f = n('news'), k = n('work');
  if (dock.dataset.mode === 'ask') return S.pick ? `${S.pick.name}に頼みます` : 'だれに頼みますか？';
  return w.length > 1 ? `${w.length}人が返事を待っています` : w.length ? `${w[0].name}が返事を待っています` : f.length ? `${f[0].name}から届いています` : k.length ? `急ぎはありません。${k.length}人が作業中です` : 'みんな、ひと休み中です';
};
function refresh() {
  $('#date').textContent = `${fmtDay(new Date())} ${WD[new Date().getDay()]}曜日`; put($('#headline'), headline());
  for (const m of mates) if (m.lab) { const [b, s, e] = m.lab.children; b.textContent = m.name; put(s, dock.dataset.mode === 'ask' ? m.role : m.line); e.textContent = m.state === 'news' ? '読む' : '返事をする'; e.style.display = m.state === 'wait' && dock.dataset.mode !== 'ask' ? '' : 'none'; m.lab.setAttribute('aria-label', `${m.name}、${m.line}`); }
  if (S.scr === 'home') { homeTop = $('#s-home .top').offsetHeight + 12; paint(); }
}
function hitMate(x, y) {
  let best = null, bd = 1; for (const m of mates) { const d = Math.hypot(x - m.x, y - m.y) / (m.R.x * 1.08); if (d < bd) { bd = d; best = m; } } return best;
}
const at = (e) => { const r = app.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
{ const h = $('#s-home'); let hold;
  h.addEventListener('pointerdown', (e) => {
    if (e.target.closest('#b-new,#hits')) return; const [x, y] = at(e), m = hitMate(x, y); if (!m) return; h.setPointerCapture(e.pointerId);
    homeDrag = { m, x, y, sx: x, sy: y, moved: false }; m.poke(Math.atan2(y - m.y, x - m.x), 420); buzz(6);
    hold = setTimeout(() => { if (homeDrag && !homeDrag.moved && dock.dataset.mode !== 'ask') { homeDrag = null; buzz(14); openSelf(m); } }, 520);
  });
  h.addEventListener('pointermove', (e) => { if (!homeDrag) return; const [x, y] = at(e); homeDrag.x = x; homeDrag.y = y; if (!homeDrag.moved && Math.hypot(x - homeDrag.sx, y - homeDrag.sy) > 9) { homeDrag.moved = true; clearTimeout(hold); } });
  const up = (e) => { clearTimeout(hold); const d = homeDrag; homeDrag = null; if (!d) return; if (d.moved) { d.m.boing(140); if (d.m.state !== 'sleep') d.m.smile(.8); } else if (e.type === 'pointerup') tapMate(d.m); };
  h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}
function tapMate(m) {
  if (dock.dataset.mode === 'ask') { S.pick = m; S.pickedByHand = true; m.boing(200); m.smile(.7); askFace(); refresh(); return; }
  openChat(m);
}
addEventListener('pointermove', (e) => { const [x, y] = at(e); world.ptr = { x, y, t: world.t }; }, { passive: true });
addEventListener('pointerdown', (e) => { const [x, y] = at(e); world.ptr = { x, y, t: world.t }; }, { passive: true });

/* ---------- 下の帯：移動・頼む・話す ---------- */
$('.tabs').innerHTML = TABS.map(([t, n, i]) => `<button data-t="${t}">${ico(I[i], 24, 2.2)}${n}</button>`).join('') + '<button class="askb" id="askb">頼む</button>';
$$('.tabs button[data-t]').forEach((b) => { b.onclick = () => { buzz(5); if (S.scr !== b.dataset.t) toRoot(b.dataset.t); }; });
$('#askb').onclick = () => startAsk();
const DROP = $('.drop'); DROP.innerHTML = PILES.map((p) => `<div data-p="${p.id}">${p.name}</div>`).join('');
function setDock(mode) {
  dock.dataset.mode = mode; if (mode !== 'ask') $('#hits').hidden = true;
  $('#askL').innerHTML = ico(mode === 'ask' ? I.x : I.plus); $('#askL').setAttribute('aria-label', mode === 'ask' ? 'やめる' : '添付する');
  if (mode === 'chat' && S.m) { askT.placeholder = `${S.m.name}に話す`; $('#askS').innerHTML = ico(I.up, 26, 2.6); } if (mode === 'ask') askT.placeholder = 'やりたいことを書く';
}
function startAsk() {
  if (S.scr !== 'home') toRoot('home'); S.pick = null; S.pickedByHand = false; askT.value = ''; setDock('ask'); askFace(); refresh(); askT.focus();
}
function endAsk() { S.pick = null; askT.value = ''; askT.blur(); size(); setDock('tabs'); refresh(); }
function askFace() { const m = S.pick || by('luna'); $('#askS').innerHTML = faceSVG(m, 50, 'idle'); $('#askS').setAttribute('aria-label', `${m.name}に送る`); }
const size = () => { askT.style.height = 'auto'; askT.style.height = Math.min(104, askT.scrollHeight) + 'px'; };
askT.addEventListener('input', () => {
  size(); if (dock.dataset.mode !== 'ask') return; const v = askT.value.trim();
  if (!S.pickedByHand) { const hit = v && ROUTES.find(([, re]) => re.test(v)), next = hit ? by(hit[0]) : null; if (next !== S.pick) { S.pick = next; if (next) { next.boing(240); buzz(8); } } }
  askFace(); refresh(); findHits(v);
});
function findHits(v) {
  const box = $('#hits'), key = v.replace(/[をにはのがでと、。？?！!]/g, ' ').split(/\s+/).filter((k) => k.length > 1), out = [];
  if (key.length) for (const m of mates) m.threads.forEach((t, i) => { const txt = t.msgs.map((q) => q.me || q.a || '').join(' '), k = key.find((q) => t.title.includes(q) || txt.includes(q)); if (k && out.length < 2) { const p = Math.max(0, txt.indexOf(k) - 6); out.push({ m, i, t, s: txt.slice(p, p + 40).replace(/\*\*/g, '') }); } });
  box.hidden = !out.length; box.replaceChildren(...out.map((o) => { const b = el(`<button>${faceSVG(o.m, 38)}<span><b>${esc(o.t.title)}</b><small>${esc(o.s)}</small></span></button>`); b.onclick = () => { o.m.th = o.i; endAsk(); openChat(o.m); }; return b; }));
}
askT.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('.ask').requestSubmit(); } if (e.key === 'Escape' && dock.dataset.mode === 'ask') endAsk(); });
$('#askL').onclick = () => dock.dataset.mode === 'ask' ? endAsk() : attachSheet();
$('.ask').addEventListener('submit', (e) => {
  e.preventDefault(); const v = askT.value.trim(); if (!v && !S.chips.length) { askT.focus(); return; }
  if (dock.dataset.mode === 'ask') {
    const m = S.pick || by('luna'); m.threads.unshift({ title: v.slice(0, 16), when: 'いま', msgs: [{ me: v }] }); m.th = 0; endAsk(); feed(m, v, () => { m.state = 'work'; m.line = '読んでいます'; refresh(); answer(m, v); }); return;
  }
  const m = S.m, att = S.chips; S.chips = []; drawChips(); askT.value = ''; size(); const msg = { me: v, att }; thread(m).msgs.push(msg); addMsg(m, msg); toEnd(); answer(m, v);
});
const drawChips = () => $('#chips').replaceChildren(...S.chips.map((c, i) => { const s = el(`<span>${esc(c)}<button type="button" aria-label="外す">${ico(I.x, 15, 2.6)}</button></span>`); $('button', s).onclick = () => { S.chips.splice(i, 1); drawChips(); }; return s; }));

/** ことばの粒が飛んで、口に入る。 */
async function feed(m, text, done) {
  const p = el(`<div class="fly">${esc(text.length > 22 ? text.slice(0, 21) + '…' : text)}</div>`); app.append(p); const w = p.offsetWidth, x0 = world.W / 2 - w / 2, y0 = world.H - 74, [x1, y1] = m.mouthAt();
  m.look = { x: x0, y: y0 }; m.mouth.t = 1;
  const a = p.animate([{ transform: `translate(${x0}px,${y0}px)` }, { transform: `translate(${lerp(x0, x1 - w / 2, .5)}px,${Math.min(y0, y1) - 40}px) rotate(-7deg)`, offset: .5 }, { transform: `translate(${x1 - w / 2}px,${y1 - 20}px) scale(.08) rotate(6deg)` }], { duration: calm.matches ? 1 : 620, easing: 'cubic-bezier(.5,0,.6,1)', fill: 'forwards' });
  await a.finished.catch(() => {}); p.remove(); m.mouth.t = 0; m.boing(420); m.smile(1.2); buzz(16); done?.();
}

/* ---------- 会話：からだの中に入る ---------- */
const md = (t) => t.split('\n\n').map((b) => /^- /.test(b) ? `<ul>${b.split('\n').map((l) => `<li>${esc(l.replace(/^- /, ''))}</li>`).join('')}</ul>` : `<p>${esc(b).replace(/\n/g, '<br>')}</p>`).join('').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
const toEnd = (smooth = true) => requestAnimationFrame(() => { log.style.paddingBottom = ''; log.scrollTo({ top: log.scrollHeight, behavior: smooth && !calm.matches ? 'smooth' : 'auto' }); });
/** 開いた直後だけ、いちばん上の発言が中途半端に切れない位置に合わせる。 */
const snug = () => requestAnimationFrame(() => {
  log.style.paddingBottom = ''; log.scrollTop = log.scrollHeight; const y = log.getBoundingClientRect().top;
  // 承認の紙が画面より長いときは、ボタンより先に中身を見せる
  const a = $('.askc', log); if (a && a.offsetHeight > log.clientHeight - 120) { log.scrollTop = a.offsetTop - 30; return; }
  for (const n of log.children) { const r = n.getBoundingClientRect(), v = r.bottom - y; if (v > 1) { if (r.top < y + 18 && v < 84) { log.style.paddingBottom = `${108 + v}px`; log.scrollTop = log.scrollHeight; } break; } }
});
function openChat(m) {
  S.m = m; for (const q of mates) q.z = q === m ? 9 : 0; m.e.t = 1; m.vx = m.vy = 0; buzz(8); setMe(m); show('chat'); drawChat(m);
  if (m.state === 'news') setTimeout(() => { if (S.m !== m) return; m.state = 'idle'; m.line = m.after || '手があいています'; m.smile(1.4); refresh(); }, 700);
  try { history.replaceState(null, '', '#' + m.id); } catch {}
}
function closeChat() { const m = S.m; if (m) m.boing(200); toRoot(S.root); }
$('#b-back').innerHTML = $('#b-liveBack').innerHTML = $('#b-memBack').innerHTML = $('#b-selfBack').innerHTML = ico(I.back, 26); $('#b-newBack').innerHTML = ico(I.x, 26); $('#b-threads').innerHTML = ico(I.threads, 26); $('#b-new').innerHTML = ico(I.plus, 26);
$('#b-back').onclick = closeChat; $('#b-eye').onclick = () => openMem(S.m); $('#who').onclick = () => openSelf(S.m); $('#b-threads').onclick = () => threadSheet(S.m);
function who(m) { $('#who').innerHTML = `<b>${esc(m.name)}</b><span>${esc(thread(m).title)}</span>`; $('#who').setAttribute('aria-label', `${m.name}のプロフィールを開く`); $('#b-eye').setAttribute('aria-label', `目に触れて、${m.name}の記憶をのぞく`); }
function drawChat(m) {
  who(m); log.replaceChildren(); const t = thread(m); for (const q of t.msgs) addMsg(m, q, false);
  if (!t.msgs.length) log.append(el(`<div class="a"><p>${esc(m.role)}をしています。${m.id === 'luna' ? '探している本や、知りたいことを教えてください。' : 'なにをしましょうか。'}</p></div>`));
  if (m.doing) doing(m); snug();
}
function doing(m) { let d = $('.doing', log); if (!m.doing || S.m !== m || S.scr !== 'chat') { d?.remove(); return; } if (!d) { d = el('<div class="doing in"><i><u></u></i><span></span></div>'); } $('span', d).textContent = m.doing; log.append(d); }
const near = () => log.scrollHeight - log.scrollTop - log.clientHeight < 160;
function addMsg(m, q, anim = true) {
  const stick = near(); let n;
  if (q.me !== undefined) n = el(`<div class="me">${(q.att || []).map((a) => `<span class="att">${esc(a)}</span>`).join('')}${esc(q.me)}</div>`);
  else if (q.a) n = el(`<div class="a">${md(q.a)}</div>`);
  else if (q.steps) n = el(`<details class="steps"><summary>${ico(I.go, 15, 2.8)}${q.steps.length}つの手順・${esc(q.took)}</summary><ol>${q.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></details>`);
  else if (q.tag) n = el(`<div class="tag">${ico(I.clock, 17)}${esc(q.tag)}</div>`);
  else if (q.ok) n = el(`<div class="tag">${ico(I.ok, 17, 2.8)}${esc(q.ok)}</div>`);
  else if (q.ask) n = askCard(m, q);
  else if (q.q) n = quizCard(m, q);
  else if (q.letter) n = el(`<article class="paper doc"><h3>${esc(q.letter.title)}</h3><dl class="kv">${q.letter.rows.map((r) => `<dt class="n">${r[0]}</dt><dd class="${r[2] ? 'hot' : ''}">${esc(r[1])}</dd>`).join('')}</dl></article>`);
  else if (q.live) n = liveCard(m);
  else if (q.log) { n = el(`<article class="paper"><div class="tag">作業の記録</div><pre class="term"></pre></article>`); $('pre', n).textContent = mech.lines.join('\n'); }
  else if (q.chart) n = chartCard(m);
  if (!n) return; if (anim) n.classList.add('in'); const d = $('.doing', log); d ? d.before(n) : log.append(n); if (anim && stick) toEnd(); return n;
}
const live = (m) => S.scr === 'chat' && S.m === m;
async function answer(m, text, reply, th = thread(m)) {
  const txt = reply || (REPLIES[m.id] || [[/./, 'わかりました。やってみますね。終わったら、ここでお知らせします。']]).find(([re]) => re.test(text || ' '))?.[1] || 'わかりました。';
  const was = m.state === 'work' && m.busy; m.state = 'work'; m.awake = true; th.when = 'いま';
  for (const w of [WORK_LINES[0], WORK_LINES[Math.random() < .5 ? 1 : 2]]) { m.doing = w; m.line = w; if (live(m) && thread(m) === th) { doing(m); toEnd(); } refresh(); await wait(1150); }
  m.doing = null; doing(m); const msg = { a: txt };
  if (live(m) && thread(m) === th) await speak(m, msg); m.speakTo = null; th.msgs.push(msg);
  m.awake = false; m.state = was ? 'work' : live(m) ? 'idle' : 'news'; m.after = '手があいています'; m.line = m.state === 'news' ? '返事ができました' : m.state === 'work' ? LIVE_LINES[m.id][0] : m.after;
  m.smile(1.4); if (!live(m)) { m.boing(260); if (S.scr !== 'home') say(`${m.name}から返事が届きました`); } refresh();
}
/** 話している間、目は自分のことばの先を追う。 */
async function speak(m, msg) {
  const n = el('<div class="a in"></div>'); log.append(n); toEnd(); const t = msg.a;
  for (let i = 0; i <= t.length; i += 2) {
    if (!live(m) || !n.isConnected) return; const stick = near(); n.innerHTML = md(t.slice(0, i)); const r = n.getBoundingClientRect(), a = app.getBoundingClientRect();
    m.speakTo = { x: 40 + (i * 17) % (world.W - 80), y: r.bottom - a.top }; if (stick) log.scrollTop = log.scrollHeight; if (calm.matches) i = t.length; await wait(/[。、\n]/.test(t[i] || '') ? 110 : 34);
  }
  const end = near(); n.innerHTML = md(t); if (end) toEnd();
}
const chat = {
  tick(dt) {
    const m = S.m; for (const q of mates) { q.vx *= .9; q.vy *= .9; } if (!m) return; m.awake = true;
    m.look = m.speakTo || (document.activeElement === askT && world.t - world.ptr.t > .5 ? { x: 80 + (askT.value.length % 17) * 15, y: world.H - 44 } : null);
    m.wide.t = document.activeElement === askT ? .5 : 0;
  },
};
{ // 目のあるところを下に引くと、からだが縮んで戻る
  const h = $('#chatTop'); let d = null;
  h.addEventListener('pointerdown', (e) => { d = { y: e.clientY, id: e.pointerId, on: false }; });
  h.addEventListener('pointermove', (e) => { if (!d || d.id !== e.pointerId) return; const dy = e.clientY - d.y; if (!d.on && dy > 10) { d.on = true; h.setPointerCapture(e.pointerId); } if (d.on) { const m = S.m, v = clamp(1 - dy / 430, .3, 1); m.e.t = v; log.style.opacity = $('#who').style.opacity = clamp(1 - dy / 110, 0, 1); d.dy = dy; } });
  const up = (e) => { if (!d) return; const q = d; d = null; if (!q.on) return; log.style.opacity = $('#who').style.opacity = ''; e.preventDefault(); h.addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true }); setTimeout(() => {}, 0); if (q.dy > 105) closeChat(); else S.m.e.t = 1; };
  h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}

/* ---------- 承認：渡された紙を、確かめて食べさせる ---------- */
function askCard(m, q) {
  const A = q.ask, n = el(`<article class="paper askc" aria-label="承認の依頼"><h3>${esc(A.title)}</h3><dl class="kv">${A.rows.map((r) => `<dt>${esc(r[0])}</dt><dd>${phrase(r[1])}</dd>`).join('')}</dl>
    <details class="cmd"><summary>実行されるコマンドを見る</summary><pre></pre></details>
    <div class="seg" role="radiogroup" aria-label="許可の範囲">${[['once', '今回だけ'], ['chat', 'この会話中'], ['always', 'いつも']].map(([k, t]) => `<button role="radio" data-k="${k}" aria-checked="${k === S.scope}">${t}</button>`).join('')}</div>
    <div class="acts"><button class="obtn">やめておく</button><button class="hold" data-t="長押しで許可"><span>長押しで許可</span></button></div></article>`);
  $('pre', n).textContent = A.cmd; $('.cmd', n).ontoggle = (e) => { if (e.target.open) toEnd(); }; const seg = $$('.seg button', n); seg.forEach((b) => { b.onclick = () => { S.scope = b.dataset.k; seg.forEach((x) => x.setAttribute('aria-checked', x === b)); m.worry.t = 0; m.stuck = S.scope === 'always'; setTimeout(() => { m.stuck = false; }, 1100); buzz(5); }; });
  const hold = $('.hold', n), lab = $('span', hold); let raf, v = 0, on = false, done = false, t0;
  const step = (now) => { const dt = Math.min(40, now - (t0 || now)); t0 = now; v = clamp(v + (on ? dt / 720 : -dt / 260), 0, 1); hold.style.setProperty('--v', v); m.wide.x = lerp(m.wide.x, v * 1.4, .3);
    if (v >= 1 && !done) { done = true; buzz([12, 40, 20]); allow(); return; } if (on || v > 0) raf = requestAnimationFrame(step); };
  const allow = () => eat(m, n, () => settle(m, q, true));
  hold.addEventListener('pointerdown', (e) => { if (done) return; hold.setPointerCapture(e.pointerId); on = true; t0 = 0; hold.classList.add('go'); lab.textContent = hold.dataset.t = 'そのまま押していて'; cancelAnimationFrame(raf); raf = requestAnimationFrame(step); });
  const off = () => { if (!on || done) return; on = false; t0 = 0; hold.classList.remove('go'); lab.textContent = hold.dataset.t = '長押しで許可'; }; hold.addEventListener('pointerup', off); hold.addEventListener('pointercancel', off);
  hold.addEventListener('contextmenu', (e) => e.preventDefault()); hold.addEventListener('click', (e) => { if (e.detail === 0 && !done) { done = true; allow(); } });
  $('.obtn', n).onclick = async () => { if (done) return; done = true; await n.animate([{ transform: 'none' }, { transform: 'translate(40px,-14px) rotate(4deg)', offset: .25 }, { transform: 'translate(-120%,60px) rotate(-24deg)', opacity: .2 }], { duration: calm.matches ? 1 : 520, easing: 'cubic-bezier(.5,0,.7,1)', fill: 'forwards' }).finished.catch(() => {}); n.remove(); settle(m, q, false); };
  return n;
}
async function eat(m, n, done) {
  const r = n.getBoundingClientRect(), a = app.getBoundingClientRect(), [mx, my] = m.mouthAt(), dx = mx - (r.left - a.left + r.width / 2), dy = my - (r.top - a.top + r.height / 2);
  $('#s-chat').classList.add('gulp'); m.speakTo = { x: mx, y: r.top - a.top + 60 }; m.wide.t = 1; const k = n.cloneNode(true); k.style.cssText = `position:absolute;z-index:5;left:${r.left - a.left}px;top:${r.top - a.top}px;width:${r.width}px;margin:0;pointer-events:none;padding:19px 20px;box-shadow:0 14px 40px rgba(23,20,15,.24)`; $('#s-chat').append(k); n.style.visibility = 'hidden';
  if (!calm.matches) setTimeout(() => { m.mouth.t = 1; }, 160);
  await k.animate([{ transform: 'none' }, { transform: 'translateY(16px) scale(.97)', offset: .22 }, { transform: `translate(${dx * .8}px,${dy * .72}px) scale(.42) rotate(-5deg)`, offset: .72 }, { transform: `translate(${dx}px,${dy}px) scale(.05) rotate(3deg)` }], { duration: calm.matches ? 1 : 760, easing: 'cubic-bezier(.55,0,.6,1)', fill: 'forwards' }).finished.catch(() => {});
  k.remove(); m.mouth.t = 0; m.speakTo = null; m.smile(2.2); buzz(20); n.animate([{ height: n.offsetHeight + 'px', marginBottom: '0px' }, { height: '0px', marginBottom: '-16px' }], { duration: calm.matches ? 1 : 260, easing: 'ease-out' }).finished.catch(() => {}).then(() => { n.remove(); }); await wait(calm.matches ? 1 : 340); $('#s-chat').classList.remove('gulp'); done();
}
function settle(m, q, yes) {
  const t = m.threads.find((x) => x.msgs.includes(q)), i = t.msgs.indexOf(q), ok = { ok: yes ? `星見会の追加を許可しました（${{ once: '今回だけ', chat: 'この会話中', always: 'いつも' }[S.scope]}）` : '星見会の追加をやめました' }; t.msgs.splice(i, 1, ok); addMsg(m, ok);
  const k = TASKS.find((x) => x.id === 'k1'); if (yes) { k.pile = 'done'; k.stage = '完了'; } else { k.pile = 'todo'; k.stage = '下書き'; } drawBoard();
  m.after = yes ? '星見会を予定に入れました' : '手があいています'; m.state = 'idle'; answer(m, '', yes ? `ありがとうございます。${FRI}の19時に「星見会」を入れました。招待は24人に送っています。\n\n返事が集まったら、きょうの21時にまとめてお知らせします。` : 'わかりました。予定には入れずにおきます。日時を変えるなら、そのまま教えてください。', t).then(() => { m.line = m.after = yes ? '星見会を予定に入れました' : '手があいています'; refresh(); });
}
function quizCard(m, q) {
  const n = el(`<article class="paper"><h3 style="font-size:17px;line-height:1.5">${esc(q.q.text)}</h3><div class="opts">${q.q.opts.map((o) => `<button>${esc(o)}</button>`).join('')}</div></article>`);
  $$('.opts button', n).forEach((b) => { b.onclick = () => { if (n.dataset.done) return; n.dataset.done = 1; b.classList.add('on'); buzz(10); setTimeout(() => eat(m, n, () => { const t = m.threads.find((x) => x.msgs.includes(q)), a = { me: b.textContent }; t.msgs.splice(t.msgs.indexOf(q), 1, a); addMsg(m, a); const k = TASKS.find((x) => x.id === 'k2'); k.pile = 'done'; k.stage = '完了'; drawBoard(); answer(m, '', b.textContent.includes('送らない') ? 'わかりました。今日の申し送りは送らずに、記録だけ残します。' : `${b.textContent}に送ります。17時になったら、担当の名前を添えてまとめますね。`, t); }), 240); }; });
  return n;
}

/* ---------- 画面をのぞいて、代わる ---------- */
const SHOT = [[.72, .3, 2.1, .62], [.66, .26, 2.8, .7], [.7, .24, 3.4, .55], [.76, .2, 4.6, .6], [.68, .28, 3.9, .74]].map(([x, y, v, a], i) => { const d = new Date(now0); d.setDate(d.getDate() - 5 + i); return { x: x * 330, y: y * 226, v, a, len: v * 45, d: `${d.getMonth() + 1}/${d.getDate()}` }; });
const tail = (s) => [s.x - Math.cos(s.a) * s.len, s.y + Math.sin(s.a) * s.len];
const shotSVG = (s, i) => { const [tx, ty] = tail(s), nx = Math.sin(s.a), ny = Math.cos(s.a), w = 9 + s.v * 5; let st = ''; for (let k = 0; k < 34; k++) { const q = (k * 97 + i * 31) % 330, y = (k * 53 + i * 71) % 226; st += `<circle cx="${q}" cy="${y}" r="${.6 + (k % 4) * .35}" fill="#fff" opacity="${.35 + (k % 3) * .2}"/>`; }
  return `<svg viewBox="0 0 330 226" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="t${i}" gradientUnits="userSpaceOnUse" x1="${s.x}" y1="${s.y}" x2="${tx}" y2="${ty}"><stop stop-color="#dff4ff"/><stop offset=".45" stop-color="#7fb6de" stop-opacity=".55"/><stop offset="1" stop-color="#7fb6de" stop-opacity="0"/></linearGradient></defs><rect width="330" height="226" fill="#0d1420"/>${st}<path d="M${s.x + nx * 5} ${s.y + ny * 5}L${tx + nx * w} ${ty + ny * w}L${tx - nx * w} ${ty - ny * w}L${s.x - nx * 5} ${s.y - ny * 5}Z" fill="url(#t${i})"/><circle cx="${s.x}" cy="${s.y}" r="8" fill="#eafaff"/><circle cx="${s.x}" cy="${s.y}" r="4" fill="#fff"/></svg>`; };
const desk = { x: 320, y: 210, i: 0, ph: 0, t: 0, from: [320, 210], k: 0, vals: [], shot: 0, mine: false, done: false, rip: 0, els: new Set(), told: -1, feed: ['計測ツールをひらく', '今週の写真を5枚選ぶ'] };
const tell = (t) => { desk.feed.unshift(t); desk.feed.length = Math.min(9, desk.feed.length); const f = $('#feed'); if (f) { f.prepend(el(`<li>${t}</li>`)); while (f.children.length > 9) f.lastChild.remove(); } };
const thumbAt = (i) => [36 + 30 + 67 * i, 324], cellAt = (i) => [500, 66 + 30 + 39 * i + 20];
function makeDesk(m) {
  const n = el(`<div class="desk" style="--c:${m.color}"><div class="win"><div class="tb"><i></i><i></i><i></i><span>月面望遠鏡 計測ツール</span></div><div class="bd"><div><div class="shot"></div><div class="th">${SHOT.map(shotSVG).join('')}</div></div><table><thead><tr><th>日付</th><th>尾の長さ</th><th>露出</th></tr></thead><tbody>${SHOT.map((s) => `<tr><td>${s.d}</td><td></td><td>30秒</td></tr>`).join('')}</tbody></table></div></div><div class="rip"></div><svg class="cur" viewBox="0 0 30 34"><path d="M4 3l21 12.500-9.300 2.300L10.500 27 4 3Z"/></svg></div>`);
  n.v = {}; desk.els.add(n); return n;
}
function drawDesk(n) {
  const v = n.v, d = desk; if (v.shot !== d.shot) { v.shot = d.shot; $('.shot', n).innerHTML = shotSVG(SHOT[d.shot], 10 + d.shot).replace('</svg>', `<line stroke="var(--c)" stroke-width="3" stroke-dasharray="7 5"/><text fill="#fff" font-size="15" font-weight="700"></text></svg>`); $$('.th svg', n).forEach((s, i) => s.classList.toggle('on', i === d.shot)); v.k = -1; }
  if (v.k !== d.k) { v.k = d.k; const s = SHOT[d.shot], [tx, ty] = tail(s), l = $('.shot line', n), x = lerp(s.x, tx, d.k), y = lerp(s.y, ty, d.k); for (const [a, q] of [['x1', s.x], ['y1', s.y], ['x2', x], ['y2', y]]) l.setAttribute(a, q); const t = $('.shot text', n); t.setAttribute('x', clamp(x - 8, 8, 260)); t.setAttribute('y', y + 24); t.textContent = d.k > .1 ? `${(s.v * d.k).toFixed(1)}°` : ''; }
  if (v.n !== d.vals.length) { v.n = d.vals.length; $$('tbody tr', n).forEach((r, i) => { r.children[1].textContent = d.vals[i] ? `${d.vals[i].toFixed(1)}°` : ''; r.classList.toggle('on', i === d.vals.length - 1 && !d.done); }); }
  if (v.rip !== d.rip) { v.rip = d.rip; const r = $('.rip', n); r.style.left = d.x + 'px'; r.style.top = d.y + 'px'; r.classList.remove('go'); void r.offsetWidth; if (d.rip) r.classList.add('go'); }
  n.classList.toggle('mine', d.mine); $('.cur', n).style.transform = `translate(${d.x - 4}px,${d.y - 3}px)`;
}
function runDesk(dt) {
  const d = desk; if (d.done || d.mine) return; const s = SHOT[d.i]; if (d.told !== d.i * 5 + d.ph) { d.told = d.i * 5 + d.ph; const w = [`${s.d}の写真をひらく`, 'ほうき星の頭を選ぶ', '尾の先までなぞる', `${s.v.toFixed(1)}度を表に書く`][d.ph]; if (w) tell(w); }
  const T = [.95, .75, 1.35, .9, .7], to = [thumbAt(d.i), [36 + s.x, 66 + s.y], (() => { const [x, y] = tail(s); return [36 + x, 66 + y]; })(), cellAt(d.i), cellAt(d.i)][d.ph];
  d.t += dt; const q = clamp(d.t / T[d.ph], 0, 1), e = q * q * (3 - 2 * q); d.x = lerp(d.from[0], to[0], e); d.y = lerp(d.from[1], to[1], e) - (d.ph === 2 ? 0 : Math.sin(q * Math.PI) * 12); if (d.ph === 2) d.k = e;
  if (q < 1) return; d.t = 0; d.from = [d.x, d.y]; d.rip++; if (d.ph === 0) { d.shot = d.i; d.k = 0; } if (d.ph === 3) d.vals.push(s.v);
  if (++d.ph > 4) { d.ph = 0; d.i++; const k = TASKS.find((x) => x.id === 'k3'); k.p = d.i; beads(k); if (d.i > 4) { d.done = true; deskDone(); } }
}
function deskDone() {
  const m = by('research'), t = m.threads.find((x) => x.msgs.some((q) => q.live)); m.busy = false; const a = [{ a: '5枚とも測り終えました。尾がいちばん長かったのは、**4日目の深夜1時**に撮った写真です。\n\n長くなった理由はまだ推測の段階なので、未確認と書いておきました。' }, { chart: true }];
  const k = TASKS.find((x) => x.id === 'k3'); k.pile = 'wait'; k.stage = 'レビュー'; drawBoard(); const here = live(m) && thread(m) === t; for (const q of a) { t.msgs.push(q); if (here) addMsg(m, q); } m.state = here ? 'idle' : 'news'; m.line = '計測が終わりました'; m.after = '計測が終わりました'; m.smile(2); if (!here) m.boing(300); if (S.scr !== 'home' && !here && S.scr !== 'live') say('リサーチ係の計測が終わりました'); if (S.scr === 'live') livePanel(); refresh();
}
const chartCard = (m) => el(`<article class="paper doc"><h3>尾は4日目に4.6度まで伸びた</h3><div class="bars" style="--c:${m.color}">${SHOT.map((s) => `<div><span>${s.d}</span><i class="${s.v === 4.6 ? 'top' : ''}" style="--v:${s.v / 4.6 * 100}"></i><span>${s.v.toFixed(1)}°</span></div>`).join('')}</div><p class="note">露出はすべて30秒。長さは写真の上の角度です。</p></article>`);
function liveCard(m) {
  const n = el(`<button class="paper livec" aria-label="${m.name}の画面を大きく見る"><div class="deskbox"></div><div class="cap"><span>月面望遠鏡 計測ツール</span><span>画面をのぞく${ico(I.go, 16, 2.6)}</span></div></button>`); $('.deskbox', n).append(makeDesk(m)); n.onclick = () => openLive(m); return n;
}
function openLive(m) { S.m = m; desk.mine = false; show('live'); const b = el('<div class="deskbox"></div>'); b.append(makeDesk(m)); $('#liveDesk').replaceChildren(b); livePanel(); }
function livePanel() {
  const m = S.m, P = $('#livePanel'); $('#liveWho').textContent = desk.mine ? 'あなたが操作しています' : desk.done ? '計測が終わりました' : `${m.name}が操作しています`; P.style.top = `${$('#liveDesk').offsetTop + $('#liveDesk').offsetHeight + 12}px`;
  if (!desk.mine) {
    P.replaceChildren(el(`<div class="now"><p>${desk.done ? '5枚の長さがそろいました' : `${desk.i + 1}枚目の写真を測っています`}</p><p>${desk.done ? '続きを頼むか、自分で確かめることもできます。' : phrase('手を止めてほしいときは、いつでも代われます。代わっている間、リサーチ係は待っています。')}</p><ol id="feed" aria-label="これまでの操作">${desk.feed.map((t) => `<li>${t}</li>`).join('')}</ol></div>`), el('<button class="ibtn" style="min-height:58px;border-radius:29px">' + (desk.done ? '自分で確かめる' : '操作を代わる') + '</button>')); P.lastChild.onclick = () => { desk.mine = true; m.wide.t = 1; buzz(14); livePanel(); };
  } else {
    const pad = el('<div id="pad" role="application" aria-label="トラックパッド"><p>ここをなぞると、カーソルが動きます<br>軽くたたくとクリック</p><i></i></div>'); let q = null; const dot = $('i', pad);
    const mv = (e) => { dot.style.left = e.offsetX + 'px'; dot.style.top = e.offsetY + 'px'; };
    pad.onpointerdown = (e) => { pad.setPointerCapture(e.pointerId); q = { x: e.clientX, y: e.clientY, m: 0 }; pad.classList.add('on'); mv(e); };
    pad.onpointermove = (e) => { if (!q) return; const dx = e.clientX - q.x, dy = e.clientY - q.y; q.x = e.clientX; q.y = e.clientY; q.m += Math.abs(dx) + Math.abs(dy); desk.x = clamp(desk.x + dx * 2.3, 0, 636); desk.y = clamp(desk.y + dy * 2.3, 0, 396); mv(e); };
    pad.onpointerup = pad.onpointercancel = () => { if (q && q.m < 7) click(); q = null; pad.classList.remove('on'); };
    const click = () => { desk.rip++; buzz(8); const i = SHOT.findIndex((_, k) => Math.abs(thumbAt(k)[0] - desk.x) < 33 && Math.abs(324 - desk.y) < 25); if (i >= 0) { desk.shot = i; desk.k = desk.vals[i] ? 1 : 0; } };
    P.replaceChildren(pad, el(`<button class="ibtn" style="min-height:58px;border-radius:29px">${esc(m.name)}に返す</button>`)); P.lastChild.onclick = () => { desk.mine = false; desk.from = [desk.x, desk.y]; desk.t = 0; m.smile(1.4); buzz(10); if (!desk.done) { desk.shot = desk.i; desk.k = desk.ph > 2 ? 1 : 0; if (desk.ph === 2) desk.ph = 1; } livePanel(); };
  }
}
let livePart = -1;
const liveSc = { tick(dt) { const m = S.m, b = $('#liveDesk'), k = b.offsetWidth / 640; if (!m) return; m.look = { x: b.offsetLeft + desk.x * k, y: b.offsetTop + desk.y * k }; if (!desk.mine && livePart !== desk.i) { livePart = desk.i; livePanel(); } } };
$('#b-liveBack').onclick = () => { desk.mine = false; $('#liveDesk').replaceChildren(); openChat(S.m); };

/* ---------- きょう：一日は、月の上 ---------- */
const nowH = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
const hm = (h) => { h = ((h % 24) + 24) % 24; const m = Math.round(h * 60) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const gap = (a, b) => { let d = (a - b) % 24; if (d > 12) d -= 24; if (d < -12) d += 24; return d; };
const td = { rot: nowH(), v: 0, goal: null, held: false, foc: -1, R: 292 };
const stars = Array.from({ length: 70 }, () => [Math.random() * TAU, 300 + Math.random() * 480, Math.random() * 1.3 + .5]);
const craters = Array.from({ length: 26 }, (_, i) => [i * 2.4, 96 + (i * 67) % 128, 7 + (i * 13) % 22]);
const nearest = (h) => EVENTS.reduce((b, e, i) => Math.abs(gap(e.h, h)) < Math.abs(gap(EVENTS[b].h, h)) ? i : b, 0);
const today = {
  geo() { const c = $('#tdCard'), top = Math.max(c.offsetTop + c.offsetHeight + 122, Math.min(world.H * .69, world.H - 210)); return { cx: world.W / 2, cy: top + td.R, top }; },
  enter() { td.foc = -1; td.goal = null; td.rot = nowH(); const up = EVENTS.findIndex((e) => e.h >= td.rot); td.goal = EVENTS[nearest(nowH())].h; if (up < 0) td.goal = EVENTS[EVENTS.length - 1].h; },
  tick(dt) {
    if (!td.held) {
      if (td.goal === null) { td.rot += td.v * dt; td.v *= Math.exp(-3.2 * dt); if (Math.abs(td.v) < 1.6) td.goal = EVENTS[nearest(td.rot + td.v * .2)].h; }
      if (td.goal !== null) { const d = gap(td.goal, td.rot); if (calm.matches) { td.rot = td.goal; td.v = 0; } else { td.v += (d * 62 - td.v * 13) * dt; td.rot += td.v * dt; } }
    }
    td.rot = ((td.rot % 24) + 24) % 24; const f = nearest(td.rot); if (f !== td.foc) { td.foc = f; tdCard(); buzz(4); mates.forEach((m) => { if (m.id === EVENTS[f].m) m.boing(190); }); }
    const e = EVENTS[f], still = Math.abs(gap(e.h, td.rot)) < .06; $('#clock').textContent = still ? hm(e.h) : hm(Math.round(td.rot * 12) / 12);
    const c = sky(td.rot), G = today.geo(); world.groundTo = c; world.ground = mix(world.ground, c, ease(14, dt)); const ink = lum(c) > .5; $('#s-today').style.setProperty('--sky', ink ? '#17140f' : '#f6f2eb'); app.style.setProperty('--bar', ink ? '#17140f' : '#f6f2eb'); setField(c); $('#b-now').classList.toggle('off', Math.abs(gap(EVENTS[nearest(nowH())].h, td.rot)) < .3);
    for (const m of mates) {
      const mine = EVENTS.filter((q) => q.m === m.id); if (!mine.length) { toward(m, world.W / 2, world.H + 90, 30, dt); continue; }
      const q = mine.reduce((b, x) => Math.abs(gap(x.h, td.rot)) < Math.abs(gap(b.h, td.rot)) ? x : b), a = gap(q.h, td.rot) / 24 * TAU, on = q === e, R = on ? 57 : 37, d = td.R + R * .84;
      toward(m, G.cx + Math.sin(a) * d, G.cy - Math.cos(a) * d, R, dt, 210, 22); m.rot.t = a; m.eyeUp.t = .15; m.eyeK.t = 1.12; m.awake = on; m.look = on || world.t - world.ptr.t < 1 ? null : { x: G.cx, y: G.top - 60 };
    }
  },
  under(c) {
    const G = today.geo(), g = world.ground, night = clamp((.52 - lum(g)) / .25, 0, 1), base = -td.rot / 24 * TAU;
    if (night > 0) { c.fillStyle = '#fff'; for (const [a, r, s] of stars) { const q = a + base * .6; c.globalAlpha = night * (.45 + .35 * Math.sin(world.t + a * 9)); c.beginPath(); c.arc(G.cx + Math.cos(q) * r, G.cy + Math.sin(q) * r, s, 0, TAU); c.fill(); } c.globalAlpha = 1; }
    c.save(); c.beginPath(); c.arc(G.cx, G.cy, td.R, 0, TAU); c.fillStyle = css(mix([198, 191, 180], g, .28)); c.fill(); c.clip(); c.beginPath(); c.arc(G.cx - 16, G.cy - 3, td.R, 0, TAU); c.fillStyle = css(mix([241, 238, 231], g, .1)); c.fill();
    for (const [a, r, s] of craters) { const q = a + base, x = G.cx + Math.sin(q) * r, y = G.cy - Math.cos(q) * r; c.fillStyle = css(mix([219, 214, 204], g, .1)); c.beginPath(); c.arc(x, y, s, 0, TAU); c.fill(); c.fillStyle = css(mix([228, 224, 215], g, .1)); c.beginPath(); c.arc(x + s * .14, y + s * .18, s * .8, 0, TAU); c.fill(); }
    c.restore(); c.strokeStyle = c.fillStyle = 'rgba(23,20,15,.7)'; c.lineCap = 'round'; c.textAlign = 'center'; c.font = '700 14px "LINE Seed JP", sans-serif';
    for (let h = 0; h < 24; h++) { const a = gap(h, td.rot) / 24 * TAU; if (Math.abs(a) > 1.5) continue; c.save(); c.translate(G.cx, G.cy); c.rotate(a); c.lineWidth = h % 3 ? 2 : 3; c.beginPath(); c.moveTo(0, -td.R + 9); c.lineTo(0, -td.R + (h % 3 ? 14 : 19)); c.stroke(); if (h % 3 === 0) c.fillText(h, 0, -td.R + 38); c.restore(); }
    const n = nowH(); for (const e of EVENTS) { const a = gap(e.h, td.rot) / 24 * TAU; if (Math.abs(a) > 1.6) continue; c.save(); c.translate(G.cx, G.cy); c.rotate(a + .012); const m = by(e.m), y = -td.R; c.strokeStyle = 'rgba(23,20,15,.8)'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(0, y + 3); c.lineTo(0, y - 28); c.stroke(); c.beginPath(); c.moveTo(1, y - 28); c.lineTo(17, y - 22.500); c.lineTo(1, y - 16); c.closePath(); c.fillStyle = e.on ? m.color : '#a9a399'; e.h <= n || !e.on ? c.fill() : (c.fillStyle = '#fff', c.fill(), c.strokeStyle = m.color, c.stroke()); c.restore(); }
    { const a = gap(n, td.rot) / 24 * TAU; if (Math.abs(a) < 1.5) { c.save(); c.translate(G.cx, G.cy); c.rotate(a); const y = -td.R + 50; c.fillStyle = '#17140f'; c.beginPath(); c.moveTo(-6, y); c.lineTo(0, y - 9); c.lineTo(6, y); c.fill(); c.beginPath(); c.roundRect(-23, y - 1, 46, 25, 12.5); c.fill(); c.fillStyle = '#fff'; c.font = '700 13px "LINE Seed JP", sans-serif'; c.fillText('いま', 0, y + 16.500); c.restore(); } }
  },
};
const rel = (e) => { const d = Math.round((e.h - nowH()) * 60), a = Math.abs(d), s = a >= 60 ? `${Math.floor(a / 60)}時間${a % 60 ? (a % 60) + '分' : ''}` : `${a}分`; return d > 0 ? `${s}後` : a < 2 ? 'ついさっき' : `${s}前に済みました`; };
function tdCard() {
  const e = EVENTS[td.foc], m = by(e.m), past = e.h <= nowH(), C = $('#tdCard'); C.style.setProperty('--tw', `${td.v > 0 ? 1.6 : -1.6}deg`); C.classList.remove('swap'); void C.offsetWidth; C.classList.add('swap');
  $('#tdWhen').textContent = `${fmtDay(new Date())} ${WD[new Date().getDay()]}曜日`;
  C.innerHTML = `<div class="by"><span>${esc(m.name)}</span><span>${!e.on ? 'お休み中' : rel(e)}</span></div><h3>${esc(e.t)}</h3><p class="tx">${phrase(past && e.on ? e.done : e.plan)}</p><div class="row"><label class="sw"><input type="checkbox" ${e.on ? 'checked' : ''}><i></i>毎日</label><button class="obtn">${past ? '会話で開く' : 'いま始める'}</button></div>`;
  $('input', C).onchange = (q) => { e.on = q.target.checked; $('.by', C).lastChild.textContent = e.on ? rel(e) : 'お休み中'; m.boing(120); };
  $('.obtn', C).onclick = () => { if (past) { m.th = 0; m.threads[0].msgs.some((q) => q.a === e.done) || m.id === 'letter' || m.threads.unshift({ title: e.t, when: hm(e.h), msgs: [{ tag: `毎日 ${hm(e.h)} の${e.t}` }, { a: e.done }] }); openChat(m); } else { m.threads.unshift({ title: e.t, when: 'いま', msgs: [{ tag: `いま始めた${e.t}` }] }); m.th = 0; say(`${m.name}が始めました`); m.smile(1.6); answer(m, '', e.done); } };
}
{ const s = $('#s-today'); let q = null;
  s.addEventListener('pointerdown', (e) => { if (e.target.closest('button,label,#tdList')) return; q = { x: e.clientX, t: e.timeStamp }; td.held = true; td.goal = null; td.v = 0; s.setPointerCapture(e.pointerId); });
  s.addEventListener('pointermove', (e) => { if (!q) return; const dx = e.clientX - q.x, dt = Math.max(1, e.timeStamp - q.t) / 1000, dh = -dx / (td.R * TAU / 24); td.rot += dh; td.v = lerp(td.v, dh / dt, .4); q = { x: e.clientX, t: e.timeStamp }; });
  const up = () => { if (!q) return; q = null; td.held = false; td.v = clamp(td.v, -26, 26); }; s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up);
  const step = (d) => { td.goal = EVENTS[(td.foc + d + EVENTS.length) % EVENTS.length].h; td.held = false; }; $('#b-prev').innerHTML = ico(I.back, 28); $('#b-next').innerHTML = ico(I.go, 28); $('#b-prev').onclick = () => step(-1); $('#b-next').onclick = () => step(1); $('#b-now').onclick = () => { td.goal = EVENTS[nearest(nowH())].h; };
  $('#b-list').innerHTML = ico(I.list); $('#b-list').onclick = () => { const L = $('#tdList'), on = L.hidden; L.hidden = !on; s.classList.toggle('listed', on); $('#b-list').setAttribute('aria-pressed', on); $('#b-list').innerHTML = ico(on ? I.today : I.list); if (!on) return; const n = nowH(); let put = false; L.replaceChildren();
    for (const e of EVENTS) { if (!put && e.h > n) { put = true; L.append(el('<div class="nowline">いま</div>')); } const m = by(e.m), b = el(`<button><time>${hm(e.h)}</time>${faceSVG(m, 40, e.on ? 'idle' : 'sleep')}<span>${esc(e.t)}<small>${esc(m.name)}・${!e.on ? 'お休み中' : e.h <= n ? '済み' : rel(e)}</small></span></button>`); b.onclick = () => { $('#b-list').click(); td.goal = e.h; }; L.append(b); } if (!put) L.append(el('<div class="nowline">いま</div>')); };
}

/* ---------- しごと：四つの山 ---------- */
let pile = 0; const piles = $('#piles');
$('#pileTabs').innerHTML = PILES.map((p, i) => `<button role="tab" data-i="${i}">${p.name}<sup></sup></button>`).join('');
$$('#pileTabs button').forEach((b, i) => { b.onclick = () => piles.scrollTo({ left: pileX(i), behavior: calm.matches ? 'auto' : 'smooth' }); });
const pileX = (i) => { const c = piles.children[i]; return c.offsetLeft - (piles.clientWidth - c.offsetWidth) / 2; };
const beadHTML = (k) => k.n ? `<div class="beads" style="--c:${by(k.m)?.color || 'var(--ink)'}">${Array.from({ length: k.n }, (_, i) => `<i class="${i === k.p ? 'now' : ''}" style="--v:${i < k.p ? 1 : i === k.p ? .5 : 0}"></i>`).join('')}</div>` : '';
const beads = (k) => { const b = $(`[data-k="${k.id}"] .beads`); if (b) b.outerHTML = beadHTML(k); const u = $(`[data-k="${k.id}"] u`); if (u && k.n) u.textContent = `${k.p}/${k.n}`; };
function drawBoard() {
  const x = piles.scrollLeft; piles.replaceChildren(...PILES.map((p) => { const L = TASKS.filter((k) => k.pile === p.id), seen = new Set(), n = el(`<div class="pile scroll" role="tabpanel" aria-label="${p.name}"><p>${L.length ? p.hint : 'いまは何もありません'}</p></div>`);
    for (const k of L) { const m = by(k.m), body = m && !seen.has(m); if (m) seen.add(m); const c = el(`<button class="paper kard ${body ? '' : 'near'}" data-k="${k.id}"><h3>${esc(k.t)}</h3>${body && k.pile !== 'done' ? `<p class="d">${phrase(k.d)}</p>` : ''}${beadHTML(k)}<div class="meta">${body ? '' : m ? faceSVG(m, 28) : ''}<span>${m ? esc(m.name) : 'まだだれもいない'}</span><u>${k.pile === 'run' && k.n ? `${k.p}/${k.n}` : esc(k.stage)}</u></div></button>`); c.kard = k; c.owner = body ? m : null; grab(c); n.append(c); } return n; }));
  piles.scrollLeft = x; $$('#pileTabs sup').forEach((s, i) => { s.textContent = TASKS.filter((k) => k.pile === PILES[i].id).length; }); tabMark();
}
function tabMark() { $$('#pileTabs button').forEach((b, i) => b.setAttribute('aria-selected', i === pile)); const b = $$('#pileTabs button')[pile], T = $('#pileTabs'); T.scrollLeft = b.offsetLeft - 22; }
piles.addEventListener('scroll', () => { let b = 0, bd = 1e9; [...piles.children].forEach((_, i) => { const d = Math.abs(pileX(i) - piles.scrollLeft); if (d < bd) { bd = d; b = i; } }); if (b !== pile) { pile = b; tabMark(); buzz(4); } }, { passive: true });
const board = {
  enter(prev) { drawBoard(); if (prev !== 'board') { const i = pile; requestAnimationFrame(() => { piles.scrollLeft = pileX(i); }); } },
  tick(dt) {
    const a = app.getBoundingClientRect(), top = piles.offsetTop, cards = $$('.kard', piles.children[pile]), place = new Map(), rest = []; for (const c of cards) if (c.owner) place.set(c.owner, c);
    mates.forEach((m, i) => { const c = place.get(m); if (drag?.k.m === m.id && drag.g) { const r = drag.g.getBoundingClientRect(); toward(m, r.right - a.left - 58, r.top - a.top + 6, 42, dt, 260, 24); m.wide.t = 1; m.look = null; return; }
      if (!c) { rest.push(m); return; } const r = c.getBoundingClientRect(), y = r.top - a.top; m.wide.t = 0;
      toward(m, r.right - a.left - 58, y < top + 26 ? y + 60 : y + 7, 43, dt, 240, 25); m.eyeUp.t = 1.05; m.eyeK.t = .95; m.look = c.kard.pile === 'run' ? { x: r.left - a.left + 90, y: y + 60 } : null; m.stuck = false; m.awake = c.kard.pile !== 'done' || m.state !== 'sleep'; });
    // この山に出番のないなかまは、下の帯のうしろで待っている
    const drop = dock.dataset.mode === 'drop' ? 150 : 0; rest.forEach((m, i) => { m.eyeUp.t = 1.15; m.eyeK.t = 1; m.look = null; m.wide.t = 0; toward(m, world.W / 2 + (i - (rest.length - 1) / 2) * Math.min(76, (world.W - 90) / rest.length), world.H - 90 + (i % 2) * 6 + drop, 31, dt, 90, 14); });
  },
};
let drag = null;
function grab(c) {
  let p = null, tm; const end = () => { clearTimeout(tm); p = null; };
  c.addEventListener('pointerdown', (e) => { p = { x: e.clientX, y: e.clientY, id: e.pointerId }; tm = setTimeout(() => { if (p) lift(c, p); }, e.pointerType === 'mouse' ? 190 : 300); });
  c.addEventListener('pointermove', (e) => { if (drag?.c === c) { moveDrag(e); return; } if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) end(); });
  c.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false }); c.addEventListener('contextmenu', (e) => e.preventDefault());
  c.addEventListener('pointerup', () => { end(); if (drag?.c === c) dropDrag(); }); c.addEventListener('pointercancel', () => { end(); if (drag?.c === c) dropDrag(true); });
  c.addEventListener('click', () => { if (!drag && !c.dataset.just) taskSheet(c.kard); });
}
function lift(c, p) {
  const r = c.getBoundingClientRect(), a = app.getBoundingClientRect(), g = c.cloneNode(true); g.className = 'paper kard ghost'; g.style.cssText = `transform-origin:${p.x - r.left}px ${p.y - r.top}px;left:${r.left - a.left}px;top:${r.top - a.top}px;width:${r.width}px`; app.append(g); try { c.setPointerCapture(p.id); } catch {}
  drag = { c, g, k: c.kard, x: p.x, y: p.y, hot: null }; c.classList.add('lift'); c.dataset.just = 1; g.animate([{ transform: 'none' }, { transform: 'scale(1.04) rotate(-2deg)' }], { duration: 200, easing: 'cubic-bezier(.2,1.4,.4,1)', fill: 'forwards' }); setMe(by(c.kard.m)); setDock('drop'); buzz(18);
}
function moveDrag(e) {
  const d = drag, a = app.getBoundingClientRect(); d.dx = e.clientX - d.x; d.dy = e.clientY - d.y; const y = e.clientY - a.top, x = e.clientX - a.left, low = y > world.H - 150; d.g.style.translate = `${d.dx}px ${d.dy - (low ? 80 : 0)}px`; d.g.style.scale = low ? .46 : 1; const i = low ? clamp(Math.floor((x - 12) / ((world.W - 24) / 4)), 0, 3) : -1;
  if (i !== d.hot) { d.hot = i; [...DROP.children].forEach((q, j) => q.classList.toggle('hot', j === i)); if (i >= 0) buzz(7); }
}
function dropDrag(cancel) {
  const d = drag; drag = null; [...DROP.children].forEach((q) => q.classList.remove('hot')); setDock('tabs'); setMe(null); const to = !cancel && d.hot >= 0 ? PILES[d.hot] : null; setTimeout(() => { delete d.c.dataset.just; }, 60);
  if (to && to.id !== d.k.pile) { movePile(d.k, to); d.g.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.3) translateY(60px)' }], { duration: 240, easing: 'ease-in' }).finished.then(() => d.g.remove(), () => d.g.remove()); pile = PILES.indexOf(to); piles.scrollTo({ left: pileX(pile), behavior: calm.matches ? 'auto' : 'smooth' }); tabMark(); }
  else { d.g.animate([{}, { translate: '0 0', scale: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1)' }).finished.then(() => { d.g.remove(); d.c.classList.remove('lift'); }, () => d.g.remove()); }
}
function movePile(k, p) { k.pile = p.id; k.stage = p.stages[p.id === 'wait' ? 1 : 0]; TASKS.splice(TASKS.indexOf(k), 1); TASKS.unshift(k); drawBoard(); const m = by(k.m); if (m) { p.id === 'done' ? m.smile(2) : m.boing(200); } say(`「${p.name}」に移しました`); }
function taskSheet(k) {
  const go = k.go && by(k.go), draw = () => { const m = by(k.m); sheet(`<h2>${phrase(k.t)}</h2><p class="d">${phrase(k.d)}</p>${go && k.pile !== 'done' ? `<div class="acts"><button class="ibtn" id="tGo" style="flex:1">${k.pile === 'wait' ? '会話で返事をする' : '作業を見にいく'}</button></div>` : ''}
    <h3>だれがする？</h3><div class="crew" role="radiogroup">${mates.slice(0, 6).map((q) => `<button role="radio" aria-checked="${q === m}" data-m="${q.id}">${faceSVG(q, 44, q === m ? 'idle' : q.state)}<span>${esc(q.name)}</span></button>`).join('')}</div>
    <h3>どの山に置く？</h3><div class="seg" role="radiogroup" style="margin-top:0">${PILES.map((p) => `<button role="radio" aria-checked="${p.id === k.pile}" data-p="${p.id}" style="font-size:13px">${p.name}</button>`).join('')}</div>
    <h3>ひとこと</h3><div class="notes">${k.notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div><form class="addn"><input id="tNote" placeholder="気づいたことを書き添える" autocomplete="off"><button class="ibtn">添える</button></form>`);
    $$('[data-m]', sh).forEach((b) => { b.onclick = () => { k.m = b.dataset.m; drawBoard(); draw(); buzz(8); }; }); $$('[data-p]', sh).forEach((b) => { b.onclick = () => { if (b.dataset.p === k.pile) return; const p = PILES.find((x) => x.id === b.dataset.p); movePile(k, p); draw(); }; });
    $('#tGo', sh)?.addEventListener('click', () => { closeSheet(); const i = go.threads.findIndex((t) => t.msgs.some((q) => q.ask || q.live || q.log || q.q || q.chart)); go.th = Math.max(0, i); openChat(go); }); $('.addn', sh).onsubmit = (e) => { e.preventDefault(); const v = $('#tNote').value.trim(); if (v) { k.notes.push(v); draw(); } }; };
  draw();
}

/* ---------- 重なる紙 ---------- */
const sh = $('#sheet'), shade = $('#shade'); let shBack = null;
function sheet(html) { if (sh.hidden) { shBack = document.activeElement; sh.hidden = false; } sh.innerHTML = html; void sh.offsetWidth; sh.classList.add('on'); shade.classList.add('on'); sh.tabIndex = -1; if (!sh.contains(document.activeElement)) sh.focus({ preventScroll: true }); }
function closeSheet() { sh.classList.remove('on'); shade.classList.remove('on'); setTimeout(() => { if (!sh.classList.contains('on')) sh.hidden = true; }, calm.matches ? 10 : 380); shBack?.focus?.({ preventScroll: true }); }
shade.onclick = closeSheet; addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; if (!sh.hidden) closeSheet(); else if (S.scr === 'chat') closeChat(); else if (S.scr === 'mem') closeMem(); else if (S.scr === 'live') $('#b-liveBack').click(); else if (S.scr === 'self') closeSelf(); });
{ let y0 = null; sh.addEventListener('pointerdown', (e) => { y0 = sh.scrollTop < 1 && e.offsetY < 40 ? e.clientY : null; }); sh.addEventListener('pointermove', (e) => { if (y0 !== null) { sh.style.transition = 'none'; sh.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; } }); const up = (e) => { if (y0 === null) return; const d = e.clientY - y0; y0 = null; sh.style.transition = sh.style.transform = ''; if (d > 80) closeSheet(); }; sh.addEventListener('pointerup', up); sh.addEventListener('pointercancel', up); }
function threadSheet(m) {
  sheet(`<h2>${esc(m.name)}との会話</h2><div class="list" style="margin-top:8px">${m.threads.map((t, i) => `<button data-i="${i}"><span>${esc(t.title)}</span><small>${i === m.th ? '開いています' : esc(t.when)}</small></button>`).join('')}</div><div class="acts"><button class="ibtn" style="flex:1" id="thNew">${ico(I.plus, 20, 2.6)}新しい会話</button></div>`);
  $$('[data-i]', sh).forEach((b) => { b.onclick = () => { m.th = +b.dataset.i; closeSheet(); drawChat(m); }; }); $('#thNew').onclick = () => { m.threads.unshift({ title: '新しい会話', when: 'いま', msgs: [] }); m.th = 0; closeSheet(); drawChat(m); m.smile(1.2); askT.focus({ preventScroll: true }); };
}
function attachSheet() {
  sheet(`<h2>なにを渡しますか</h2><div class="list" style="margin-top:8px">${[['写真', '観測写真_12.jpg'], ['ファイル', '星図の貸出表.csv'], ['画面の切り抜き', '画面_1.png']].map(([a, b]) => `<button data-f="${b}"><span>${a}</span><small>${b}</small></button>`).join('')}</div>`);
  $$('[data-f]', sh).forEach((b) => { b.onclick = () => { S.chips.push(b.dataset.f); drawChips(); closeSheet(); askT.focus({ preventScroll: true }); }; });
}

/* ---------- どうぐ ---------- */
const swRow = (id, t, on) => `<label class="sw"><span>${t}</span><span style="position:relative;display:flex"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}><i></i></span></label>`;
function drawTools() {
  const s = $('#toolSlab'); s.innerHTML = `<h3>考える力の残り</h3>${LIMITS.map((l, i) => `<div class="tank ${l.v > 40 ? 'on' : ''}" style="--v:${l.v}%;--c:${PALETTE[i]}"><span>${l.n}<b>${l.v}%</b></span><small style="font-size:13px"></small></div><p style="font-size:14px;color:var(--soft);padding:5px 4px 2px">${l.r}</p>`).join('')}
    <h3>つながっているもの</h3><div class="plugs">${TOOLS.map((t, i) => { const b = BRANDS[t.b]; return `<button aria-pressed="${t.on}" data-i="${i}"><span class="hd"><svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" ${b.line ? 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' : 'fill="currentColor"'}>${b.d.map((d) => `<path d="${d}"/>`).join('')}</svg><span class="ppl">${t.on ? t.who.map((w) => faceSVG(by(w), 28, 'idle')).join('') : '<small>つなぐ</small>'}</span></span><b>${esc(b.name)}</b></button>`; }).join('')}</div>
    <h3>金庫</h3><div class="list"><button id="vault"><span style="display:flex;gap:10px;align-items:center">${ico(I.lock, 22)}パスワードと鍵</span><small>${S.vault ? '閉じる' : '6件・鍵をあける'}</small></button>${S.vault ? [['月面カレンダー', '図書館用'], ['望遠鏡の管理画面', '整備士だけ'], ['温室の制御盤', '温室係だけ']].map(([a, b]) => `<div><span>${a}</span><small><code>••••••••</code> ${b}</small></div>`).join('') : ''}</div>
    <h3>設定</h3><div class="list">${swRow('o-dark', '夜の見た目', S.dark)}${swRow('o-bio', '大事な操作の前に本人確認', S.bio)}${swRow('o-push', '返事が必要なときに通知', S.push)}<div><span>接続先</span><small>自宅の Hermes・接続中</small></div></div>
    <div id="tour2" class="only-phone"><h3>このモックの見どころ</h3><div class="list"></div><p style="font-size:13px;color:var(--soft);margin-top:10px">会話や数値はすべて架空で、どこにも送信しません。</p></div>`;
  $$('.plugs button', s).forEach((b) => { b.onclick = () => { const t = TOOLS[b.dataset.i]; t.on = !t.on; if (t.on && !t.who.length) t.who = [t.b === 'slack' ? 'letter' : 'research']; buzz(8); if (t.on) t.who.forEach((w) => by(w).smile(1.4)); drawTools(); $(`.plugs [data-i="${b.dataset.i}"]`).focus({ preventScroll: true }); }; });
  $('#vault').onclick = () => { S.vault = !S.vault; if (S.vault) say(S.bio ? '本人確認ができました' : '金庫をあけました'); drawTools(); }; $('#o-dark').onchange = (e) => setDark(e.target.checked); $('#o-bio').onchange = (e) => { S.bio = e.target.checked; }; $('#o-push').onchange = (e) => { S.push = e.target.checked; };
  const L = $('#tour2 .list'); TOUR.forEach((t) => { const b = el(`<button><span>${t.t}</span>${ico(I.go, 18)}</button>`); b.onclick = t.go; L.append(b); }); $('#tour2').hidden = innerWidth >= 720;
}
const tools = {
  enter() { drawTools(); $('#toolScroll').scrollTop = 0; },
  tick(dt) { const r = $('#toolSlab').getBoundingClientRect(), a = app.getBoundingClientRect(), y = r.top - a.top, n = mates.length; mates.forEach((m, i) => { const R = 34 + (i % 3) * 5; toward(m, 38 + (world.W - 76) * (n > 1 ? i / (n - 1) : .5), y - R * .2 + (i % 2) * 7, R, dt, 130, 17); m.eyeUp.t = .95; m.eyeK.t = 1; }); },
};

/* ---------- プロフィール ---------- */
let selfFrom = 'chat';
function openSelf(m) { selfFrom = S.scr; S.m = m; for (const q of mates) q.z = q === m ? 9 : 0; m.e.t = 0; setMe(m); show('self'); drawSelf(m); $('#selfSlab').scrollTop = 0; }
function closeSelf() { if (selfFrom === 'chat') openChat(S.m); else toRoot(S.root); }
$('#b-selfBack').onclick = closeSelf;
const THINK = ['すぐ答える', '軽く考える', 'ふつう', 'よく考える', 'とことん考える'];
const shapePick = (m) => `<div class="pick" role="radiogroup" aria-label="かたち">${Object.keys(SHAPES).map((k) => `<button role="radio" data-s="${k}" aria-checked="${m.src === SHAPES[k]}" aria-label="かたち ${k}">${faceSVG({ goal: shapeOf(SHAPES[k]), color: m.color }, 50, 'idle')}</button>`).join('')}</div>`;
const colorPick = (m) => `<div class="pick" role="radiogroup" aria-label="色">${PALETTE.map((c, i) => `<button role="radio" data-c="${c}" aria-checked="${m.color === c}" aria-label="色 ${i + 1}"><span class="dot" style="background:${c}"></span></button>`).join('')}</div>`;
function wirePick(root, m, redraw) { $$('[data-s]', root).forEach((b) => { b.onclick = () => { m.setShape(SHAPES[b.dataset.s]); m.boing(330); m.smile(.9); buzz(8); redraw(); }; }); $$('[data-c]', root).forEach((b) => { b.onclick = () => { m.setColor(b.dataset.c); m.boing(200); setMe(m); buzz(8); paint(); redraw(); }; }); }
function drawSelf(m) {
  const s = $('#selfSlab'), top = s.scrollTop, px = $$('.pick', s).map((p) => p.scrollLeft);
  s.innerHTML = `<input class="nm" id="sName" value="${esc(m.name)}" maxlength="12" aria-label="名前" autocomplete="off"><p class="rl">${esc(m.role)}</p><h3>すがた</h3>${shapePick(m)}${colorPick(m)}
    <h3>頭のなか</h3><div class="think"><span>考える深さ</span><small id="thL" style="font-size:14px">${THINK[m.think]}</small><input type="range" id="sThink" min="0" max="4" step="1" value="${m.think}" aria-label="考える深さ" style="--v:${m.think * 25}%"></div>
    <div class="list"><button id="sModel"><span>モデル</span><small>${esc(m.model)}</small></button><button id="sMem"><span>記憶</span><small>目の奥をのぞく</small></button><button id="sSoul"><span>性格と約束ごと</span><small>SOUL.md</small></button><button id="sSkill"><span>身につけた手順</span><small>${m.skills.length}個</small></button><label class="sw"><span>返事が必要なときに通知</span><span style="position:relative;display:flex"><input type="checkbox" id="sPush" ${m.mute ? '' : 'checked'}><i></i></span></label></div>`;
  s.scrollTop = top; $$('.pick', s).forEach((p, i) => { p.scrollLeft = px[i] || 0; }); wirePick(s, m, () => drawSelf(m));
  $('#sName').oninput = (e) => { m.name = e.target.value.trim() || '名なし'; refresh(); }; $('#sThink').oninput = (e) => { m.think = +e.target.value; e.target.style.setProperty('--v', m.think * 25 + '%'); $('#thL').textContent = THINK[m.think]; m.poke(-Math.PI / 2, 160 + m.think * 60); buzz(6); };
  $('#sModel').onclick = () => { sheet(`<h2>${esc(m.name)}のモデル</h2><div class="opts">${[['Luna Mini', '速い。ふだんの会話に'], ['Luna Pro', '深く考える。調べものや作業に'], ['Comet', '長い資料をまとめて読む']].map(([a, b]) => `<button data-v="${a}" class="${a === m.model ? 'on' : ''}">${a}<br><span style="font-weight:400;font-size:14px">${b}</span></button>`).join('')}</div>`); $$('[data-v]', sh).forEach((b) => { b.onclick = () => { m.model = b.dataset.v; drawSelf(m); closeSheet(); m.boing(260); }; }); };
  $('#sMem').onclick = () => openMem(m); $('#sPush').onchange = (e) => { m.mute = !e.target.checked; };
  $('#sSoul').onclick = () => sheet(`<h2>${esc(m.name)}の約束ごと</h2><p class="sub">SOUL.md</p><div class="notes" style="margin-top:12px">${m.soul.map((t) => `<p>${esc(t)}</p>`).join('')}</div><form class="addn"><input id="soulT" placeholder="守ってほしいことを足す" autocomplete="off"><button class="ibtn">足す</button></form>`) || ($('.addn', sh).onsubmit = (e) => { e.preventDefault(); const v = $('#soulT').value.trim(); if (!v) return; m.soul.push(v); $('.notes', sh).append(el(`<p>${esc(v)}</p>`)); $('#soulT').value = ''; m.smile(1.4); });
  $('#sSkill').onclick = () => sheet(`<h2>身につけた手順</h2><div class="list" style="margin-top:8px">${m.skills.map((k) => `<div><span>${esc(k[1])}<br><code style="font-weight:400;font-size:13px">${esc(k[0])}</code></span><small>${k[2]}回使用</small></div>`).join('') || '<div><span>まだありません</span></div>'}</div>`);
}
const self = { tick(dt) { const m = S.m, y = $('#selfSlab').offsetTop; for (const q of mates) if (q === m) toward(q, world.W / 2, y - 112, 96, dt, 120, 15); else toward(q, q.x < world.W / 2 ? -90 : world.W + 90, q.y, 40, dt, 40, 12); m.eyeUp.t = .22; m.eyeK.t = lerp(1.05, .86, m.think / 4); m.awake = true; if (document.activeElement?.id === 'sName') m.look = { x: 60 + m.name.length * 24, y: y + 50 }; else m.look = null; } };

/* ---------- 記憶：目の奥に入る ---------- */
let memFrom = 'chat';
const eyeRect = (m) => { const f = m.e.x > .5, [x, y] = m.eyeAt(), h = f ? world.face.h : m.R.x * .36, g = f ? world.face.gap : m.R.x * .27, w = h * .36; return [x + g - w / 2, y - h / 2, w, h]; };
const clip = ([x, y, w, h], r) => `inset(${y}px ${world.W - x - w}px ${world.H - y - h}px ${x}px round ${r}px)`;
const memOf = (m) => MEM[m.id] || [...m.soul.map((t, i) => ({ k: i % 2 ? 'you' : 'mem', days: 3 + i * 9, t, to: m.skills[0] ? [m.skills[0][0]] : [] })), ...m.skills.map((k, i) => ({ k: 'skill', days: 6 + i * 21, id: k[0], name: k[1], use: k[2], t: `${k[1]}の手順。これまでに${k[2]}回使いました。`, to: m.skills[i + 1] ? [m.skills[i + 1][0]] : [] }))];
function openMem(m) {
  memFrom = S.scr; S.m = m; const s = $('#s-mem'), a = clip(eyeRect(m), 40), list = memOf(m); m.wide.t = 1; Mem.resize(world.W, world.H); Mem.load(m, list); Mem.on = true; $('#memTitle').innerHTML = `${esc(m.name)}の記憶<small>${list.length}個のことを覚えています</small>`; $('#memTime').value = 100; memTime(); $('#memCard').hidden = true; $('#memKey').hidden = false; buzz(12);
  s.style.setProperty('--me', m.color); show('mem'); s.animate([{ clipPath: a }, { clipPath: `inset(0px 0px 0px 0px round 0px)` }], { duration: calm.matches ? 1 : 720, easing: 'cubic-bezier(.7,0,.15,1)' }); Mem.zoom = 1; if (!calm.matches) growIn();
}
const growIn = () => { Mem.cutS.set(95); Mem.cut = 95; setTimeout(() => { Mem.cut = 0; }, 380); };
async function closeMem() {
  const m = S.m, s = $('#s-mem'); if (S.scr !== 'mem' || s.dataset.out) return; s.dataset.out = 1; const f = memFrom === 'chat'; m.e.set(f ? 1 : 0); const a = clip(f ? [world.face.x + world.face.gap - 8, world.face.y - 21, 16, 42] : eyeRect(m), 40);
  s.style.zIndex = 60; const an = s.animate([{ clipPath: 'inset(0px 0px 0px 0px round 0px)' }, { clipPath: a }], { duration: calm.matches ? 1 : 520, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards' }); world.scene = SC[memFrom]; if (f) { S.scr = 'chat'; $('#s-chat').classList.add('on'); } else $('#s-self').classList.add('on');
  await an.finished.catch(() => {}); an.cancel(); s.style.zIndex = ''; delete s.dataset.out; Mem.on = false; if (f) openChat(m); else { S.scr = 'self'; show('self'); } m.smile(.8);
}
$('#b-memBack').onclick = closeMem; $('#b-memPlay').innerHTML = ico(I.play, 24);
const memTime = () => { const v = +$('#memTime').value, d = Math.round((1 - v / 100) ** 2 * 90); Mem.cut = d; $('#memTime').style.setProperty('--v', v + '%'); $('#memOut').textContent = d ? `${d}日前` : '今日'; };
$('#memTime').oninput = memTime; let memRun = 0;
$('#b-memPlay').onclick = () => { const id = ++memRun; Mem.select(null); Mem.cutS.set(92); let t0; const go = (now) => { if (id !== memRun || !Mem.on) return; t0 ??= now; const q = clamp((now - t0) / 4200, 0, 1); $('#memTime').value = q * 100; memTime(); if (q < 1) requestAnimationFrame(go); }; requestAnimationFrame(go); };
Mem.init({ onSelect(n) {
  const C = $('#memCard'); $('#memKey').hidden = !!n; if (!n) { C.hidden = true; return; } C.hidden = false; C.style.animation = 'none'; void C.offsetWidth; C.style.animation = ''; buzz(6);
  C.innerHTML = `<small>${{ mem: '仕事の記憶', you: 'あなたについて', skill: `身につけた手順・${n.use}回使用` }[n.k]}・${n.days}日前</small>${n.name ? `<h3>${esc(n.name)}</h3>` : ''}<p>${esc(n.t)}</p><div class="acts"><button class="obtn">${n.k === 'skill' ? 'しまう' : '忘れてもらう'}</button><button class="ibtn" style="flex:1">これについて話す</button></div>`;
  $('.obtn', C).onclick = () => { Mem.forget(n); $('#memTitle small').textContent = `${Mem.nodes.length}個のことを覚えています`; say(n.k === 'skill' ? '手順をしまいました' : 'この記憶を消しました'); }; $('.ibtn', C).onclick = async () => { const m = S.m; memFrom = 'chat'; await closeMem(); m.threads.unshift({ title: (n.name || n.t).slice(0, 14), when: 'いま', msgs: [{ a: `「${n.t}」についてですね。直したいところがあれば、そのまま教えてください。` }] }); m.th = 0; drawChat(m); };
} });

/* ---------- ひと筆で、なかまが生まれる ---------- */
let born = null, stroke = null; const dc = $('#draw'), dx = dc.getContext('2d');
function openNew() { born = null; stroke = null; show('new'); $('#newForm').hidden = true; $('#newText').style.opacity = ''; dc.style.display = ''; const d = Math.min(2.5, devicePixelRatio || 1); dc.width = world.W * d; dc.height = world.H * d; dx.setTransform(d, 0, 0, d, 0, 0); hint(); }
$('#b-new').onclick = openNew; $('#b-newBack').onclick = () => { if (born) { mates.splice(mates.indexOf(born), 1); born = null; } toRoot('home'); };
$$('#newText h2, #newText p').forEach((h) => put(h, h.textContent));
function hint() { dx.clearRect(0, 0, world.W, world.H); const s = shapeOf(SHAPES.minato), cx = world.W / 2, cy = world.H * .4, R = Math.min(world.W * .32, 128); dx.beginPath(); for (let i = 0; i <= N; i++) { const q = i % N, x = cx + COS[q] * s[q] * R, y = cy + SIN[q] * s[q] * R; i ? dx.lineTo(x, y) : dx.moveTo(x, y); } dx.setLineDash([3, 15]); dx.lineCap = 'round'; dx.lineWidth = 6; dx.strokeStyle = S.dark ? 'rgba(246,242,235,.3)' : 'rgba(23,20,15,.22)'; dx.stroke(); dx.setLineDash([]); }
dc.addEventListener('pointerdown', (e) => { dc.setPointerCapture(e.pointerId); stroke = [[e.offsetX, e.offsetY]]; dx.clearRect(0, 0, world.W, world.H); $('#newText').style.opacity = 0; });
dc.addEventListener('pointermove', (e) => { if (!stroke) return; for (const q of e.getCoalescedEvents?.() || [e]) { const p = [q.offsetX, q.offsetY], l = stroke[stroke.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 3) continue; dx.beginPath(); dx.moveTo(...l); dx.lineTo(...p); dx.lineWidth = 11; dx.lineCap = 'round'; dx.strokeStyle = S.dark ? '#f6f2eb' : '#17140f'; dx.stroke(); stroke.push(p); } });
const endStroke = () => { const p = stroke; stroke = null; if (!p) return; const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]); if (p.length < 8 || Math.max(...xs) - Math.min(...xs) < 60 || Math.max(...ys) - Math.min(...ys) < 60) { say('もうすこし大きく描いてください'); $('#newText').style.opacity = ''; hint(); return; } birth(p); };
dc.addEventListener('pointerup', endStroke); dc.addEventListener('pointercancel', endStroke);
async function birth(p) {
  const f = shapeFromStroke(p), used = new Set(mates.map((m) => m.color)), color = PALETTE.find((c) => !used.has(c)) || PALETTE[mates.length % 8]; const m = new Mate({ id: 'n' + Date.now(), name: '', role: '', color, src: f.shape, state: 'sleep', line: 'はじめまして', model: 'Luna Mini', think: 2, soul: ['はじめての仕事は、進め方を先に相談する'], skills: [], threads: [], th: 0 });
  m.x = f.cx; m.y = f.cy; m.R.set(f.R); for (let i = 0; i < N; i++) m.r[i] = f.R * m.s[i]; m.z = 9; mates.push(m); born = m; S.m = m; setMe(m); dc.style.display = 'none'; paint(); buzz([10, 60, 14]); m.boing(320); m.newborn = world.t;
  await wait(calm.matches ? 10 : 850); if (born !== m) return; m.state = 'idle'; m.nextBlink = world.t + .35; m.wide.v = 6; m.boing(260); await wait(500); if (born !== m) return; m.smile(1.3); newForm(m);
}
function newForm(m) {
  const F = $('#newForm'); F.hidden = false; F.innerHTML = `<input class="nm" id="nName" placeholder="名前をつける" maxlength="12" aria-label="名前" autocomplete="off">${'<div id="nCol"></div>'}<textarea id="nRole" rows="2" placeholder="どんなしごとを頼みますか？" aria-label="しごと"></textarea><div class="acts"><button type="button" class="obtn" id="nRe">描きなおす</button><button class="ibtn" style="min-height:58px;border-radius:29px">なかまに入れる</button></div>`;
  const col = () => { $('#nCol').innerHTML = colorPick(m); wirePick($('#nCol'), m, col); }; col(); $('#nRe').onclick = () => { mates.splice(mates.indexOf(m), 1); openNew(); };
  F.onsubmit = (e) => { e.preventDefault(); m.name = $('#nName').value.trim() || 'あたらしい子'; m.role = $('#nRole').value.trim() || 'これから決めるしごと'; m.threads = [{ title: 'はじめまして', when: 'いま', msgs: [{ a: `はじめまして、${m.name}です。${m.role === 'これから決めるしごと' ? 'なにから始めましょうか。' : `「${m.role}」ですね。まず、いまのやり方を教えてください。`}` }] }]; m.state = 'news'; m.line = 'はじめまして'; born = null; labels(); toRoot('home'); m.smile(2.4); m.boing(420); say(`${m.name}がなかまに入りました`); };
}
const fresh = { tick(dt) { const m = born; for (const q of mates) if (q !== m) toward(q, q.x < world.W / 2 ? -100 : world.W + 100, q.y, 40, dt, 50, 13); if (!m) return; const y = $('#newForm').hidden ? world.H * .4 : ($('#newForm').offsetTop + 40) / 2 + 6, R = $('#newForm').hidden ? 118 : Math.min(112, y - 40); toward(m, world.W / 2, y, R, dt, 60, 10); m.eyeUp.t = .2; m.eyeK.t = 1.05; m.sleep.t = m.state === 'sleep' ? 1 : 0; const a = document.activeElement?.id; m.look = a === 'nName' || a === 'nRole' ? { x: 60 + document.activeElement.value.length * 14 % 260, y: world.H * .72 } : null; } };

/* ---------- 時間が進む ---------- */
const mech = { lines: ['✓ ファン 1,180 rpm（基準 1,150±60）', '… 温度センサー 3個を確認中'], q: ['  A −41.2°C  B −41.0°C  C −41.3°C', '✓ 温度センサー 正常', '… 鏡面の結露を確認中', '✓ 結露なし', '✓ すべて正常。記録を保存しました'] };
let beat = 0;
setInterval(() => {
  if (document.hidden) return; beat++;
  for (const id of ['research', 'mech']) { const m = by(id); if (m.busy && !m.doing) { const L = LIVE_LINES[id]; m.line = id === 'research' ? `${Math.min(5, desk.i + 1)}枚目の尾を測っています` : L[beat % L.length]; } }
  if (beat % 3 === 0 && mech.q.length) { mech.lines.push(mech.q.shift()); const m = by('mech'), k = TASKS.find((x) => x.id === 'k4'), pre = live(m) && $('.term', log); if (pre) { const st = near(); pre.textContent = mech.lines.join('\n'); if (st) toEnd(); } if (mech.q.length === 3) { k.p = 2; beads(k); }
    if (!mech.q.length) { m.busy = false; k.p = 3; k.pile = 'done'; k.stage = '完了'; drawBoard(); const t = m.threads.find((x) => x.msgs.some((q) => q.log)), a = { a: '点検が終わりました。ファン、温度、結露のどれも正常です。今夜の観測はこのまま始められます。' }; t.msgs.push(a); const h = live(m) && thread(m) === t; if (h) addMsg(m, a); m.state = h ? 'idle' : 'news'; m.line = m.after = '冷却点検が終わりました'; m.smile(2); m.boing(240); if (!h && S.scr !== 'home') say('整備士の点検が終わりました'); } }
  refresh();
}, 3400);
by('research').busy = by('mech').busy = true;

/* ---------- 案内 ---------- */
const demo = { chat(id, th = 0) { const m = by(id); if (S.scr === 'chat' && S.m === m) return; toRoot(S.root === 'home' ? 'home' : S.root); m.th = th; setTimeout(() => openChat(m), 60); } };
const TOUR = [
  { t: '大きいほど、あなたを待っている', id: 'home', go: () => toRoot('home') },
  { t: '触れると、からだが会話の場になる', id: 'luna', go: () => demo.chat('luna') },
  { t: '画面をのぞいて、途中で代わる', id: 'live', go: () => { const m = by('research'); for (const q of mates) q.z = q === m ? 9 : 0; m.e.t = 1; setMe(m); openLive(m); } },
  { t: '目の奥に、記憶がある', id: 'mem', go: () => { const m = by('research'); if (S.scr === 'mem') return; for (const q of mates) { q.z = q === m ? 9 : 0; q.e.t = q === m ? 1 : 0; } m.th = 0; openChat(m); setTimeout(() => S.scr === 'chat' && openMem(m), calm.matches ? 60 : 650); } },
  { t: '一日は、月の上にある', id: 'today', go: () => toRoot('today') },
  { t: 'しごとは四つの山', id: 'board', go: () => toRoot('board') },
  { t: 'ひと筆で、なかまが増える', id: 'new', go: () => { toRoot('home'); openNew(); } },
  { t: '夜は、目だけが光る', id: 'dark', go: () => { setDark(!S.dark); if (S.scr !== 'chat') demo.chat('luna'); } },
];
$('#tour').append(...TOUR.map((t) => { const b = el(`<button data-id="${t.id}"><span>${t.t}</span>${ico(I.go, 20)}</button>`); b.onclick = t.go; return b; }));
function tourMark() { const k = S.scr === 'chat' && S.m?.id === 'luna' ? 'luna' : S.scr; $$('#tour button').forEach((b) => { b.dataset.id === k ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); }); }
function setDark(on) { S.dark = on; app.classList.toggle('dark', on); world.dark.t = on ? 1 : 0; paint(); const o = $('#o-dark'); if (o) o.checked = on; if (S.scr === 'new' && !born) hint(); }

/* ---------- はじまり ---------- */
const SC = { home, today, board, tools, chat, live: liveSc, self, new: fresh, mem: { covers: true, tick(dt) { if (Mem.on) Mem.frame(dt, world.t); } } };
for (const k in SC) { const t = SC[k].tick; SC[k].tick = (dt) => { runDesk(dt); for (const n of desk.els) { if (!n.isConnected) { if (n.v.seen) desk.els.delete(n); continue; } n.v.seen = 1; const w = n.parentNode.clientWidth; if (n.v.w !== w) { n.v.w = w; n.style.transform = `scale(${w / 640})`; } drawDesk(n); } t.call(SC[k], dt); }; }
function fit() { const W = app.clientWidth, H = app.clientHeight; if (!W || !H) return; world.resize(W, H); world.face.y = (parseFloat(getComputedStyle(app).getPropertyValue('--top')) || 8) + 38; if (Mem.on) Mem.resize(W, H); if (S.scr === 'board') piles.scrollLeft = pileX(pile); }
const media = matchMedia('(prefers-color-scheme: dark)'), root = document.documentElement, host = () => { const t = root.dataset.theme; return t ? t === 'dark' : media.matches; };
media.addEventListener('change', () => setDark(host())); new MutationObserver(() => setDark(host())).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
world.init($('#world')); new ResizeObserver(fit).observe(app); fit(); S.dark = host(); app.classList.toggle('dark', S.dark); world.dark.set(S.dark ? 1 : 0); labels(); drawBoard(); refresh(); homeTop = $('#s-home .top').offsetHeight + 12; homeSpots(); world.ground = TONE().home; show('home');
const clockT = () => { const d = new Date(); $('#barT').textContent = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; }; clockT(); setInterval(clockT, 15000); document.fonts?.ready.then(() => { homeTop = $('#s-home .top').offsetHeight + 12; });
const route = () => { const h = location.hash.slice(1), t = TOUR.find((q) => q.id === h); if (h === 'dark') { setDark(true); demo.chat('luna'); } else if (t) t.go(); else if (TABS.some((q) => q[0] === h)) toRoot(h); else if (by(h)) demo.chat(h); };
addEventListener('hashchange', route); if (location.hash.length > 1 && location.hash !== '#home') setTimeout(route, 500);
window.hermate = { S, world, mates, desk, setDark, toRoot, openChat, openMem, openSelf, openNew, openLive, by, td, Mem };
}
