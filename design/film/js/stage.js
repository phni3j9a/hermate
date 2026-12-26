// 舞台：時間、動きの式、文字、端末、指。場面はこの上で演じる。
const Q = new URLSearchParams(location.search), DSF = +(Q.get('dsf') || 1);
/** 30秒版（?cut=30）。同じ場面を、短い台本と速さの表（short.js）で演じる */
const SHORT = Q.get('cut') === '30', pick = (full, short) => SHORT ? short : full;
/** 縦長（?cut=30&size=tall）。時間も音も30秒版と同じで、置き場所だけを変える。言葉は、投稿アプリの部品に隠れない高さ（288〜1248）に置く */
const TALL = SHORT && Q.get('size') === 'tall', form = (wide, tall) => TALL ? tall : wide;
const FPS = 60, DT = 1 / FPS, W = form(1920, 1080), H = form(1080, 1920), BEAT = .5; // 120 BPM。1拍 = 30フレーム
if (TALL) { document.documentElement.style.setProperty('--w', W + 'px'); document.documentElement.style.setProperty('--h', H + 'px'); }
/** いま演じている1コマ。速さが変わっても、合図を取りこぼさないように、前のコマとのあいだで見る */
const STEP = { t: 0, prev: 0, ms: 1000 / FPS }, hit = (q) => { const r = Math.round(q * FPS) / FPS; return STEP.prev + 1e-6 < r && r <= STEP.t + 1e-6; };
const $f = (q, r = document) => r.querySelector(q);
const c0 = $f('#c0'), c1 = $f('#c1'), g0 = c0.getContext('2d'), g1 = c1.getContext('2d');
for (const c of [c0, c1]) { c.width = W * DSF; c.height = H * DSF; }
Object.assign(world, { W, H });

/* ---------- 動きの式。すべて時刻だけで決まる ---------- */
const span = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const E = {
  in: (q) => q * q * q, out: (q) => 1 - (1 - q) ** 3, io: (q) => q < .5 ? 4 * q ** 3 : 1 - (-2 * q + 2) ** 3 / 2,
  soft: (q) => q * q * (3 - 2 * q), out5: (q) => 1 - (1 - q) ** 5, in4: (q) => q ** 4, expo: (q) => q >= 1 ? 1 : 1 - 2 ** (-10 * q), inExpo: (q) => q <= 0 ? 0 : 2 ** (10 * q - 10),
  io5: (q) => q < .5 ? 16 * q ** 5 : 1 - (-2 * q + 2) ** 5 / 2,
};
/** 0→1 へ、行きすぎて戻るばね。f=1秒あたりの揺れ、z=収まりやすさ */
const spring = (t, f = 2.2, z = .42) => { if (t <= 0) return 0; const w = f * TAU, d = w * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + z * w / d * Math.sin(d * t)); };
/** 打たれて揺れ、0 に戻る */
const ring = (t, f = 3, z = .16) => t <= 0 ? 0 : Math.exp(-z * f * TAU * t) * Math.sin(f * TAU * t);
const keys = (t, L) => { if (t <= L[0][0]) return L[0][1]; for (let i = 1; i < L.length; i++) if (t < L[i][0]) return lerp(L[i - 1][1], L[i][1], (L[i][2] || E.io)(span(t, L[i - 1][0], L[i][0]))); return L.at(-1)[1]; };
const mul = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const PAL = PALETTE.map(rgb), pale = (c, k = .7) => mix(c, WHITE, k), TILT = Math.tan(7 * Math.PI / 180);
const BLUE = PAL[0], CORAL = PAL[5], SAND = PAL[1], WISTERIA = PAL[3], INKC = rgb('#383A42'), MOONLIT = rgb('#DCDFE4');

/* ---------- 音の合図。score.py が読む ---------- */
const CUES = []; const cue = (t, k, o = {}) => { CUES.push({ t: +t.toFixed(4), k, ...o }); };

/* ---------- 場面 ---------- */
const SCENES = [];
/** a〜b 秒のあいだ演じる。中の乱数は場面ごとに独立しているので、どの場面から撮り始めても同じ絵になる。 */
const scene = (id, a, b, o) => { const s = { id, a, b, rigs: [], els: [], rnd: mul([...id].reduce((q, c) => q * 31 + c.charCodeAt(0) | 0, 7)), ...o }; SCENES.push(s); return s; };

/* ---------- 文字 ---------- */
class Cap {
  /** x, y は al で決まる基準点（l=左端, c=中央）。y は一行目の上端 */
  constructor(s, text, o) {
    this.o = { x: 160, y: 400, size: 96, al: 'l', color: '#383a42', gap: .024, a: 0, b: 1e9, layer: 'type', lh: 1.24, ...o }; this.s = s; s.els.push(this);
    const n = this.n = document.createElement('div'); n.className = 'cap'; n.style.cssText = `font-size:${this.o.size}px;color:${this.o.color};line-height:${this.o.lh};text-align:${this.o.al === 'c' ? 'center' : 'left'};${this.o.css || ''}`; let i = 0; this.ch = [];
    for (const l of text.split('\n')) { const L = document.createElement('span'); L.className = 'ln'; for (const c of l) { const q = document.createElement('span'); q.className = 'ch'; q.textContent = c; L.append(q); this.ch.push({ n: q, i: i++ }); } n.append(L); }
    n.style.visibility = 'hidden'; $f('#' + this.o.layer).append(n);
  }
  draw(t) {
    const o = this.o, on = t >= o.a && t < o.b + .5; this.n.style.visibility = on ? 'visible' : 'hidden'; if (!on) return;
    this.w ||= this.n.offsetWidth; const x = o.x - (o.al === 'c' ? this.w / 2 : 0) + (o.dx?.(t) || 0), y = o.y + (o.dy?.(t) || 0); this.n.style.transform = `translate(${x}px,${y}px)${o.rot ? ` rotate(${o.rot}deg)` : ''}${o.k ? ` scale(${o.k(t)})` : ''}`;
    if (o.tint) this.n.style.color = o.tint(t);
    const m = this.ch.length;
    for (const c of this.ch) {
      const q = t - o.a - c.i * o.gap, k = spring(q, 2.5, .5), z = clamp(q / .07, 0, 1), u = E.in(span(t, o.b + c.i * Math.min(.008, .16 / m), o.b + .2 + c.i * Math.min(.008, .16 / m)));
      c.n.style.opacity = z * (1 - u); c.n.style.transform = `translateY(${((1 - k) * .55 + u * .5) * o.size}px) rotate(${(1 - k) * 9 - u * 8}deg) scale(${lerp(.7, 1, k)},${lerp(1.35, 1, k) * (1 - u * .4)})`;
    }
  }
  drop() { this.n.remove(); }
}

/* ---------- 端末 ---------- */
class Rig {
  constructor(s, hash, o = {}) {
    this.o = { w: 402, h: 874, at: '2027-01-15T09:41:00', max: 1.1, bezel: 1, r: 54, ...o }; Object.assign(this, { x: 0, y: 0, k: 1, rot: 0, w: this.o.w, h: this.o.h, bz: this.o.bezel, r: this.o.r, on: true, live: true }); s.rigs.push(this); this.s = s;
    const n = this.n = document.createElement('div'); n.className = 'rig'; n.innerHTML = '<div class="side"></div><div class="bez"></div><div class="clip"><iframe></iframe></div>'; $f('#rigs').append(n); n.style.visibility = 'hidden';
    this.f = $f('iframe', n); this.f.style.width = this.w + 'px'; this.f.style.height = this.h + 'px';
    this.ready = new Promise((ok) => { this.f.onload = async () => { this.win = this.f.contentWindow; await this.win.document.fonts.ready; ok(); }; });
    this.f.src = `/design/mock/index.html?at=${this.o.at}&dpr=${DSF * this.o.max}&seed=${this.o.seed || 7}#${hash}`;
  }
  ev(code) { return this.win.eval(code); }
  async tick(ms = STEP.ms) { if (this.live) await this.win.__clock.tick(ms); }
  /** 中心 (x, y)、倍率 k、傾き rot（度） */
  put(o) { Object.assign(this, o); }
  lay() {
    const n = this.n, { x, y, k, rot, w, h, bz, r } = this, b = 11 * bz; n.style.visibility = this.on ? 'visible' : 'hidden'; if (!this.on) return;
    n.style.transform = `translate(${x}px,${y}px) rotate(${rot}deg) scale(${k}) translate(${-w / 2}px,${-h / 2}px)`; const f = this.f.style; if (f.width !== w + 'px') f.width = w + 'px'; if (f.height !== h + 'px') f.height = h + 'px';
    const [side, bez, clip] = n.children, R = r * Math.min(1, bz); Object.assign(clip.style, { width: w + 'px', height: h + 'px', borderRadius: R + 'px' });
    bez.style.cssText = `left:${-b}px;top:${-b}px;width:${w + b * 2}px;height:${h + b * 2}px;border-radius:${R + b}px;background:#21252b;opacity:${bz > .01 ? 1 : 0}`;
    side.style.cssText = `left:${-b}px;top:${-b}px;width:${w + b * 2}px;height:${h + b * 2}px;border-radius:${R + b}px;transform:translate(${9 * bz}px,${12 * bz}px);background:${this.shade || 'rgba(33,37,43,.34)'};opacity:${bz > .01 ? 1 : 0}`;
  }
  /** アプリの中の座標 → 舞台の座標 */
  out(x, y) { const a = this.rot * Math.PI / 180, dx = (x - this.w / 2) * this.k, dy = (y - this.h / 2) * this.k; return [this.x + dx * Math.cos(a) - dy * Math.sin(a), this.y + dx * Math.sin(a) + dy * Math.cos(a)]; }
  /** 部品のまんなか（アプリの中の座標） */
  mid(q, fx = .5, fy = .5) { const n = this.win.document.querySelector(q); if (!n) return null; const r = n.getBoundingClientRect(); return [r.left + r.width * fx, r.top + r.height * fy]; }
  /** 本物の指の出来事を送る。画面の側は、人が触れたときと同じコードで動く */
  poke(type, x, y, target) {
    const n = target ? this.win.document.querySelector(target) : this.win.document.elementFromPoint(x, y); if (!n) return; const o = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0 };
    this.win.Element.prototype.setPointerCapture = () => {}; if (type === 'click') n.dispatchEvent(new this.win.MouseEvent('click', { ...o, detail: 1 })); else n.dispatchEvent(new this.win.PointerEvent(type, o));
  }
  drop() { this.n.remove(); }
}

/** 端末の中の部品を、見た目ごと写しとって舞台に置く。端末から飛び出させるときに使う */
function lift(rig, q) {
  const V = rig.win, src = V.document.querySelector(q), r = src.getBoundingClientRect(), wear = (n, cs) => { for (const p of cs) n.style.setProperty(p, cs.getPropertyValue(p)); n.style.transition = n.style.animation = 'none'; };
  const copy = (a) => { const n = document.createElement(a.tagName === 'BUTTON' ? 'div' : a.tagName); wear(n, V.getComputedStyle(a)); for (const w of ['::before', '::after']) { const cs = V.getComputedStyle(a, w), t = cs.getPropertyValue('content'); if (t === 'none' || t === 'normal') continue; const s = document.createElement('span'); wear(s, cs); s.textContent = t.replace(/^"|"$/g, ''); w === '::before' ? n.prepend(s) : n.append(s); s.dataset.w = w; } const after = [...n.children].find((c) => c.dataset.w === '::after'); for (const c of a.childNodes) { const k = c.nodeType === 3 ? document.createTextNode(c.data) : c.nodeType === 1 ? copy(c) : null; if (k) after ? n.insertBefore(k, after) : n.append(k); } return n; };
  const n = copy(src); Object.assign(n.style, { position: 'absolute', left: 0, top: 0, margin: 0, width: r.width + 'px', height: r.height + 'px', opacity: 1, transform: 'none', transformOrigin: '50% 50%', boxShadow: 'none', animation: 'none' }); $f('#type').append(n); src.style.visibility = 'hidden'; const [x, y] = rig.out(r.left + r.width / 2, r.top + r.height / 2);
  return { n, x, y, w: r.width, h: r.height, k: rig.k, put(x, y, k, rot) { n.style.transform = `translate(${x - r.width / 2}px,${y - r.height / 2}px) rotate(${rot}deg) scale(${k})`; }, drop() { n.remove(); } };
}
/** のみこんだところから、体の中をひろがる波 */
function gulpWave(c, x, y, u, body, tint) { for (const [d, a] of [[0, .34], [.09, 0]]) { const q = clamp((u - d) / .75, 0, 1); if (q <= 0) continue; c.fillStyle = css(mix(body, tint, a * (1 - q))); c.beginPath(); c.arc(x, y, E.out(q) * 1900, 0, TAU); c.fill(); } }
/** 舞台の大きな口 */
function maw(c, F, o) { if (o < .02) return; c.fillStyle = css(INKC); c.beginPath(); c.ellipse(F.x, F.y + F.h * 1.5, F.h * .74 * (.35 + .65 * o), F.h * .7 * o, 0, 0, TAU); c.fill(); }

/* ---------- 指 ---------- */
const finger = { x: 0, y: 0, a: 0, k: 1, down: 0, rip: -9, ink: true };
function drawFinger(c, t) {
  const f = finger, u = t - f.rip; if (u >= 0 && u < .6) { const q = u / .6; c.beginPath(); c.arc(f.rx, f.ry, 30 + E.out(q) * 74, 0, TAU); c.lineWidth = 7 * (1 - q); c.strokeStyle = css(f.ink ? INKC : WHITE, .55 * (1 - q)); c.stroke(); }
  if (f.a < .01) return; const r = 34 * lerp(1.12, .86, f.down) * f.k; c.save(); c.globalAlpha = f.a;
  c.beginPath(); c.arc(f.x, f.y, r + 5, 0, TAU); c.fillStyle = 'rgba(255,255,255,.55)'; c.fill(); c.beginPath(); c.arc(f.x, f.y, r, 0, TAU); c.fillStyle = 'rgba(56,58,66,.72)'; c.fill(); c.restore();
}
const tapRip = (t) => { finger.rip = t; finger.rx = finger.x; finger.ry = finger.y; };

/* ---------- 舞台の大きなエージェント ---------- */
/** 端末のうしろから広がって、舞台ぜんたいがその体になる */
function giant(color, face, o = {}) { const m = new Mate({ id: 'g', color, face, state: 'idle', ...o }); m.nextBlink = 1e9; m.awake = true; m.R.set(60); m.r.fill(60); return m; }
/** アプリの中の本人の表情を、舞台の大きな顔にもうつす */
function mirror(m, q, rig, o = {}) {
  m.wide.t = q.wide.x; m.mouth.t = q.mouth.t; if (q.happyUntil > rig.win.eval('world').t) m.happyUntil = world.t + .1; m.stuck = q.stuck; if (rig.win.eval('world').t - q.blink < .02 && m.blink < world.t - .2) m.blink = world.t;
  if (o.look !== false && q.look) { const [x, y] = rig.out(q.look.x, q.look.y); m.look = { x, y }; } else if (o.look !== false) m.look = null;
}
/** 舞台の上の全員を1フレーム進めて描く */
function playMates(L, dt, c) { const was = world.mates; world.mates = L; for (const m of L) m.update(dt, world.t); if (c) for (const m of [...L].sort((a, b) => a.z - b.z || a.e.x - b.e.x)) m.draw(c); world.mates = was; }
const fillAll = (c, col) => { c.fillStyle = css(col); c.fillRect(-W, -H, W * 3, H * 3); };
/** 7° 傾いた境目で、上下に塗り分ける */
const halves = (c, cy, up, low) => { fillAll(c, up); const d = TILT * W / 2; c.fillStyle = css(low); c.beginPath(); c.moveTo(0, cy + d); c.lineTo(W, cy - d); c.lineTo(W, H + 400); c.lineTo(0, H + 400); c.closePath(); c.fill(); };
const PATHS = new Map(), P2 = (d) => { let p = PATHS.get(d); if (!p) PATHS.set(d, p = new Path2D(d)); return p; };
