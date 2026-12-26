// 0:12–0:40　チーム、許可、依頼、作業画面。1台の端末を、止めずに演じ続ける。
// 画面はモックそのもの。指の出来事を送り、人が触れたときと同じコードで動かしている。

const PH = form({ x: 1400, y: 540, k: 1.08 }, { x: 540, y: 1236, k: 1.36 });
/** 塗り分けの境目から、2人の体になるまで。[はじめの場所, おわりの場所]、はじめの大きさ */
const MELT = form({ luna: [[960 - 48, 150], [660, 420]], money: [[960 + 48, 930], [1290, 640]], R: 1500, d: Math.hypot(96, 780) / 2, shade: 230, fix: -20 }, { luna: [[540 - 159, 960 - 1290], [420, 640]], money: [[540 + 159, 960 + 1290], [664, 1270]], R: 2000, d: 1300, shade: 320, fix: -30 });
const CHAT_H = 730; // 縦長では、会話のときだけ端末の丈を詰める。言葉、顔、端末を縦に積むため
const JOIN = form({ mech: [200, 200], research: [1750, 860], letter: [180, 880], garden: [1740, 180], room: [960, 1000] }, { mech: [930, 250], research: [140, 1640], letter: [130, 1080], garden: [960, 800], room: [560, 1800] });
const beats = (s, t, dt) => { for (const e of s.on) if (!e.done && t >= e[0] - 1e-6) { e.done = true; e[1](t); } };
const boot = (r) => r.ev(`(() => { mech.q.length = 0; document.documentElement.style.background = 'transparent'; const st = document.createElement('style'); st.textContent = '.nolab #labels{opacity:0!important}#say{display:none!important}'; document.head.append(st); const _r = home.region; home.region = () => window.__reg || _r(); })()`);
const TYPED = 'トマトの水やりを、明日の朝お願いします';

scene('app', pick(11.95, 11.35), 40.3, {
  init() {
    const s = this, A = s.A = new Rig(s, 'home', { w: W, h: H, max: 1, bezel: 0, seed: 11 }); s.D = new Rig(s, 'live', { w: 640, h: 400, max: 1.4, bezel: 0, r: 14, seed: 11 }); s.D.on = false; s.D.put({ x: -4000, y: 540 });
    s.gl = giant(PALETTE[0], 'sora'); s.gg = giant(PALETTE[3], 'tsumugi'); s.gr = giant(PALETTE[1], 'tomo'); s.G = [];
    const c = (t, o) => new Cap(s, t, o), WH = '#FAFAFA';
    const mid = { x: 560, al: 'c', size: 84 };
    if (SHORT) { c('みんな、\n手のひらに。', { x: form(150, 540), y: form(384, 288), al: form('l', 'c'), size: 124, color: WH, a: 15.1, b: 19.4 }); c(form('ひと押しで、\n進む。', 'ひと押しで、進む。'), { ...mid, x: form(560, 540), size: 104, y: form(462, 292), a: 20.05, b: form(22.95, 22.8) }); } else {
      c('待っている相手ほど、', { x: 150, y: 372, size: 88, color: WH, a: 15.6, b: 19.55 });
      c('大きくなる。', { x: 150, y: 372, size: 88, color: WH, a: 16.02, b: 19.55, css: 'transform-origin:0 0', k: (t) => 1 + .3 * spring(t - 16.5, 2, .4) + .16 * spring(t - 17.5, 2, .4) + .16 * spring(t - 18.25, 2, .4), dy: () => 126 });
      c('確認が必要な操作は、\n先に聞く。', { ...mid, y: 480, a: 20.1, b: 22.95 });
      c('席にいなくても、\n進む。', { ...mid, y: 480, a: 24.2, b: 27.7 });
      c('ひとことで、依頼。', { ...mid, size: 96, y: 372, a: 28.12, b: 31.1 });
      c('担当は、\n内容から選ぶ。', { ...mid, y: 480, a: 31.9, b: 33.7 });
      c('作業画面を見て、', { ...mid, size: 72, y: 926, a: 34.6, b: 36.5 });
      c('途中で引き継ぐ。', { ...mid, size: 72, y: 926, a: 36.75, b: 39.45 });
    }
    const p = s.pill = document.createElement('div'); p.className = 'pill'; p.style.cssText = 'font-size:50px;line-height:112px;height:112px;padding:0 52px;border-radius:56px;visibility:hidden'; $f('#type').append(p); s.els.push({ n: p, drop: () => p.remove() });

    cue(12, 'melt'); ['mech', 'research', 'letter', 'garden', 'room'].forEach((id, i) => cue(12.25 + i * .25, 'pop', { v: .8, i })); [14, 14.5, 15].forEach((t, i) => cue(t, 'wall', { i })); cue(15, 'phone'); pick([16.5, 17.5, 18.25], [15.5]).forEach((t, i) => cue(t, 'grow', { i })); if (SHORT) cue(24.6, 'whoosh'); cue(19.5, 'tap'); cue(19.6, 'flood', { n: 0 }); cue(22.267, 'hold'); cue(23, 'ok'); cue(23.75, 'gulp'); cue(24.05, 'smile'); cue(27.8, 'shrink'); cue(28.2, 'tap'); [...TYPED].forEach((_, i) => cue(28.75 + i * 5 / 60, 'key', { i })); cue(28.75 + 10 / 60, 'flood', { n: 3 }); cue(30.85, 'tap'); cue(30.88, 'fly'); cue(31.5, 'gulp'); cue(31.55, 'smile'); cue(33.7, 'tap'); cue(33.75, 'flood', { n: 1 }); cue(34.25, 'slide'); cue(34.95, 'tap'); cue(36.5, 'tap'); cue(36.55, 'take'); cue(38.5, 'click'); cue(39.55, 'whoosh');
  },
  async ready() {
    const s = this, A = s.A, D = s.D, L = (id, c) => A.ev(`(() => { const m = by('${id}'); ${c} })()`); boot(A);
    A.ev(`document.documentElement.classList.add('wide', 'nolab'); window.__dpr = ${DSF}; fit(); window.__reg = { x0: 12, y0: 12, x1: ${W - 12}, y1: ${H - 12} }; for (const m of mates) if (!['luna', 'money'].includes(m.id)) { m.R.set(0); m.r.fill(3); } desk.mine = true; world.press.set(1);`);
    A.ev(`{ const q = by('luna'); window.__line = q.line; q.state = 'idle'; q.line = '新刊の紹介文を作成しました'; for (const m of mates) if (!['luna', 'money'].includes(m.id)) m.hidden = true; sift(); refresh(); }`);
    // 青と珊瑚の地が、そのまま2人の体になる
    for (const [id, x, y] of [['luna', ...MELT.luna[0]], ['money', ...MELT.money[0]]]) L(id, `m.x = ${x}; m.y = ${y}; m.vx = m.vy = 0; m.R.set(${MELT.R}); { const g = Math.hypot(96, 780), c = ${id === 'luna' ? 1 : -1}; for (let i = 0; i < N; i++) { const q = (COS[i] * 96 + SIN[i] * 780) / g * c; m.r[i] = q > .04 ? Math.min(1500, g / 2 / q) : 1500; } } m.rv.fill(0); m.sleep.set(m.state === 'sleep' ? 1 : 0); m.tint = m.rgb.slice();`);
    // 30秒版：塗り分けの境目から体への変わり方を、ばねに任せず決めておく。くびれずに縮み、目は画面の外から入ってくる
    if (SHORT) A.ev(`for (const [id, c, d] of [['luna', 1, ${MELT.d + MELT.shade}], ['money', -1, ${MELT.d + MELT.fix}]]) { const m = by(id), g = Math.hypot(96, 780); m.update = function (dt, t) { Mate.prototype.update.call(this, dt, t); if (window.__melt == null) return; [this.x, this.y] = window.__at[id]; for (let i = 0; i < N; i++) { const q = (COS[i] * 96 + SIN[i] * 780) / g * c, h = q > .04 ? Math.min(${MELT.R}, d / q) : ${MELT.R}; this.r[i] = lerp(h, this.tr[i], window.__melt); this.px[i] = this.x + COS[i] * this.r[i]; this.py[i] = this.y + SIN[i] * this.r[i]; } this.rv.fill(0); }; }`);
    const join = (id, x, y) => () => A.ev(`{ const m = by('${id}'); m.hidden = false; sift(); m.x = ${x}; m.y = ${y}; m.vx = ${(W / 2 - x) * 1.5}; m.vy = ${(H / 2 - y) * form(1.5, .8)}; m.R.set(8); m.r.fill(8); m.boing(260); refresh(); }`);
    const tapAt = (f) => { const p = f(); s.fg = p; };
    s.on = [
      ...['mech', 'research', 'letter', 'garden', 'room'].map((id, i) => [12.25 + i * .25, join(id, ...JOIN[id])]),
      [12.7, () => A.ev(`document.documentElement.classList.remove('nolab')`)],
      ...[14, 14.5, 15].map((t, i) => [t, () => A.ev(`for (const m of mates) { m.poke(0, ${180 + i * 70}); m.poke(Math.PI, ${180 + i * 70}); m.wide.v = ${8 + i * 3}; }`)]),
      [15.12, () => { A.ev(`document.documentElement.classList.remove('wide'); window.__reg = null; window.__dpr = ${DSF * form(1.5, 2)}; fit();`); s.phone = true; }],
      [pick(16.5, 15.5), () => A.ev(`{ const m = by('luna'); m.state = 'wait'; m.line = window.__line; m.boing(340); m.wide.v = 14; refresh(); markTabs(); }`)],
      // 待っている相手が増えるほど、場所の取り合いも変わる
      ...pick([[17.5, 'money', '請求書を3件、送信してよいですか？'], [18.25, 'garden', '散水の量を増やしてよいですか？']], []).map(([t, id, l]) => [t, () => A.ev(`{ const m = by('${id}'); m.was = [m.state, m.line]; m.state = 'wait'; m.line = '${l}'; m.boing(340); m.wide.v = 14; refresh(); }`)]), [21.4, () => A.ev(`for (const m of mates) if (m.was) { [m.state, m.line] = m.was; m.was = null; } refresh();`)],
      [19.5, () => { finger.x = s.fg[0]; finger.y = s.fg[1]; tapRip(world.t); L('luna', `m.poke(1.2, 420); m.smile(.5);`); }],
      [19.6, () => { A.ev(`tapMate(by('luna'))`); s.G.push(s.gl); s.gl.e.t = 1; s.gl.x = A.x; s.gl.y = A.y; s.gl.R.set(200); s.gl.r.fill(200); }],
      [22.267, () => { A.poke('pointerdown', ...A.mid('.hold'), '.hold'); }], [23.1, () => A.poke('pointerup', ...(A.mid('.hold') || [200, 600]), '.hold')],
      [24.3, () => { s.fast = 2.1; }], [25.45, () => { s.fast = 1; }],
      [23.05, () => { s.card = lift(A, '#s-chat > .askc'); s.els.push(s.card); }], [23.75, () => { s.card.n.style.display = 'none'; }],
      [27.8, () => { A.ev(`closeChat()`); s.gl.e.t = 0; s.gl.R.t = 40; }], [28.6, () => { s.G = []; }],
      [28.2, () => { tapRip(world.t); A.ev(`startAsk()`); }],
      ...[...TYPED].map((_, i) => [28.75 + i * 5 / 60, () => A.ev(`type('#askT', ${JSON.stringify(TYPED.slice(0, i + 1))})`)]),
      [28.75 + 11 / 60, () => { s.G = [s.gg]; s.gg.e.t = 1; const [x, y] = A.out(...A.ev(`[by('garden').x, by('garden').y]`)); s.gg.x = x; s.gg.y = y; s.gg.R.set(180); s.gg.r.fill(180); s.gg.wide.v = 14; }],
      [30.88, () => { tapRip(world.t); A.ev(`$('.ask').requestSubmit()`); s.flyT = world.t; }],
      [33, () => { D.on = true; }], [33.55, () => A.ev(`desk.mine = false; deskBack();`)],
      [33.7, () => { tapRip(world.t); L('research', `m.poke(.8, 420);`); }],
      [33.75, () => { A.ev(`by('research').th = 0; openChat(by('research'));`); s.G.push(s.gr); s.gr.z = 5; s.gr.e.t = 1; const [x, y] = A.out(...A.ev(`[by('research').x, by('research').y]`)); s.gr.x = x; s.gr.y = y; s.gr.R.set(180); s.gr.r.fill(180); }],
      [34.2, () => { s.G = [s.gr]; }],
      [34.95, () => { tapRip(world.t); A.poke('click', ...A.mid('.livec'), '.livec'); }],
      [36.5, () => { tapRip(world.t); A.poke('click', ...A.mid('[data-k=take]'), '[data-k=take]'); s.gr.wide.v = 12; }],
      [37.1, () => A.poke('pointerdown', ...s.padAt(37.1), '#pad')], [38.35, () => A.poke('pointerup', ...s.padAt(38.35), '#pad')],
      [38.5, () => { tapRip(world.t); A.poke('click', ...A.mid('[data-k=lc]'), '[data-k=lc]'); }],
    ];
    D.ev(`{ const st = document.createElement('style'); st.textContent = '#app > *:not(#s-live){display:none!important} #app{background:#d3d8df!important} #s-live{visibility:visible!important;opacity:1!important} #s-live > *:not(#liveDesk){display:none!important} #liveDesk{left:0!important;right:0!important;top:0!important} .deskbox{border-radius:0!important}'; document.head.append(st); mech.q.length = 0; }`);
    for (let i = 0; i < 40; i++) { await D.tick(); await new Promise((r) => requestAnimationFrame(r)); } D.ev(`scaleDesks()`);
  },
  /** トラックパッドの上の指。カーソルが4枚目の写真へ向かうように動かす */
  padAt(t) { const r = this.A.win.document.querySelector('#pad')?.getBoundingClientRect(); if (!r) return [200, 600]; const q = E.io(span(t, 37.15, 38.3)); const [dx, dy] = this.go || [0, 0]; return [r.left + r.width * .5 - dx * .5 + dx * q + Math.sin(q * Math.PI) * 10, r.top + r.height * .5 - dy * .5 + dy * q - Math.sin(q * Math.PI) * 24]; },
  /** 縦長だけの手入れ。壁が迫るあいだ、みんなの居場所も同じ割合で寄せる。会話では、カードより前の文をいったん消す */
  trim(t) {
    const s = this, A = s.A; if (t > 14 && t < 16) { const [w, h] = s.wh || [A.w, A.h], a = A.w / w, b = A.h / h; A.ev(`for (const m of mates) { m.x *= ${a}; m.y *= ${b}; m.R.x *= ${Math.sqrt(a * b)}; for (let i = 0; i < N; i++) m.r[i] *= Math.hypot(COS[i] * ${a}, SIN[i] * ${b}); }`); } s.wh = [A.w, A.h];
    if (t > 20.3 && t < 24.4) A.ev(`${t < 23 ? 'log.scrollTop = log.scrollHeight;' : ''} for (const n of log.children) if (!n.matches('.askc')) n.style.opacity = ${t < 23.7 ? 1 - span(t, 20.4, 20.9) : span(t, 23.85, 24.1)};`);
  },
  walls(t) {
    const st = (a) => spring(t - a, 2.5, .5), a = st(14), b = st(14.5), c = st(15), w = form(1920 - 640 * a - 500 * b - (780 - 402 * PH.k) * c, 1080 - 150 * a - 130 * b - (800 - 402 * PH.k) * c), h = form(1080 - 60 * a - 30 * b - (990 - 874 * PH.k) * c, 1920 - 260 * a - 200 * b - (1460 - 874 * PH.k) * c), k = lerp(1, PH.k, clamp(c, 0, 1)), A = this.A;
    A.put({ x: form(960 + 60 * a + 160 * b + 220 * c, 540), y: form(540, 960 + 60 * a + 90 * b + (PH.y - 1110) * c), k, w: w / k, h: h / k, r: lerp(0, 54, clamp(a * .4 + c * .6, 0, 1)), bz: Math.max(0, spring(t - 15, 3, .45)) });
  },
  async tick(t, dt) {
    const s = this, A = s.A, D = s.D;
    if (t < 16.4) s.walls(t); else {
      const z = keys(t, [[20.4, 0], [21.9, 1, E.io], [23.1, 1], [24.1, form(.42, 1), E.io], [27.6, .42], [28.2, 0, E.io]]), k = lerp(PH.k, form(1.56, 1.5), z), ph = spring(t - 15, 3, .45);
      let x = PH.x - z * form(20, 0), y = lerp(PH.y, form(540 - (640 - 437) * 1.56 + 40, 636 + CHAT_H * 1.5 / 2 + 62 * E.io(span(t, 23, 23.3))), z), rot = 0; if (t > 39.5) { const q = E.in(span(t, 39.5, 40)); x -= q * 2300; rot = -7 * q; } if (SHORT) y -= E.in(span(t, 24.5, 24.98)) * form(1700, 2300);
      A.put({ x, y, k, rot, w: 402, h: form(874, lerp(874, CHAT_H, z)), r: 54, bz: t < 17 ? ph : 1 });
    }
    // 地の色が、そのまま体へ縮んでいく
    const way = (id, q) => [0, 1].map((i) => lerp(MELT[id][0][i], MELT[id][1][i], q));
    if (SHORT) { const q = E.io(span(t, 11.98, 12.42)); A.ev(`window.__melt = ${t < 12.42 ? E.io(span(t, 12, 12.25)) : null}; window.__at = ${JSON.stringify({ luna: way('luna', q), money: way('money', q) })};`); }
    if (t < 12.42) { const q = E.io(span(t, 11.98, 12.42)), e = -900 * (1 - q); A.ev(`for (const id of ['luna', 'money']) { const m = by(id); m.R.x = ${lerp(MELT.R, 430, q)}; m.R.v = 0; ${TALL ? `m.eyeK.x = ${lerp(.4, 1, q)}; m.eyeK.v = 0;` : ''} } { const a = by('luna'), b = by('money'); a.x = ${way('luna', q)[0]}; a.y = ${way('luna', q)[1]}; b.x = ${way('money', q)[0]}; b.y = ${way('money', q)[1]}; a.vx = a.vy = b.vx = b.vy = 0; } window.__reg = { x0: ${e}, y0: ${e}, x1: ${W} - ${e}, y1: ${H} - ${e} };`); }
    else if (t < 15.2) A.ev(`window.__reg && (window.__reg = { x0: 10, y0: 10, x1: ${A.w} - 10, y1: ${A.h} - 10 });`); A.lay(); // 壁といっしょに、舞台の大きさも変わる
    if (t > 19 && t < 19.5) s.fg = (() => { const r = A.ev(`(() => { const e = by('luna').lab.querySelector('em').getBoundingClientRect(); return e.width ? [e.left + e.width / 2, e.top + e.height / 2] : [by('luna').x, by('luna').y + 40]; })()`); return A.out(...r); })();
    if (t > 36.9 && t < 37.12 && !s.go) { const [x, y] = A.ev(`[desk.x, desk.y]`), to = [36 + 30 + 67 * 3, 324]; s.go = [(to[0] - x) / 2.3, (to[1] - y) / 2.3]; }
    if (t > 37.1 && t < 38.35) A.poke('pointermove', ...s.padAt(t), '#pad');
    beats(s, t); if (TALL) s.trim(t); await A.tick(STEP.ms * (s.fast || 1));
    // 30秒版：カードが抜けたあとの会話は、飛ばずに、すべって詰まる
    if (SHORT && t > 23.2 && t < 25) A.ev(`{ const L = [...log.children].filter((n) => !n.matches('.askc')), g = window.__slip ||= { y: new Map(), o: 0 }, r = L.findLast((n) => g.y.has(n)); if (r) g.o = (g.y.get(r) + g.o - (r.offsetTop - log.scrollTop)) * ${Math.exp(-dt * 12)}; if (Math.abs(g.o) < .3) g.o = 0; g.y = new Map(L.map((n) => [n, n.offsetTop - log.scrollTop])); for (const n of L) n.style.translate = '0 ' + g.o + 'px'; }`);
    if (t > 33) { const st = A.ev(`JSON.stringify({ x: desk.x, y: desk.y, i: desk.i, ph: desk.ph, t: desk.t, k: desk.k, vals: desk.vals, shot: desk.shot, mine: desk.mine, rip: desk.rip, from: desk.from })`); D.ev(`Object.assign(desk, ${st})`); await D.tick(); }
    // 舞台の大きな顔
    world.face = s.F = t < 28.5 ? { x: form(560, 540), y: form(300, lerp(516, 352, E.io(span(t, 23, 23.28)))) + ring(t - 23.76, 3, .2) * 46 - 26 * spring(t - 23.2, 3, .6) * (t < 23.76 ? 1 : Math.max(0, 1 - (t - 23.76) * 4)), h: form(150, 136), gap: form(112, 104) } : t < 33.75 ? { x: 560, y: lerp(210, 300, spring(t - 31.55, 2, .6)), h: 130, gap: 97 } : { x: 560, y: 158, h: 104, gap: 78 };
    if (SHORT) s.F.y -= E.in(span(t, 24.56, 24.98)) * 900;
    const { gl, gg, gr } = s;
    if (s.G.includes(gl)) { const q = A.ev(`by('luna')`); mirror(gl, q, A); if (!gl.look || t < 20.4) { const [x, y] = [A.x, A.y + 120]; gl.look = { x, y }; } if (t > 24.1 && t < 27.5) gl.look = { x: A.x, y: A.y + (t < 25.4 ? 0 : 120) }; if (t > 26.95) gl.happyUntil = 0; if (hit(27.4)) gl.blink = world.t; if (t > 27.8) gl.look = null; gl.mouth.t = 0; }
    if (s.G.includes(gg)) { const n = Math.min(TYPED.length, Math.floor((t - 28.75) * 12) + 1); gg.look = t < 30.8 ? { x: 240 + n / TYPED.length * 660, y: 700 } : t < 31.5 ? { x: s.px || 560, y: s.py || 700 } : { x: 1400, y: 560 }; gg.wide.t = t < 31.4 ? .8 : 0; if (hit(31.55)) gg.smile(1.5); }
    if (s.G.includes(gr)) { const [x, y] = t < 34.4 ? [1300, 600] : D.out(...A.ev(`[desk.x, desk.y]`)); gr.look = { x, y }; gr.wide.t = t > 36.5 ? .9 : 0; if (hit(39.15)) gr.blink = world.t; if (t > 38.95) gr.look = t < 39.3 ? { x: A.x, y: A.y } : null; }
    playMates(s.G, dt, null);
    // 大きな入力欄は、端末の中の口まで飛んでいく
    if (s.flyT && t < 31.6) s.mouth = A.out(...A.ev(`by('garden').mouthAt()`));
  },
  draw(t) {
    const s = this, c = g0, A = s.A; fillAll(c, t < 27 ? INKC : [250, 250, 250]); const off = t > 39.5 ? -E.in(span(t, 39.5, 40)) * 2300 : 0;
    const F = s.F; world.face = F; if (off) fillAll(c, spread(s.gr.tint)); c.save(); c.translate(off, 0); for (const m of [...s.G].sort((a, b) => a.z - b.z)) m.draw(c); c.restore();
    for (const [a, m, x, y] of [[23.75, s.gl, F.x, F.y + F.h * 1.5], [31.5, s.gg, ...(s.mouth || [0, 0])]]) if (t > a && t < a + .9) { gulpWave(c, x, y, t - a, spread(m.tint), m.tint); m.drawEyes(c, 1, m.R.x); }
    const mo = keys(t, [[23.12, 0], [23.3, 1.05, E.out], [23.64, 1], [23.76, 0, E.in]]); if (t > 23 && t < 23.8) maw(c, F, mo);
    if (s.card && t < 23.75) { const K = s.card, u = E.out(span(t, 23.05, 23.22)), q = E.io(span(t, 23.2, 23.75)), k = lerp(K.k * (1 + .07 * u), .05, E.io(span(t, 23.26, 23.75))); K.put(lerp(K.x - 26 * u, F.x, q), lerp(K.y - 34 * u, F.y + F.h * 1.5, q) - Math.sin(q * Math.PI) * 70, k, -4 * u - Math.sin(q * Math.PI) * 14); K.n.style.boxShadow = `${14 * u}px ${18 * u}px 0 rgba(33,37,43,.16)`; }
    // PC の画面と、端末の画面は同じもの
    if (t > 34.2) { const q = spring(t - 34.25, 1.9, .5), y = lerp(1150, 262, q), D = s.D; c.save(); c.translate(off, 0); monitor(c, { x: 125, y, w: 870, h: 544, dark: .2 }, (c, x, y, w, h) => { c.fillStyle = '#d3d8df'; c.fillRect(x, y, w, h); }); c.restore(); D.put({ x: 560 + off, y: y + 272, k: 870 / 640 }); }
    // 入力欄
    const p = s.pill; if (t > 28.6 && t < 31.52) {
      const n = clamp(Math.floor((t - 28.75) * 12 + 1e-6) + 1, 0, TYPED.length), txt = t < 28.75 ? '' : TYPED.slice(0, n), pop = spring(t - 28.6, 2.6, .5), f = s.flyT ? clamp((t - s.flyT) / .62, 0, 1) : 0, q = f * f * (3 - 2 * f); if (p.dataset.t !== txt) { p.dataset.t = txt; p.textContent = txt || ' '; } const blink = !s.flyT && (t * 2 % 1 < .5 || t < 30.4); p.style.boxShadow = 'none';
      const w0 = p.offsetWidth, m = s.mouth || [1400, 500], x = lerp(560, m[0], q), y = lerp(676, m[1], q) - Math.sin(q * Math.PI) * 210, k = lerp(1, .05, E.in(f)) * pop; s.px = x; s.py = y; p.style.minWidth = '330px'; p.style.visibility = 'visible'; p.style.transform = `translate(${x - w0 / 2}px,${y - 56}px) rotate(${-7 * Math.sin(q * Math.PI)}deg) scale(${k})`; p.style.backgroundImage = blink ? 'linear-gradient(#fafafa,#fafafa)' : 'none'; p.style.backgroundRepeat = 'no-repeat'; p.style.backgroundSize = '5px 56px'; p.style.backgroundPosition = `${w0 - 47}px 28px`;
    } else p.style.visibility = 'hidden';
    if (off) s.els.forEach((e) => { if (e.o) e.o.dx = () => off; });
    s.touch(t);
  },
  /** 指の道すじ */
  touch(t) {
    const s = this, A = s.A, f = finger, go = (a, b, from, to) => { const q = E.io(span(t, a, b)); f.x = lerp(from[0], to[0], q); f.y = lerp(from[1], to[1], q) - Math.sin(q * Math.PI) * 24; }, fade = (a, b, c, d) => { f.a = Math.min(span(t, a, b), 1 - span(t, c, d)); };
    const home = [A.x + 260, H + 50], spot = (q, fb) => { const p = A.mid(q); return p ? A.out(...p) : fb || [A.x, A.y]; };
    if (t > 18.9 && t < 20) { fade(18.9, 19.05, 19.65, 19.8); go(18.9, 19.42, home, s.fg || [A.x, A.y]); f.down = t > 19.46 && t < 19.62 ? 1 : 0; }
    else if (t > 21.6 && t < 23.6) { if (t < 23) s.hd = spot('.hold'); fade(21.6, 21.8, 23.15, 23.4); go(21.6, 22.2, [A.x + 320, H + 50], s.hd); f.down = t > 22.24 && t < 23.1 ? 1 : 0; const v = clamp((t - 22.28) / .72, 0, 1); if (v > 0 && t < 23.02) { const c = g1; c.beginPath(); c.arc(f.x, f.y, 58, -TAU / 4, -TAU / 4 + v * TAU); c.lineWidth = 9; c.lineCap = 'round'; c.strokeStyle = css(INKC); c.stroke(); } if (t >= 23) { const u = (t - 23) / .5; if (u < 1) { const c = g1; c.beginPath(); c.arc(f.x, f.y, 58 + E.out(u) * 90, 0, TAU); c.lineWidth = 9 * (1 - u); c.strokeStyle = css(INKC, 1 - u); c.stroke(); } } }
    else if (t > 27.95 && t < 28.5) { if (t < 28.2) s.ak = spot('#askb'); fade(27.95, 28.05, 28.3, 28.45); go(27.95, 28.17, home, s.ak); f.down = t > 28.17 && t < 28.28 ? 1 : 0; }
    else if (t > 30.45 && t < 31.2) { if (t < 30.88) s.sd = spot('#askS'); fade(30.45, 30.6, 30.98, 31.15); go(30.45, 30.83, [A.x + 330, H + 50], s.sd); f.down = t > 30.83 && t < 30.95 ? 1 : 0; }
    else if (t > 33.2 && t < 34) { if (t < 33.7) s.rs = A.out(...A.ev(`[by('research').x + by('research').R.x * .35, by('research').y + by('research').R.x * .45]`)); fade(33.2, 33.35, 33.8, 33.95); go(33.2, 33.66, home, s.rs); f.down = t > 33.66 && t < 33.78 ? 1 : 0; }
    else if (t > 34.5 && t < 35.3) { if (t < 34.95) s.lc = spot('.livec .cap'); fade(34.5, 34.62, 35.05, 35.2); go(34.5, 34.9, home, s.lc); f.down = t > 34.9 && t < 35.03 ? 1 : 0; }
    else if (t > 36 && t < 39.2) { const pad = t < 38.4 ? A.out(...s.padAt(t)) : null; if (t < 36.5) s.tk = spot('[data-k=take]'); fade(36, 36.15, 38.85, 39.05); if (t < 36.62) go(36, 36.45, home, s.tk); else if (t < 38.36) { s.pd = pad; const a = A.out(...s.padAt(37)); if (t < 37.1) go(36.62, 37.05, s.tk, a); else [f.x, f.y] = pad; } else { s.lk = s.lk || spot('[data-k=lc]'); go(38.36, 38.48, s.pd, s.lk); } f.down = (t > 36.45 && t < 36.6) || (t > 37.08 && t < 38.33) || (t > 38.48 && t < 38.6) ? 1 : 0; }
  },
});
