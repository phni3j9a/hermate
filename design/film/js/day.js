// 0:40–0:56　8つの画面、月の一日、目の奥の地図。

/* ---------- 1拍に1画面。カメラは盤の上を、右・下・右・上と渡っていく ---------- */
const ROW = [['タスク', 'board', PAL[5]], ['受信トレイ', 'inbox', PAL[0]], ['連携', 'connect', PAL[2]], ['保管庫', 'vault', PAL[3]], ['利用枠', 'limits', PAL[1]], ['モデル', 'model', PAL[4]], ['グループ', 'room', PAL[6]], ['ダーク', 'home', [40, 44, 52]]];
const WAY = [[1, 0], [1, 0], [0, 1], [1, 0], [0, -1], [1, 0], [0, 1], [1, 0]]; // i 枚目に入ってくる向き
const LINK = { eye: null };
scene('row', 39.7, 44.35, {
  init() {
    const s = this; s.P = ROW.map(([w, h], i) => new Rig(s, h, { max: 1.2, seed: 20 + i })); s.w = ROW.map(([w], i) => new Cap(s, w, { x: 0, y: 0, size: Math.min(236, 900 / [...w].length), color: i === 7 ? '#fafafa' : '#383a42', a: 40 + i * .5 - .24, b: 40 + i * .5 + .55, gap: .02, layer: i === 7 ? 'type' : 'typeB', rot: -7, css: 'letter-spacing:-.03em' }));
    ROW.forEach((_, i) => cue(40 + i * .5, 'whip', { i })); cue(43.75, 'dark'); cue(44, 'rise');
  },
  async ready() { for (const [i, p] of this.P.entries()) { p.lay(); boot(p); for (let k = 0; k < 40; k++) await p.tick(); if (i === 7) p.ev(`{ const m = by('luna'); m.state = 'wait'; }`); } },
  /** i 枚目が画面のまんなかから、どれだけ離れているか */
  off(i, t) { const q = (n) => E.io5(span(t, 40 + n * .5 - .16, 40 + n * .5 + .13)); let x = 0, y = 0; const inn = 1 - q(i); x += WAY[i][0] * inn * W; y += WAY[i][1] * inn * H * 1.1; if (i < 7) { const o = q(i + 1); x -= WAY[i + 1][0] * o * W; y -= WAY[i + 1][1] * o * H * 1.1; } else y -= E.in4(span(t, 43.95, 44.25)) * H * 1.3; return [x, y, inn]; },
  async tick(t) {
    for (const [i, p] of this.P.entries()) {
      const a = 40 + i * .5, on = t > a - .2 && t < a + .75; p.on = on; if (!on) continue; const [x, y] = this.off(i, t), u = t - a;
      if (!p.go && u > .02) { p.go = 1; if (i === 7) p.wait = 43.75; else p.top = p.ev(`(() => { const L = [...document.querySelectorAll('#app .scr.on *')].filter((n) => n.scrollHeight > n.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(n).overflowY)); window.__sc = L.sort((a, b) => b.clientHeight - a.clientHeight)[0]; return !!window.__sc; })()`); }
      if (p.top) p.ev(`window.__sc.scrollTop = ${E.io(span(u, .1, .62)) * 190}`); if (p.wait && t >= p.wait) { p.wait = 0; p.ev(`setDark(true); for (const m of mates) m.boing(260);`); }
      p.put({ x: 1370 + x * 1.12 + 30, y: 540 + y, k: 1.12, rot: -7 + ring(u + .05, 2.2, .22) * 7 }); await p.tick();
    }
  },
  draw(t) {
    const c = g0, i = clamp(Math.floor((t - 39.84) / .5), -1, 7), q = E.io5(span(t, 40 + (i) * .5 - .16, 40 + i * .5 + .13));
    if (i >= 1) fillAll(c, ROW[i - 1][2]); if (i >= 0 && q > 0) { c.fillStyle = css(ROW[i][2]); const [dx, dy] = WAY[i], T = TILT; c.beginPath(); if (dx) { const X = W * (1 - q) * 1.14 - 70 * (1 - q) - q * 200, d = T * H / 2; c.moveTo(X + d, 0); c.lineTo(W + 400, 0); c.lineTo(W + 400, H); c.lineTo(X - d, H); } else { const d = T * W / 2, Y = dy > 0 ? lerp(H + d, -d, q) : lerp(-d, H + d, q); c.moveTo(0, Y + d); c.lineTo(W, Y - d); c.lineTo(W, dy > 0 ? H + 400 : -400); c.lineTo(0, dy > 0 ? H + 400 : -400); } c.closePath(); c.fill(); }
    this.w.forEach((w, j) => { const [x, y] = this.off(j, t); w.o.x = 130 + x * .9; w.o.y = 540 - w.o.size * .62 + (w.w || 700) * TILT * .5 + y * .9; });
  },
});

/* ---------- 一日は、月の上。拍ごとに、つぎの予定へ進む ---------- */
const DAYS = [[6.5, 44.75], [8, 45.25], [9.5, 45.75], [12, 46.25], [15, 46.75], [18, 47.25], [19.5, 47.75], [21, 48.25], [23.5, 48.75]];
const STOPS = [3, 4, 5, 7, 8], DIVE = pick(49.15, 47.2), DAWN = pick(3.4, 9.45); // 30秒版で止まる予定、目に飛び込む時刻、はじまりの時刻
if (SHORT) DAYS.splice(0, 9, ...STOPS.map((k, i) => [DAYS[k][0], 44.75 + i * .5]));
scene('today', 43.3, 49.95, {
  init() {
    const s = this; s.R = new Rig(s, 'today', { w: form(800, 450), h: form(450, 800), max: 2.4, bezel: 0, seed: 31 }); s.R.n.style.zIndex = -1; const tint = () => s.ink || '#dcdfe4';
    s.cp = new Cap(s, pick('1日の予定を、\n月の一周で。', form('朝も、\n夜も。', '朝も、夜も。')), { x: form(130, 540), y: form(118, 300), al: form('l', 'c'), size: pick(88, form(132, 138)), a: pick(44.45, 44.3), b: DIVE - .2, tint }); const k = s.k = document.createElement('div'); k.className = 'cap'; k.style.cssText = `font-size:${form(176, 236)}px;letter-spacing:-.04em;line-height:1;visibility:hidden;font-feature-settings:normal`; const l = s.l = document.createElement('div'); l.className = 'cap'; l.style.cssText = 'font-size:42px;font-weight:700;line-height:1;visibility:hidden'; $f('#type').append(k, l); for (const n of [k, l]) s.els.push({ n, drop: () => n.remove() });
    DAYS.forEach(([h], i) => cue(DAYS[i][1], 'hour', { i, h })); cue(DIVE, 'dive'); if (SHORT) cue(44, 'rise');
  },
  async ready() {
    const R = this.R; R.put({ x: W / 2, y: H / 2, k: 2.4 }); R.lay(); boot(R);
    R.ev(`{ const st = document.createElement('style'); st.textContent = '#s-today .top, #tdCard, #tdBlank { opacity: 0 !important } #dock, #bar { display: none !important }'; document.head.append(st); EVENTS.at(-1).m = 'research'; window.__top = ${form(520, 870)}; today.geo = () => ({ cx: ${form(400, 225)}, cy: window.__top + td.R, top: window.__top }); td.held = true; td.goal = null; td.v = 0;
      window.__h = ${DAWN}; const D0 = Date, d0 = +new Date('2027-01-15T00:00:00'); window.Date = class extends D0 { constructor(...a) { if (a.length) super(...a); else super(d0 + window.__h * 36e5); } static now() { return d0 + window.__h * 36e5; } }; day.key = ''; layDay(); td.rot = posOf(${DAWN}); ${SHORT ? `SKY.find((q) => q[0] === 9.5)[1] = ${JSON.stringify(spread(rgb(PALETTE[0])))};` : ''} }`); // 30秒版の朝は、直前の舞台と同じ色から
    this.pos = R.ev(`JSON.stringify([posOf(${DAWN}), ...EVENTS.map((e) => e.p)${SHORT ? `.filter((_, i) => [${STOPS}].includes(i))` : ''}])`); this.pos = JSON.parse(this.pos); for (let i = 1; i < this.pos.length; i++) while (this.pos[i] < this.pos[i - 1]) this.pos[i] += 24;
    for (let i = 0; i < 60; i++) await R.tick();
  },
  async tick(t) {
    const s = this, R = s.R, P = s.pos, T = [44.1, ...DAYS.map((d) => d[1])]; let p = P[0]; for (let i = 1; i < P.length; i++) if (t > T[i - 1]) { const q = span(t, T[i - 1] + (i > 1 ? .06 : 0), T[i]); p = lerp(P[i - 1], P[i], q < 1 ? lerp(q, E.io(q), .8) : 1); }
    const up = spring(t - 43.98, 1.5, .55); R.ev(`td.rot = ${p % 24}; window.__h = hourAt(${p % 24}); window.__top = ${lerp(form(560, 910), form(252, 470), up)};`); await R.tick();
    // 目の位置を、つぎの場面へわたす
    const e = JSON.parse(R.ev(`(() => { const m = by('research'), [x, y] = m.eyeAt(), k = m.eyeK.x, r = m.R.x, a = m.rot.x, g = r * .27 * k, ox = m.gx.x * r * .13 + g, oy = m.gy.x * r * .13 * .8; return JSON.stringify({ x: x + ox * Math.cos(a) - oy * Math.sin(a), y: y + ox * Math.sin(a) + oy * Math.cos(a), h: r * .36 * k, w: r * .135 * k, a: a + .12 }); })()`));
    if (t < DIVE + .01) s.e = e; const z = E.in(span(t, DIVE, DIVE + pick(.8, .55))), k = lerp(2.4, 7.5, z), q = E.io(span(t, DIVE, DIVE + pick(.6, .5))), rx = R.w / 2, ry = R.h / 2, ex = W / 2 + (s.e.x - rx) * 2.4, ey = H / 2 + (s.e.y - ry) * 2.4, fx = lerp(ex, W / 2, q), fy = lerp(ey, H / 2, q); R.put({ x: fx - (s.e.x - rx) * k, y: fy - (s.e.y - ry) * k, k }); LINK.eye = { x: fx, y: fy, w: s.e.w * k, h: s.e.h * k, a: s.e.a };
    const i = clamp(Math.floor((43.34 + .16 - t) * -1), 0, 1); s.ink = R.ev(`lum(world.ground) > .5`) ? '#383a42' : '#dcdfe4'; s.txt = R.ev(`$('#clock').textContent`); s.ttl = R.ev(`EVENTS[td.foc]?.t || ''`); R.on = t > 43.34;
    const w = E.io5(span(t, 43.34, 43.63)), X = W * (1 - w) * 1.14 - 70 * (1 - w) - w * 200, d = TILT * H / 2, L = (x) => (x - 960) / 2.4 + 400; R.n.style.clipPath = w < 1 ? `polygon(${L(X + d)}px 0,${L(W + 400)}px 0,${L(W + 400)}px 450px,${L(X - d)}px 450px)` : 'none';
  },
  draw(t) {
    const s = this, a = spring(t - 44.55, 2.4, .55), out = E.in(span(t, DIVE - .15, DIVE + .1)); for (const n of [s.k, s.l]) { n.style.visibility = t > 44.55 && out < 1 ? 'visible' : 'hidden'; n.style.color = s.ink; n.style.opacity = clamp((t - 44.55) / .1, 0, 1) * (1 - out); }
    if (s.k.textContent !== s.txt) s.k.textContent = s.txt; if (s.ttl !== s.was) { s.was = s.ttl; s.at = t; s.l.textContent = s.ttl; } const b = spring(t - (s.at || 0), 3, .5);
    if (SHORT) { s.l.style.visibility = 'hidden'; s.ink2(t); }
    s.k.style.transform = `translate(${form(1790 - s.k.offsetWidth, 540 - s.k.offsetWidth / 2)}px,${form(118, 486) + (1 - a) * 90 - out * 60}px)`; s.l.style.transform = `translate(${1782 - s.l.offsetWidth + (1 - b) * 40}px,${310 + (1 - a) * 90 - out * 60}px)`;
  },
  /** 30秒版：目の墨が、そのまま画面ぜんたいに広がる。つぎの場面で、一筆の線になる */
  ink2(t) { const e = LINK.eye, g = E.in(span(t, DIVE + .06, DIVE + .53)); if (!e || g <= 0) return; const S = 1 + g * 60, w = e.w * S, h = e.h * S, c = g1; c.save(); c.translate(e.x, e.y); c.rotate(e.a * (1 - g)); c.fillStyle = css(INKC); c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, w / 2); c.fill(); c.restore(); }
});

/* ---------- 目の奥に、記憶の地図 ---------- */
const GROW = [52, 40, 34, 27, 22, 16, 13, 11, 9, 8, 6, 3, 2, 1]; // 古い記憶から順に、八分音符で1つずつ
scene('memory', 49.1, 56.12, {
  init() {
    const s = this; s.R = new Rig(s, 'mem', { w: 1280, h: 720, max: 1.5, bezel: 0, seed: 41 }); $f('.clip', s.R.n).style.background = s.R.f.style.background = '#1b1e24'; const o = { x: 140, size: 96, color: '#fafafa' };
    new Cap(s, '目の奥に、\n記憶の地図。', { ...o, y: 420, a: 50.45, b: 53 }); new Cap(s, '重ねた仕事が、\n年輪になる。', { ...o, y: 420, a: 53.35, b: 55.35 });
    GROW.forEach((d, i) => cue(50.5 + i * .25, 'star', { i })); cue(55.5, 'bloom');
  },
  async ready() {
    const R = this.R; R.put({ x: 960, y: 540, k: 1.5 }); R.lay(); boot(R);
    R.ev(`{ const st = document.createElement('style'); st.textContent = '#app { background: #1b1e24 !important } #memTop, #memFoot, #memNodes, #dock, #bar { display: none !important }'; document.head.append(st); const P = Mem.proj; Mem.proj = function (...a) { const p = P.apply(this, a); p.x += window.__dx || 0; return p; }; const ft = Mem.c.fillText.bind(Mem.c), fr = Mem.c.fillRect.bind(Mem.c); Mem.c.fillText = (...a) => { if (Mem.zoom > .8) ft(...a); }; Mem.c.fillRect = (x, y, w, h) => { if (w > 300 || Mem.zoom > .8) fr(x, y, w, h); }; }`);
    for (let i = 0; i < 150; i++) await R.tick(); R.ev(`Mem.held = true; Mem.vy = 0; Mem.zoom = .012; Mem.core.R.set(.3); Mem.core.r.fill(3); Mem.cut = 95; Mem.cutS.set(95); for (const n of Mem.nodes) n.show.set(0); Mem.cyy = 360;`);
  },
  async tick(t) {
    const R = this.R, T = GROW.map((_, i) => 50.5 + i * .25); let cut = 95; GROW.forEach((d, i) => { if (t >= T[i] - 1e-6) cut = d - .4; });
    const zoom = keys(t, [[49.45, .012], [51.7, 1.42, (q) => E.out5(q)], [55.3, 1.62, E.soft], [56, 2.6, E.in]]), pitch = keys(t, [[49.5, 1.5], [51.8, .62, E.io], [54.8, 1.02, E.soft]]), yaw = .2 + (t - 49.1) * .3 + E.out(span(t, 49.1, 51.6)) * 1.5;
    R.ev(`Mem.zoom = ${zoom}; Mem.pitch = ${pitch}; Mem.yaw = ${yaw}; Mem.cut = ${cut}; Mem.cutS.set(${cut}); Mem.cyy = 362; window.__dx = ${keys(t, [[49.6, 0], [51.2, 225, E.io]])};`); await R.tick();
    if (t < 55.5) this.st = R.out(...R.ev(`(() => { const n = Mem.nodes.find((q) => q.days === 1); return [n.p.x, n.p.y]; })()`));
    // 目の形のまま、奥が見えてくる
    const e = LINK.eye, g = E.in(span(t, 49.3, 49.95)); R.on = true; if (e && t < 50.02) { const S = 1 + g * 46, w = e.w * S, h = (e.h - e.w) * S * .5 + 1e-3, a = e.a * (1 - g * .4), L = (x, y) => `${((x - 960) / 1.5 + 640).toFixed(2)} ${((y - 540) / 1.5 + 360).toFixed(2)}`, r = w / 2, sn = Math.sin(a), cs = Math.cos(a), p = (x, y) => L(e.x + x * cs - y * sn, e.y + x * sn + y * cs), rr = (r / 1.5).toFixed(2); R.n.style.clipPath = `path("M${p(-r, -h)} A${rr} ${rr} 0 0 1 ${p(r, -h)} L${p(r, h)} A${rr} ${rr} 0 0 1 ${p(-r, h)} Z")`; } else R.n.style.clipPath = 'none';
  },
  draw(t) {
    if (t < 55.5) return; const q = E.in(span(t, 55.5, 55.98)), [x, y] = this.st, c = g1, z = 16 + q * 2100; c.save(); c.translate(lerp(x, 960, E.io(q)), lerp(y, 540, E.io(q))); c.rotate(Math.PI / 4 + q * .6); c.fillStyle = '#fafafa'; c.beginPath(); c.roundRect(-z, -z, z * 2, z * 2, z * .36); c.fill(); c.restore();
  },
});
