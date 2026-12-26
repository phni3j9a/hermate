// 映像の合図（効果音を置く時刻）を書き出す。 node cues.js out/cues.json [30] [tall]
const { chromium } = require('playwright'); const { serve } = require('./server'), fs = require('fs'), path = require('path');
(async () => {
  const out = process.argv[2], s = await serve(), b = await chromium.launch(), p = await b.newPage(); p.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
  await p.goto(`${s.url}/design/film/index.html${process.argv[3] ? `?cut=${process.argv[3]}&size=${process.argv[4] || ''}` : ''}`); const L = await p.evaluate(async () => { await film.prepare(0, 1); return cuesOut().sort((a, b) => a.t - b.t); });
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, JSON.stringify(L)); console.log(`${L.length} cues → ${out}`); await b.close(); s.close();
})();
