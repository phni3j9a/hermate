// 0:56–1:12　一筆でひとりが生まれ、集まって H になり、アイコンに収まる。

/** なめらかな線にする（Catmull-Rom、閉じた輪） */
const loop = (P, n = 14) => { const o = [], L = P.length, at = (i) => P[(i + L) % L]; for (let i = 0; i < L; i++) for (let k = 0; k < n; k++) { const u = k / n, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]; o.push([0, 1].map((j) => .5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u ** 3))); } o.push(P[0]); return o; };
const STROKE = loop([[-52, -160], [-120, -218], [-188, -262], [-214, -170], [-240, -40], [-226, 104], [-122, 204], [26, 222], [168, 178], [240, 60], [236, -70], [212, -178], [186, -272], [118, -222], [44, -164]]);
const MORPH = pick([[3, 'tsumugi'], [1, 'tomo'], [4, 'kumo'], [6, 'masu'], [2, 'hana'], [0, 'sora']], [[3, 'tsumugi'], [1, 'tomo'], [2, 'hana'], [0, 'sora']]), DRESS = pick(58.5, 59); // 形と色を、八分音符ごとに
const JOY = pick(70, 69), PEEK = pick([68.5, .125], [68, .0625]); // 最後に笑う時刻、下から顔を出す時刻
const U3 = 3, WC = [250, 250, 250];
/** 描くひとりの場所と大きさ、H の大きさ、アイコンの大きさと場所、ワードマークの大きさと場所 */
const EX = W / 2, EY = form(440, 690), ES = form(1, 1.42), HK = form(.86, 1.06), ICON = form(290, 368), ICY = form(268, 496), WM = form(.225, .206), WMY = form(462, 716);

scene('end', pick(56, 55.7), 72.1, {
  init() {
    const s = this; const o = { x: W / 2, al: 'c', size: 88, y: 846 };
    if (SHORT) new Cap(s, '好きな姿で。', { ...o, size: form(104, 124), y: form(838, 1082), a: 57.4, b: 59.85 }); else { new Cap(s, '一筆で、エージェントを描く。', { ...o, a: 56.2, b: 58.25 }); new Cap(s, '形も、色も、自由に。', { ...o, a: 58.5, b: 59.95 }); }
    new Cap(s, form('自分の PC で動くエージェントに、どこからでも依頼。', '自分の PC で動くエージェントに、\nどこからでも依頼。'), { x: W / 2, al: 'c', size: form(50, 54), y: form(694, 988), a: pick(67.75, 67.35), gap: .012 }); new Cap(s, 'Hermes Agent のモバイルクライアント', { x: W / 2, al: 'c', size: form(32, 34), y: form(782, 1172), a: pick(68.25, 67.75), gap: .008, color: '#787b85', css: 'font-weight:700' });
    s.pack(); cue(56.15, 'draw', { d: 1.2 }); cue(57.5, 'fill'); cue(57.75, 'open'); MORPH.forEach((_, i) => cue(DRESS + i * .25, 'morph', { i })); cue(60, 'zoomout'); [...new Set(s.L.map((m) => m.at))].sort((a, b) => a - b).forEach((t, i) => cue(t, 'crowd', { i, n: s.L.filter((m) => m.at === t).length })); cue(63, 'eyes'); cue(63.5, 'merge'); cue(64, 'slam', { v: 1.3 }); cue(64.75, 'blink'); cue(66, 'icon'); LOGO.letters.forEach((_, i) => cue(66.5 + i * .125, 'letter', { i })); cue(pick(68, 67.5), 'final'); for (let i = 0; i < 8; i++) cue(PEEK[0] + i * PEEK[1], 'peek', { i }); cue(JOY, 'smile'); if (SHORT) cue(55.72, 'ink');
  },
  /** H の形の中を、大きさのそろった場所に分ける。まんなかは、描いたばかりのひとり */
  pack() {
    const s = this, c = document.createElement('canvas').getContext('2d'), N0 = 128, rnd = mul(77); bodyH(c, 1, 1);
    const pill = (x, y, k = 0) => [-1, 1].some((q) => { const a = 7 * Math.PI / 180, dx = x - q * 138, dy = y, u = dx * Math.cos(a) + dy * Math.sin(a), v = clamp(-dx * Math.sin(a) + dy * Math.cos(a), -57, 57); return Math.hypot(u, -dx * Math.sin(a) + dy * Math.cos(a) - v) < 43 + k; }), ok = (x, y) => c.isPointInPath(x, y) && !pill(x, y, 5);
    const G = []; for (let y = -372; y <= 372; y += 7) for (let x = -400; x <= 400; x += 7) if (ok(x, y)) G.push([x, y]); const P = [[0, 0]]; while (P.length < N0) { const g = G[Math.floor(rnd() * G.length)]; P.push([...g]); }
    let A; for (let k = 0; k < 46; k++) { A = P.map(() => [0, 0, 0]); for (const [x, y] of G) { let b = 0, bd = 1e9; for (let i = 0; i < N0; i++) { const dx = P[i][0] - x, dy = P[i][1] - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; b = i; } } const a = A[b]; a[0] += x; a[1] += y; a[2]++; } P.forEach((p, i) => { if (i && A[i][2]) { p[0] = A[i][0] / A[i][2]; p[1] = A[i][1] / A[i][2]; } }); }
    const far = Math.max(...P.map((p) => Math.hypot(...p))), faces = Object.keys(SHAPES), near = (i) => P.map((p, j) => [Math.hypot(p[0] - P[i][0], p[1] - P[i][1]), j]).filter((q) => q[1] !== i).sort((a, b) => a[0] - b[0]); const col = [];
    s.L = P.map((p, i) => {
      const used = near(i).slice(0, 6).map((q) => col[q[1]]), free = [0, 1, 2, 3, 4, 5, 6].filter((q) => !used.includes(q)); col[i] = i ? (free.length ? free : [0, 1, 2, 3, 4, 5, 6])[Math.floor(rnd() * (free.length || 7))] : MORPH.at(-1)[0];
      const m = new Mate({ id: 'c' + i, color: PALETTE[col[i]], face: i ? faces[Math.floor(rnd() * faces.length)] : 'sora', state: rnd() < .16 ? 'sleep' : 'idle' }); m.x = p[0] * U3; m.y = p[1] * U3; m.R.set(0); m.r.fill(3); m.big = i ? Math.sqrt(A[i][2] * 49 / Math.PI) * U3 * .92 : 100; const d = Math.hypot(...p) / far; m.d = d; m.at = i ? Math.round((60.2 + (Math.max(0, d - .16) / .84) ** .8 * 2.1 + rnd() * .1) * 16) / 16 : 57.5; m.near = near(i).filter((q) => q[0] < 130).map((q) => q[1]);
      m.lim = Float32Array.from({ length: N }, (_, k) => { const in_ = (r) => ok(p[0] + COS[k] * r, p[1] + SIN[k] * r); let r = 0; while (r < 130 && in_(r)) r += 1.5; if (r > 0 && r < 130) { let lo = r - 1.5; for (let q = 0; q < 9; q++) { const v = (lo + r) / 2; if (in_(v)) lo = v; else r = v; } } return Math.max(6, r * U3 - 4); }); return m;
    });
    const f = shapeFromStroke(STROKE), a = s.L[0]; a.setColor(PALETTE[5]); a.tint = a.rgb.slice(); a.setShape(f.shape); a.s.set(a.goal); s.f = f; s.peek = Array.from({ length: form(8, 9) }, (_, i) => { const m = new Mate({ id: 'k' + i, color: PALETTE[[0, 1, 2, 3, 4, 5, 6, 1, 0][i]], face: ['sora', 'tomo', 'ren', 'tsumugi', 'haru', 'hana', 'kumo', 'mebae', 'masu'][i], state: 'idle' }); const back = TALL && i % 2, r0 = form(92, 118); m.x = form(190 + i * 220, 60 + i * 120); m.up = back ? 420 : form(204, 262); m.z = back ? 0 : 1; m.y0 = H + 160; m.y = m.y0; m.R.set(r0); m.r.fill(r0); m.at = PEEK[0] + Math.min(i, 7) * PEEK[1]; return m; });
  },
  tick(t, dt) {
    const s = this, a = s.L[0]; world.face = { x: W / 2, y: 400, h: 100, gap: 80 };
    if (hit(57.5)) { a.R.set(s.f.R / 2.24); a.R.t = 100; a.r.set(a.s.map((v) => v * s.f.R / 2.24)); a.eyeK.set(0); a.eyeB = 1; a.boing(700); a.blink = t; } { const q = E.io(span(t, 57.9, 58.6)); a.x = s.f.cx / 2.24 * (1 - q); a.y = s.f.cy / 2.24 * (1 - q); } if (t < 57.75) a.eyeK.set(0); if (hit(57.75)) { a.eyeK.t = 1; a.boing(300); } if (hit(pick(58, 57.85))) a.smile(pick(.35, .6));
    MORPH.forEach(([c, f], i) => { if (hit(DRESS + i * .25)) { a.setColor(PALETTE[c]); a.tint = mix(a.tint, a.rgb, .75); a.setShape(SHAPES[f]); a.boing(620 * (i % 2 ? -.6 : 1)); a.wide.v = 9; (s.waves ||= []).push([t, [...a.rgb]]); } });
    if (t < 64.05) for (const m of s.L) {
      if (t < m.at) continue; if (m !== a && !m.on) { m.on = true; m.R.t = m.big; m.boing(200); m.nextBlink = t + m.ph * .3; if (m.ph > 7) m.happyUntil = t + 1.2; } m.contacts.length = 0; const ra = m.R.x;
      for (const j of m.near) { const b = s.L[j], rb = b.R.x; if (rb < 8) continue; const dx = b.x - m.x, dy = b.y - m.y, D = Math.hypot(dx, dy), f = clamp((D * D + ra * ra - rb * rb) / (2 * D), D * .12, D * .88); if (D < (ra + rb) * 1.6) m.contacts.push({ cx: dx / D, cy: dy / D, d: f - 4 }); }
      m.contacts.on = 1; world.press.x = t < 60 ? 0 : span(t, 60, 61.5); m.update(dt, t); world.press.x = 1;
      if (t > 60) for (let i = 0; i < N; i++) if (m.r[i] > m.lim[i]) { m.r[i] = m.lim[i]; m.rv[i] *= .5; m.px[i] = m.x + COS[i] * m.lim[i]; m.py[i] = m.y + SIN[i] * m.lim[i]; }
    }
    if (t > PEEK[0] - .1) for (const m of s.peek) { m.look = t < JOY - .1 ? { x: W / 2, y: form(300, 600) } : null; if (pick(Math.abs(t - m.at) < DT / 2, hit(m.at))) m.boing(260); if (hit(JOY)) m.smile(1.5); const q = t - m.at; m.y = m.y0 - m.up * spring(q, 2.2, .45) + (t > JOY ? -Math.max(0, Math.sin(span(t, JOY, JOY + .4) * Math.PI)) * 26 : 0); world.press.x = 0; m.update(dt, t); world.press.x = 1; }
  },
  draw(t) {
    const s = this, c = g0, a = s.L[0];
    if (t < 60) {
      fillAll(c, WC); s.ripples(c, t);
      // 30秒版：画面を満たした墨が、ペン先の一滴に集まる
      if (SHORT && t < 56.14) { const q = E.out5(span(t, 55.74, 56.12)); c.beginPath(); c.arc(lerp(W / 2, EX + STROKE[0][0] * ES, q), lerp(H / 2, EY + STROKE[0][1] * ES, q), lerp(1160, 9 * ES, q), 0, TAU); c.fillStyle = css(INKC); c.fill(); }
      // 一筆
      const q = span(t, 56.12, 57.36), n = E.soft(q) * (STROKE.length - 1), at = (v) => { const i = Math.min(STROKE.length - 2, Math.floor(v)), f = v - i; return [EX + lerp(STROKE[i][0], STROKE[i + 1][0], f) * ES, EY + lerp(STROKE[i][1], STROKE[i + 1][1], f) * ES]; }, fade = 1 - span(t, 57.5, 57.56);
      if (q > 0 && fade > 0) { c.beginPath(); c.moveTo(...at(0)); for (let i = 1; i < n; i++) c.lineTo(...at(i)); const [x, y] = at(n); c.lineTo(x, y); c.lineWidth = 17 * ES; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = css(INKC, fade); c.stroke(); finger.x = x; finger.y = y; finger.down = q < 1 ? 1 : 0; } else if (q <= 0) [finger.x, finger.y] = [at(0)[0], at(0)[1] + (1 - E.out(span(t, 55.98, 56.12))) * 90];
      finger.a = SHORT ? 0 : Math.min(span(t, 56, 56.08), 1 - span(t, 57.4, 57.55)); if (t < 57.5) return; c.save(); c.translate(EX, EY); c.scale(2.24 * ES, 2.24 * ES); a.draw(c); c.restore(); return;
    }
    if (t < 66) s.crowd(c, t); else s.card(c, t);
  },
  /** 着替えるたびに、体の色がまわりへ抜けていく */
  ripples(c, t) { const s = this; for (const [t0, col] of s.waves || []) if (t - t0 < .9) for (const [d, k] of [[0, .42], [.1, 0]]) { const q = clamp((t - t0 - d) / .8, 0, 1); if (q > 0) { c.fillStyle = css(mix(WC, col, k * (1 - q))); c.beginPath(); c.arc(EX, EY, E.out(q) * 1500, 0, TAU); c.fill(); } } },
  crowd(c, t) {
    const s = this, q = E.io(span(t, 60, 63.55)), sq = ring(t - 64, 2.8, .16) * .16, z0 = 2.24 * ES, z = z0 * (HK / U3 / z0) ** q, cy = lerp(EY, H / 2, E.soft(span(t, 60, 61.6))), full = span(t, 63.5, 63.98); halves(c, H / 2, BLUE, CORAL);
    c.save(); c.translate(EX, cy); c.scale(z * U3 * (1 + sq), z * U3 * (1 - sq)); bodyH(c, 1, 1); c.fillStyle = css(mix(WC, [255, 255, 255], full)); c.fill();
    if (t < 60.7) { const k = 1 / (z * U3); c.save(); c.clip(); c.scale(k, k); c.translate(-EX, -cy); s.ripples(c, t); c.restore(); }
    if (full < 1) { c.save(); c.scale(1 / U3, 1 / U3); const view = 1150 / z; for (const m of s.L) if (m.on || m === s.L[0]) if (Math.hypot(m.x, m.y) < view + m.big * 2) m.draw(c); c.restore(); if (full > 0) { c.save(); bodyH(c, 1, 1); c.clip(); c.beginPath(); c.arc(0, 0, E.io(full) * 600, 0, TAU); c.fillStyle = '#fff'; c.fill(); c.restore(); } }
    const gz = t < 64.3 ? 0 : keys(t, [[64.5, 0], [64.62, -26], [65, -26], [65.12, 26], [65.5, 26], [65.62, 0]]), bl = Math.min(...[64.02, 64.56, 65.06, 65.56].map((b) => Math.abs(t - b) < .075 ? Math.max(.14, Math.abs(t - b) / .075) : 1)); if (t > 63) eyesH(c, INKC, { open: bl * Math.max(.13, spring(t - 63, 2.4, .4)), gx: gz, k: spring(t - 63, 2.4, .45) }); c.restore();
  },
  /** 世界ぜんたいが、1つのアイコンに収まる */
  card(c, t) {
    const s = this, q = spring(t - 66, 1.7, .62), in2 = clamp(q, 0, 1), over = q > 1 ? 1 - (q - 1) * 1.6 : 1, w = lerp(W + 40, ICON, in2) * over, h = lerp(H + 40, ICON, in2) * over, cy = lerp(H / 2, ICY, q), k = lerp(HK, ICON / 1024, in2) * over, r = in2 * 66 * ICON / 290; fillAll(c, WC);
    c.save(); c.translate(EX, cy); const lift = 1 - Math.max(0, Math.sin(span(t, JOY, JOY + .4) * Math.PI)) * .05; c.scale(2 - lift, lift); c.fillStyle = css(mix(WC, INKC, .16)); c.beginPath(); c.roundRect(-w / 2 + 9, -h / 2 + 12, w, h, r); c.fill();
    c.save(); c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, r); c.clip(); c.fillStyle = css(BLUE); c.fillRect(-W, -H, W * 2, H * 2); c.fillStyle = css(CORAL); c.beginPath(); c.moveTo(-W, W * TILT); c.lineTo(W, -W * TILT); c.lineTo(W, H * 2); c.lineTo(-W, H * 2); c.fill(); c.restore();
    c.scale(k, k); const p = lerp(1, .88, in2); bodyH(c, p, p, { hw: lerp(400, 415, in2), hh: lerp(372, 346, in2) }); c.fillStyle = '#fff'; c.fill(); const bl = Math.min(...pick([66.9, 68.3, 69.2, 71.2], [66.9, 68.4]).map((b) => Math.abs(t - b) < .075 ? Math.max(.14, Math.abs(t - b) / .075) : 1)); eyesH(c, INKC, { open: bl, happy: t > JOY && t < JOY + .9 ? 1 : 0, k: 1.1, gy: t < 67.4 ? 0 : 0 }); c.restore();
    const S = WM, X = (W - LOGO.w * S) / 2, Y = WMY; LOGO.letters.forEach((L, i) => { const u = t - 66.5 - i * .125; if (u < 0) return; const e = spring(u, 2.6, .4), hop = t > JOY ? Math.max(0, Math.sin(span(t, JOY + i * .03, JOY + .3 + i * .03) * Math.PI)) * 14 : 0; c.save(); c.translate(X + (L.x + L.w / 2) * S, Y + 744 * S + (1 - e) * 110 - hop); c.rotate((1 - e) * .5); c.scale(S * lerp(.6, 1, e), S * lerp(1.5, 1, e)); c.translate(-L.w / 2, -744); c.globalAlpha = clamp(u / .04, 0, 1); c.fillStyle = css(INKC); c.fill(P2(L.d + (L.hole || '') + (L.eyes || '')), 'evenodd'); c.restore(); });
    if (t > PEEK[0] - .1) for (const m of [...s.peek].sort((a, b) => a.z - b.z)) if (t >= m.at) m.draw(c);
  },
});
