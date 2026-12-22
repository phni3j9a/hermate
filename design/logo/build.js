// node design/logo/build.js — svg/ と png/ を作り直す。PNG の書き出しには Playwright（Chromium）を使う。
const fs = require('fs'), path = require('path');
const { COLORS: C, SYMBOL, TILE, TINY, body, eyes, place, wordmark } = require('./geometry');
const P = (d, fill, more = '') => `<path fill="${fill}"${more} d="${d}"/>`;
const svg = (w, h, inner, title) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${title}">${inner}</svg>\n`;
/** 形 o を size の正方形の中央に、倍率 s で置く */
const centre = (o, s, size = 1024) => { const x = (size - o.w * s) / 2, y = (size - o.h * s) / 2; return { body: place(body(o), x, y, s), eyes: place(eyes(o), x, y, s) }; };
const split = (top, bottom) => `<path fill="${top}" d="M0 0H1024V512H0Z"/><path fill="${bottom}" d="M0 512H1024V1024H0Z"/>`;
const hole = ' fill-rule="evenodd"';

const tile = centre(TILE, 1), layer = centre(TILE, 72 / 108); // Android は 108dp の層のうち中央 72dp だけが見える
const mono = centre(SYMBOL, .66), tiny = centre(TINY, 1.17), open = centre(TILE, 1.3), w = wordmark();
const symbol = { body: body(SYMBOL), eyes: eyes(SYMBOL) };

const art = {
  'symbol': svg(800, 744, P(symbol.body, C.yellow) + P(symbol.eyes, C.ink), 'Hermate'),
  'symbol-ink': svg(800, 744, P(symbol.body + symbol.eyes, C.ink, hole), 'Hermate'),
  'symbol-white': svg(800, 744, P(symbol.body + symbol.eyes, C.white, hole), 'Hermate'),
  'wordmark-light': svg(w.w, 744, P(w.H + w.rest, C.ink, hole) + P(w.eyes, C.yellow), 'Hermate'),
  'wordmark-dark': svg(w.w, 744, P(w.H + w.eyes, C.yellow, hole) + P(w.rest, C.paper, hole), 'Hermate'),
  'wordmark-ink': svg(w.w, 744, P(w.H + w.eyes + w.rest, C.ink, hole), 'Hermate'),
  'wordmark-white': svg(w.w, 744, P(w.H + w.eyes + w.rest, C.white, hole), 'Hermate'),
  'icon': svg(1024, 1024, split(C.blue, C.coral) + P(tile.body, C.yellow) + P(tile.eyes, C.ink), 'Hermate'),
  'icon-dark': svg(1024, 1024, split('#1F3557', '#5A2A22') + P(tile.body, C.yellow) + P(tile.eyes, C.ink), 'Hermate'),
  'icon-tinted': svg(1024, 1024, split('#2E2E2E', '#1C1C1C') + P(tile.body, '#E6E6E6') + P(tile.eyes, '#000000'), 'Hermate'),
  'adaptive-icon-background': svg(1024, 1024, split(C.blue, C.coral), 'Hermate'),
  'adaptive-icon-foreground': svg(1024, 1024, P(layer.body, C.yellow) + P(layer.eyes, C.ink), 'Hermate'),
  'adaptive-icon-monochrome': svg(1024, 1024, P(mono.body + mono.eyes, C.white, hole), 'Hermate'),
  'notification-icon': svg(1024, 1024, P(tiny.body + tiny.eyes, C.white, hole), 'Hermate'),
  'splash-icon-light': svg(1024, 1024, P(open.eyes, C.ink), 'Hermate'),
  'splash-icon-dark': svg(1024, 1024, P(open.eyes, C.yellow), 'Hermate'),
};
// 書き出す大きさ [幅, 高さ]
const PNG = { 'icon': [1024], 'icon-dark': [1024], 'icon-tinted': [1024], 'adaptive-icon-background': [1024], 'adaptive-icon-foreground': [1024], 'adaptive-icon-monochrome': [1024], 'notification-icon': [96], 'splash-icon-light': [1024], 'splash-icon-dark': [1024],
  'symbol': [1600, 1488], 'wordmark-light': [2400, Math.round(2400 * 744 / w.w)], 'wordmark-dark': [2400, Math.round(2400 * 744 / w.w)] };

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
