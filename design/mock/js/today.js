// きょう：一日は、月の上。毎日のルーティンが、月の縁に旗として立つ。
const SKY = [[0, [27, 26, 44]], [4.6, [44, 40, 74]], [6, [240, 158, 138]], [7.4, [255, 214, 165]], [9.5, [170, 222, 243]], [15.2, [142, 206, 241]], [17.2, [255, 180, 108]], [18.4, [232, 108, 92]], [20, [62, 47, 92]], [22, [27, 26, 44]], [24, [27, 26, 44]]];
const sky = (h) => { h = ((h % 24) + 24) % 24; for (let i = 1; i < SKY.length; i++) if (h <= SKY[i][0]) return mix(SKY[i - 1][1], SKY[i][1], (h - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0])); return SKY[0][1]; };
const nowH = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
const hm = (h) => { h = ((h % 24) + 24) % 24; const m = Math.round(h * 60) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const gap = (a, b) => { let d = (a - b) % 24; if (d > 12) d -= 24; if (d < -12) d += 24; return d; };
const td = { rot: nowH(), v: 0, goal: null, held: false, foc: -1, R: 292 };
const stars = Array.from({ length: 70 }, () => [Math.random() * TAU, 300 + Math.random() * 480, Math.random() * 1.3 + .5]);
const craters = Array.from({ length: 26 }, (_, i) => [i * 2.4, 96 + (i * 67) % 128, 7 + (i * 13) % 22]);
const nearest = (h) => EVENTS.reduce((b, e, i) => Math.abs(gap(e.h, h)) < Math.abs(gap(EVENTS[b].h, h)) ? i : b, 0);
const today = {
  geo() { const c = $('#tdCard'), top = Math.max(c.offsetTop + c.offsetHeight + 122, Math.min(world.H * .69, world.H - 210)); return { cx: world.W / 2, cy: top + td.R, top }; },
  enter() { tdState(); if (!$('#tdList').hidden) tdListed(true); td.foc = -1; td.goal = null; td.rot = nowH(); const up = EVENTS.findIndex((e) => e.h >= td.rot); td.goal = EVENTS[nearest(nowH())].h; if (up < 0) td.goal = EVENTS[EVENTS.length - 1].h; },
  tick(dt) {
    if (!td.held) {
      if (td.goal === null) { td.rot += td.v * dt; td.v *= Math.exp(-3.2 * dt); if (Math.abs(td.v) < 1.6) td.goal = EVENTS[nearest(td.rot + td.v * .2)].h; }
      if (td.goal !== null) { const d = gap(td.goal, td.rot); if (calm.matches) { td.rot = td.goal; td.v = 0; } else { td.v += (d * 62 - td.v * 13) * dt; td.rot += td.v * dt; } }
    }
    td.rot = ((td.rot % 24) + 24) % 24; const f = nearest(td.rot); if (f !== td.foc) { td.foc = f; tdCard(); buzz(4); mates.forEach((m) => { if (m.id === EVENTS[f].m) m.boing(190); }); }
    const e = EVENTS[f], still = Math.abs(gap(e.h, td.rot)) < .06; $('#clock').textContent = still ? hm(e.h) : hm(Math.round(td.rot * 12) / 12);
    const c = sky(td.rot), G = today.geo(); world.groundTo = c; world.ground = mix(world.ground, c, ease(14, dt)); const ink = lum(c) > .5; $('#s-today').style.setProperty('--sky', ink ? '#17140f' : '#f6f2eb'); app.style.setProperty('--bar', ink ? '#17140f' : '#f6f2eb'); setField(c); $('#b-now').classList.toggle('off', Math.abs(gap(EVENTS[nearest(nowH())].h, td.rot)) < .3);
    for (const m of mates) { if (m.away) continue;
      const mine = EVENTS.filter((q) => q.m === m.id); if (!mine.length || S.view === 'empty' || S.view === 'err') { toward(m, world.W / 2, world.H + 90, 30, dt); continue; }
      const q = mine.reduce((b, x) => Math.abs(gap(x.h, td.rot)) < Math.abs(gap(b.h, td.rot)) ? x : b), a = gap(q.h, td.rot) / 24 * TAU, on = q === e, R = on ? 57 : 37, d = td.R + R * .84;
      toward(m, G.cx + Math.sin(a) * d, G.cy - Math.cos(a) * d, R, dt, 210, 22); m.rot.t = a; m.eyeUp.t = .15; m.eyeK.t = 1.12; m.awake = on; m.look = on || world.t - world.ptr.t < 1 ? null : { x: G.cx, y: G.top - 60 };
    }
  },
  under(c) {
    const G = today.geo(), g = world.ground, night = clamp((.52 - lum(g)) / .25, 0, 1), base = -td.rot / 24 * TAU;
    if (night > 0) { c.fillStyle = '#fff'; for (const [a, r, s] of stars) { const q = a + base * .6; c.globalAlpha = night * (.45 + .35 * Math.sin(world.t + a * 9)); c.beginPath(); c.arc(G.cx + Math.cos(q) * r, G.cy + Math.sin(q) * r, s, 0, TAU); c.fill(); } c.globalAlpha = 1; }
    c.save(); c.beginPath(); c.arc(G.cx, G.cy, td.R, 0, TAU); c.fillStyle = css(mix([198, 191, 180], g, .28)); c.fill(); c.clip(); c.beginPath(); c.arc(G.cx - 16, G.cy - 3, td.R, 0, TAU); c.fillStyle = css(mix([241, 238, 231], g, .1)); c.fill();
    for (const [a, r, s] of craters) { const q = a + base, x = G.cx + Math.sin(q) * r, y = G.cy - Math.cos(q) * r; c.fillStyle = css(mix([219, 214, 204], g, .1)); c.beginPath(); c.arc(x, y, s, 0, TAU); c.fill(); c.fillStyle = css(mix([228, 224, 215], g, .1)); c.beginPath(); c.arc(x + s * .14, y + s * .18, s * .8, 0, TAU); c.fill(); }
    c.restore(); c.strokeStyle = c.fillStyle = 'rgba(23,20,15,.7)'; c.lineCap = 'round'; c.textAlign = 'center'; c.font = '700 14px "LINE Seed JP", sans-serif';
    for (let h = 0; h < 24; h++) { const a = gap(h, td.rot) / 24 * TAU; if (Math.abs(a) > 1.5) continue; c.save(); c.translate(G.cx, G.cy); c.rotate(a); c.lineWidth = h % 3 ? 2 : 3; c.beginPath(); c.moveTo(0, -td.R + 9); c.lineTo(0, -td.R + (h % 3 ? 14 : 19)); c.stroke(); if (h % 3 === 0) c.fillText(h, 0, -td.R + 38); c.restore(); }
    const n = nowH(); for (const e of EVENTS) { const a = gap(e.h, td.rot) / 24 * TAU; if (Math.abs(a) > 1.6) continue; c.save(); c.translate(G.cx, G.cy); c.rotate(a + .012); const m = by(e.m) || { color: '#a9a399' }, y = -td.R; c.strokeStyle = 'rgba(23,20,15,.8)'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(0, y + 3); c.lineTo(0, y - 28); c.stroke(); c.beginPath(); c.moveTo(1, y - 28); c.lineTo(17, y - 22.500); c.lineTo(1, y - 16); c.closePath(); c.fillStyle = e.on ? m.color : '#a9a399'; e.h <= n || !e.on ? c.fill() : (c.fillStyle = '#fff', c.fill(), c.strokeStyle = m.color, c.stroke()); c.restore(); }
    { const a = gap(n, td.rot) / 24 * TAU; if (Math.abs(a) < 1.5) { c.save(); c.translate(G.cx, G.cy); c.rotate(a); const y = -td.R + 50; c.fillStyle = '#17140f'; c.beginPath(); c.moveTo(-6, y); c.lineTo(0, y - 9); c.lineTo(6, y); c.fill(); c.beginPath(); c.roundRect(-23, y - 1, 46, 25, 12.5); c.fill(); c.fillStyle = '#fff'; c.font = '700 13px "LINE Seed JP", sans-serif'; c.fillText('いま', 0, y + 16.500); c.restore(); } }
  },
};
const rel = (e) => { const d = Math.round((e.h - nowH()) * 60), a = Math.abs(d), s = a >= 60 ? `${Math.floor(a / 60)}時間${a % 60 ? (a % 60) + '分' : ''}` : `${a}分`; return d > 0 ? `${s}後` : a < 2 ? 'ついさっき' : `${s}前に済みました`; };
const doneMark = (e) => `ルーティン「${e.t}」${hm(e.h)}`;
/** 実行する。結果は、送り先の設定どおりに届く。 */
function runNow(e) {
  const m = by(e.m); if (!m) return; m.smile(1.6); m.boing(200); e.running = true; e.times++; const inbox = { id: 'q' + Date.now(), k: 'res', m: e.m, t: e.t, w: 'いま', run: 1, d: '実行中', un: 0 }; if (e.to.includes('inbox')) INBOX.push(inbox); if (S.scr === 'page') drawPage();
  const fin = () => { e.running = false; Object.assign(inbox, { run: 0, un: 1, d: e.done || '終わりました。' }); RUNS.unshift({ id: 'n' + Date.now(), st: 'ok', w: 'いま', ms: '38秒', g: '今日' }); if (S.scr === 'page') drawPage(); refresh(); };
  if (e.to.includes('chat')) { m.threads[0].msgs.push({ tag: `ルーティン「${e.t}」 いま実行` }); if (live(m) && !m.th) drawChat(m); answer(m, '', e.done || '終わりました。', m.threads[0]).then(fin); } else { m.state = 'work'; m.busy = m.busy || false; refresh(); setTimeout(() => { m.state = 'idle'; fin(); say(`「${e.t}」が終わりました`); }, 2600); } say(`${m.name}が始めました`);
}
/** 結果のある場所を開く。会話に届く設定なら、その会話へ。 */
function openResult(e) { const m = by(e.m); if (!m) return; if (e.to.includes('chat')) { const L = m.threads[0].msgs; if (!L.some((q) => q.a === e.done) && m.id !== 'letter') { const i = L.findIndex((q) => q.ask || q.live || q.log); L.splice(i < 0 ? L.length : Math.max(0, i - 1), 0, { tag: doneMark(e) }, { a: e.done, ts: hm(e.h) }); } m.th = 0; openChat(m); } else goTo('run', `${e.id}:n2`); }
function tdCard() {
  const e = EVENTS[td.foc], m = by(e.m), past = e.h <= nowH(), C = $('#tdCard'); C.style.setProperty('--tw', `${td.v > 0 ? 1.6 : -1.6}deg`); C.classList.remove('swap'); void C.offsetWidth; C.classList.add('swap');
  $('#tdWhen').textContent = `${fmtDay(new Date())} ${WD[new Date().getDay()]}曜日`; if (!m) { C.innerHTML = `<h3>${esc(e.t)}</h3><p class="tx">担当がいなくなりました。</p>`; return; }
  C.innerHTML = `<div class="by"><span>${esc(m.name)}</span><span>${!e.on ? '停止中' : rel(e)}</span></div><h3>${esc(e.t)}</h3><p class="tx">${phrase(past && e.on ? e.done : e.plan)}</p><div class="row"><label class="sw"><input type="checkbox" ${e.on ? 'checked' : ''}><i></i><span>毎日</span></label><button class="obtn" data-a="more">くわしく</button><button class="obtn" data-a="go">${past ? '結果を見る' : 'いま実行'}</button></div>`;
  $('input', C).onchange = (q) => { e.on = q.target.checked; $('.by', C).lastChild.textContent = e.on ? rel(e) : '停止中'; m.boing(120); }; $('[data-a=more]', C).onclick = () => goTo('routine', e.id);
  $('[data-a=go]', C).onclick = () => { if (past) openResult(e); else if (S.test) say('テストモードでは実行できません'); else runNow(e); };
}
{ const s = $('#s-today'); let q = null;
  s.addEventListener('pointerdown', (e) => { if (e.target.closest('button,label,#tdList')) return; q = { x: e.clientX, t: e.timeStamp }; td.held = true; td.goal = null; td.v = 0; s.setPointerCapture(e.pointerId); });
  s.addEventListener('pointermove', (e) => { if (!q) return; const dx = e.clientX - q.x, dt = Math.max(1, e.timeStamp - q.t) / 1000, dh = -dx / (td.R * TAU / 24); td.rot += dh; td.v = lerp(td.v, dh / dt, .4); q = { x: e.clientX, t: e.timeStamp }; });
  const up = () => { if (!q) return; q = null; td.held = false; td.v = clamp(td.v, -26, 26); }; s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up);
  const step = (d) => { td.goal = EVENTS[(td.foc + d + EVENTS.length) % EVENTS.length].h; td.held = false; }; $('#b-prev').innerHTML = ico(I.back, 28); $('#b-next').innerHTML = ico(I.go, 28); $('#b-prev').onclick = () => step(-1); $('#b-next').onclick = () => step(1); $('#b-now').onclick = () => { td.goal = EVENTS[nearest(nowH())].h; };
  $('#b-list').innerHTML = ico(I.list); $('#b-list').onclick = () => tdListed($('#tdList').hidden); $('#b-addr').innerHTML = ico(I.plus); $('#b-addr').onclick = () => goTo('routineedit', 'new');
}
function tdListed(on) {
  const L = $('#tdList'), s = $('#s-today'); L.hidden = !on; s.classList.toggle('listed', on); $('#b-list').setAttribute('aria-pressed', on); $('#b-list').setAttribute('aria-label', on ? '月の上に戻す' : '一覧で見る'); $('#b-list').innerHTML = ico(on ? I.today : I.list); if (!on) return; const n = nowH(); let put1 = false; L.replaceChildren();
  for (const e of EVENTS) { if (!put1 && e.h > n) { put1 = true; L.append(el('<div class="nowline">いま</div>')); } const b = el(`<button><time>${hm(e.h)}</time>${faceOf(e.m, 40, e.on ? 'idle' : 'sleep')}<span>${esc(e.t)}<small>${esc(nameOf(e.m))}・${!e.on ? '停止中' : e.h <= n ? '済み' : rel(e)}</small></span></button>`); b.onclick = () => { tdListed(false); td.goal = e.h; }; L.append(b); } if (!put1) L.append(el('<div class="nowline">いま</div>')); L.append(el(`<button class="allr" data-go="routines"><span>すべてのルーティン</span><small>${ROUTINES.length}件</small>${ico(I.go, 18)}</button>`)); $('.allr', L).onclick = () => goTo('routines');
}
/** 予定がない日と、つながらない日。 */
function tdState() { const v = S.view, bad = ['load', 'empty', 'err'].includes(v), B = $('#tdBlank'); $('#s-today').classList.toggle('bare', bad); B.hidden = !bad; if (bad) B.innerHTML = v === 'load' ? '<div class="loading"><i><u></u></i><span>今日の予定を読み込んでいます</span></div>' : v === 'empty' ? blank('今日の予定はありません', '毎朝のまとめや、週に一度の点検を任せられます。', btn('ルーティンを作る', { ink: 1, do: 'new', i: 'plus' })) : blank('予定を読み込めませんでした', '接続を確かめて、もう一度お試しください。', btn('もう一度試す', { do: 'reconnect', i: 'redo' })); }
wire($('#tdBlank'), () => ({ v: {}, on: { new: () => goTo('routineedit', 'new'), reconnect: () => reconnect() } }));
