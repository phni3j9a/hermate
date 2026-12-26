// 進行。書き出しのときは render.js が1フレームずつ呼び、ブラウザで開いたときは、そのまま再生する。
const film = {
  active: [], frame: 0, len: Math.round((SHORT ? SHOTS.at(-1).o1 : 72) * FPS), take: -1,
  /** F0 から F1 まで撮るための準備。その間に出る場面だけを残し、それぞれの始まりから演じ直す */
  async prepare(F0, F1) {
    const t0 = F0 / FPS, t1 = F1 / FPS; await document.fonts.ready; await Promise.all(['400', '700', '800'].map((w) => document.fonts.load(`${w} 40px "LINE Seed JP"`, 'あA1'))); await document.fonts.load('500 20px "Geist Mono"', '0');
    const raw = Math.random; for (const s of SCENES) { Math.random = s.rnd; s.init?.(); s.inited = true; } Math.random = raw;
    const span = SHORT ? SHOTS.filter((s) => s.take >= shotAt(t0).take && s.o0 < t1).map((s) => [s.f0, s.f1]) : [[t0, t1]];
    this.active = SCENES.filter((s) => span.some(([a, b]) => s.b > a && s.a < b)); for (const s of SCENES) if (!this.active.includes(s)) { s.rigs.forEach((r) => r.drop()); s.els.forEach((e) => e.drop()); }
    for (const s of this.active) { world.t = s.a; for (const r of s.rigs) await r.ready; Math.random = s.rnd; await s.ready?.(); Math.random = raw; }
    this.frame = SHORT ? Math.ceil(shotAt(t0).o0 && SHOTS.find((s) => s.take === shotAt(t0).take).o0 * FPS - 1e-6) : Math.round(Math.min(...this.active.map((s) => s.a), t0) * FPS); this.F0 = F0; return this.frame;
  },
  /** 場面の時刻 t を、直前から dt だけ進めて演じ、描く */
  async play(t, dt) {
    STEP.t = t; STEP.prev = t - dt; STEP.ms = dt === DT ? 1000 / FPS : dt * 1000; const raw = Math.random, L = this.active.filter((s) => t >= s.a - 1e-6 && t < s.b); world.t = t;
    for (const s of L) { Math.random = s.rnd; await s.tick?.(t, dt); } Math.random = raw;
    for (const s of this.active) if (!L.includes(s)) { s.rigs.forEach((r) => { r.n.style.visibility = 'hidden'; }); s.els.forEach((e) => { (e.n || e).style.visibility = 'hidden'; }); }
    for (const c of [g0, g1]) { c.setTransform(DSF, 0, 0, DSF, 0, 0); c.clearRect(0, 0, W, H); }
    finger.a = 0; for (const s of L) { s.draw?.(t); s.rigs.forEach((r) => r.lay()); s.els.forEach((e) => e.draw?.(t)); } drawFinger(g1, t);
  },
  async step() {
    if (!SHORT) { await this.play(this.frame / FPS, DT); this.frame++; return; }
    const o = this.frame / FPS, s = shotAt(o), f = filmAt(o, s);
    if (s.take !== this.take) { // 別の場面へ。その場面の始まりから、ここまでを演じておく
      this.take = s.take; const from = Math.min(f, ...this.active.filter((q) => q.a <= f && q.b > f).map((q) => q.a)), n = Math.round((f - from) * FPS); for (let i = 0; i < n; i++) await this.play(f - (n - i) * DT, DT); await this.play(f, DT);
    } else if (s.jump && !s.done) await this.play(f, DT); // 何も起きない間は、演じずにとばす
    else { const d = f - STEP.t, n = Math.max(1, Math.ceil(d * FPS - 1e-3)), a = STEP.t; for (let i = 1; i <= n; i++) await this.play(a + d * i / n, Math.abs(d / n - DT) < 1e-9 ? DT : d / n); }
    s.done = true; this.frame++;
  },
};
/** 撮影用。N フレーム目まで進めて、描き終わるのを待つ */
window.advance = async (to) => { while (film.frame <= to) { await film.step(); await new Promise((r) => requestAnimationFrame(r)); } };
if (new URLSearchParams(location.search).has('play')) (async () => {
  const fit = () => { const k = Math.min(innerWidth / W, innerHeight / H); $f('#film').style.transform = `translate(${(innerWidth - W * k) / 2}px,${(innerHeight - H * k) / 2}px) scale(${k})`; }; fit(); addEventListener('resize', fit);
  const from = +(new URLSearchParams(location.search).get('t') || 0); await film.prepare(Math.round(from * FPS), film.len); const loop = async () => { if (film.frame < film.len) await film.step(); requestAnimationFrame(loop); }; loop();
})();
