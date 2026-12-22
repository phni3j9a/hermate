// assets/brand/*.svg からアプリのアイコン類の PNG を書き出す。Chrome / Chromium が必要。
// CHROME=/path/to/chrome node scripts/build-brand.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const chrome = process.env.CHROME || 'google-chrome';
const assets = fileURLToPath(new URL('../assets/', import.meta.url));
// Inlined rather than linked: an <image> clips its SVG at the 1024 canvas, and the sky must bleed past it.
const drawing = (name) => readFileSync(join(assets, 'brand', `${name}.svg`), 'utf8').replace(/<\/?svg[^>]*>|<title>.*?<\/title>/g, '');

/** One layer: the SVG scaled about the centre of the 1024 canvas, then moved by (x, y) canvas units. */
const layer = (name, scale = 1, x = 0, y = 0) =>
  `<g transform="translate(${512 + x} ${512 + y}) scale(${scale}) translate(-512 -512)">${drawing(name)}</g>`;

// The marks are centred on the smallest circle round them (r = 424 for mark.svg). A full-bleed square looks centred a
// little lower and further right, because most of the weight is in the face.
const icon = layer('sky') + layer('mark', 0.95, 18, -22);

// A rounded square with continuous corners (superellipse) for places where nothing masks the icon.
const squircle = Array.from({ length: 360 }, (_, i) => {
  const [c, s] = [Math.cos(i * Math.PI / 180), Math.sin(i * Math.PI / 180)];
  const at = (v) => (512 + 512 * Math.sign(v) * Math.abs(v) ** (2 / 5)).toFixed(1);
  return `${at(c)} ${at(s)}`;
}).join('L');
const tile = `<clipPath id="tile"><path d="M${squircle}Z"/></clipPath><g clip-path="url(#tile)">${icon}</g>`;
const splash = `<g transform="translate(272 272) scale(${480 / 1024})">${tile}</g>`;

// Adaptive icon: 108 dp canvas, of which the launcher shows 72 dp and never cuts the middle 66 dp circle (r = 313).
const adaptive = [292 / 424, 10, -12];
const outputs = {
  'icon.png': [1024, icon],
  'adaptive-icon-background.png': [1024, layer('sky', 2 / 3)],
  'adaptive-icon-foreground.png': [1024, layer('mark', ...adaptive)],
  'adaptive-icon-monochrome.png': [1024, layer('mark-mono', ...adaptive)],
  'notification-icon.png': [96, layer('mark-small', 1.16)],
  'splash-icon-light.png': [1024, splash],
  'splash-icon-dark.png': [1024, splash],
  'app-logo.png': [288, tile],
  'brand/play-store-512.png': [512, icon],
};

// Chrome draws every file on a canvas of its exact size and prints the PNGs into the page.
const jobs = Object.entries(outputs).map(([file, [size, body]]) => ({ file, size,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">${body}</svg>` }));
const draw = async (jobs) => {
  const pngs = {};
  for (const { file, size, svg } of jobs) {
    const image = new Image();
    image.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
    canvas.getContext('2d').drawImage(image, 0, 0, size, size);
    pngs[file] = canvas.toDataURL('image/png').split(',')[1];
  }
  document.body.textContent = JSON.stringify(pngs);
};

const temp = mkdtempSync(join(tmpdir(), 'hermate-brand-'));
try {
  const page = join(temp, 'page.html');
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><body><script>(${draw})(${JSON.stringify(jobs).replaceAll('<', '\\u003c')})</script>`);
  const dom = execFileSync(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--force-color-profile=srgb',
    `--user-data-dir=${join(temp, 'profile')}`, '--virtual-time-budget=60000', '--dump-dom', pathToFileURL(page).href],
  { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 2 ** 28 });
  const json = dom.match(/<body>(\{.*\})<\/body>/s)?.[1];
  if (!json) throw new Error('Chrome did not draw the icons');
  for (const [file, data] of Object.entries(JSON.parse(json))) {
    const png = Buffer.from(data, 'base64');
    writeFileSync(join(assets, file), png);
    console.log(`${file} ${png.readUInt32BE(16)}x${png.readUInt32BE(20)} ${(png.length / 1024).toFixed(0)} KB`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
