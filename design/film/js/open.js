// 0:00–0:12　夜の PC の中で待つエージェントと、ロゴが生まれるまで。

const boxed = (m, x0, y0, x1, y1) => { m.contacts = [[-1, 0, m.x - x0], [1, 0, x1 - m.x], [0, -1, m.y - y0], [0, 1, y1 - m.y]].map(([cx, cy, d]) => ({ cx, cy, d: Math.max(8, d) })); };
const SKYF = [[0, [30, 34, 44]], [4.6, [62, 68, 81]], [6, [243, 200, 190]], [17.2, [240, 214, 170]], [18.4, [238, 188, 177]], [19.4, [120, 104, 132]], [20.2, [52, 58, 78]], [22, [30, 34, 44]], [24, [30, 34, 44]]];
const skyF = (h) => { h = ((h % 24) + 24) % 24; for (let i = 1; i < SKYF.length; i++) if (h <= SKYF[i][0]) return mix(SKYF[i - 1][1], SKYF[i][1], (h - SKYF[i - 1][0]) / (SKYF[i][0] - SKYF[i - 1][0])); return SKYF[0][1]; };
const clockOf = (h) => { h = ((h % 24) + 24) % 24; const m = Math.floor(h * 60) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const CRATER = Array.from({ length: 12 }, (_, i) => [i * 2.4, 12 + (i * 23) % 46, 4 + (i * 7) % 9]);
/** アプリの「今日」と同じ、三日月の影がついた月 */
function moon(c, x, y, R, turn = 0, dim = [30, 34, 44], k = .1) {
  c.save(); c.beginPath(); c.arc(x, y, R, 0, TAU); c.fillStyle = css(mix([200, 203, 210], dim, .28)); c.fill(); c.clip(); c.beginPath(); c.arc(x - R * .1, y - R * .06, R, 0, TAU); c.fillStyle = css(mix([246, 246, 248], dim, k)); c.fill();
  for (const [a, r, s] of CRATER) { const q = a + turn, X = x + Math.sin(q) * r * R / 64, Y = y - Math.cos(q) * r * R / 64, S1 = s * R / 64; c.fillStyle = css(mix([224, 226, 231], dim, k)); c.beginPath(); c.arc(X, Y, S1, 0, TAU); c.fill(); }
  c.restore();
}
const rr = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };
/** モニター。bulge で画面が手前にふくらむ。中身は inner(c, x, y, w, h) で描く */
const MON = { x: 580, y: 236, w: 760, h: 475 };
function monitor(c, o, inner) {
  const { x, y, w, h } = o, b = o.bulge || 0, f = 16, dk = o.dark ?? 1, body = mix(rgb('#3d424d'), rgb('#15181d'), dk), side = mix(rgb('#2a2e36'), rgb('#0d0f13'), dk);
  // 台
  c.fillStyle = css(side); c.beginPath(); c.moveTo(x + w / 2 - 62, y + h); c.lineTo(x + w / 2 + 62, y + h); c.lineTo(x + w / 2 + 78, y + h + 92); c.lineTo(x + w / 2 - 78, y + h + 92); c.fill(); rr(c, x + w / 2 - 170, y + h + 82, 340, 24, 12); c.fillStyle = css(body); c.fill();
  const path = (e, dx = 0, dy = 0) => { const X0 = x - e + dx, Y0 = y - e + dy, X1 = x + w + e + dx, Y1 = y + h + e + dy, r = 26 + e, q = b * 1.0; c.beginPath(); c.moveTo(X0 + r, Y0); c.quadraticCurveTo((X0 + X1) / 2, Y0 - q, X1 - r, Y0); c.quadraticCurveTo(X1, Y0, X1, Y0 + r); c.quadraticCurveTo(X1 + q, (Y0 + Y1) / 2, X1, Y1 - r); c.quadraticCurveTo(X1, Y1, X1 - r, Y1); c.quadraticCurveTo((X0 + X1) / 2, Y1 + q, X0 + r, Y1); c.quadraticCurveTo(X0, Y1, X0, Y1 - r); c.quadraticCurveTo(X0 - q, (Y0 + Y1) / 2, X0, Y0 + r); c.quadraticCurveTo(X0, Y0, X0 + r, Y0); c.closePath(); };
  path(f, 9, 12); c.fillStyle = css(side); c.fill(); path(f); c.fillStyle = css(body); c.fill();
  c.save(); path(0); c.clip(); inner(c, x, y, w, h); c.restore();
}
const LOGS = ['予定表で金曜の夜の空きを確認', '天気を確認', '招待先を記憶から検索'];
const KNOCK = [6.75, 7.25, 7.5, 7.75];

scene('night', 0, 8.3, {
  init() {
    const s = this; s.m = giant(PALETTE[0], 'sora'); s.m.e.set(1); s.m.sleep.set(1); s.m.eyeInk = MOONLIT; s.m.glance.t = 1e9;
    s.bod = giant(PALETTE[0], 'sora'); s.bod.R.set(10); s.bod.r.fill(10); s.bod.eyeUp.set(0); s.bod.eyeK.set(1);
    if (!SHORT) new Cap(s, 'エージェントは、あなたの PC で働く。', { x: 960, y: 930, size: 64, al: 'c', color: '#DCDFE4', a: 2.5, b: 4.05 });
    if (!SHORT) new Cap(s, 'でも、あなたは席を離れる。', { x: 960, y: 930, size: 64, al: 'c', color: '#DCDFE4', a: 4.5, b: 6.4 });
    cue(.5, 'open'); cue(1, 'blink'); cue(1.25, 'look', { p: -1 }); cue(1.75, 'look', { p: 1 }); cue(2, 'pull'); LOGS.forEach((_, i) => cue(2.75 + i * .375, 'log', { i })); cue(4, 'switch'); cue(4.12, 'door'); cue(4.75, 'card'); cue(4.75, 'lapse'); KNOCK.forEach((t, i) => cue(t, 'knock', { i })); cue(7.93, 'burst');
  },
  h: (t) => keys(t, [[2, 18.2], [4, 18.7, (q) => q], [4.7, 19.1, (q) => q], [6.5, 25.2, E.io]]),
  tick(t, dt) {
    const s = this, m = s.m; world.face = s.F = { x: MON.x + MON.w / 2, y: MON.y + lerp(190, 150, E.io(span(t, 2.55, 2.9))), h: 58, gap: 43 };
    m.dozing = t < .5; if (hit(.5)) m.wide.v = 14; for (const b of [1, 1.12, 3.2, 5.3]) if (hit(b)) m.blink = t;
    const g = (x, y) => ({ x: s.F.x + x, y: s.F.y + y }), work = t > 2.6 && t < 4;
    m.look = t < 1.25 ? g(0, 0) : t < 1.75 ? g(-600, 0) : t < 2.2 ? g(600, 0) : work ? g(Math.sin(t * 7.5) * 260, 190) : t < 4.55 && t >= 4 ? g(-900, 30) : t > 4.75 && t < 5.2 ? g(0, 260) : t < 6.4 && t >= 5.2 ? g(Math.sin(t * 1.4) * -700, -40) : g(0, 0);
    m.wide.t = t > 4 && t < 4.5 ? 1.3 : t > 6.5 ? 1 : 0; m.stuck = t > 5 && t < 6.45; m.eyeB = 1; m.update(dt, t);
    // 画面の中で体がふくらみ、ガラスを内側から押す
    const b = s.bod; b.x = MON.x + MON.w / 2; b.y = MON.y + MON.h / 2 + 10; b.R.t = t < 6.75 ? 4 : t < 7.25 ? 190 : t < 7.5 ? 270 : t < 7.75 ? 350 : 460; const pr = world.press.x; world.press.x = 1; boxed(b, MON.x + 6, MON.y + 6, MON.x + MON.w - 6, MON.y + MON.h - 6); for (const k of KNOCK) if (hit(k)) { b.boing(500); b.wide.v = 16; } b.look = g(0, 60); b.update(dt, t); world.press.x = pr;
  },
  draw(t) {
    const c = g0, s = this, h = s.h(t), lamp = t < 4 ? 1 : clamp(1 - (t - 4) / .06, 0, 1), day = clamp((20.2 - h) / 1.8, 0, 1), lit = Math.max(lamp * .92, day * .32) * E.out(span(t, 1.7, 2.6)) + 0, warm = rgb('#6b5f63'), wall = mix(rgb('#1a1d24'), warm, lit), z = keys(t, [[1.9, form(4.4, 5.2)], [3.1, form(1, .92), E.io5], [6.6, form(1.05, .97), E.soft], [7.9, 1.3, E.in], [8, 1.9, E.in]]);
    const kn = KNOCK.reduce((a, k, i) => a + ring(t - k, 6, .1) * (5 + i * 5), 0), focusY = lerp(MON.y + 190, form(540, 620), E.io5(span(t, 1.9, 3.1)));
    c.save(); c.translate(W / 2, H / 2 + kn * .6); c.scale(z, z); c.translate(-960, -lerp(focusY, MON.y + MON.h / 2, E.in(span(t, 6.6, 8)))); fillAll(c, wall);
    // ランプの明かり
    if (lamp > 0 && lit > 0) for (const [r, a] of [[520, .1], [360, .12], [210, .16]]) { c.beginPath(); c.arc(form(330, 500), form(560, 575), r, 0, TAU); c.fillStyle = css(rgb('#f3d9a6'), a * lamp * lit); c.fill(); }
    // 開いた扉の光が、細くなって消える
    const door = t < 4.12 ? 1 : 1 - E.io(span(t, 4.12, 4.55)); if (door > 0) { const x = form(0, 370), y0 = form(-200, -400), y1 = form(1100, 1700); c.fillStyle = css(rgb('#f6e3bd'), .2 * lit + .16); c.beginPath(); c.moveTo(x, y0); c.lineTo(x + 178 * door, y0); c.lineTo(x + form(120, 84) * door, y1); c.lineTo(x, y1); c.fill(); }
    // 窓
    const wx = form(1450, 1090), wy = form(120, -252), ww = 330, wh = form(420, 390), sk = skyF(h), fr = mix(rgb('#2c313b'), rgb('#d8cfc8'), lit); rr(c, wx - 18 + 7, wy - 18 + 9, ww + 36, wh + 36, 34); c.fillStyle = css(mix(fr, [0, 0, 0], .3)); c.fill(); rr(c, wx - 18, wy - 18, ww + 36, wh + 36, 34); c.fillStyle = css(fr); c.fill(); c.save(); rr(c, wx, wy, ww, wh, 20); c.clip(); c.fillStyle = css(sk); c.fillRect(wx, wy, ww, wh);
    const nt = clamp((h - 19.3) / 1.4, 0, 1); for (let i = 0; i < 26; i++) { c.globalAlpha = nt * (.4 + .4 * Math.sin(t * 5 + i * 3)); c.fillStyle = '#fff'; c.beginPath(); c.arc(wx + (i * 137 % ww), wy + ((i * 89 + h * 9) % wh), 1.2 + i % 3 * .6, 0, TAU); c.fill(); } c.globalAlpha = 1;
    const mq = span(h, 18.9, 27.2); moon(c, wx + lerp(-70, ww + 60, mq), wy + 300 - Math.sin(mq * Math.PI) * 180, 52, h * .25, sk, .06); c.restore(); c.fillStyle = css(fr); c.fillRect(wx + ww / 2 - 6, wy, 12, wh); c.fillRect(wx, wy + wh * .5 - 6, ww, 12);
    // 棚と本。背表紙はエージェントの色
    const sh = mix(rgb('#262a33'), rgb('#a08d80'), lit); let bx = 214; c.save(); if (TALL) c.translate(300, -186); [[0, 34, 150], [3, 26, 128], [1, 40, 160], [4, 24, 136], [5, 36, 146], [2, 28, 120], [6, 38, 154]].forEach(([p, w1, h1], i) => { const col = mix(mix(PAL[p], rgb('#1a1d24'), .8), mix(PAL[p], warm, .2), lit); c.save(); c.translate(bx, 318); if (i === 6) { c.translate(20, 0); c.rotate(-.14); } rr(c, 0, -h1, w1, h1, 7); c.fillStyle = css(col); c.fill(); c.fillStyle = css(mix(col, INKC, .22)); c.fillRect(w1 - 7, -h1 + 5, 7, h1 - 5); c.restore(); bx += w1 + 3; }); rr(c, 180, 318, 360, 16, 8); c.fillStyle = css(sh); c.fill(); c.restore();
    // 机
    const top = mix(rgb('#272b34'), rgb('#b7a08d'), lit), front = mix(rgb('#1c1f26'), rgb('#8d7a6d'), lit); c.fillStyle = css(front); c.fillRect(-W, 842, W * 3, 900); c.fillStyle = css(top); c.fillRect(-W, 806, W * 3, 40); if (TALL) this.drawers(c, front, lit);
    // ランプ
    c.lineCap = c.lineJoin = 'round'; // このあとの印や湯気にも効かせる
    c.save(); if (TALL) { c.translate(470, 808); c.scale(.9, .9); c.translate(-300, -808); }
    c.strokeStyle = css(mix(rgb('#2f3540'), rgb('#383a42'), lit)); c.lineWidth = 12; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath(); c.moveTo(300, 808); c.lineTo(262, 640); c.lineTo(330, 520); c.stroke(); rr(c, 236, 794, 128, 16, 8); c.fillStyle = c.strokeStyle; c.fill(); c.save(); c.translate(336, 516); c.rotate(.5); c.beginPath(); c.moveTo(-28, -30); c.quadraticCurveTo(0, -46, 28, -30); c.lineTo(62, 34); c.lineTo(-62, 34); c.closePath(); c.fillStyle = css(mix(mix(CORAL, rgb('#1a1d24'), .74), CORAL, lit)); c.fill(); if (lamp > 0) { c.beginPath(); c.ellipse(0, 34, 40, 13, 0, 0, TAU); c.fillStyle = css(rgb('#fff1cf'), lamp); c.fill(); } c.restore(); c.restore();
    // マグカップと湯気
    c.save(); if (TALL) c.translate(-186, 0); c.fillStyle = css(mix(rgb('#39404c'), rgb('#f4f1ec'), lit)); rr(c, 1420, 742, 74, 68, [8, 8, 22, 22]); c.fill(); c.lineWidth = 11; c.strokeStyle = c.fillStyle; c.beginPath(); c.arc(1497, 772, 19, -1.3, 1.5); c.stroke(); const st = 1 - span(t, 4, 5); if (st > 0) for (const i of [0, 1]) { c.beginPath(); for (let k = 0; k <= 12; k++) { const y = 726 - k * 7, x = 1445 + i * 24 + Math.sin(k * .55 + t * 3 + i) * 6 * k / 12; k ? c.lineTo(x, y) : c.moveTo(x, y); } c.lineWidth = 6; c.strokeStyle = css(WHITE, .22 * st * lit); c.stroke(); } c.restore();
    // 鉢植え
    c.save(); c.translate(form(1640, 1456), 806); for (const [a, l] of [[-.7, 92], [-.25, 124], [.22, 118], [.68, 88]]) { c.save(); c.rotate(a + Math.sin(t * 1.2 + a) * .015); c.beginPath(); c.moveTo(0, -46); c.quadraticCurveTo(-26, -46 - l * .6, 0, -46 - l); c.quadraticCurveTo(26, -46 - l * .6, 0, -46); c.fillStyle = css(mix(mix(PAL[2], rgb('#1a1d24'), .76), PAL[2], lit)); c.fill(); c.restore(); } rr(c, -40, -60, 80, 62, [8, 8, 20, 20]); c.fillStyle = css(mix(rgb('#333944'), PAL[7], lit)); c.fill(); c.restore();
    // モニター
    const jump = KNOCK.reduce((a, k, i) => a + Math.abs(ring(t - k, 4.2, .2)) * (3 + i * 5), 0), bul = KNOCK.reduce((a, k, i) => a + Math.max(0, ring(t - k, 2.2, .35)) * (12 + i * 9), 0) + 34 * E.in(span(t, 7.5, 7.95)), blue = E.soft(span(t, 6.72, 7)), tl = KNOCK.reduce((a, k, i) => a + ring(t - k - .02, 5, .14) * (i % 2 ? -1 : 1) * (.006 + i * .004), 0);
    c.save(); c.translate(960, 806); c.rotate(tl); c.translate(-960, -806 - jump);
    // 画面からこぼれる光
    const glow = t > 2 ? .1 + .05 * blue : .04; for (const [r, a] of [[70, 1], [34, 1.3]]) { rr(c, MON.x - r, MON.y - r, MON.w + r * 2, MON.h + r * 2, r + 30); c.fillStyle = css(BLUE, glow * a * (1 - lit * .7) * .55); c.fill(); }
    monitor(c, { ...MON, bulge: bul, dark: 1 - lit * .5 }, (c, x, y, w, h1) => {
      const bg = mix(rgb('#232b34'), rgb('#14161a'), 1 - span(t, .35, 1.4)); c.fillStyle = css(bg); c.fillRect(x - 60, y - 60, w + 120, h1 + 120); world.face = s.F;
      const on = 1 - blue; c.globalAlpha = on * span(t, 2.2, 2.6); c.fillStyle = '#8f9bab'; c.font = '500 19px "Geist Mono"'; c.textAlign = 'left'; c.fillText(clockOf(h), x + 28, y + 42); c.textAlign = 'right'; c.font = '700 17px "LINE Seed JP"'; c.fillText('ルナ', x + w - 28, y + 42); c.globalAlpha = 1;
      const cd = spring(t - 4.75, 2.1, .5), lg = (1 - span(t, 4.6, 4.75)) * on; c.textAlign = 'left'; LOGS.forEach((l, i) => { const a = t - 2.75 - i * .375; if (a < 0 || lg <= 0) return; const q = E.out(clamp(a / .2, 0, 1)); c.globalAlpha = q * lg; c.fillStyle = css(BLUE); c.font = '700 22px "LINE Seed JP"'; c.strokeStyle = css(BLUE); c.lineWidth = 4; const X = x + 196, Y = y + 268 + i * 50 + (1 - q) * 18; c.beginPath(); c.moveTo(X, Y - 7); c.lineTo(X + 7, Y); c.lineTo(X + 19, Y - 14); c.stroke(); c.fillStyle = '#c9d2dc'; c.fillText(l, X + 38, Y + 1); }); c.globalAlpha = 1;
      if (t > 4.75 && on > 0) { c.save(); c.globalAlpha = on; c.translate(x + w / 2, y + h1 - 28 + (1 - cd) * 260); const cw = 520, ch = 182; rr(c, -cw / 2, -ch, cw, ch, 26); c.fillStyle = '#fff'; c.fill(); c.fillStyle = '#5d606b'; c.font = '700 16px "LINE Seed JP"'; c.fillText('許可を待っています', -cw / 2 + 28, -ch + 38); c.fillStyle = '#383a42'; c.font = '700 24px "LINE Seed JP"'; c.fillText('予定表に「観測会」を追加し、', -cw / 2 + 28, -ch + 74); c.fillText('24人に招待を送る', -cw / 2 + 28, -ch + 106); rr(c, -cw / 2 + 24, -58, 128, 40, 20); c.fillStyle = '#efeff0'; c.fill(); rr(c, -cw / 2 + 162, -58, cw - 186, 40, 20); c.fillStyle = '#383a42'; c.fill(); c.textAlign = 'center'; c.font = '700 16px "LINE Seed JP"'; c.fillStyle = '#383a42'; c.fillText('拒否', -cw / 2 + 88, -32); c.fillStyle = '#fafafa'; c.fillText('長押しで許可', 69, -32); c.restore(); }
      if (blue > 0) { s.bod.draw(c); } const k = 1 - blue; if (k > 0) { c.globalAlpha = k; s.m.eyeInk = MOONLIT; s.m.drawEyes(c, 1, 60); c.globalAlpha = 1; }
    });
    c.restore();
    // キーボード
    rr(c, 760, 818, 400, 20, 10); c.fillStyle = css(mix(rgb('#353b47'), rgb('#e9e4de'), lit)); c.fill(); if (TALL) this.chair(c, t, lit); c.restore();
    if (t < 2.6) { c.fillStyle = css(rgb('#14161a'), 1 - E.io(span(t, 1.7, 2.6)) * 1); if (t < 1.7) { /* はじまりは、目だけ */ c.fillRect(0, 0, W, H); world.face = { x: W / 2, y: H / 2, h: 58 * form(4.4, 5.2), gap: 43 * form(4.4, 5.2) }; s.m.eyeInk = mix(rgb('#14161a'), MOONLIT, span(t, .44, .5)); s.m.drawEyes(c, 1, 60); } }
    // ガラスを抜けて、舞台ぜんたいが青になる
    if (t > 7.8) { const q = E.in(span(t, 7.8, 7.95)), R = lerp(420, 1300, q), z1 = lerp(1.25, 1, q); c.beginPath(); for (let i = 0; i < 72; i++) { const a = i / 72 * TAU, r = R * (1 + .05 * Math.sin(a * 5 + t * 30)) * (1 - .18 * (1 - q) * Math.abs(Math.sin(a))); c.lineTo(W / 2 + Math.cos(a) * r, form(H / 2, lerp(890, 960, q)) + Math.sin(a) * r); } c.fillStyle = css(BLUE); c.fill(); world.face = { x: W / 2, y: form(lerp(500, 470, q), lerp(920, 880, q)), h: lerp(200, 250, q) * z1, gap: lerp(140, 190, q) }; s.bod.eyeInk = INKC; c.save(); if (TALL) c.translate(W / 2 - s.bod.x, lerp(890, 880, q) - s.bod.y); s.bod.drawEyes(c, 1, 120); c.restore(); }
  },
  /** 縦長だけに見える、机の引き出し */
  drawers(c, front, lit) { c.fillStyle = css(mix(front, [0, 0, 0], .34)); c.fillRect(-W, 1548, W * 3, 700); for (const [x, y, h] of [[430, 880, 150], [430, 1048, 150], [430, 1216, 250]]) { rr(c, x, y, 250, h, 18); c.fillStyle = css(mix(front, lit > .4 ? WHITE : [70, 78, 96], .07)); c.fill(); rr(c, x + 95, y + 30, 60, 12, 6); c.fillStyle = css(mix(front, [0, 0, 0], .28)); c.fill(); } },
  /** 縦長だけに見える、椅子。席を離れると、くるりと少し向きを変える */
  chair(c, t, lit) {
    const u = spring(t - 4.02, 1.2, .3), col = mix(rgb('#2a303b'), rgb('#5b6472'), lit), dk = mix(col, [0, 0, 0], .28); c.save(); c.translate(1050 + 46 * u, 1300); c.rotate(.05 * u);
    c.fillStyle = css(dk); c.fillRect(-13, 40, 26, 210); rr(c, -150, 236, 300, 26, 13); c.fill(); rr(c, -24, -110, 48, 130, 10); c.fill(); rr(c, -196, -4, 392, 76, 36); c.fillStyle = css(dk); c.fill(); rr(c, -200, -12, 392, 70, 35); c.fillStyle = css(col); c.fill();
    const w = 340 - 34 * u; rr(c, -w / 2 + 10, -388, w, 300, 84); c.fillStyle = css(dk); c.fill(); rr(c, -w / 2, -400, w, 300, 84); c.fillStyle = css(col); c.fill(); c.restore();
  },
});

/* ---------- ロゴ ---------- */
/** 角ごとに半径を持つ多角形。design/logo/geometry.js の round と同じ作り */
function rounded(c, P, k = .6) {
  c.beginPath(); P.forEach(([x, y, r], i) => {
    const p = P[(i + P.length - 1) % P.length], q = P[(i + 1) % P.length], lp = Math.hypot(p[0] - x, p[1] - y) || 1, lq = Math.hypot(q[0] - x, q[1] - y) || 1, a = Math.min(r, lp * r / (r + p[2])), b = Math.min(r, lq * r / (r + q[2]));
    const s = [x + (p[0] - x) / lp * a, y + (p[1] - y) / lp * a], e = [x + (q[0] - x) / lq * b, y + (q[1] - y) / lq * b]; if (i) c.lineTo(...s); else c.moveTo(...s);
    c.bezierCurveTo(s[0] + (x - s[0]) * k, s[1] + (y - s[1]) * k, e[0] + (x - e[0]) * k, e[1] + (y - e[1]) * k, ...e);
  }); c.closePath();
}
/** H の体。up / dn は上下のくぼみ（0〜1、押しすぎると 1 を超える）。ロゴの座標で、中心が原点 */
function bodyH(c, up = 1, dn = 1, o = {}) {
  const hw = o.hw ?? 400, hh = o.hh ?? 372, R = o.R ?? 214, cut = (dir, p) => { if (p < .03) return []; const from = dir * hh, to = dir * Math.max(70, hh - 224 * p), X = (dx, y) => dx - y * TILT, a = 75; const L = [[X(-a - 6, from), from, 136 * Math.min(1, .35 + p)], [X(-a, to), to, 74 * Math.min(1, .35 + p)], [X(a, to), to, 74 * Math.min(1, .35 + p)], [X(a + 6, from), from, 136 * Math.min(1, .35 + p)]]; return dir < 0 ? L : L.reverse(); };
  rounded(c, [[-hw, -hh, R], ...cut(-1, up), [hw, -hh, R], [hw, hh, R], ...cut(1, dn), [-hw, hh, R]]);
}
/** ロゴの目。open で開き、gx, gy で視線、happy で笑う */
function eyesH(c, col, { open = 1, gx = 0, gy = 0, happy = 0, k = 1 } = {}) {
  c.strokeStyle = css(col); c.lineCap = 'round'; for (const s of [-1, 1]) { c.save(); c.translate(s * 138 + gx, gy); c.rotate(7 * Math.PI / 180 * (1 - happy)); if (happy > .5 || open < .12) { const w = 62, d = happy > .5 ? -44 : 26; c.lineWidth = 52 * k; c.beginPath(); c.moveTo(-w, happy > .5 ? 22 : -8); c.quadraticCurveTo(0, d, w, happy > .5 ? 22 : -8); c.stroke(); } else { c.lineWidth = 86 * k; const h = 57 * open; c.beginPath(); c.moveTo(0, -h); c.lineTo(0, h + .01); c.stroke(); } c.restore(); }
}
const LW = { s: .3, x: (W - LOGO.w * .3) / 2, y: (H - 744 * .3) / 2 };

scene('logo', 7.95, pick(12.35, 8.96), {
  init() {
    const s = this; s.m = giant(PALETTE[0], 'sora'); s.m.e.set(1); s.m.R.set(120);
    cue(8, 'drop'); cue(8.5, 'slam', { v: 1 }); cue(9, 'pop', { v: 1.2 }); cue(9.25, 'dent', { i: 0 }); cue(9.5, 'dent', { i: 1 }); LOGO.letters.forEach((_, i) => cue(10 + i * .125, 'letter', { i })); cue(11, 'blink'); LOGO.letters.forEach((_, i) => cue(11.5 + i * .05, 'fall', { i })); cue(11.9, 'whoosh');
  },
  tick(t, dt) { const m = this.m; world.face = this.F = { x: W / 2, y: form(470, 880) - form(260, 400) * spring(t - 8.5, 2, .5) - pick(0, E.in(span(t, 8.74, 8.93)) * form(420, 760)), h: 250, gap: 190 }; m.look = { x: W / 2, y: t < 8.22 ? form(470, 880) : form(2000, 3000) }; m.wide.t = t < 8.5 ? 1.2 : 0; if (t > 8.52) m.happyUntil = t + 1; m.update(dt, t); },
  draw(t) {
    const c = t < 11.95 ? g0 : g1, s = this;
    const cy = lerp(H + 260, H / 2, spring(t - 8.4, 2.3, .5)); if (t < 11.98) { halves(c, cy, BLUE, CORAL); if (t < 9.05) { world.face = s.F; c.save(); const d = TILT * W / 2; c.beginPath(); c.moveTo(0, -200); c.lineTo(W, -200); c.lineTo(W, cy - d); c.lineTo(0, cy + d); c.clip(); s.m.eyeInk = INKC; s.m.drawEyes(c, 1, 120); c.restore(); } }
    // 青と珊瑚のあいだから白い体がとび出し、上下から押されて H になる
    if (t < 9) return; const pop = spring(t - 9, 2.6, .42), up = spring(t - 9.25, 3, .4), dn = spring(t - 9.5, 3, .4), mv = E.io5(span(t, 9.92, 10.3)), k = lerp(.86, LW.s, mv) * (t < 12 ? 1 : 1), hx = lerp(W / 2, LW.x + 400 * LW.s, mv), sq = ring(t - 9.25, 3.2, .16) * .07 - ring(t - 9.5, 3.2, .16) * .07 + ring(t - 10.22, 3.4, .18) * .12, inkQ = E.soft(span(t, 9.93, 10.14)), round1 = span(up, 0, 1) * .5 + span(dn, 0, 1) * .5;
    const gone = t < 11.86 ? 1 : 1 - E.in(span(t, 11.86, 12.02)); if (gone <= 0) return; c.save(); c.translate(hx, H / 2 - Math.max(0, Math.sin(span(t, 9.95, 10.24) * Math.PI)) * 60); c.scale(k * pop * (1 + sq) * gone, k * pop * (1 - sq) * gone);
    const hw = lerp(410, 400, round1), hh = lerp(410, 372, round1), R = lerp(410, 214, round1); const li = clamp((t - 10) / .125, 0, 7), lk = t > 10 && t < 11.2 ? 26 : 0, bl = [9.42, 9.98, 11, 11.14].reduce((a, b) => Math.min(a, Math.abs(t - b) < .07 ? Math.max(.05, Math.abs(t - b) / .07) : 1), 1), openQ = t < 9.3 ? .05 : bl * spring(t - 9.42, 2.6, .5);
    // 墨は、7° 傾いた線で下から満ちてくる。満ちたところから、目はうしろの色が見える穴に変わる
    const paint = (ink) => { bodyH(c, up, dn, { hw, hh, R }); c.fillStyle = css(ink ? INKC : [255, 255, 255]); c.fill(); if (!ink) { eyesH(c, INKC, { open: openQ }); return; } c.save(); holesH(c, { open: openQ, gx: lk }); c.clip(); c.setTransform(DSF, 0, 0, DSF, 0, 0); halves(c, cy, BLUE, CORAL); c.restore(); };
    if (inkQ < 1) paint(false); if (inkQ > 0) { c.save(); if (inkQ < 1) { const y = lerp(hh + 70, -hh - 70, inkQ), d = 600 * TILT; c.beginPath(); c.moveTo(-600, y + d); c.lineTo(600, y - d); c.lineTo(600, 900); c.lineTo(-600, 900); c.clip(); } paint(true); c.restore(); } c.restore();
    // 残りの文字
    LOGO.letters.forEach((L, i) => { if (!i) return; const a = t - 10 - i * .125, o = t - 11.5 - (6 - i) * .05; if (a < 0) return; const q = spring(a, 2.6, .4), f = E.in(clamp(o / .26, 0, 1)); if (f >= 1) return; c.save(); c.translate(LW.x + (L.x + L.w / 2) * LW.s, LW.y + 744 * LW.s + (1 - q) * 150 + f * 420); c.rotate((1 - q) * .5 + f * (i % 2 ? .5 : -.4)); c.scale(LW.s * lerp(.6, 1, q), LW.s * lerp(1.5, 1, q)); c.translate(-L.w / 2, -744); c.globalAlpha = clamp(a / .05, 0, 1); c.fillStyle = css(INKC); c.fill(P2(L.d + L.hole), 'evenodd'); c.restore(); });
  },
});
/** ワードマークの目は抜いてあり、うしろの地がそのまま見える。切り抜く形だけを作る */
function holesH(c, { open = 1, gx = 0 } = {}) { c.beginPath(); for (const s of [-1, 1]) { c.save(); c.translate(s * 138 + gx, 0); c.rotate(7 * Math.PI / 180); const h = Math.max(16, 200 * open); c.roundRect(-43, -h / 2, 86, h, Math.min(43, h / 2)); c.restore(); } }
