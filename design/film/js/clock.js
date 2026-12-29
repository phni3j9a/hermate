// 仮想時計。ページの中の時間を、すべてこちらから1フレームずつ進める。
// setTimeout / requestAnimationFrame / Date / performance.now / CSS と WAAPI の動き / 乱数を差し替えるので、
// 何度書き出しても、どのマシンでも、同じフレームになる。
(() => {
  const q = new URLSearchParams(location.search), RD = Date, base = +new RD(q.get('at') || '2027-01-15T09:41:00');
  const rawRaf = window.requestAnimationFrame.bind(window), rawTimeout = window.setTimeout.bind(window), rawNow = performance.now.bind(performance);
  let now = 0, id = 1, seed = +(q.get('seed') || 7);
  const timers = new Map(), seen = new WeakMap(); let rafs = new Map();
  Math.random = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  performance.now = () => now;
  window.Date = class extends RD { constructor(...a) { if (a.length) super(...a); else super(base + now); } static now() { return base + now; } };
  window.setTimeout = (fn, ms = 0, ...a) => { timers.set(id, { at: now + Math.max(0, +ms || 0), fn, a, n: id }); return id++; };
  window.setInterval = (fn, ms = 0, ...a) => { timers.set(id, { at: now + Math.max(4, +ms || 0), fn, a, every: Math.max(4, +ms || 0), n: id }); return id++; };
  window.clearTimeout = window.clearInterval = (i) => timers.delete(i);
  window.requestAnimationFrame = (fn) => { rafs.set(id, fn); return id++; }; window.cancelAnimationFrame = (i) => rafs.delete(i);
  // なめらかなスクロールは実時間で動くので、すぐに移す
  for (const k of ['scrollTo', 'scrollBy', 'scroll']) { const f = Element.prototype[k]; Element.prototype[k] = function (a, b) { return a && typeof a === 'object' ? f.call(this, { ...a, behavior: 'instant' }) : f.call(this, a, b); }; }
  const into = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { return into.call(this, o && typeof o === 'object' ? { ...o, behavior: 'instant' } : o); };
  if (q.has('dpr')) Object.defineProperty(window, 'devicePixelRatio', { get: () => window.__dpr || +q.get('dpr') });
  // 大きさの監視も、描く直前に、こちらから順に確かめる（ブラウザまかせだと、描いた絵がコマの途中で消えることがある）
  const watched = new Set();
  window.ResizeObserver = class { constructor(fn) { this.fn = fn; this.m = new Map(); watched.add(this); } observe(n) { this.m.set(n, ''); } unobserve(n) { this.m.delete(n); } disconnect() { this.m.clear(); } };
  const sizes = () => { for (const o of watched) { const L = []; for (const [n, was] of o.m) { if (!n.isConnected) continue; const c = getComputedStyle(n), w = n.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight), h = n.clientHeight - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom), k = w + '/' + h; if (k !== was) { o.m.set(n, k); L.push({ target: n, contentRect: { width: w, height: h, x: 0, y: 0, left: 0, top: 0 } }); } } if (L.length) o.fn(L, o); } };
  const breathe = async (n = 3) => { for (let i = 0; i < n; i++) await null; };
  /** CSS と WAAPI の動きを、止めたまま dt だけ送る。 */
  function moves(dt) {
    for (const a of document.getAnimations()) {
      let s = seen.get(a); if (s === undefined) { a.pause(); seen.set(a, s = { t: 0 }); a.currentTime = 0; continue; }
      s.t += dt; const end = a.effect?.getComputedTiming().endTime ?? 0; if (Number.isFinite(end) && s.t >= end) { try { a.finish(); } catch { a.cancel(); } } else a.currentTime = s.t;
    }
  }
  window.__clock = {
    get now() { return now; }, rawRaf, rawTimeout, rawNow,
    async tick(dt) {
      const to = now + dt;
      for (let g = 0; g < 400; g++) { let n = null; for (const t of timers.values()) if (t.at <= to && (!n || t.at < n.at || (t.at === n.at && t.n < n.n))) n = t; if (!n) break; now = Math.max(now, n.at); if (n.every) n.at += n.every; else timers.delete(n.n); n.fn(...n.a); await breathe(); }
      now = to; moves(dt); await breathe(); sizes(); const L = rafs; rafs = new Map(); for (const f of L.values()) f(now); await breathe();
    },
  };
})();
