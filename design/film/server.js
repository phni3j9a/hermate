// フィルムとモックを配る小さなサーバー。モックのファイルには手を入れず、配るときに時計と書体を差し込む。
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '../..'), TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.wav': 'audio/wav', '.mp4': 'video/mp4' };
function serve(port = 0) {
  return new Promise((ok) => { const s = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]), p = path.join(ROOT, u); if (!p.startsWith(ROOT)) { r.writeHead(403); r.end(); return; }
    fs.readFile(u.endsWith('/') ? p + 'index.html' : p, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } let t = b;
      if (u.startsWith('/design/mock/')) {
        if (u.endsWith('index.html')) t = b.toString().replace(/<link rel="preconnect"[^>]*>\s*/g, '').replace(/<link rel="stylesheet" href="https:\/\/fonts[^>]*>/, '<link rel="stylesheet" href="/design/film/css/fonts.css">').replace('<link rel="stylesheet" href="pages.css">', '<link rel="stylesheet" href="pages.css"><link rel="stylesheet" href="/design/film/css/app.css"><script src="/design/film/js/clock.js"></script>');
        if (u.endsWith('.js')) t = b.toString().replace(/Math\.min\(2\.5, devicePixelRatio \|\| 1\)/g, '(devicePixelRatio || 1)'); // 大きく映すときもにじまないように
      }
      r.writeHead(200, { 'content-type': TYPE[path.extname(u.endsWith('/') ? 'a.html' : p)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(t); });
  }).listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, close: () => s.close() })); });
}
module.exports = { serve };
if (require.main === module) serve(+process.argv[2] || 8124).then((s) => console.log(`${s.url}/design/film/`));
