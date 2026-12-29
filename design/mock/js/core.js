// 土台：小さなツール、部品のHTML、画面の行き来、下の帯、重なる紙。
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
  const out = []; for (const { segment: s } of cutter.segment(t)) { const p = out[out.length - 1]; p !== undefined && !/[、。？！]$/.test(p) && !(s.length > 2 && /の$/.test(p) && /^[ぁ-ん]+$/.test(s)) && (/^[ぁ-んー、。？！?!・」』）\s]+$/.test(s) || /[「『（]$/.test(p) || /[0-9:]$/.test(p) || /^[中係目間前後]$/.test(s) || (/^[一-龠]$/.test(s) && /[一-龠]$/.test(p)) || (/^[ァ-ヶー]+$/.test(s) && /[ァ-ヶー]$/.test(p))) ? out[out.length - 1] += s : out.push(s); }
  const h = out.map((s) => `<span class="ph">${esc(s.trim())}</span>${/\s$/.test(s) ? ' ' : ''}`).join(''); if (cutMemo.size > 400) cutMemo.clear(); cutMemo.set(t, h); return h;
}
const put = (n, t) => { if (n.dataset.t !== t) { n.dataset.t = t; n.innerHTML = phrase(t); } };
const at = (e) => { const r = app.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

/* ---------- アイコン ---------- */
const ico = (d, s = 24, w = 2.3) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  mates: '<path d="M12.6 3c4.6.4 8.6 4.2 8.3 8.6-.3 4.6-3.6 9.2-8.6 9.2S3 16.600 3.200 12 8 2.600 12.600 3Z"/><path d="M9.500 10.300v3M14.700 10.300v3"/>',
  today: '<path d="M2.500 19.500c2-4.800 5.600-7.200 9.500-7.200s7.500 2.400 9.500 7.200"/><circle cx="12" cy="6" r="2.300" fill="currentColor"/>',
  board: '<rect x="3.500" y="8.500" width="17" height="12" rx="3"/><path d="M6.500 5.200h11"/>',
  tools: '<path d="M8 3v5M16 3v5M5.500 8h13v3.500a6.500 6.500 0 0 1-13 0V8ZM12 18v3"/>',
  back: '<path d="m14.500 5-7 7 7 7"/>', go: '<path d="m9.500 5 7 7-7 7"/>', dn: '<path d="m5 9.500 7 7 7-7"/>', upc: '<path d="m5 14.500 7-7 7 7"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', up: '<path d="M12 19V5.500M5.500 12 12 5.500l6.500 6.500"/>',
  heap: '<circle cx="8.600" cy="8.800" r="4.900"/><circle cx="18" cy="14.900" r="3"/><circle cx="9.600" cy="18.900" r="2"/>',
  threads: '<path d="M20.500 11.500c0 3.600-3.400 6.500-7.500 6.500-.8 0-1.700-.1-2.400-.3L6 20l.9-3.800C5.400 15 4.500 13.300 4.500 11.500 4.500 7.900 8 5 12.500 5s8 2.900 8 6.500Z"/>', list: '<path d="M8.500 6.500h12M8.500 12h12M8.500 17.500h12M4 6.500h.01M4 12h.01M4 17.500h.01"/>',
  play: '<path d="M8 5.500v13l10.500-6.500L8 5.500Z" fill="currentColor"/>', pause: '<path d="M8.500 6v12M15.500 6v12" stroke-width="3.400"/>', clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>', ok: '<path d="m5 12.500 4.500 4.500L19 7.500"/>', ok2: '<path d="m2.500 12.500 4 4L14 8M11.500 15.500l1.500 1.500L21.500 8"/>',
  lock: '<rect x="5" y="10.500" width="14" height="10" rx="3"/><path d="M8.500 10.500V8a3.500 3.500 0 0 1 7 0v2.500"/>', unlock: '<rect x="5" y="10.500" width="14" height="10" rx="3"/><path d="M8.500 10.500V7.500a3.500 3.500 0 0 1 6.700-1.400"/>', clip: '<path d="m20 11-8.300 8.300a5 5 0 0 1-7-7L13 4a3.300 3.300 0 0 1 4.700 4.700l-8.300 8.200a1.700 1.700 0 0 1-2.400-2.300L14.500 7"/>',
  seek: '<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500"/>', inbox: '<path d="M4 13.500 6.500 5.500h11L20 13.500V18a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18v-4.500Z"/><path d="M4 13.500h4.500a3.500 3.500 0 0 0 7 0H20"/>', more: '<path d="M5.500 12h.01M12 12h.01M18.500 12h.01" stroke-width="3.600"/>',
  edit: '<path d="m5 19 1-4L16.500 4.500a2.100 2.100 0 0 1 3 3L9 18l-4 1Z"/>', trash: '<path d="M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7"/>', copy: '<rect x="8.500" y="8.500" width="11" height="11" rx="2.500"/><path d="M15.500 8.500V6A1.500 1.500 0 0 0 14 4.500H6A1.500 1.500 0 0 0 4.500 6v8A1.500 1.500 0 0 0 6 15.500h2.500"/>',
  redo: '<path d="M19 12a7 7 0 1 1-2.200-5.100"/><path d="M19.500 4v4.500H15"/>', mic: '<rect x="9" y="3.500" width="6" height="11" rx="3"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/>', stop: '<rect x="6.500" y="6.500" width="11" height="11" rx="2.500" fill="currentColor"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="m5 17 4.500-4.500 3 3L16 12l4 4"/><circle cx="9" cy="9.300" r="1.200" fill="currentColor"/>', camera: '<path d="M4 9a2 2 0 0 1 2-2h2l1.500-2h5L16 7h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9Z"/><circle cx="12" cy="13" r="3.300"/>', file: '<path d="M7 3.500h6.500L18.500 8.500v12h-13v-15a2 2 0 0 1 1.500-2Z"/><path d="M13.500 3.500v5h5"/>',
  key: '<circle cx="8" cy="15.500" r="4"/><path d="m11 12.500 8.500-8.500M16 7.500l3 3"/>', card: '<rect x="3.500" y="6" width="17" height="12.500" rx="3"/><path d="M3.500 10.500h17"/>', house: '<path d="m4 11.500 8-7 8 7V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-7.500Z"/>', server: '<rect x="4" y="4.500" width="16" height="6.500" rx="2"/><rect x="4" y="13" width="16" height="6.500" rx="2"/><path d="M7.500 7.800h.01M7.500 16.300h.01"/>',
  bell: '<path d="M6 16.500c1.200-1.300 1.500-3 1.500-6a4.500 4.500 0 0 1 9 0c0 3 .3 4.700 1.500 6H6ZM10 19.500h4"/>', belloff: '<path d="M6 16.500c1.200-1.300 1.500-3 1.500-6a4.500 4.500 0 0 1 9 0c0 3 .3 4.700 1.500 6H6ZM10 19.500h4M4 4l16 16"/>', moon: '<path d="M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10Z"/>', eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Z"/><circle cx="12" cy="12" r="2.800"/>', eyeoff: '<path d="M9.500 6A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-2.700 3.500M6 7.500A17 17 0 0 0 2.500 12S6 18.500 12 18.500c1.500 0 2.800-.4 4-1M4 4l16 16"/>',
  star: '<path d="m12 4 2.500 5.200 5.700.8-4.100 4 1 5.600L12 17l-5.100 2.600 1-5.600-4.100-4 5.700-.8L12 4Z"/>', starf: '<path d="m12 4 2.500 5.200 5.700.8-4.100 4 1 5.600L12 17l-5.100 2.600 1-5.600-4.100-4 5.700-.8L12 4Z" fill="currentColor"/>', folder: '<path d="M3.500 7.500a2 2 0 0 1 2-2h4l2 2.500h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9.500Z"/>', pin: '<path d="M9 4h6l-.8 6 3.300 3.500h-11L9.800 10 9 4ZM12 13.500V20"/>',
  box: '<rect x="3.500" y="5" width="17" height="4.500" rx="1.500"/><path d="M5 9.500V18a1.500 1.500 0 0 0 1.500 1.500h11A1.500 1.500 0 0 0 19 18V9.500M10 13h4"/>', branch: '<circle cx="7" cy="5.500" r="2"/><circle cx="7" cy="18.500" r="2"/><circle cx="17" cy="8.500" r="2"/><path d="M7 7.500v9M17 10.500c0 3.500-4.500 3-8.500 5.500"/>', warn: '<path d="M12 4.500 21 19.500H3L12 4.500ZM12 10.500v4M12 17h.01"/>', info: '<circle cx="12" cy="12" r="8.500"/><path d="M12 11v5M12 8h.01"/>',
  term: '<path d="m5 7 5 5-5 5M12.500 17.500H19"/>', globe: '<circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17-5-5-5-12 0-17Z"/>', screen: '<rect x="3.500" y="4.500" width="17" height="12" rx="2.500"/><path d="M9 20h6"/>', keys: '<rect x="3" y="6.500" width="18" height="11" rx="2.500"/><path d="M7 10.500h.01M10.500 10.500h.01M14 10.500h.01M17 10.500h.01M8.500 14h7"/>', full: '<path d="M4.500 9V4.500H9M15 4.500h4.500V9M19.500 15v4.500H15M9 19.500H4.500V15"/>',
  users: '<circle cx="9" cy="9" r="3.500"/><path d="M3 19c.5-3.300 2.800-5 6-5s5.500 1.700 6 5M15.500 5.800a3.500 3.500 0 0 1 0 6.400M17.500 14.500c2 .7 3.200 2.200 3.500 4.500"/>', at: '<circle cx="12" cy="12" r="3.500"/><path d="M15.500 8.500v5a2.500 2.500 0 0 0 5 0V12a8.500 8.500 0 1 0-3.500 6.900"/>', reply: '<path d="M6 5v6a3 3 0 0 0 3 3h10M15 9.500l4.500 4.500-4.500 4.500"/>', link: '<path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700l-1.500 1.500M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700l1.500-1.500"/>',
  sliders: '<path d="M4 7.500h9M17.500 7.500H20M4 16.500h2.500M11 16.500h9"/><circle cx="15.200" cy="7.500" r="2.200"/><circle cx="8.700" cy="16.500" r="2.200"/>', chart: '<path d="M5 19.500v-7M12 19.500v-14M19 19.500v-10" stroke-width="3"/>', grip: '<path d="M5 9.500h14M5 14.500h14"/>', ext: '<path d="M13.500 5H19v5.500M19 5l-8 8M10 5.500H6.500A1.500 1.500 0 0 0 5 7v10.500A1.500 1.500 0 0 0 6.500 19H17a1.500 1.500 0 0 0 1.500-1.500V14"/>', down: '<path d="M12 4.500v10.500M7 10.500l5 5 5-5M5 19.500h14"/>',
  bolt: '<path d="M13 3.500 5.500 13.500h5.500L10.500 20.500 18.500 10H13V3.500Z"/>', shield: '<path d="M12 3.500 19 6v5.500c0 4.300-2.700 7.300-7 9-4.300-1.700-7-4.700-7-9V6l7-2.500Z"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.500v2.700M12 17.800v2.700M3.500 12h2.700M17.800 12h2.700M6 6l1.900 1.900M16.100 16.100 18 18M18 6l-1.900 1.900M7.900 16.100 6 18"/>', gauge: '<path d="M4.500 17a8.500 8.500 0 1 1 15 0"/><path d="m12 13.500 3.500-4.500"/>', brain: '<path d="M8 19v-2.500C5.500 15.500 4 13.300 4 10.700A6.700 6.700 0 0 1 11 4c4.200 0 7 2.800 7 6.300l2 3.200-2 .8V17h-4v2.500"/>', doc: '<path d="M6 4h12v16H6zM9 8.500h6M9 12h6M9 15.500h3.500"/>',
  sum: '<path d="M5 5.500h14M8 12h8M10.500 18.500h3"/>', swap: '<path d="M4.500 8.500h14M15 5l3.500 3.500L15 12M19.500 15.500h-14M9 12l-3.500 3.500L9 19"/>', flag: '<path d="M6 20.500V4.500h11l-2.500 4 2.500 4H6"/>', heart: '<path d="M4 12h3.500l2-5 4 10 2-5H20"/>', dup: '<rect x="4.500" y="4.500" width="11" height="11" rx="2.500"/><path d="M19.500 9v8a2.500 2.500 0 0 1-2.500 2.500H9"/>', map: '<path d="M4 6.500 9.500 4l5 2.500L20 4v13.500L14.500 20l-5-2.500L4 20V6.500ZM9.500 4v13.500M14.500 6.500V20"/>',
};
const brand = (k, s = 24) => { const b = BRANDS[k]; return b ? `<svg width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true" ${b.line ? 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"' : 'fill="currentColor"'}>${b.d.map((d) => `<path d="${d}"/>`).join('')}</svg>` : `<span class="mono" style="font-size:${s * .75}px">${esc(k[0].toUpperCase())}</span>`; };

/* ---------- 状態 ---------- */
const mates = MATES.filter((d) => !d.extra).map((d) => new Mate({ ...d, th: 0 })); world.mates = mates;
const by = (id) => mates.find((m) => m.id === id);
const bots = () => mates.filter((m) => !m.members);
const nameOf = (id) => by(id)?.name || MATES.find((m) => m.id === id)?.name || id || '未割当';
const S = { scr: 'home', root: 'home', m: null, dark: false, pick: null, pickedByHand: false, chips: [], view: 'ok', test: false, demo: false };
// 設定など、画面をまたいで残る値
const V = { theme: 'auto', bio: true, applock: true, lockAfter: '1分', 'n.reply': true, 'n.ask': true, 'n.routine': true, 'n.body': false, autoLive: true, home: 'body', team: 'body', folder: 'all', push: 'on' };
const thread = (m) => m.threads[m.th];
const NAMELESS = '新しいサイドチャット';
const titleOf = (m, i = m.th) => i === 0 ? (m.members ? 'グループチャット' : 'メインチャット') : m.threads[i].title || NAMELESS;

/* ---------- 部品（HTMLの文字列を返す） ---------- */
let VS = {}; // 今描いている画面が持つ値
const bind = (o) => (o.go ? ` data-go="${o.go}"${o.arg !== undefined ? ` data-arg="${esc(o.arg)}"` : ''}` : '') + (o.do ? ` data-do="${o.do}"` : '') + (o.x !== undefined ? ` data-x="${esc(o.x)}"` : '') + (o.set ? ` data-set="${esc(o.set)}"` : '') + (o.copy ? ` data-copy="${esc(o.copy)}"` : '');
const row = (t, o = {}) => { const tap = o.go || o.do || o.set || o.copy, tag = tap ? 'button' : 'div'; return `<${tag} class="r ${o.c || ''}${o.danger ? ' danger' : ''}"${bind(o)}${o.off ? ' disabled' : ''}${o.on !== undefined ? ` aria-pressed="${!!o.on}"` : ''}${o.aria ? ` aria-label="${esc(o.aria)}"` : ''}>${o.lead ? `<span class="rl0">${o.lead}</span>` : o.i ? `<span class="rl0">${ico(I[o.i], 23)}</span>` : ''}<span class="rt"><span>${o.th || esc(t)}</span>${o.s || o.sh ? `<small>${o.sh || esc(o.s)}</small>` : ''}</span>${o.r !== undefined || o.rh ? `<span class="rr">${o.rh || esc(o.r)}</span>` : ''}${o.on ? ico(I.ok, 20, 2.8) : tap && o.chev !== false && o.on === undefined ? ico(I.go, 18) : ''}</${tag}>`; };
const rows = (...r) => `<div class="rows">${r.flat(3).filter(Boolean).join('')}</div>`;
const sect = (t, right = '') => `<h3 class="sh"><span>${t}</span>${right}</h3>`;
const mini = (t, o) => `<button class="mini"${bind(o)}${o.off ? ' disabled' : ''}${o.aria ? ` aria-label="${esc(o.aria)}"` : ''}>${o.i ? ico(I[o.i], 18, 2.5) : ''}${esc(t)}</button>`;
const tog = (k, t, o = {}) => `<label class="r sw${o.off ? ' off' : ''}">${o.lead ? `<span class="rl0">${o.lead}</span>` : o.i ? `<span class="rl0">${ico(I[o.i], 23)}</span>` : ''}<span class="rt"><span>${esc(t)}</span>${o.s ? `<small>${esc(o.s)}</small>` : ''}</span><span class="swb"><input type="checkbox" data-tog="${esc(k)}" ${(o.on ?? V[k] ?? VS[k]) ? 'checked' : ''} ${o.off ? 'disabled' : ''}><i></i></span></label>`;
const seg = (k, opts, cur, label = '') => `<div class="seg" role="radiogroup" aria-label="${label}">${opts.map(([v, t]) => `<button type="button" role="radio" aria-checked="${v === cur}" data-set="${k}:${esc(v)}">${t}</button>`).join('')}</div>`;
const pills = (k, opts, cur, label = '') => `<div class="pills hs" role="radiogroup" aria-label="${label}">${opts.map(([v, t, n]) => `<button type="button" role="radio" aria-checked="${v === cur}" data-set="${k}:${esc(v)}">${esc(t)}${n !== undefined ? `<sup>${n}</sup>` : ''}</button>`).join('')}</div>`;
const radio = (k, opts, cur, label = '') => `<div class="rows rad" role="radiogroup" aria-label="${label}">${opts.map(([v, t, s, o = {}]) => `<button type="button" class="r" role="radio" aria-checked="${v === cur}" data-set="${k}:${esc(v)}"${o.off ? ' disabled' : ''}>${o.lead ? `<span class="rl0">${o.lead}</span>` : ''}<span class="rt"><span>${esc(t)}</span>${s ? `<small>${esc(s)}</small>` : ''}</span><i class="dotr"></i></button>`).join('')}</div>`;
const field = (n, label, o = {}) => { const v = VS[n] ?? o.v ?? ''; const a = `data-f="${n}" id="f-${n}" placeholder="${esc(o.ph || '')}" autocomplete="off"${o.mono ? ' class="code"' : ''}${o.aria ? ` aria-label="${esc(o.aria)}"` : ''}`; return `<div class="fld1">${label ? `<label for="f-${n}">${esc(label)}</label>` : ''}<div class="fi">${o.area ? `<textarea rows="${o.area}" ${a}>${esc(v)}</textarea>` : `<input ${a} type="${o.type || 'text'}" value="${esc(v)}"${o.mode ? ` inputmode="${o.mode}"` : ''}>`}${o.end || ''}</div>${o.hint ? `<p class="hint">${o.hint}</p>` : ''}</div>`; };
const seek = (n, ph) => `<label class="seek">${ico(I.seek, 21)}<input type="search" data-f="${n}" id="f-${n}" placeholder="${esc(ph)}" aria-label="${esc(ph)}" value="${esc(VS[n] ?? '')}" autocomplete="off"></label>`;
const note = (t) => `<p class="note1">${t}</p>`;
const notice = (t, o = {}) => `<div class="notice ${o.c || ''}" role="status">${ico(I[o.i || 'info'], 20)}<span>${t}</span>${o.t ? `<button${bind(o)}>${o.t}</button>` : ''}</div>`;
const btn = (t, o = {}) => `<button type="${o.type || 'button'}" class="${o.ink ? 'ibtn' : 'obtn'}${o.danger ? ' danger' : ''} ${o.c || ''}"${bind(o)}${o.off ? ' disabled' : ''}>${o.i ? ico(I[o.i], 20) : ''}${esc(t)}</button>`;
const acts = (...b) => `<div class="acts">${b.join('')}</div>`;
const tile = (html) => `<span class="tile">${html}</span>`;
const code = (t, o = {}) => `<figure class="codeb"><figcaption><span>${esc(o.lang || 'コード')}</span><button data-copy="${esc(t)}" aria-label="${esc(o.lang || 'コード')}をコピー">${ico(I.copy, 18)}コピー</button></figcaption><pre>${esc(t)}</pre></figure>`;
const kv = (list) => `<dl class="kv">${list.filter(Boolean).map(([a, b, hot]) => `<dt>${esc(a)}</dt><dd class="${hot ? 'hot' : ''}">${/^<\w/.test(String(b)) ? b : esc(b)}</dd>`).join('')}</dl>`;
const faceOf = (id, s = 40, mood) => { const m = typeof id === 'string' ? by(id) || extraFace(id) : id; return m ? faceSVG(m, s, mood) : `<span class="noface" style="width:${s}px;height:${s}px">${ico(I.plus, s * .4)}</span>`; };
const extraMemo = {}; const extraFace = (id) => { const d = MATES.find((m) => m.id === id); return d ? (extraMemo[id] ||= { ...d, goal: shapeOf(SHAPES[d.face]) }) : null; };
const crew = (k, cur, o = {}) => `<div class="crew hs" role="radiogroup" aria-label="${o.label || '担当'}">${o.none ? `<button type="button" role="radio" aria-checked="${!cur}" data-set="${k}:">${faceOf('', 44)}<span>未割当</span></button>` : ''}${bots().slice(0, 12).map((m) => `<button type="button" role="radio" aria-checked="${m.id === cur}" data-set="${k}:${m.id}">${faceSVG(m, 44, m.id === cur ? 'idle' : m.state)}<span>${esc(m.name)}</span></button>`).join('')}</div>`;
/** たためる段落。開いているかどうかは、画面の値 k が持つ。 */
const fold = (k, t, r, body) => `<button class="fold big" data-do="fold" data-x="${k}" aria-expanded="${!!VS[k]}"><span>${t}</span><small>${r ?? ''}</small>${ico(VS[k] ? I.dn : I.go, 18, 2.6)}</button>${VS[k] ? `<div class="foldb">${body()}</div>` : ''}`;
/** 目盛りの文字。塗りの内と外で色を変えるために二枚重ねる。 */
const twice = (h) => `<div class="out">${h}</div><div class="out in" aria-hidden="true">${h}</div>`;
const blank = (t, d, b = '') => `<div class="blank"><h4>${phrase(t)}</h4><p>${d}</p>${b}</div>`;

async function copyText(b, t) {
  try { await navigator.clipboard.writeText(t); say('コピーしました'); } catch { say('この表示ではコピーできません'); }
  buzz(8); b?.classList.add('hit'); setTimeout(() => b?.classList.remove('hit'), 900);
}
/** data-go / data-do / data-set / data-tog / data-f を、まとめて受けとる。 */
function wire(box, get) {
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go],[data-do],[data-set],[data-copy]'); if (!b || b.disabled || !box.contains(b)) return; const c = get(), d = b.dataset;
    if (d.copy !== undefined) { copyText(b, d.copy); return; }
    if (d.set) { const i = d.set.indexOf(':'), k = d.set.slice(0, i), v = d.set.slice(i + 1); buzz(5); if (k in V) V[k] = v; else c.v[k] = v; const r = c.on?.[k]?.(v, c, b); if (r !== false) c.redraw?.(); return; }
    if (d.go) { if (box === sh) closeSheet(); goTo(d.go, d.arg); return; }
    c.on?.[d.do]?.(d.x, c, b);
  });
  box.addEventListener('input', (e) => { const f = e.target.dataset.f; if (!f) return; const c = get(); c.v[f] = e.target.value; c.on?.['~' + f]?.(e.target.value, c, e.target); });
  box.addEventListener('change', (e) => { const k = e.target.dataset.tog; if (!k) return; const c = get(), v = e.target.checked; buzz(6); if (c.on?.[k]) { if (c.on[k](v, c, e.target) === false) { e.target.checked = !v; return; } } else if (k in V) V[k] = v; else c.v[k] = v; });
}

/* ---------- 色 ---------- */
const STONE = [235, 235, 236], STONEN = [33, 37, 43];
const TONE = () => S.dark ? { home: NIGHT, board: STONEN, tools: STONEN, page: STONEN } : { home: WHITE, board: STONE, tools: STONE, page: STONE };
let fieldKey = '';
function setField(c) {
  const k = css(c); if (k === fieldKey) return; fieldKey = k; const st = document.documentElement.style;
  st.setProperty('--field', k); st.setProperty('--field-ink', lum(c) > .5 ? '#383a42' : '#dcdfe4');
}
const tinted = (m, k = .7) => S.dark ? mix(m.rgb, NIGHT, .84) : mix(m.rgb, WHITE, k);
/** 端末のまわりの色（幅の広い画面）。会話の背景より一段だけ濃くする。 */
const around = (m) => S.dark ? mix(m.rgb, NIGHT, .82) : mix(m.rgb, WHITE, .5);
function paint() {
  const T = TONE(), s = S.scr, m = S.m; let g = T[s] || world.groundTo, f = null, bar = '';
  const lead = [...mates].filter((q) => !q.members && !q.away).sort((a, b) => rank(b) - rank(a))[0];
  if (s === 'home') f = lead ? around(lead) : g;
  if (s === 'today') { g = sky(td.h); f = g; bar = lum(g) > .5 ? '#383a42' : '#dcdfe4'; }
  if (s === 'self' || s === 'new') g = s === 'new' && !born ? T.home : tinted(m);
  if (s === 'page' && m) g = tinted(m);
  if (s === 'gate') { g = gate.ground(); f = g; bar = lum(g) > .5 ? '#383a42' : '#dcdfe4'; }
  if (s === 'intro') { g = T.home; f = around(intro.face()); }
  if (s === 'mem') { f = [27, 30, 36]; bar = '#dcdfe4'; }
  if (!f && m && s !== 'board' && s !== 'tools') f = around(m);
  world.groundTo = g; app.style.setProperty('--ground', css(g)); setField(f || (S.dark ? mix(g, NIGHT, .4) : g)); app.style.setProperty('--bar', bar || 'var(--fg)');
}
function setMe(m) { app.style.setProperty('--me', skin(m ? m.color : PALETTE[0])); }

/* ---------- 画面の行き来 ---------- */
// 下の帯の4つ。並びは変えられない。いつも同じ場所にあるほうが、見ずに押せる
const ROOTS = { home: { n: 'チーム', i: 'mates' }, today: { n: '今日', i: 'today' }, board: { n: 'タスク', i: 'board' }, tools: { n: '管理', i: 'tools' } };
const hist = [];
const DOCKS = { home: 'tabs', today: 'tabs', board: 'tabs', tools: 'tabs', chat: 'chat' };
function show(name) {
  const prev = S.scr; if (prev === 'home' && name !== 'home' && listing()) home.wake(); S.scr = name; app.dataset.scr = name; $$('.scr').forEach((s) => s.classList.toggle('on', s.id === `s-${name}`));
  world.scene = SC[name]; world.mates = name === 'intro' ? intro.L : mates; tipOff(); world.press.t = name === 'home' && V.home === 'body' || name === 'gate' && gate.heap ? 1 : 0; closeSide(true); closeTray(true);
  for (const m of mates) { m.look = null; m.awake = false; m.wide.t = 0; if (name !== 'today') m.rot.t = 0; m.eyeUp.t = 1; m.eyeK.t = 1; m.stuck = false; }
  setDock(DOCKS[name] || 'none'); markTabs(); if (SC[name].enter) SC[name].enter(prev); paint(); mapMark(); refresh();
}
function toRoot(name, keep) {
  for (const m of mates) { m.e.t = 0; m.z = 0; } S.m = null; setMe(null); hist.length = 0; S.root = ROOTS[name] ? name : 'home'; show(S.root);
  if (!keep) try { history.replaceState(null, '', '#' + name); } catch {}
}
/** タブの中で見ていた位置。戻ったときに、同じところから続けられるようにする。 */
const SPOTS = {
  home: () => { const n = $('#homeList'), y = n.scrollTop; return () => { n.scrollTop = y; }; }, tools: () => { const n = $('#toolScroll'), y = n.scrollTop; return () => { n.scrollTop = y; }; },
  today: () => { const { rot, goal } = td, n = $('#tdList'), y = n.scrollTop; return () => { td.v = 0; td.rot = rot; td.h = hourAt(rot); td.goal = goal ?? EVENTS[nearest(rot)].p; n.scrollTop = y; }; }, board: () => () => {},
};
/** 今の場所へ戻る方法をしまっておく。受信トレイを開いていたら、それも元の位置で開き直す。 */
function here() { const back = spot(), t = trayOn() ? { ...TR.v, y: $('#trayB').scrollTop } : null; return () => { back(); if (t) openTray(t); }; }
function spot() {
  const s = S.scr, m = S.m; if (s === 'page') { const c = pg.cur; c.y = $('#pageScroll').scrollTop; return () => { pg.cur = c; showPage(-1); }; }
  if (s === 'chat') { const th = m.th; return () => { m.th = th; openChat(m, true); }; } if (s === 'self') return () => openSelf(m, true); if (s === 'live') return () => openLive(m, true); if (s === 'web') return () => openWeb(m, true); if (s === 'mem') return () => openMem(m, true); if (s === 'gate') { const k = gate.k; return () => openGate(k); }
  const r = S.root, y = SPOTS[r](); return () => { toRoot(r); y(); };
}
const goBack = () => { closeSheet(); (hist.pop() || (() => toRoot(S.root)))(); };
const JUMP = {}; // ページ以外の行き先
function goTo(id, arg) { if (PAGES[id]) openPage(id, arg); else if (JUMP[id]) JUMP[id](arg); else say('この行き先はまだありません'); }

/* ---------- 重ねる紙（ページ） ---------- */
const PAGES = {}, pg = { cur: null }, pageS = $('#pageScroll');
const val = (f, c) => typeof f === 'function' ? f(c) : f;
function openPage(id, arg) {
  hist.push(here()); const p = PAGES[id]; pg.cur = { id, p, arg, y: 0, v: {}, on: p.on || {}, redraw: () => drawPage() }; p.init?.(pg.cur); showPage(1);
  if (id) try { history.replaceState(null, '', '#' + id); } catch {}
}
function showPage(dir) {
  const c = pg.cur; c.who = [val(c.p.who, c) ?? []].flat().map((w) => typeof w === 'string' ? w === 'all' ? null : by(w) : w).filter(Boolean);
  for (const q of mates) { q.e.t = 0; q.z = 0; } S.m = c.who.length === 1 ? c.who[0] : null; setMe(S.m || c.who[0]); if (S.m) S.m.z = 9;
  show('page'); drawPage(); pageS.scrollTop = c.y; pageBar();
  const s = $('#pageSlab'); if (!calm.matches) s.animate(dir < 0 ? [{ transform: 'translateY(-14px)', opacity: .4 }, { transform: 'none', opacity: 1 }] : [{ transform: 'translateY(90px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: dir < 0 ? 260 : 420, easing: 'cubic-bezier(.2,.9,.25,1)' });
}
function drawPage() {
  if (!pg.cur || S.scr !== 'page') return; const c = pg.cur, p = c.p, s = $('#pageSlab'); VS = c.v;
  const f = document.activeElement, fid = s.contains(f) ? f.id : null, sel = fid ? f.selectionStart : 0, hs = $$('.hs', s).map((n) => n.scrollLeft);
  $('#pageBar').innerHTML = `<button class="round" data-do="back" aria-label="${esc(val(p.backLabel, c) || '戻る')}">${ico(I[p.close ? 'x' : 'back'], 26)}</button><b>${esc(val(p.t, c))}</b><span class="pr">${val(p.right, c) || ''}</span>`;
  const n = c.who.length; $('#pageHead').innerHTML = `<h2>${phrase(val(p.t, c))}</h2>${p.s ? `<p>${phrase(val(p.s, c) || '')}</p>` : ''}`; $('#pageHead').classList.toggle('calm', !n); $('#pageHead').style.paddingRight = `${n ? 30 + n * 58 : 22}px`;
  let b = ''; if (S.test && p.write !== false) b += notice('テストモードです。表示だけで、書き込みは止めています。', { i: 'lock' });
  if (p.data !== false && S.view === 'off') b += notice('サーバーに接続していません。前回の内容を表示しています。', { i: 'warn', t: '再接続', do: 'reconnect' });
  if (p.data !== false && S.view === 'load') b += '<div class="loading" role="status"><i><u></u></i><span>読み込んでいます</span></div>' + '<div class="ghosts"><i></i><i></i><i></i><i></i></div>';
  else if (p.data !== false && S.view === 'err') b += blank('読み込めませんでした', '接続を確認して、もう一度お試しください。', btn('再試行', { do: 'reconnect', i: 'redo' }));
  else if (p.empty && S.view === 'empty') { const e = val(p.empty, c); b += blank(e[0], e[1], e[2] || ''); } else b += p.body(c);
  s.innerHTML = b; $$('.hs', s).forEach((n, i) => { n.scrollLeft = hs[i] || 0; });
  const a = S.view === 'load' || S.view === 'err' ? null : val(p.act, c), D = $('.actb'); if (a) { D.innerHTML = `${a.alt ? `<button class="alt"${bind(a.alt)}>${esc(a.alt.t)}</button>` : ''}<button class="main"${bind(a)}${a.off ? ' disabled' : ''}>${a.i ? ico(I[a.i], 22, 2.5) : ''}${esc(a.t)}</button>`; setDock('act'); } else setDock('none');
  if (fid) { const g = $('#' + CSS.escape(fid), s); if (g) { g.focus({ preventScroll: true }); try { g.setSelectionRange(sel, sel); } catch {} } }
  p.after?.(c, s);
}
const baseOn = { back: () => goBack(), reconnect: () => reconnect(), fold: (k, c) => { c.v[k] = !c.v[k]; drawPage(); } };
wire($('#s-page'), () => ({ ...pg.cur, on: { ...baseOn, ...pg.cur.on }, redraw: drawPage })); wire($('.actb'), () => S.scr === 'page' ? { ...pg.cur, on: { ...baseOn, ...pg.cur.on }, redraw: drawPage } : barCtx);
const pageBar = () => $('#pageBar').classList.toggle('stuck', pageS.scrollTop > 34); pageS.addEventListener('scroll', pageBar, { passive: true });
async function reconnect() { setView('load'); await wait(1100); setView('ok'); say('接続が戻りました'); mates.forEach((m) => m.smile(1.4)); }
/** 読み込み中・空・エラー・オフラインを、どの画面でも見られるようにする。 */
function setView(v) { S.view = v; app.dataset.view = v; for (const m of mates) if (!m.members) { m.dozing = v === 'off'; } LV.link = v === 'off' || v === 'err' ? 'lost' : v === 'load' ? 'busy' : 'ok'; if (S.scr === 'page') drawPage(); else { SC[S.scr].enter?.(S.scr); refresh(); } if (S.scr === 'chat') livePill(); if (trayOn()) drawTray(); stateMark(); }
const lineUp = (y, dt, list = mates.filter((m) => !m.away)) => { const n = list.length; list.forEach((m, i) => { const R = n > 9 ? 26 : 34 + (i % 3) * 5; toward(m, 38 + (world.W - 76) * (n > 1 ? i / (n - 1) : .5), y - R * .2 + (i % 2) * 7, R, dt, 130, 17); m.eyeUp.t = .95; m.eyeK.t = 1; }); };
const page = {
  tick(dt) {
    const c = pg.cur, a = app.getBoundingClientRect(), y = $('#pageSlab').getBoundingClientRect().top - a.top; if (!c) return;
    const f = document.activeElement, r = f && $('#pageSlab').contains(f) && f.matches('input,textarea') ? f.getBoundingClientRect() : null;
    for (const m of mates) {
      const i = c.who.indexOf(m); if (i < 0) { toward(m, m.x < world.W / 2 ? -110 : world.W + 110, clamp(m.y, 120, world.H - 60), 36, dt, 60, 14); continue; }
      toward(m, world.W - 52 - i * 58, y - 13 + (i % 2) * 6, c.who.length > 1 ? 34 : 42, dt, 170, 19); m.eyeUp.t = 1; m.eyeK.t = 1; m.awake = m.state !== 'sleep' || c.who.length === 1;
      m.look = r ? { x: r.left - a.left + 20 + Math.min(200, (f.value || '').length * 9), y: r.top - a.top + 24 } : S.view === 'load' ? { x: world.W / 2 + Math.sin(world.t * 2.4) * 160, y: y + 60 } : null; m.stuck = S.view === 'err' || !!c.p.worry && !!val(c.p.worry, c);
    }
  },
};

/* ---------- 下の帯 ---------- */
/** 裏で進んでいた作業の知らせ。サインインするまでは出さない。 */
const notify = (t) => { if (S.scr !== 'intro' && S.scr !== 'gate' && !(S.scr === 'page' && pg.cur.id === 'guide')) say(t); };
let sayT; function say(t) { const b = $('#say'); b.textContent = t; b.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => b.classList.remove('on'), 2600); }
function drawTabs() {
  $('.tabs').innerHTML = Object.keys(ROOTS).map((t) => `<button data-t="${t}">${ico(I[ROOTS[t].i], 24, 2.2)}<span>${ROOTS[t].n}</span></button>`).join('') + '<button class="askb" id="askb">依頼</button>';
  $$('.tabs button[data-t]').forEach((b) => { b.onclick = () => { buzz(5); if (S.root !== b.dataset.t || S.scr !== b.dataset.t || hist.length) toRoot(b.dataset.t); else if (b.dataset.t === 'home') SC.home.top?.(); }; }); $('#askb').onclick = () => startAsk(); markTabs();
}
function markTabs() { $$('.tabs button[data-t]').forEach((b) => b.dataset.t === S.root ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')); drawSlip(); }
function setDock(mode) {
  if (mode !== 'tabs') tipOff();
  if (dock.dataset.mode === mode && mode !== 'chat') return; dock.dataset.mode = mode; if (mode !== 'ask') $('#hits').hidden = true;
  $('#askL').innerHTML = ico(mode === 'ask' ? I.x : I.plus); $('#askL').setAttribute('aria-label', mode === 'ask' ? 'キャンセル' : '添付する');
  if (mode === 'chat' && S.m) dockChat(); if (mode === 'ask') { askT.placeholder = '依頼や検索したいことを入力'; }
  drawSlip();
}

/* ---------- 重なる紙（シート） ---------- */
const sh = $('#sheet'), shade = $('#shade'); let shBack = null, SX = { v: {}, on: {}, redraw() {} }, shTimer = 0;
function sheet(html, on = {}, v = {}) {
  clearTimeout(shTimer); if (sh.hidden) { shBack = document.activeElement; sh.hidden = false; } const fn = typeof html === 'function' ? html : () => html;
  const draw = () => { const y = sh.scrollTop, a = document.activeElement, id = sh.contains(a) ? a.id : null, hs = $$('.hs', sh).map((n) => n.scrollLeft); VS = v; sh.innerHTML = fn(v); sh.scrollTop = y; $$('.hs', sh).forEach((n, i) => { n.scrollLeft = hs[i] || 0; }); if (id) $('#' + CSS.escape(id), sh)?.focus({ preventScroll: true }); };
  SX = { v, on: { close: () => closeSheet(), ...on }, redraw: draw }; draw(); sh.scrollTop = 0; void sh.offsetWidth; sh.classList.add('on'); shade.classList.add('on'); sh.tabIndex = -1; if (!sh.contains(document.activeElement)) sh.focus({ preventScroll: true });
}
function closeSheet() { if (!sh.classList.contains('on')) return; sh.classList.remove('on'); if (!sd.classList.contains('on') && !trayOn()) shade.classList.remove('on'); shTimer = setTimeout(() => { if (!sh.classList.contains('on')) sh.hidden = true; }, calm.matches ? 10 : 380); shBack?.focus?.({ preventScroll: true }); }
wire(sh, () => SX);
// 重なっているときは、上の1枚だけを閉じる
shade.onclick = () => { if (sh.classList.contains('on')) closeSheet(); else { closeSide(); closeTray(); } };
/** 上のふちをつまんで下ろすと閉じる。 */
function pullDown(n, grab, close) {
  let y0 = null; n.addEventListener('pointerdown', (e) => { y0 = grab(e) ? e.clientY : null; }); n.addEventListener('pointermove', (e) => { if (y0 !== null) { n.style.transition = 'none'; n.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; } });
  const up = (e) => { if (y0 === null) return; const d = e.clientY - y0; y0 = null; n.style.transition = n.style.transform = ''; if (d > 80) close(); }; n.addEventListener('pointerup', up); n.addEventListener('pointercancel', up);
}
pullDown(sh, (e) => sh.scrollTop < 1 && e.clientY - sh.getBoundingClientRect().top < 40, closeSheet);
/** 取り消しにくい操作の確認。 */
const sure = (t, d, yes, go, o = {}) => sheet(`${o.face ? `<div class="shface">${o.face}</div>` : ''}<h2>${phrase(t)}</h2><p class="d">${d}</p>${o.more || ''}<div class="acts"><button class="obtn" data-do="close">${o.no || 'キャンセル'}</button><button class="ibtn ${o.danger === false ? '' : 'danger'}" style="flex:1" data-do="yes">${esc(yes)}</button></div>`, { yes: (x, c) => { closeSheet(); go(c); }, ...o.on }, o.v);
/** 項目を並べたメニュー。 items: [文字, アイコン, 動き, {danger, s, off, on}] */
const menu = (t, items, o = {}) => sheet(`<div class="shhead">${o.face || ''}<div><h2>${esc(t)}</h2>${o.s ? `<p class="sub">${esc(o.s)}</p>` : ''}</div></div>${rows(items.filter(Boolean).map((q, i) => row(q[0], { i: q[1], do: 'pick', x: i, chev: false, ...q[3], ...(q[3]?.on === false ? { on: undefined } : {}) })))}`, { pick: (i, c, b) => { const q = items.filter(Boolean)[i]; if (q[3]?.keep) { q[2](); return; } closeSheet(); q[2](); } });
/** 大事な操作の前の本人確認。 */
const verify = (what, go) => { if (!V.bio) { go(); return; } sheet(`<div class="bio"><button class="finger" data-do="ok" aria-label="指紋で確認する"><svg viewBox="0 0 64 64" width="76" height="76" fill="none" stroke="currentColor" stroke-width="3.400" stroke-linecap="round" aria-hidden="true"><path d="M14 27c2-11 10-17 18-17s16 6 18 17M12 40c2-4 3-7 3-11a17 17 0 0 1 34 0c0 6 0 10-1 15M20 48c3-6 4-12 4-19a8 8 0 0 1 16 0c0 10-1 17-3 24M28 54c3-7 4-15 4-25"/></svg></button><h2>本人確認</h2><p class="d">${esc(what)}</p></div><div class="acts"><button class="obtn" data-do="close" style="flex:1">キャンセル</button><button class="obtn" data-do="ok" style="flex:1">PINを使う</button></div>`, { ok: async () => { $('.finger', sh)?.classList.add('ok'); buzz(18); await wait(calm.matches ? 10 : 420); closeSheet(); go(); } }); };
