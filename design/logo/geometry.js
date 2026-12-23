// Hermate のロゴの形。記号・アイコン・ワードマークはすべてここから作る。
// 決まりはひとつ：丸い塊に、7°傾いたくぼみと目を入れる。
const TILT = 7, TAN = Math.tan(TILT * Math.PI / 180);
/** 顔は白、目は墨、地は青と珊瑚。Dark は暗い画面で使う組。paper / paperDark はアプリの背景と同じ */
const COLORS = { ink: '#383A42', white: '#FFFFFF', blue: '#7ABADC', coral: '#EFA29B',
  inkDark: '#21252B', whiteDark: '#DCDFE4', blueDark: '#2B4C61', coralDark: '#673F42', paper: '#FAFAFA', paperDark: '#282C34' };
const n = (v) => +v.toFixed(2);

/** 角ごとに半径を持つ多角形を、なめらかな1本のパスにする。pts = [x, y, r][] */
function round(pts, k = .6) {
  return pts.map(([x, y, r], i) => {
    const p = pts[(i + pts.length - 1) % pts.length], q = pts[(i + 1) % pts.length];
    const lp = Math.hypot(p[0] - x, p[1] - y), lq = Math.hypot(q[0] - x, q[1] - y);
    const a = Math.min(r, lp * r / (r + p[2])), b = Math.min(r, lq * r / (r + q[2])); // 隣の角とぶつかるときは半径の比で分け合う
    const s = [x + (p[0] - x) / lp * a, y + (p[1] - y) / lp * a], e = [x + (q[0] - x) / lq * b, y + (q[1] - y) / lq * b];
    const c = (o) => `${n(o[0] + (x - o[0]) * k)} ${n(o[1] + (y - o[1]) * k)}`;
    return `${i ? 'L' : 'M'}${n(s[0])} ${n(s[1])}C${c(s)} ${c(e)} ${n(e[0])} ${n(e[1])}`;
  }).join('') + 'Z';
}
/** 7°傾いたくぼみ。cx=中心（高さ y0 で）, from=口の y, to=底の y, a=幅の半分, fl=口の開き, m/i=口と底の丸み */
function dent(cx, y0, from, to, a, fl, m, i) {
  const X = (dx, y) => cx + dx + (y0 - y) * TAN;
  const v = [[X(-a - fl, from), from, m], [X(-a, to), to, i], [X(a, to), to, i], [X(a + fl, from), from, m]];
  return to > from ? v : v.reverse();
}
/** 傾いた丸い棒（目、文字の穴） */
function pill(cx, cy, w, h, deg = TILT) {
  const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), r = Math.min(w, h) / 2;
  return round([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c, r]), .552);
}
/** H の体。左上が (0,0) */
function body({ w, h, dent: dw, depth, R, m, i, fl }) {
  return round([[0, 0, R], ...dent(w / 2, h / 2, 0, depth, dw / 2, fl, m, i), [w, 0, R], [w, h, R], ...dent(w / 2, h / 2, h, h - depth, dw / 2, fl, m, i), [0, h, R]]);
}
const eyes = ({ w, h, eye }) => pill(w / 2 - eye.gap, h / 2, eye.w, eye.h) + pill(w / 2 + eye.gap, h / 2, eye.w, eye.h);

/** 単独で置くときの形 */
const SYMBOL = { w: 800, h: 744, dent: 150, depth: 224, R: 214, m: 136, i: 74, fl: 6, eye: { gap: 138, w: 86, h: 200 } };
/** アイコン用。横に少し広げ、目を大きくする（1024 の枠に中央で置く）。どこも半径 469 の円＝Android の 66dp に収まる */
const TILE = { w: 830, h: 692, dent: 148, depth: 197, R: 206, m: 138, i: 73, fl: 8, eye: { gap: 148, w: 98, h: 212 } };
/** 24dp で出す通知用。目を太くして潰れないようにする */
const TINY = { ...SYMBOL, dent: 164, i: 81, eye: { gap: 142, w: 112, h: 224 } };

function letters() {
  const B = 744, xh = 540, t = B - xh, mid = t + xh / 2, L = { H: { w: SYMBOL.w, d: body(SYMBOL), eyes: eyes(SYMBOL) } };
  { const w = 540, y = t + xh * .6;
    L.e = { w, d: round([[0, t, 250], [w, t, 250], [w, y - 4, 92], [w * .5, y - 4, 8], [w * .47, y + 12, 26], [w * .47, y + 50, 26], [w * .52, y + 58, 10], [w - 34, y + 48, 92], [w - 40, B, 210], [0, B, 250]], .58), hole: pill(w * .52, t + xh * .335, 150, 66, -4) }; }
  { const w = 420; L.r = { w, d: round([[0, t, 110], [w, t, 170], [w, t + 236, 118], [w * .6, t + 236, 74], [w * .57, B, 118], [0, B, 118]], .58) }; }
  { const w = 830, D = (x) => dent(w * x, mid, B, t + 214, 38, 5, 100, 38);
    L.m = { w, d: round([[0, t, 110], [w, t, 230], [w, B, 118], ...D(.665), ...D(.335), [0, B, 118]], .58) }; }
  { const w = 604, x = w * .66;
    L.a = { w, d: round([[0, t, 250], ...dent(x, mid, t, t + 66, 22, 12, 62, 24), [w, t, 116], [w, B, 116], ...dent(x, mid, B, B - 104, 22, 10, 96, 24), [0, B, 250]], .58), hole: pill(w * .395, mid, 80, 196) }; }
  { const w = 430, y = t + 6;
    L.t = { w, d: round([[92, 60, 104], [312, 60, 104], [312, y, 50], [w, y, 88], [w, y + 188, 88], [312, y + 188, 46], [318, B - 176, 40], [w - 6, B - 176, 84], [w - 6, B, 100], [92, B, 170], [92, y + 188, 46], [0, y + 188, 88], [0, y, 88], [92, y, 50]], .58) }; }
  return L;
}
/** パスを動かす・拡大する（座標はすべて絶対値の x y の組） */
const place = (d, x = 0, y = 0, s = 1) => { let i = 0; return d.replace(/-?\d+(\.\d+)?/g, (v) => n(+v * s + (i++ % 2 ? y : x))); };
/** ワードマーク。字間は 36、詰めたい組だけ個別に引く */
function wordmark(text = 'Hermate') {
  const L = letters(), KERN = { rm: -8, at: -4, te: -18 }; let x = 0; const out = { H: '', eyes: '', rest: '', w: 0, h: 744 };
  [...text].forEach((c, i) => { const g = L[c]; if (i) x += 36 + (KERN[text[i - 1] + c] || 0);
    if (c === 'H') { out.H += place(g.d, x); out.eyes += place(g.eyes, x); } else out.rest += place(g.d + (g.hole || ''), x);
    x += g.w; });
  out.w = n(x); return out;
}
module.exports = { TILT, COLORS, SYMBOL, TILE, TINY, round, dent, pill, body, eyes, letters, place, wordmark };
