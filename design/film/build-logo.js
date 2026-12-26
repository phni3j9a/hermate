// design/logo/geometry.js の数値から、文字ごとに動かせるロゴの形を作る。 node build-logo.js
const g = require('../logo/geometry.js'), fs = require('fs'), path = require('path');
const L = g.letters(), KERN = { rm: -8, at: -4, te: -18 }, text = 'Hermate', out = []; let x = 0;
[...text].forEach((c, i) => { const q = L[c]; if (i) x += 36 + (KERN[text[i - 1] + c] || 0); out.push({ c, x: +x.toFixed(2), w: q.w, d: q.d, hole: q.hole || '', eyes: q.eyes || '' }); x += q.w; });
const src = `// design/logo/geometry.js と同じ数値から作ったロゴの形（build-logo.js が書き出す）\nconst LOGO = ${JSON.stringify({ w: +x.toFixed(2), h: 744, letters: out })};\n`;
fs.writeFileSync(process.argv[2] || path.join(__dirname, 'js/logo.js'), src);
