// 確認用：指定した時刻の絵を、一覧にして書き出す。 node still.js 0.5,1,2 out.png [列数] [幅] [--cut 30] [--size tall]
const { chromium } = require('playwright'); const { serve } = require('./server'); const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const at = process.argv.indexOf('--cut'), cut = at < 0 ? '' : `?cut=${process.argv.splice(at, 2)[1]}`, sz = process.argv.indexOf('--size'), form = sz < 0 ? '' : process.argv.splice(sz, 2)[1], view = form === 'tall' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
(async () => {
  const times = process.argv[2].includes(':') ? (() => { const [a, b, d] = process.argv[2].split(':').map(Number), L = []; for (let t = a; t < b - 1e-6; t += d) L.push(+t.toFixed(4)); return L; })() : process.argv[2].split(',').map(Number), out = process.argv[3], cols = +(process.argv[4] || 4), wid = +(process.argv[5] || 640), jobs = Math.min(3, times.length);
  const s = await serve(), b = await chromium.launch({ args: ['--disable-frame-rate-limit', '--disable-gpu-vsync'] }), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'still-')); const F = times.map((t) => Math.round(t * 60)), size = Math.ceil(F.length / jobs);
  await Promise.all(Array.from({ length: jobs }, async (_, j) => { const L = F.slice(j * size, (j + 1) * size); if (!L.length) return; const p = await b.newPage({ viewport: view }); p.on('pageerror', (e) => console.log('ERR', e.stack.slice(0, 500))); p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.text()); });
    await p.goto(`${s.url}/design/film/index.html${cut}${form && `&size=${form}`}`); await p.evaluate(([a, z]) => film.prepare(a, z), [L[0], L.at(-1) + 1]);
    for (const f of L) { await p.evaluate((f) => advance(f), f); await p.screenshot({ path: path.join(dir, String(F.indexOf(f)).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92 }); } }));
  await b.close(); s.close(); execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-i', path.join(dir, '%04d.jpg'), '-vf', `scale=${wid}:-1,tile=${cols}x${Math.ceil(F.length / cols)}:padding=6:color=gray`, '-frames:v', '1', out]); fs.rmSync(dir, { recursive: true });
})();
