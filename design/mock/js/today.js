// 今日：一日は、月の上。毎日のルーティンが、月の縁に旗として立つ。
const SKY = [[0, [40, 44, 52]], [4.6, [62, 68, 81]], [6, [243, 200, 190]], [7.4, [242, 228, 202]], [9.5, [208, 230, 240]], [15.2, [190, 220, 236]], [17.2, [240, 214, 170]], [18.4, [238, 188, 177]], [20, [78, 82, 104]], [22, [40, 44, 52]], [24, [40, 44, 52]]];
const sky = (h) => { h = ((h % 24) + 24) % 24; for (let i = 1; i < SKY.length; i++) if (h <= SKY[i][0]) return mix(SKY[i - 1][1], SKY[i][1], (h - SKY[i - 1][0]) / (SKY[i][0] - SKY[i - 1][0])); return SKY[0][1]; };
const nowH = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
const hm = (h) => { h = ((h % 24) + 24) % 24; const m = Math.round(h * 60) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const gap = (a, b) => { let d = (a - b) % 24; if (d > 12) d -= 24; if (d < -12) d += 24; return d; };
const td = { rot: nowH(), h: nowH(), v: 0, goal: null, held: false, foc: -1, R: 292 }; // rot と goal は縁の上の位置、h はその時刻
const stars = Array.from({ length: 70 }, () => [Math.random() * TAU, 300 + Math.random() * 480, Math.random() * 1.3 + .5]);
const craters = Array.from({ length: 26 }, (_, i) => [i * 2.4, 96 + (i * 67) % 128, 7 + (i * 13) % 22]);
/* ---------- 縁の上の場所 ---------- */
// 予定ごとに1人分の場所を取る。混んでいる時間は縁が広がり、その分だけ空いている時間が詰まる。離れた予定だけの日は、時刻がそのまま位置になる。
const SPOT = 80, FLAG = 34; // となりとの間隔。担当が同じなら体は1つなので、旗の分だけでよい
const day = { key: '', L: [], len: [], G: [], f: 1 };
function layDay() {
  const key = EVENTS.map((e) => e.id + e.m + e.h).join(); if (key === day.key) return; day.key = key; EVENTS.sort((a, b) => a.h - b.h);
  const n = EVENTS.length, u = 24 / TAU / (td.R + 31), next = (i) => EVENTS[(i + 1) % n], sum = (L) => L.reduce((a, b) => a + b, 0);
  const len = EVENTS.map((e, i) => next(i).h - e.h + (i === n - 1 ? 24 : 0)); let need = EVENTS.map((e, i) => (next(i).m === e.m ? FLAG : SPOT) * u); day.f = Math.min(1, 23 / sum(need)); need = need.map((q) => q * day.f);
  const lack = sum(len.map((l, i) => Math.max(0, need[i] - l))), room = sum(len.map((l, i) => Math.max(0, l - need[i]))), k = room ? lack / room : 0;
  day.len = len; day.L = len.map((l, i) => l < need[i] ? need[i] : l - (l - need[i]) * k); let p = EVENTS[0].h; EVENTS.forEach((e, i) => { e.p = p; p += day.L[i]; });
  day.G = []; for (const e of EVENTS) { const g = day.G.at(-1); if (g && Math.abs(g.h - e.h) < 1e-4) { g.b = e.p; g.n++; } else day.G.push({ h: e.h, a: e.p, b: e.p, n: 1 }); }
  td.rot = posOf(td.h);
}
const posOf = (h) => { let i = EVENTS.length - 1; if (h >= EVENTS[0].h) while (EVENTS[i].h > h) i--; else h += 24; return EVENTS[i].p + (day.len[i] ? (h - EVENTS[i].h) / day.len[i] * day.L[i] : 0); };
const hourAt = (p) => { let d = (((p - EVENTS[0].p) % 24) + 24) % 24, i = 0; while (i < EVENTS.length - 1 && d >= day.L[i]) d -= day.L[i++]; return (EVENTS[i].h + d / day.L[i] * day.len[i]) % 24; };
/** 縁の角度。選んでいる相手は大きいので、となりを少しだけ外へよける。 */
const rimA = (p) => { const a = gap(p, td.rot) / 24 * TAU, x = a * (td.R + 31); return a + Math.sign(x) * Math.min(1, Math.abs(x) / SPOT) * 17 / (td.R + 31); };
const nearest = (p) => EVENTS.reduce((b, e, i) => Math.abs(gap(e.p, p)) < Math.abs(gap(EVENTS[b].p, p)) ? i : b, 0);
const nearNow = () => EVENTS[nearest(posOf(nowH()))];
const dayTo = (e) => { layDay(); td.v = 0; td.goal = e.p; };
const today = {
  geo() { const c = $('#tdCard'), top = Math.max(c.offsetTop + c.offsetHeight + 122, Math.min(world.H * .69, world.H - 210)); return { cx: world.W / 2, cy: top + td.R, top }; },
  enter() { tdState(); if (!$('#tdList').hidden) tdListed(true); layDay(); td.foc = -1; td.v = 0; td.h = nowH(); td.rot = posOf(td.h); td.goal = (EVENTS.some((e) => e.h >= td.h) ? nearNow() : EVENTS.at(-1)).p; },
  tick(dt) {
    layDay();
    if (!td.held) {
      if (td.goal === null) { td.rot += td.v * dt; td.v *= Math.exp(-3.2 * dt); if (Math.abs(td.v) < 1.6) td.goal = EVENTS[nearest(td.rot + td.v * .2)].p; }
      if (td.goal !== null) { const d = gap(td.goal, td.rot); if (calm.matches) { td.rot = td.goal; td.v = 0; } else { td.v += (d * 62 - td.v * 13) * dt; td.rot += td.v * dt; } }
    }
    td.rot = ((td.rot % 24) + 24) % 24; td.h = hourAt(td.rot); const f = nearest(td.rot); if (f !== td.foc) { td.foc = f; tdCard(); buzz(4); mates.forEach((m) => { if (m.id === EVENTS[f].m) m.boing(190); }); }
    const e = EVENTS[f], still = Math.abs(gap(e.p, td.rot)) < .06; $('#clock').textContent = still ? hm(e.h) : hm(Math.round(td.h * 12) / 12);
    const c = sky(td.h), G = today.geo(); world.groundTo = c; world.ground = mix(world.ground, c, ease(14, dt)); const ink = lum(c) > .5; $('#s-today').style.setProperty('--sky', ink ? '#383a42' : '#dcdfe4'); app.style.setProperty('--bar', ink ? '#383a42' : '#dcdfe4'); setField(c); $('#b-now').classList.toggle('off', Math.abs(gap(nearNow().p, td.rot)) < .3);
    for (const m of mates) { if (m.away) continue; m.z = 0;
      const mine = EVENTS.filter((q) => q.m === m.id); if (!mine.length || S.view === 'empty' || S.view === 'err') { toward(m, world.W / 2, world.H + 90, 30, dt); continue; }
      const q = mine.reduce((b, x) => Math.abs(gap(x.p, td.rot)) < Math.abs(gap(b.p, td.rot)) ? x : b), a = rimA(q.p), on = q === e, R = on ? 57 * Math.max(.8, day.f) : 37 * day.f, d = td.R + R * .84; m.z = on ? 9 : 0; m.slot = q;
      toward(m, G.cx + Math.sin(a) * d, G.cy - Math.cos(a) * d, R, dt, 210, 22); m.rot.t = a; m.eyeUp.t = .15; m.eyeK.t = 1.12; m.awake = on; m.look = on || world.t - world.ptr.t < 1 ? null : { x: G.cx, y: G.top - 60 };
    }
  },
  under(c) {
    const G = today.geo(), g = world.ground, night = clamp((.52 - lum(g)) / .25, 0, 1), base = -td.rot / 24 * TAU;
    if (night > 0) { c.fillStyle = '#fff'; for (const [a, r, s] of stars) { const q = a + base * .6; c.globalAlpha = night * (.45 + .35 * Math.sin(world.t + a * 9)); c.beginPath(); c.arc(G.cx + Math.cos(q) * r, G.cy + Math.sin(q) * r, s, 0, TAU); c.fill(); } c.globalAlpha = 1; }
    c.save(); c.beginPath(); c.arc(G.cx, G.cy, td.R, 0, TAU); c.fillStyle = css(mix([200, 203, 210], g, .28)); c.fill(); c.clip(); c.beginPath(); c.arc(G.cx - 16, G.cy - 3, td.R, 0, TAU); c.fillStyle = css(mix([246, 246, 248], g, .1)); c.fill();
    for (const [a, r, s] of craters) { const q = a + base, x = G.cx + Math.sin(q) * r, y = G.cy - Math.cos(q) * r; c.fillStyle = css(mix([224, 226, 231], g, .1)); c.beginPath(); c.arc(x, y, s, 0, TAU); c.fill(); c.fillStyle = css(mix([233, 235, 239], g, .1)); c.beginPath(); c.arc(x + s * .14, y + s * .18, s * .8, 0, TAU); c.fill(); }
    c.restore(); c.strokeStyle = c.fillStyle = 'rgba(56,58,66,.78)'; c.lineCap = 'round'; c.textAlign = 'center'; c.font = '700 14px "LINE Seed JP", sans-serif';
    const n = nowH(), an = gap(posOf(n), td.rot) / 24 * TAU, free = (a) => Math.abs(a - an) * (td.R - 38) > 34; // 「現在」の札と重なる時刻は書かない
    for (let h = 0; h < 24; h++) { if (day.G.some((g) => g.n > 1 && g.h === h)) continue; const a = gap(posOf(h), td.rot) / 24 * TAU; if (Math.abs(a) > 1.5) continue; c.save(); c.translate(G.cx, G.cy); c.rotate(a); c.lineWidth = h % 3 ? 2 : 3; c.beginPath(); c.moveTo(0, -td.R + 9); c.lineTo(0, -td.R + (h % 3 ? 14 : 19)); c.stroke(); if (h % 3 === 0 && free(a)) c.fillText(h, 0, -td.R + 38); c.restore(); }
    // 同じ時刻の予定は、一本の線でつないで、まんなかに時刻を書く
    for (const g of day.G) { if (g.n < 2) continue; const w = (g.b - g.a) / 24 * TAU, a = gap((g.a + g.b) / 2, td.rot) / 24 * TAU; if (Math.abs(a) - w / 2 > 1.5) continue; c.save(); c.translate(G.cx, G.cy); c.rotate(a); c.lineWidth = 5; c.beginPath(); c.arc(0, 0, td.R - 17, -TAU / 4 - w / 2, -TAU / 4 + w / 2); c.stroke(); if (free(a)) c.fillText(hm(g.h), 0, -td.R + 43); c.restore(); }
    for (const e of EVENTS) { const a = rimA(e.p); if (Math.abs(a) > 1.6) continue; c.save(); c.translate(G.cx, G.cy); c.rotate(a + .012); const m = by(e.m), hue = e.on && m ? css(m.rgb) : '#a9adb8', y = -td.R; c.strokeStyle = 'rgba(56,58,66,.85)'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(0, y + 3); c.lineTo(0, y - 28); c.stroke(); c.beginPath(); c.moveTo(1, y - 28); c.lineTo(17, y - 22.500); c.lineTo(1, y - 16); c.closePath(); c.fillStyle = hue; e.h <= n || !e.on ? c.fill() : (c.fillStyle = '#fff', c.fill(), c.strokeStyle = hue, c.stroke()); c.restore(); }
    { const a = an; if (Math.abs(a) < 1.5) { c.save(); c.translate(G.cx, G.cy); c.rotate(a); const y = -td.R + 50; c.fillStyle = '#383a42'; c.beginPath(); c.moveTo(-6, y); c.lineTo(0, y - 9); c.lineTo(6, y); c.fill(); c.beginPath(); c.roundRect(-23, y - 1, 46, 25, 12.5); c.fill(); c.fillStyle = '#fff'; c.font = '700 13px "LINE Seed JP", sans-serif'; c.fillText('現在', 0, y + 16.500); c.restore(); } }
  },
};
const rel = (e) => { const d = Math.round((e.h - nowH()) * 60), a = Math.abs(d), s = a >= 60 ? `${Math.floor(a / 60)}時間${a % 60 ? (a % 60) + '分' : ''}` : `${a}分`; return d > 0 ? `${s}後` : a < 2 ? 'ついさっき' : `${s}前に完了`; };
const doneMark = (e) => `ルーティン「${e.t}」${hm(e.h)}`;
/** 実行する。結果は、送り先の設定どおりに届く。 */
function runNow(e) {
  const m = by(e.m); if (!m) return; m.smile(1.6); m.boing(200); e.running = true; e.times++; const inbox = { id: 'q' + Date.now(), k: 'res', m: e.m, t: e.t, w: '今', run: 1, d: '実行中', un: 0 }; if (e.to.includes('inbox')) INBOX.push(inbox); if (S.scr === 'page') drawPage();
  const fin = () => { e.running = false; Object.assign(inbox, { run: 0, un: 1, d: e.done || '終わりました。' }); RUNS.unshift({ id: 'n' + Date.now(), st: 'ok', w: '今', ms: '38秒', g: '今日' }); if (S.scr === 'page') drawPage(); refresh(); };
  if (e.to.includes('chat')) { m.threads[0].msgs.push({ tag: `ルーティン「${e.t}」 今実行` }); if (live(m) && !m.th) drawChat(m); answer(m, '', e.done || '完了しました。', m.threads[0]).then(fin); } else { m.state = 'work'; m.busy = m.busy || false; refresh(); setTimeout(() => { m.state = 'idle'; fin(); say(`「${e.t}」が完了しました`); }, 2600); } say(`${m.name}が開始しました`);
}
/** 結果のある場所を開く。会話に届く設定なら、その会話へ。 */
function openResult(e) { const m = by(e.m); if (!m) return; if (e.to.includes('chat')) { const L = m.threads[0].msgs; if (!L.some((q) => q.a === e.done) && m.id !== 'letter') { const i = L.findIndex((q) => q.ask || q.live || q.log); L.splice(i < 0 ? L.length : Math.max(0, i - 1), 0, { tag: doneMark(e) }, { a: e.done, ts: hm(e.h) }); } m.th = 0; openChat(m); } else goTo('run', `${e.id}:n2`); }
function tdCard() {
  const e = EVENTS[td.foc], tie = EVENTS.filter((q) => Math.abs(q.h - e.h) < 1e-4), m = by(e.m), past = e.h <= nowH(), C = $('#tdCard'); C.style.setProperty('--tw', `${td.v > 0 ? 1.6 : -1.6}deg`); C.classList.remove('swap'); void C.offsetWidth; C.classList.add('swap');
  $('#tdWhen').textContent = `${fmtDay(new Date())} ${WD[new Date().getDay()]}曜日`; if (!m) { C.innerHTML = `<h3>${esc(e.t)}</h3><p class="tx">担当が削除されています。</p>`; return; }
  C.innerHTML = `<div class="by"><span>${esc(m.name)}</span><span class="rel">${!e.on ? '停止中' : rel(e)}</span>${tie.length > 1 ? `<span class="tie" aria-label="同じ時刻に${tie.length}件。その${tie.indexOf(e) + 1}件目"><span><span class="tl">同じ時刻に</span>${tie.length}件</span>${tie.length < 7 ? `<i>${tie.map((q) => `<b${q === e ? ' class="on"' : ''}></b>`).join('')}</i>` : ''}</span>` : ''}</div><h3>${esc(e.t)}</h3><p class="tx">${phrase(past && e.on ? e.done : e.plan)}</p><div class="row"><label class="sw"><input type="checkbox" ${e.on ? 'checked' : ''}><i></i><span>毎日</span></label><button class="obtn" data-a="more">詳細</button><button class="obtn" data-a="go">${past ? '結果を見る' : '今実行'}</button></div>`;
  $('input', C).onchange = (q) => { e.on = q.target.checked; $('.rel', C).textContent = e.on ? rel(e) : '停止中'; m.boing(120); }; $('[data-a=more]', C).onclick = () => goTo('routine', e.id);
  $('[data-a=go]', C).onclick = () => { if (past) openResult(e); else if (S.test) say('テストモードでは実行できません'); else runNow(e); };
}
{ const s = $('#s-today'); let q = null;
  s.addEventListener('pointerdown', (e) => { if (e.target.closest('button,label,#tdList')) return; q = { x: e.clientX, t: e.timeStamp, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, tap: true }; td.held = true; td.goal = null; td.v = 0; s.setPointerCapture(e.pointerId); });
  s.addEventListener('pointermove', (e) => { if (!q) return; const dx = e.clientX - q.x, dt = Math.max(1, e.timeStamp - q.t) / 1000, dh = -dx / (td.R * TAU / 24); td.rot += dh; td.v = lerp(td.v, dh / dt, .4); q.x = e.clientX; q.t = e.timeStamp; if (Math.hypot(e.clientX - q.x0, e.clientY - q.y0) > 9) q.tap = false; });
  const up = (e) => { if (!q) return; const p = q; q = null; td.held = false; td.v = clamp(td.v, -26, 26); if (e.type !== 'pointerup' || !p.tap || e.timeStamp - p.t0 > 500) return; const g = tdHit(...at(e)); if (g) { if (g === EVENTS[td.foc]) { const m = by(g.m); m?.boing(260); m?.smile(1.2); } dayTo(g); } }; s.addEventListener('pointerup', up); s.addEventListener('pointercancel', up);
  const step = (d) => { td.goal = EVENTS[(td.foc + d + EVENTS.length) % EVENTS.length].p; td.held = false; }; $('#b-prev').innerHTML = ico(I.back, 28); $('#b-next').innerHTML = ico(I.go, 28); $('#b-prev').onclick = () => step(-1); $('#b-next').onclick = () => step(1); $('#b-now').onclick = () => { td.goal = nearNow().p; };
  $('#b-list').innerHTML = ico(I.list); $('#b-list').onclick = () => tdListed($('#tdList').hidden); $('#b-addr').innerHTML = ico(I.plus); $('#b-addr').onclick = () => goTo('routineedit', 'new');
}
function tdListed(on) {
  const L = $('#tdList'), s = $('#s-today'); L.hidden = !on; s.classList.toggle('listed', on); $('#b-list').setAttribute('aria-pressed', on); $('#b-list').setAttribute('aria-label', on ? 'タイムラインに戻す' : 'リスト表示'); $('#b-list').innerHTML = ico(on ? I.today : I.list); if (!on) return; const n = nowH(); let put1 = false; L.replaceChildren();
  for (const e of EVENTS) { if (!put1 && e.h > n) { put1 = true; L.append(el('<div class="nowline">現在</div>')); } const b = el(`<button><time>${hm(e.h)}</time>${faceOf(e.m, 40, e.on ? 'idle' : 'sleep')}<span>${esc(e.t)}<small>${esc(nameOf(e.m))}・${!e.on ? '停止中' : e.h <= n ? '済み' : rel(e)}</small></span></button>`); b.onclick = () => { tdListed(false); dayTo(e); }; L.append(b); } if (!put1) L.append(el('<div class="nowline">現在</div>')); L.append(el(`<button class="allr" data-go="routines"><span>すべてのルーティン</span><small>${ROUTINES.length}件</small>${ico(I.go, 18)}</button>`)); $('.allr', L).onclick = () => goTo('routines');
}
/** 触れた体か旗の予定。 */
function tdHit(x, y) {
  const m = mates.filter((q) => !q.away && q.slot && EVENTS.includes(q.slot)).sort((a, b) => b.z - a.z).find((q) => Math.hypot(x - q.x, y - q.y) < q.R.x * 1.08); if (m) return m.slot;
  const G = today.geo(), r = Math.hypot(x - G.cx, y - G.cy), a = Math.atan2(x - G.cx, G.cy - y); if (r < td.R - 24 || r > td.R + 46) return null; const e = EVENTS.reduce((b, q) => Math.abs(rimA(q.p) - a) < Math.abs(rimA(b.p) - a) ? q : b); return Math.abs(rimA(e.p) - a) * td.R < 26 ? e : null;
}
/** 予定が重なる日を試す。 */
const PILE = [['research', 8, '夜間の観測の集計', '昨夜の観測を集計し、変化のあった星を挙げます。'], ['mech', 8, '月面車の始動点検', '走る前に、電池と通信を確認します。'], ['money', 8, '昨日の支出の集計', 'レシートを読み取り、費目ごとに分けます。'], ['garden', 8.25, '葉の写真の記録', '同じ角度で撮り、昨日の写真と並べます。'], ['money', 12, '請求書の確認', '期限の近い請求書を、早い順に並べます。'], ['luna', 18.25, '明日の貸出の準備', '予約の入った本を、受け取り順に並べます。']]
  .map(([m, h, t, plan], i) => ({ id: `z${i}`, m, h, t, plan, done: '完了しました。問題はありませんでした。', on: true, kind: 'daily', to: ['chat'], failTo: 'same', tz: '', repeat: 0, times: 12, cont: false, grace: '' }));
function setPile(on) { S.pile = on; for (const L of [EVENTS, ROUTINES]) { for (let i = L.length - 1; i >= 0; i--) if (PILE.includes(L[i])) L.splice(i, 1); if (on) L.push(...PILE); } layDay(); if (S.scr !== 'today') return; td.foc = -1; if (!$('#tdList').hidden) tdListed(true); if (on) dayTo(EVENTS.filter((e) => e.h === 8)[1]); else today.enter(); }
/** 予定がない日と、つながらない日。 */
function tdState() { const v = S.view, bad = ['load', 'empty', 'err'].includes(v), B = $('#tdBlank'); $('#s-today').classList.toggle('bare', bad); B.hidden = !bad; if (bad) B.innerHTML = v === 'load' ? '<div class="loading"><i><u></u></i><span>今日の予定を読み込んでいます</span></div>' : v === 'empty' ? blank('今日の予定はありません', '毎朝の要約や、週次の点検などを自動化できます。', btn('ルーティンを作成', { ink: 1, do: 'new', i: 'plus' })) : blank('予定を読み込めませんでした', '接続を確認して、もう一度お試しください。', btn('再試行', { do: 'reconnect', i: 'redo' })); }
wire($('#tdBlank'), () => ({ v: {}, on: { new: () => goTo('routineedit', 'new'), reconnect: () => reconnect() } }));
