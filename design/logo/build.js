// node design/logo/build.js — svg/ と png/ を作り直す。PNG の書き出しには Playwright（Chromium）を使う。
const fs = require('fs'), path = require('path');
const { TILT, COLORS: C, SYMBOL, TILE, TINY, round, body, eyes, place, wordmark } = require('./geometry');
const P = (d, fill, more = '') => `<path fill="${fill}"${more} d="${d}"/>`;
const svg = (w, h, inner, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${title}">${inner}</svg>\n`;
/** 形 o を size の正方形の中央に、倍率 s で置く */
const centre = (o, s, size = 1024) => { const x = (size - o.w * s) / 2, y = (size - o.h * s) / 2; return { body: place(body(o), x, y, s), eyes: place(eyes(o), x, y, s) }; };
const hole = ' fill-rule="evenodd"';
/** 上下2色の地。境目も 7° 傾ける。r は四隅の丸み（アプリアイコンは OS が丸めるので 0）。下の色の縁に上の色がのぞかないよう、重ねるのは境目の 4 だけ */
const ground = (top, bottom, r = 0) => { const d = 512 * Math.tan(TILT * Math.PI / 180), L = 512 + d, R = 512 - d;
  const half = (pts) => r ? round(pts) : 'M' + pts.map(([x, y]) => `${+x.toFixed(2)} ${+y.toFixed(2)}`).join('L') + 'Z';
  return P(half([[0, 0, r], [1024, 0, r], [1024, R + 4, 1], [0, L + 4, 1]]), top) + P(half([[0, L, 1], [1024, R, 1], [1024, 1024, r], [0, 1024, r]]), bottom); };
const icon = (top, bottom, face, eye, r) => svg(1024, 1024, ground(top, bottom, r) + P(tile.body, face) + P(tile.eyes, eye), 'Hermate');

const tile = centre(TILE, 1), layer = centre(TILE, 72 / 108); // Android は 108dp の層のうち中央 72dp だけが見える
const tiny = centre(TINY, 1.17), open = centre(TILE, 1.35), w = wordmark();
const symbol = body(SYMBOL) + eyes(SYMBOL), word = w.H + w.eyes + w.rest;

const art = {
  'symbol': icon(C.blue, C.coral, C.white, C.ink, 250),
  'symbol-ink': svg(800, 744, P(symbol, C.ink, hole), 'Hermate'),
  'symbol-white': svg(800, 744, P(symbol, C.white, hole), 'Hermate'),
  'wordmark-ink': svg(w.w, 744, P(word, C.ink, hole), 'Hermate'),
  'wordmark-white': svg(w.w, 744, P(word, C.white, hole), 'Hermate'),
  'icon': icon(C.blue, C.coral, C.white, C.ink),
  'icon-dark': icon(C.blueDark, C.coralDark, C.whiteDark, C.inkDark),
  'icon-tinted': icon('#343434', '#1C1C1C', '#E6E6E6', '#1C1C1C'),
  'adaptive-icon-background': svg(1024, 1024, ground(C.blue, C.coral), 'Hermate'),
  'adaptive-icon-foreground': svg(1024, 1024, P(layer.body, C.white) + P(layer.eyes, C.ink), 'Hermate'),
  'adaptive-icon-monochrome': svg(1024, 1024, P(layer.body + layer.eyes, C.white, hole), 'Hermate'),
  'notification-icon': svg(1024, 1024, P(tiny.body + tiny.eyes, C.white, hole), 'Hermate'),
  'splash-icon-light': svg(1024, 1024, P(open.eyes, C.ink), 'Hermate'),
  'splash-icon-dark': svg(1024, 1024, P(open.eyes, C.whiteDark), 'Hermate'),
};
// 書き出す大きさ [幅, 高さ]
const WORD = [2400, Math.round(2400 * 744 / w.w)], MARK = [1600, 1488];
const PNG = { 'icon': [1024], 'icon-dark': [1024], 'icon-tinted': [1024], 'adaptive-icon-background': [1024], 'adaptive-icon-foreground': [1024], 'adaptive-icon-monochrome': [1024], 'notification-icon': [96], 'splash-icon-light': [1024], 'splash-icon-dark': [1024],
  'symbol': [1024], 'symbol-ink': MARK, 'symbol-white': MARK, 'wordmark-ink': WORD, 'wordmark-white': WORD };

module.exports = { art };
if (require.main === module) (async () => {
  for (const d of ['svg', 'png']) fs.mkdirSync(path.join(__dirname, d), { recursive: true });
  for (const [k, s] of Object.entries(art)) fs.writeFileSync(path.join(__dirname, 'svg', k + '.svg'), s);
  const browser = await require('playwright').chromium.launch(), page = await browser.newPage();
  const shoot = async (k, out, W, H = W) => { await page.setViewportSize({ width: W, height: H });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${W}px;height:${H}px}</style>${art[k]}`);
    await page.screenshot({ path: path.join(__dirname, 'png', out + '.png'), omitBackground: true }); };
  for (const [k, [W, H]] of Object.entries(PNG)) await shoot(k, k, W, H);
  // Google Play は 32bit PNG を求める。スクリーンショットは不透明だと 24bit になるので canvas から書き出す
  const play = await page.evaluate(async (src) => { const i = new Image(); i.width = i.height = 512; i.src = 'data:image/svg+xml,' + encodeURIComponent(src); await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 512, height: 512 }); c.getContext('2d').drawImage(i, 0, 0, 512, 512); return c.toDataURL('image/png').split(',')[1]; }, art.icon);
  fs.writeFileSync(path.join(__dirname, 'png', 'google-play-512.png'), Buffer.from(play, 'base64'));
  await browser.close();
})();
