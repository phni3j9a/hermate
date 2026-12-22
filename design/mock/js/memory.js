// 目の奥にある記憶。中心が古く、外側ほど新しい年輪を、手で回せる立体として描く。
const Mem = {
  on: false, m: null, nodes: [], yaw: .4, pitch: .92, zoom: 1, vy: .1, cut: 90, cutS: new Spring(90, 60, 15), sel: null, shift: {},
  init({ onSelect }) {
    this.cv = document.getElementById('stars'); this.c = this.cv.getContext('2d'); this.onSelect = onSelect; this.box = document.getElementById('memNodes');
    this.dust = Array.from({ length: 150 }, () => [Math.random(), Math.random(), Math.random() * 1.3 + .4, Math.random() * 9]);
    const P = new Map(); let moved = 0, pinch = 0;
    this.cv.addEventListener('pointerdown', (e) => { this.cv.setPointerCapture(e.pointerId); P.set(e.pointerId, [e.offsetX, e.offsetY]); moved = 0; pinch = 0; this.held = true; });
    this.cv.addEventListener('pointermove', (e) => {
      const p = P.get(e.pointerId); if (!p) return; const dx = e.offsetX - p[0], dy = e.offsetY - p[1]; P.set(e.pointerId, [e.offsetX, e.offsetY]); moved += Math.abs(dx) + Math.abs(dy);
      if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.zoom = clamp(this.zoom * d / pinch, .6, 2.6); pinch = d; return; }
      this.yaw += dx * .0075; this.pitch = clamp(this.pitch + dy * .006, .18, 1.52); this.vy = dx * .4;
    });
    const up = (e) => { if (!P.has(e.pointerId)) return; P.delete(e.pointerId); if (P.size) return; this.held = false; if (moved < 8) this.pick(e.offsetX, e.offsetY); };
    this.cv.addEventListener('pointerup', up); this.cv.addEventListener('pointercancel', up);
    this.cv.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom = clamp(this.zoom * Math.exp(-e.deltaY * .0012), .6, 2.6); }, { passive: false });
  },
  radius(days) { return 52 + (1 - Math.sqrt(clamp(days, 0, 90) / 90)) * 172; },
  load(m, list) {
    this.m = m; this.sel = null; this.zoom = 1; this.pitch = .92; this.yaw = .4; this.cut = 90; this.cutS.set(90);
    this.rgb = mix(rgb(m.color), WHITE, .12);
    const sorted = [...list].sort((a, b) => b.days - a.days);
    this.nodes = sorted.map((n, i) => ({ ...n, a: i * 2.39996 + .5, r: this.radius(n.days), y: ((i * 7) % 5 - 2) * 7, p: { x: 0, y: 0, k: 1, z: 0 }, show: new Spring(0, 140, 14) }));
    const byId = new Map(this.nodes.filter((n) => n.id).map((n) => [n.id, n]));
    this.links = this.nodes.flatMap((n) => (n.to || []).map((id) => byId.get(id)).filter(Boolean).map((q) => [n, q]));
    this.box.replaceChildren(...this.nodes.map((n) => {
      const b = document.createElement('button'); b.setAttribute('aria-label', `${n.k === 'skill' ? 'スキル' : '記憶'}、${n.name || n.t}`); b.onclick = () => this.select(n); n.el = b; return b;
    }));
    this.core = new Mate({ ...m, src: m.src, state: 'idle' }); this.core.R.set(21); this.core.eyeUp.set(0); this.core.eyeK.set(1.15); this.core.r.fill(21);
  },
  select(n) { this.sel = n; this.onSelect(n); if (n) this.vy = 0; },
  forget(n) { this.nodes = this.nodes.filter((q) => q !== n); this.links = this.links.filter((l) => l[0] !== n && l[1] !== n); n.el.remove(); this.select(null); },
  pick(x, y) {
    let best = null, bd = 30; for (const n of this.nodes) { if (n.show.x < .5) continue; const d = Math.hypot(n.p.x - x, n.p.y - y); if (d < bd) { bd = d; best = n; } }
    this.select(best);
  },
  resize(W, H) { const d = Math.min(2.5, devicePixelRatio || 1); this.W = W; this.H = H; this.cv.width = W * d; this.cv.height = H * d; this.c.setTransform(d, 0, 0, d, 0, 0); },
  proj(x, y, z) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const X = x * cy - z * sy, Z = x * sy + z * cy, D = Z * cp + y * sp, k = 620 / (620 - D) * this.zoom * this.fit;
    return { x: this.W / 2 + X * k, y: this.cyy + (Z * sp - y * cp) * k, k, z: D };
  },
  frame(dt, t) {
    const c = this.c, W = this.W, H = this.H; this.fit = Math.min(W / 430, H / 760) * 1.02;
    this.cyy = lerp(this.cyy || H * .44, this.sel ? H * .37 : H * .44, ease(6, dt));
    if (!this.held) { this.yaw += (calm.matches ? 0 : this.vy) * dt; this.vy = lerp(this.vy, this.sel ? 0 : .1, ease(1.6, dt)); }
    this.cutS.t = this.cut; const cut = this.cutS.step(dt);
    c.fillStyle = '#100e14'; c.fillRect(0, 0, W, H);
    for (const [x, y, r, p] of this.dust) { const q = ((x + this.yaw * .05 * r) % 1 + 1) % 1; c.globalAlpha = .35 + .3 * Math.sin(t * .8 + p); c.fillStyle = '#fff'; c.beginPath(); c.arc(q * W, y * H, r, 0, TAU); c.fill(); }
    c.globalAlpha = 1;
    // 年輪
    for (const [days, name] of [[0, '今日'], [7, '1週間前'], [30, '1か月前'], [80, '3か月前']]) {
      const r = this.radius(days), lit = days >= cut - .5; c.beginPath();
      for (let i = 0; i <= 72; i++) { const a = i / 72 * TAU, p = this.proj(Math.cos(a) * r, 0, Math.sin(a) * r); i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y); }
      c.strokeStyle = css(this.rgb, lit ? .5 : .14); c.lineWidth = days ? 1.2 : 2.2; c.stroke();
      // 年輪の名前は手前に置く。記憶の印と重なりそうなら、輪に沿ってよける
      const spot = (o) => this.proj(Math.sin(this.yaw + o) * r, 0, Math.cos(this.yaw + o) * r), S = this.shift[days] ||= new Spring(0, 60, 16);
      const free = (o) => { const p = spot(o); return Math.min(...this.nodes.map((n) => n.show.x < .3 ? 99 : Math.hypot((n.p.x - p.x) * .62, n.p.y - p.y))); };
      if (free(S.t) < 21) S.t = [0, .22, -.22, .42, -.42, .62, -.62].find((o) => free(o) > 27) ?? S.t;
      const front = spot(S.step(dt));
      c.font = '700 13px "LINE Seed JP", sans-serif'; c.textAlign = 'center'; const w = c.measureText(name).width;
      c.fillStyle = '#100e14'; c.fillRect(front.x - w / 2 - 6, front.y - 9, w + 12, 18); c.fillStyle = `rgba(246,242,235,${lit ? .8 : .45})`; c.fillText(name, front.x, front.y + 4.5);
    }
    const sel = this.sel, kin = new Set(); if (sel) { kin.add(sel); for (const [a, b] of this.links) { if (a === sel) kin.add(b); if (b === sel) kin.add(a); } }
    for (const n of this.nodes) { n.show.t = n.days >= cut - .5 ? 1 : 0; n.show.step(dt); n.p = this.proj(Math.cos(n.a) * n.r, n.y + (calm.matches ? 0 : Math.sin(t * .9 + n.a) * 2), Math.sin(n.a) * n.r); n.el.style.transform = `translate(${n.p.x}px,${n.p.y}px)`; n.el.hidden = n.show.x < .5; }
    for (const [a, b] of this.links) {
      const s = Math.min(a.show.x, b.show.x); if (s < .05) continue; const hot = sel && (a === sel || b === sel);
      c.beginPath(); c.moveTo(a.p.x, a.p.y); c.quadraticCurveTo((a.p.x + b.p.x) / 2, (a.p.y + b.p.y) / 2 - 26, b.p.x, b.p.y);
      c.strokeStyle = hot ? css(this.rgb, .95) : `rgba(246,242,235,${(sel ? .1 : .26) * s})`; c.lineWidth = hot ? 2.4 : 1.2; c.stroke();
    }
    const core = this.core, cp = this.proj(0, 0, 0); core.x = cp.x; core.y = cp.y; core.look = sel ? sel.p : null; core.R.t = 21 * cp.k;
    const list = [...this.nodes, { core: 1, p: { ...cp, z: 0 } }].sort((a, b) => a.p.z - b.p.z);
    const pr = world.press.x; world.press.x = 0;
    for (const n of list) {
      if (n.core) { core.update(dt, t); core.draw(c); continue; }
      const s = clamp(n.show.x, 0, 1.3); if (s < .03) continue; const { x, y, k } = n.p, dim = sel && !kin.has(n) ? .32 : clamp(.62 + n.p.z / 420, .45, 1);
      c.globalAlpha = dim;
      if (n.k === 'skill') {
        const r = (8 + n.use * 1.7) * k * s; c.save(); c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = css(mix(this.rgb, [60, 20, 40], .3)); c.fill(); c.clip(); c.beginPath(); c.arc(x - r * .2, y - r * .24, r, 0, TAU); c.fillStyle = css(this.rgb); c.fill(); c.restore();
      } else {
        const r = 9.5 * k * s; c.save(); c.translate(x, y); c.rotate(Math.PI / 4); c.beginPath(); c.roundRect(-r * .8, -r * .8, r * 1.6, r * 1.6, r * .32);
        if (n.k === 'mem') { c.fillStyle = '#fff'; c.fill(); } else { c.fillStyle = '#100e14'; c.fill(); c.lineWidth = 2.6 * k; c.strokeStyle = '#fff'; c.stroke(); } c.restore();
      }
      if (n === sel) { c.beginPath(); c.arc(x, y, (n.k === 'skill' ? 13 + n.use * 1.7 : 19) * k, 0, TAU); c.strokeStyle = '#fff'; c.lineWidth = 2.4; c.stroke(); }
      if (n.k === 'skill' && (n.use > 2 || kin.has(n)) && s > .6) { c.globalAlpha = sel && !kin.has(n) ? .3 : 1; c.font = '700 13px "LINE Seed JP", sans-serif'; c.textAlign = 'center'; c.fillStyle = '#f6f2eb'; c.fillText(n.name, x, y + (8 + n.use * 1.7) * k + 19); }
      c.globalAlpha = 1;
    }
    world.press.x = pr;
  },
};
