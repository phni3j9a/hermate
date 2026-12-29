// エージェントの「本体」。1枚のcanvasに全員を描き続け、画面が変わっても同じ個体が動いて移る。
const N = 96, TAU = Math.PI * 2;
const COS = Float32Array.from({ length: N }, (_, i) => Math.cos(i / N * TAU));
const SIN = Float32Array.from({ length: N }, (_, i) => Math.sin(i / N * TAU));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => [0, 1, 2].map((i) => lerp(a[i], b[i], t));
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const lum = (c) => (c[0] * .299 + c[1] * .587 + c[2] * .114) / 255;
const INK = [56, 58, 66], INKN = [33, 37, 43], NIGHT = [40, 44, 52], WHITE = [250, 250, 250];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

class Spring {
  constructor(x = 0, k = 180, c = 22) { this.x = this.t = x; this.v = 0; this.k = k; this.c = c; }
  step(dt) {
    if (calm.matches) { this.x = this.t; this.v = 0; return this.x; }
    const h = dt / 2;
    for (let i = 0; i < 2; i++) { this.v += ((this.t - this.x) * this.k - this.v * this.c) * h; this.x += this.v * h; }
    return this.x;
  }
  set(x) { this.x = this.t = x; this.v = 0; return this; }
}

/** 48点の輪郭を、頂点数 N に引きのばす。 */
function shapeOf(src) {
  const out = new Float32Array(N), n = src.length;
  for (let i = 0; i < N; i++) { const f = i / N * n, a = Math.floor(f); out[i] = lerp(src[a % n], src[(a + 1) % n], f - a); }
  return out;
}

/** 指で描いた線を、中心からの半径の列に変える。どんな線でも閉じた形になる。 */
function shapeFromStroke(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const n = 48, r = new Array(n).fill(0), q = [...pts, pts[0]];
  for (let i = 0; i < n; i++) {
    const c = Math.cos(i / n * TAU), s = Math.sin(i / n * TAU);
    for (let j = 0; j + 1 < q.length; j++) {
      const ax = q[j][0] - cx, ay = q[j][1] - cy, bx = q[j + 1][0] - cx, by = q[j + 1][1] - cy;
      const da = -s * ax + c * ay, db = -s * bx + c * by;
      if ((da <= 0) === (db <= 0)) continue;
      const u = da / (da - db), d = c * (ax + (bx - ax) * u) + s * (ay + (by - ay) * u);
      if (d > r[i]) r[i] = d;
    }
  }
  const mean = Math.sqrt(r.reduce((a, v) => a + v * v, 0) / n) || 1;
  let o = r.map((v) => clamp(v / mean, .55, 1.5));
  for (let k = 0; k < 3; k++) o = o.map((v, i) => (o[(i + n - 1) % n] + v * 2 + o[(i + 1) % n]) / 4);
  return { shape: o, cx, cy, R: mean };
}

/** 会話に広がったときの、淡い色（ダークでは暗い色）。 */
const spread = (tint) => mix(mix(tint, WHITE, .7), mix(tint, NIGHT, .9), world.dark.x);

class Mate {
  constructor(d) {
    Object.assign(this, d);
    this.src = d.src || SHAPES[d.face];
    this.goal = shapeOf(this.src); this.s = this.goal.slice();
    this.setColor(d.color); this.tint = this.rgb.slice();
    this.x = this.y = 0; this.vx = this.vy = 0;
    this.R = new Spring(10, 130, 17); this.e = new Spring(0, 120, 21);
    this.r = new Float32Array(N).fill(10); this.rv = new Float32Array(N); this.tr = new Float32Array(N);
    this.px = new Float32Array(N); this.py = new Float32Array(N);
    this.gx = new Spring(0, 160, 20); this.gy = new Spring(0, 160, 20);
    this.rot = new Spring(0, 120, 18);
    this.sleep = new Spring(d.state === 'sleep' ? 1 : 0, 120, 18); this.happy = new Spring(0, 260, 20);
    this.wide = new Spring(0, 220, 16); this.worry = new Spring(0, 140, 18); this.mouth = new Spring(0, 320, 24);
    this.eyeUp = new Spring(0, 120, 18); this.eyeK = new Spring(1, 120, 18); this.eyeB = 1; this.eyeInk = null; // 太さの倍率と、決まった色で描くときの色
    this.ph = Math.random() * 9; this.nextBlink = 1 + Math.random() * 3; this.blink = 0; this.glance = { t: 0, x: 0, y: 0 };
    this.contacts = []; this.happyUntil = 0; this.z = 0; this.ox = this.oy = 0; this.vis = 10;
  }
  setPic(src) { this.picSrc = src; this.pic = null; if (src) { const i = new Image(); i.onload = () => { if (this.picSrc === src) this.pic = i; }; i.src = src; } }
  setColor(hex) { this.color = hex; this.day = rgb(hex); this.night = rgb(NIGHTLY[hex] || hex); }
  get rgb() { return world.dark.t ? this.night : this.day; }
  setShape(src) { this.src = src; this.goal = shapeOf(src); }
  /** 角度 a の方向を amp だけ押す（負で引く）。ぷるんと戻る。 */
  poke(a, amp) {
    if (calm.matches) return;
    const cx = Math.cos(a), cy = Math.sin(a);
    for (let i = 0; i < N; i++) { const c = COS[i] * cx + SIN[i] * cy; this.rv[i] -= amp * (c > 0 ? c * c * c : -.25 * c * c); }
  }
  boing(amp = 160) { if (!calm.matches) for (let i = 0; i < N; i++) this.rv[i] += amp * Math.abs(SIN[i]) - amp * .7 * Math.abs(COS[i]); }
  smile(sec = 1.6) { this.happyUntil = world.t + sec; }

  update(dt, t) {
    const R = this.R.step(dt), e = this.e.step(dt);
    const m = ease(9, dt), tr = this.tr, still = calm.matches;
    this.tint = mix(this.tint, this.rgb, m);
    const pace = this.state === 'sleep' ? 1.1 : this.state === 'work' ? 2.6 : 1.7;
    const br = still ? 1 : 1 + .014 * Math.sin(t * pace + this.ph);
    const fill = lerp(1, 1.34, world.press.x);
    const turn = this.rot.step(dt) / TAU * N;
    for (let i = 0; i < N; i++) this.s[i] += (this.goal[i] - this.s[i]) * m;
    for (let i = 0; i < N; i++) {
      const f = ((i - turn) % N + N) % N, a = Math.floor(f), s = lerp(this.s[a % N], this.s[(a + 1) % N], f - a);
      const w = still ? 0 : .012 * Math.sin(t * 1.3 + this.ph + i / N * TAU * 3);
      tr[i] = Math.max(4, R * s * (br + w) * fill);
    }
    // 触れている相手や壁で平らに押される。角は対数和でやわらかく丸める
    const k = 11 / Math.max(24, R);
    for (const c of this.contacts) for (let i = 0; i < N; i++) {
      const q = COS[i] * c.cx + SIN[i] * c.cy; if (q < .04) continue;
      const lim = Math.max(6, c.d / q), gap = tr[i] - lim;
      if (gap > -40) tr[i] = -Math.log(Math.exp(-k * tr[i]) + Math.exp(-k * lim)) / k;
    }
    const r = this.r, rv = this.rv, h = dt / 2, K = 330, D = 17;
    if (still) r.set(tr);
    else for (let q = 0; q < 2; q++) for (let i = 0; i < N; i++) {
      const lap = r[(i + 1) % N] + r[(i + N - 1) % N] - 2 * r[i];
      rv[i] += ((tr[i] - r[i]) * K + lap * 420 - rv[i] * D) * h;
      r[i] = Math.max(3, r[i] + rv[i] * h);
    }
    // 押されて片寄った形でも、顔が見た目のまんなかに来るように重心を追う
    let A = 0, gx0 = 0, gy0 = 0;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, x0 = COS[i] * r[i], y0 = SIN[i] * r[i], x1 = COS[j] * r[j], y1 = SIN[j] * r[j], q = x0 * y1 - x1 * y0;
      A += q; gx0 += (x0 + x1) * q; gy0 += (y0 + y1) * q;
    }
    const mo = ease(12, dt); this.ox = lerp(this.ox, gx0 / (3 * A), mo); this.oy = lerp(this.oy, gy0 / (3 * A), mo); this.vis = Math.sqrt(A / TAU);
    // 動く向きにのびる
    const sp = Math.hypot(this.vx, this.vy), st = still ? 0 : Math.min(sp / 2600, .2) * (1 - e), ux = sp ? this.vx / sp : 0, uy = sp ? this.vy / sp : 0;
    const W2 = world.W / 2 + 70, H2 = world.H / 2 + 70, cx = world.W / 2, cy = world.H / 2;
    for (let i = 0; i < N; i++) {
      let x = COS[i] * r[i], y = SIN[i] * r[i];
      if (st > .004) { const a = x * ux + y * uy; x += ux * a * st - (x - ux * a) * st * .5; y += uy * a * st - (y - uy * a) * st * .5; }
      x += this.x; y += this.y;
      if (e > .001) {
        const b = Math.min(W2 / Math.max(1e-4, Math.abs(COS[i])), H2 / Math.max(1e-4, Math.abs(SIN[i])));
        // 端に近い側から先にひろがる
        const q = clamp(e * 1.25 - .25 * (.5 - .5 * SIN[i]), 0, 1.2);
        x = lerp(x, cx + COS[i] * b, q); y = lerp(y, cy + SIN[i] * b, q);
      }
      this.px[i] = x; this.py[i] = y;
    }
    // 表情
    const now = t, hap = now < this.happyUntil;
    this.sleep.t = this.dozing && !hap || !hap && this.state === 'sleep' && !this.awake ? 1 : 0;
    this.happy.t = hap ? 1 : 0;
    this.worry.t = this.stuck && !hap ? 1 : 0;
    this.sleep.step(dt); this.happy.step(dt); this.worry.step(dt); this.wide.step(dt); this.mouth.step(dt); this.eyeUp.step(dt); this.eyeK.step(dt);
    if (now > this.nextBlink) { this.blink = now; this.nextBlink = now + (Math.random() < .18 ? .28 : 1.8 + Math.random() * 3.6); }
    // 視線
    let gx = 0, gy = 0; const [ex, ey] = this.eyeAt();
    const target = this.dozing ? null : this.look || (world.ptr.t > now - 1.4 && this.state !== 'sleep' ? world.ptr : null);
    if (target) { const dx = target.x - ex, dy = target.y - ey, l = Math.hypot(dx, dy) || 1, q = l / (l + 90); gx = dx / l * q; gy = dy / l * q; }
    else if (this.state === 'work') { gx = Math.sin(t * 1.9 + this.ph) * .75; gy = .55 + .15 * Math.sin(t * 3.1); }
    else if (this.state !== 'sleep') {
      if (now > this.glance.t) this.glance = { t: now + 1.2 + Math.random() * 3, x: this.state === 'wait' ? 0 : Math.random() * 1.4 - .7, y: Math.random() * .7 - .35 };
      gx = this.glance.x; gy = this.glance.y;
    }
    this.gx.t = still ? gx * .4 : gx; this.gy.t = still ? gy * .4 : gy; this.gx.step(dt); this.gy.step(dt);
  }
  eyeAt() {
    const e = clamp(this.e.x, 0, 1.1), R = this.R.x;
    const up = R * .34 * this.eyeUp.x, a = this.rot.x;
    return [lerp(this.x + this.ox + Math.sin(a) * up, world.face.x, e), lerp(this.y + this.oy - Math.cos(a) * up, world.face.y, e)];
  }
  path(c, dx = 0, dy = 0) {
    const X = this.px, Y = this.py; c.beginPath();
    c.moveTo((X[N - 1] + X[0]) / 2 + dx, (Y[N - 1] + Y[0]) / 2 + dy);
    for (let i = 0; i < N; i++) { const j = (i + 1) % N; c.quadraticCurveTo(X[i] + dx, Y[i] + dy, (X[i] + X[j]) / 2 + dx, (Y[i] + Y[j]) / 2 + dy); }
    c.closePath();
  }
  draw(c) {
    const e = clamp(this.e.x, 0, 1), R = this.R.x; if (R < 3 && e < .01) return;
    // 会話を開くと、体が画面いっぱいに広がりながら、読みやすい淡い色（ダークでは暗い色）に変わる
    const body = mix(this.tint, spread(this.tint), e);
    // 影の面は三日月の形。本体の輪郭で切り抜く
    const shade = mix(body, INK, .16 * (1 - e));
    c.save(); this.path(c); c.fillStyle = css(shade); c.fill();
    if (e < .98) { c.clip(); const o = R * .085 * (1 - e); this.path(c, -o, -o * 1.25); c.fillStyle = css(body); c.fill(); }
    if (this.pic && e < .98) { const q = this.vis * 1.18; c.save(); this.path(c); c.clip(); c.globalAlpha = 1 - e; c.drawImage(this.pic, this.x + this.ox - q, this.y + this.oy - q, q * 2, q * 2); c.restore(); }
    c.restore();
    if (this.members) this.drawCrew(c, e, R); else if (this.pic) this.drawPic(c, e); else this.drawEyes(c, e, R);
  }
  /** 写真や生成した絵を使うとき。会話では目の代わりに、まるく切り抜いて置く。 */
  drawPic(c, e) {
    if (e < .02) return; const q = 32 * e, { x, y } = world.face; c.save(); c.beginPath(); c.arc(x, y, q, 0, TAU); c.clip(); c.globalAlpha = e; c.drawImage(this.pic, x - q, y - q, q * 2, q * 2); c.restore();
  }
  /** グループは、メンバーの小さな体が中に入っている。会話では上に横ならびになる。 */
  drawCrew(c, e, R) {
    const L = this.members.map((id) => world.mates.find((m) => m.id === id)).filter(Boolean), n = L.length, V = this.vis, cx = this.x + this.ox, cy = this.y + this.oy - (this.crewUp ?? .16) * V;
    L.forEach((m, i) => {
      const a = i / n * TAU - Math.PI / 2 + Math.sin(world.t * .5 + this.ph) * .08, k = n < 3 ? .3 : .36, r0 = V * (n > 4 ? .21 : n > 3 ? .25 : .29), wob = calm.matches ? 0 : Math.sin(world.t * 1.6 + i * 2) * V * .012;
      const r = lerp(r0, n > 4 ? 19 : 23, e), x = lerp(cx + Math.cos(a) * V * k, world.face.x + (i - (n - 1) / 2) * (n > 4 ? 38 : 50), e), y = lerp(cy + Math.sin(a) * V * k + wob, world.face.y, e);
      c.beginPath(); for (let j = 0; j < 32; j++) { const q = j * 3, p = m.goal[q] * r; j ? c.lineTo(x + COS[q] * p, y + SIN[q] * p) : c.moveTo(x + COS[q] * p, y + SIN[q] * p); } c.closePath(); c.lineJoin = 'round'; c.lineWidth = r * .1; c.fillStyle = c.strokeStyle = css(m.rgb); c.fill(); c.stroke();
      const shut = m.state === 'sleep' || this.dozing, bl = world.t - m.blink < .14 ? .2 : 1, gx = this.gx.x * r * .1, gy = this.gy.x * r * .08; c.strokeStyle = css(mix(INK, INKN, world.dark.x)); c.lineCap = 'round'; c.lineWidth = r * (shut ? .12 : .2);
      for (const s of [-1, 1]) { c.beginPath(); if (shut) { c.moveTo(x + s * r * .3 - r * .14, y); c.quadraticCurveTo(x + s * r * .3, y + r * .14, x + s * r * .3 + r * .14, y); } else { c.moveTo(x + s * r * .28 + gx, y - r * .15 * bl + gy); c.lineTo(x + s * r * .28 + gx, y + r * .15 * bl + gy); } c.stroke(); }
    });
  }
  drawEyes(c, e, R) {
    const [cx, cy] = this.eyeAt(), k = this.eyeK.x;
    const h = lerp(R * .36 * k, world.face.h, e) * (1 + .16 * this.wide.x), w = lerp(R * .135 * k, world.face.h * .36, e) * (1 + .1 * this.wide.x) * this.eyeB;
    const gap = lerp(R * .27 * k, world.face.gap, e), reach = lerp(R * .13, 13, e);
    const ox = this.gx.x * reach, oy = this.gy.x * reach * .8;
    const since = world.t - this.blink, bl = since < .16 ? Math.max(.1, Math.abs(since - .08) / .08) : 1;
    const hp = clamp(this.happy.x, 0, 1.1), sl = clamp(this.sleep.x, 0, 1.1) * (1 - hp), op = Math.max(0, 1 - hp - sl);
    const ink = this.eyeInk || mix(mix(INK, INKN, world.dark.x), mix(this.tint, WHITE, .12), e * world.dark.x);
    c.lineCap = 'round'; c.strokeStyle = c.fillStyle = css(ink);
    c.save(); c.translate(cx + ox, cy + oy); c.rotate(this.rot.x * (1 - e));
    for (const s of [-1, 1]) {
      const near = 1 + this.gx.x * s * .07;               // 視線の側の目を少し大きく
      const tall = (h - w) / 2, a = h * .36;
      c.save(); c.translate(s * gap, 0); c.rotate(.12 * op - s * .34 * this.worry.x);
      c.scale(near, (op > .5 ? lerp(1, bl, op) : 1) * near);
      c.lineWidth = Math.max(1.5, w * lerp(.74, 1, op));
      const p0 = [-a * (hp + sl) * s, -tall * op + h * .12 * hp - h * .04 * sl];
      const p1 = [0, -h * .5 * hp + h * .3 * sl];
      const p2 = [a * (hp + sl) * s, tall * op + h * .12 * hp - h * .04 * sl];
      c.beginPath(); c.moveTo(p0[0], p0[1]); c.quadraticCurveTo(p1[0], p1[1], p2[0], p2[1]); c.stroke(); c.restore();
    }
    c.restore();
    const mo = clamp(this.mouth.x, 0, 1.2);
    if (mo > .02) {
      const mw = lerp(R * .3, 34, e), my = cy + lerp(R * .5, world.face.h * 1.5, e);
      c.beginPath(); c.ellipse(cx, my, mw * (.35 + .65 * mo), mw * .95 * mo, 0, 0, TAU); c.fill();
    }
  }
  mouthAt() { const [x, y] = this.eyeAt(), e = clamp(this.e.x, 0, 1); return [x, y + lerp(this.R.x * .5, world.face.h * 1.5, e)]; }
}

const world = {
  W: 390, H: 780, t: 0, ptr: { x: 0, y: 0, t: -9 }, press: new Spring(1, 90, 18), dark: new Spring(0, 90, 19),
  face: { x: 195, y: 90, h: 42, gap: 31 }, ground: WHITE, groundTo: WHITE, mates: [], scene: null, canvas: null, rest: false,
  init(canvas) {
    this.canvas = canvas; this.c = canvas.getContext('2d');
    let last = performance.now();
    const loop = (now) => { requestAnimationFrame(loop); const dt = Math.min(.034, (now - last) / 1000); last = now; if (dt > 0) this.frame(dt); };
    requestAnimationFrame(loop);
  },
  resize(W, H) {
    const d = Math.min(2.5, devicePixelRatio || 1); this.W = W; this.H = H;
    this.canvas.width = Math.round(W * d); this.canvas.height = Math.round(H * d); this.c.setTransform(d, 0, 0, d, 0, 0);
    this.face.x = W / 2;
  },
  /** 近い順にならべて、触れている面（向きと距離）を求める。 */
  contacts(region) {
    const M = this.mates;
    for (const m of M) m.contacts.length = 0;
    const P = this.press.x; if (P < .02) return;
    for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) {
      const a = M[i], b = M[j]; if (a.e.x > .02 || b.e.x > .02 || a.away || b.away) continue;
      const dx = b.x - a.x, dy = b.y - a.y, D = Math.hypot(dx, dy) || 1, ra = a.R.x, rb = b.R.x;
      if (D > (ra + rb) * 1.5) continue;
      const f = clamp((D * D + ra * ra - rb * rb) / (2 * D), D * .12, D * .88), g = 2.5;
      a.contacts.push({ cx: dx / D, cy: dy / D, d: f - g }); b.contacts.push({ cx: -dx / D, cy: -dy / D, d: D - f - g });
    }
    if (region) for (const m of M) {
      if (m.e.x > .02) continue;
      const w = [[-1, 0, m.x - region.x0], [1, 0, region.x1 - m.x], [0, -1, m.y - region.y0], [0, 1, region.y1 - m.y]];
      for (const [cx, cy, d] of w) if (d < m.R.x * 1.6) m.contacts.push({ cx, cy, d: Math.max(8, d) });
    }
  },
  frame(dt) {
    this.t += dt; const c = this.c, S = this.scene; if (!S) return;
    this.press.step(dt); this.dark.step(dt);
    if (S.tick) S.tick(dt);
    if (S.covers) return;
    // 動くものがない画面では、canvas を隠して、体の計算も描画もしない
    const rest = !!S.rest?.(); if (rest !== this.rest) { this.rest = rest; this.canvas.style.visibility = rest ? 'hidden' : ''; }
    if (rest) { this.ground = this.groundTo; this.dark.set(this.dark.t); this.press.set(this.press.t); return; }
    this.contacts(S.region && S.region());
    this.ground = mix(this.ground, this.groundTo, ease(8, dt));
    c.fillStyle = css(this.ground); c.fillRect(0, 0, this.W, this.H);
    if (S.under) S.under(c);
    const order = [...this.mates].sort((a, b) => a.z - b.z || a.e.x - b.e.x);
    for (const m of order) m.update(dt, this.t);
    for (const m of order) m.draw(c);
    if (S.over) S.over(c);
  },
};

/** 輪郭を、100×100 の枠に入る SVG のパスにする。 */
function outline(s, R = 38) {
  const n = 32, P = [], f = (v) => v.toFixed(1);
  for (let i = 0; i < n; i++) { const a = i / n * TAU, r = R * s[Math.round(i / n * N) % N]; P.push([50 + Math.cos(a) * r, 50 + Math.sin(a) * r]); }
  let d = `M${f((P[n - 1][0] + P[0][0]) / 2)} ${f((P[n - 1][1] + P[0][1]) / 2)}`;
  P.forEach((p, i) => { const q = P[(i + 1) % n]; d += `Q${f(p[0])} ${f(p[1])} ${f((p[0] + q[0]) / 2)} ${f((p[1] + q[1]) / 2)}`; });
  return d;
}

/** リストの中などに置く、動かない小さな顔。輪郭と目の位置は本体と同じ。 */
function faceSVG(m, size, mood = m.state) {
  if (m.members) { const L = m.members.slice(0, 4), n = L.length, k = size / (n > 3 ? 2.3 : 2); return `<span class="cluster" style="width:${size}px;height:${size}px">${L.map((id, i) => { const a = i / n * TAU - Math.PI / 2, q = size * .25; return `<i style="left:${size / 2 + Math.cos(a) * q - k / 2}px;top:${size / 2 + Math.sin(a) * q - k / 2}px">${faceSVG(world.mates.find((x) => x.id === id), k, 'idle')}</i>`; }).join('')}</span>`; }
  const d = outline(m.goal);
  const eye = (x) => mood === 'sleep' ? `M${x - 6} 50q6 6 12 0` : mood === 'happy' ? `M${x - 6} 53q6-11 12 0` : `M${x + .8} 44l-1.6 11`;
  if (m.picSrc) { const id = `pc${faceSVG.n = (faceSVG.n || 0) + 1}`; return `<svg class="face" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true"><clipPath id="${id}"><path d="${d}Z"/></clipPath><image href="${m.picSrc}" x="4" y="4" width="92" height="92" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/></svg>`; }
  return `<svg class="face" width="${size}" height="${size}" viewBox="0 0 100 100" aria-hidden="true"><path d="${d}Z" fill="${skin(m.color)}"/><path d="${eye(39)}${eye(61)}" fill="none" stroke="var(--on)" stroke-width="${mood === 'sleep' || mood === 'happy' ? 5 : 9}" stroke-linecap="round"/></svg>`;
}
