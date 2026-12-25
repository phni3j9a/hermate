// 進行。書き出しのときは render.js が1フレームずつ呼び、ブラウザで開いたときは、そのまま再生する。
const film = {
  active: [], frame: 0, len: Math.round(72 * FPS),
  /** F0 から撮るための準備。その時刻に出ている場面だけを、それぞれの始まりから演じ直す */
  async prepare(F0, F1) {
    const t0 = F0 / FPS, t1 = F1 / FPS; await document.fonts.ready; await Promise.all(['400', '700', '800'].map((w) => document.fonts.load(`${w} 40px "LINE Seed JP"`, 'あA1'))); await document.fonts.load('500 20px "Geist Mono"', '0');
    const raw = Math.random; for (const s of SCENES) { Math.random = s.rnd; s.init?.(); s.inited = true; } Math.random = raw;
    this.active = SCENES.filter((s) => s.b > t0 && s.a < t1); for (const s of SCENES) if (!this.active.includes(s)) { s.rigs.forEach((r) => r.drop()); s.els.forEach((e) => e.drop()); }
    for (const s of this.active) { world.t = s.a; for (const r of s.rigs) await r.ready; Math.random = s.rnd; await s.ready?.(); Math.random = raw; }
    this.frame = Math.round(Math.min(...this.active.map((s) => s.a), t0) * FPS); this.F0 = F0; return this.frame;
  },
  async step() {
    const t = this.frame / FPS, raw = Math.random, L = this.active.filter((s) => t >= s.a - 1e-6 && t < s.b); world.t = t;
    for (const s of L) { Math.random = s.rnd; await s.tick?.(t, DT); } Math.random = raw;
    for (const s of this.active) if (!L.includes(s)) { s.rigs.forEach((r) => { r.n.style.visibility = 'hidden'; }); s.els.forEach((e) => { (e.n || e).style.visibility = 'hidden'; }); }
    for (const c of [g0, g1]) { c.setTransform(DSF, 0, 0, DSF, 0, 0); c.clearRect(0, 0, W, H); }
    finger.a = 0; for (const s of L) { s.draw?.(t); s.rigs.forEach((r) => r.lay()); s.els.forEach((e) => e.draw?.(t)); } drawFinger(g1, t);
    this.frame++;
  },
};
/** 撮影用。N フレーム目まで進めて、描き終わるのを待つ */
window.advance = async (to) => { while (film.frame <= to) { await film.step(); await new Promise((r) => requestAnimationFrame(r)); } };
if (new URLSearchParams(location.search).has('play')) (async () => {
  const fit = () => { const k = Math.min(innerWidth / W, innerHeight / H); $f('#film').style.transform = `translate(${(innerWidth - W * k) / 2}px,${(innerHeight - H * k) / 2}px) scale(${k})`; }; fit(); addEventListener('resize', fit);
  const from = +(new URLSearchParams(location.search).get('t') || 0); await film.prepare(Math.round(from * FPS), film.len); const loop = async () => { if (film.frame < film.len) await film.step(); requestAnimationFrame(loop); }; loop();
})();
