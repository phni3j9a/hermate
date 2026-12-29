// 受信トレイ：渡された紙の束。どのタブからも同じ場所で開き、閉じれば元の場所に戻る。

/* ---------- 何が待っているか ---------- */
const ASKS = { ask: 'が許可を待っています', q: 'からの質問', secret: 'が入力を待っています', task: 'のタスクが止まっています' };
/** あなたが動くまで進まないもの。どのボード、どのグループのものも、ここに集まる。同じ用件の質問とタスクは、質問だけを出す。 */
const waiting = () => {
  const A = INBOX.filter((q) => ['ask', 'q'].includes(q.k) && !q.gone), asked = (k) => k.go && A.some((q) => q.k === 'q' && q.m === k.m);
  const T = TASKS.filter((k) => k.stage === 'blocked' && !asked(k)).map((k) => ({ id: `t-${k.id}`, k: 'task', m: k.m, t: k.t, from: `タスク・${BOARDS.find((b) => b.id === k.board)?.n || ''}`, task: k }));
  return [...A, ...T, ...INBOX.filter((q) => q.k === 'secret' && !q.gone)];
};
/** その人があなたを待っているか。見出し、本体の一行、一覧のしるしは、どれもこれで決める。 */
const owes = (m) => m.state === 'wait' || waiting().some((q) => q.room ? q.room === m.id || q.m === m.id : q.m === m.id);
/** つなぎ直しや設定が要る連携。エージェントを待たせているとは限らないので、別に数える。 */
const needs = () => [...APPS.filter((a) => a.on && a.warn), ...MCPS.filter((m) => m.warn)];
const unread = () => INBOX.filter((q) => q.k === 'res' && q.un);
/** 受信トレイの項目に対応する、会話の中の発言。 */
function msgOf(q) { const m = by(q.room || q.m); if (!m) return null; for (const t of m.threads) for (const x of t.msgs) if (q.room ? x.gact?.kind === 'approval' : q.k === 'ask' ? x.ask : x.q) return { m, t, x }; return null; }
/** 用件のある会話を開く。 */
function goAsk(q) { const o = msgOf(q), m = o?.m || by(q.room || q.m); if (!m) return; m.th = o ? m.threads.indexOf(o.t) : 0; openChat(m); }
/** タスクへの返信。コメントに残し、担当が続きを始められるようにする。 */
function taskReply(k, v) { k.notes.push(['あなた', v]); k.cm++; setStage(k, 'ready', true); }

/* ---------- 下の帯の上に出る、紙のはし ---------- */
const slip = $('#slip');
function drawSlip() {
  const w = waiting().length, n = needs().length, u = unread().length, at = S.scr === S.root && dock.dataset.mode === 'tabs' && !trayOn() && !['load', 'empty', 'err'].includes(S.view), on = at && (w > 0 || S.scr === 'home');
  const sub = u ? `新着 ${u}` : !w && n ? `連携の確認 ${n}` : '', key = `${w}|${sub}`;
  slip.classList.toggle('on', on); slip.tabIndex = on ? 0 : -1; app.classList.toggle('slipped', on); if (slip.dataset.k === key) return;
  slip.dataset.k = key; slip.innerHTML = `${ico(I.inbox, 21)}<span>受信トレイ</span>${w ? `<b>${w}</b>` : ''}${sub ? `<small>${sub}</small>` : ''}`; slip.setAttribute('aria-label', `受信トレイを開く。対応待ち ${w}件${sub ? `、${sub}件` : ''}`);
}
slip.onclick = () => openTray();

/* ---------- 重ねて開く ---------- */
const tray = $('#tray'), trayB = $('#trayB'); let trayT = 0, trayBack = null; const trayOn = () => tray.classList.contains('on');
/** keep は、会話などから戻ってきたときの、元の状態。 */
function openTray(keep) {
  clearTimeout(trayT); closeSheet(); closeSide(true); if (!trayOn()) trayBack = document.activeElement; const { y = 0, ...v } = keep || {}; TR.v = v; TR.key = ''; tray.hidden = false; tray.style.transition = keep ? 'none' : ''; drawTray(); trayB.scrollTop = y; void tray.offsetWidth; tray.classList.add('on'); shade.classList.add('on');
  tray.tabIndex = -1; tray.focus({ preventScroll: true }); if (!keep) buzz(8); requestAnimationFrame(() => { tray.style.transition = ''; }); drawSlip();
}
function closeTray(now) {
  if (!trayOn()) return; tray.classList.remove('on'); if (!sh.classList.contains('on')) shade.classList.remove('on'); trayT = setTimeout(() => { if (!trayOn()) tray.hidden = true; }, now ? 0 : 380); drawSlip(); if (!now) (trayBack?.isConnected ? trayBack : slip).focus({ preventScroll: true });
}
pullDown(tray, (e) => !e.target.closest('button') && (e.clientY - tray.getBoundingClientRect().top < 64), closeTray);
$('#tray header .round').innerHTML = ico(I.x, 24);

/* ---------- 中身 ---------- */
const TR = { v: {}, key: '', busy: false, redraw: () => drawTray(), on: {
  close: () => closeTray(), reconnect: () => reconnect(), talk: (id) => goAsk(waiting().find((q) => q.id === id)), task: (id) => goTo('card', id), open: (id) => { if (TR.busy) return; TR.v.open = TR.v.open === id ? '' : id; drawTray(); const n = $(`[data-id="${TR.v.open}"]`, tray); if (n) n.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' }); },
  read: () => { const n = unread().length; INBOX.forEach((q) => { q.un = 0; }); drawTray(); drawSlip(); say(`${n}件を既読にしました`); }, link: (id) => { const a = appOf(id); if (a) connectSheet(a, true); else goTo('mcp', id); },
  reply: (id) => { const k = taskOf(id), v = (TR.v[`re-${id}`] || '').trim(); if (cant()) return; if (!v) { say('返信を入力してください'); $(`#f-re-${id}`)?.focus(); return; } finish(`t-${id}`, '返信しました。作業を再開します', () => taskReply(k, v)); },
  res: (id) => { const q = INBOX.find((x) => x.id === id), m = by(q.m); q.un = 0; drawTray(); drawSlip(); sheet(() => `<div class="shhead">${faceSVG(m, 54, 'idle')}<div><h2>${esc(q.t)}</h2><p class="sub">${esc(m.name)}・${q.w}</p></div></div><div class="md sheetmd">${md(q.d)}</div>${acts(btn('実行の詳細', { do: 'run' }), btn('チャットで続ける', { ink: 1, do: 'talk', c: 'grow' }))}`, { run: () => { closeSheet(); goTo('runs', ROUTINES.find((r) => r.t === q.t)?.id || 'r1'); }, talk: () => { closeSheet(); m.th = 0; m.threads[0].msgs.push({ tag: `受信トレイの「${q.t}」について` }, { a: q.d, ts: hm(nowH()) }); openChat(m); } }); },
} };
wire(tray, () => TR);
const inCard = (q, open) => `<article class="paper inb${open ? ' open' : ''}" data-id="${q.id}"><button class="ibh" data-do="open" data-x="${q.id}" aria-expanded="${open}">${faceOf(q.m, 46, q.k === 'secret' ? 'sleep' : 'wait')}<span><small>${esc(nameOf(q.m))}${ASKS[q.k]}</small><b>${phrase(q.t)}</b>${open ? `<em>${esc(q.from)}${q.w ? `・${q.w}` : ''}</em>` : ''}</span>${ico(open ? I.upc : I.dn, 19, 2.6)}</button>${open ? '<div class="ibb"></div>' : ''}</article>`;
function drawTray() {
  const v = TR.v, W = waiting(), N = needs(), U = unread(), R = INBOX.filter((q) => q.k === 'res' && !q.un), y = trayB.scrollTop, id = tray.contains(document.activeElement) ? document.activeElement.id : ''; VS = v; TR.key = keyOf();
  // 開いているのは、いつも1件だけ。片づくと、次の1件が開く
  if (v.open === undefined || (v.open && !W.some((q) => q.id === v.open))) v.open = W[0]?.id || '';
  const res = (q) => row(q.t, { lead: faceOf(q.m, 40, q.un ? 'news' : 'idle'), sh: `${esc(nameOf(q.m))}　${esc(q.d)}`, rh: q.run ? '<span class="spin"></span>' : q.un ? '<span class="udot" aria-label="未読"></span>' : esc(q.w), do: 'res', x: q.id, off: q.run, chev: false });
  let h = S.test ? notice('テストモードです。表示だけで、回答は止めています。', { i: 'lock' }) : ''; if (S.view === 'off') h += notice('接続していません。前回の内容を表示しています。', { i: 'warn', t: '再接続', do: 'reconnect' });
  if (S.view === 'load') h += '<div class="loading" role="status"><i><u></u></i><span>読み込んでいます</span></div><div class="ghosts"><i></i><i></i><i></i></div>'; else if (S.view === 'err') h += blank('読み込めませんでした', '接続を確認して、もう一度お試しください。', btn('再試行', { do: 'reconnect', i: 'redo' }));
  else if (S.view === 'empty') h += blank('受信はまだありません', 'エージェントからの質問、承認の依頼、ルーティンの結果がここに届きます。', btn('ルーティンを作成', { ink: 1, go: 'routineedit', arg: 'new', i: 'plus' }));
  else h += `${W.length ? sect('対応待ち', `<small>${W.length}件</small>`) + W.map((q) => inCard(q, q.id === v.open)).join('') : `<div class="none1">${ico(I.ok, 22, 2.8)}<b>対応待ちはありません</b></div>`}
    ${N.length ? sect('連携の確認', `<small>${N.length}件</small>`) + `<div class="paper pad">${rows(N.map((n) => row(n.b ? BRANDS[n.b].name : n.id, { lead: tile(n.b ? brand(n.b, 21) : ico(I.server, 21)), sh: `${esc(n.warn)}<br>${n.who.map((w) => esc(nameOf(w))).join('、')}が使用`, rh: `<span class="goto">${n.st === 'key' ? '設定' : 'サインイン'}</span>`, do: 'link', x: n.b || n.id, chev: false })))}</div>` : ''}
    ${U.length ? sect('新着', mini('すべて既読', { do: 'read', i: 'ok2' })) + `<div class="paper pad">${rows(U.map(res))}</div>` : ''}${R.length ? sect('以前の結果') + `<div class="paper pad">${rows(R.map(res))}</div>` : ''}${note('既読の状態は、他の端末やデスクトップと同期されます。')}`;
  trayB.innerHTML = h; const q = W.find((x) => x.id === v.open), n = q && $('.ibb', trayB); if (n) fillCard(n, q); trayB.scrollTop = y; if (id) $('#' + CSS.escape(id), tray)?.focus({ preventScroll: true });
}
/** 開いた1件の中身。会話を開かなくても、ここで終えられる。 */
function fillCard(n, q) {
  const o = q.k === 'ask' || q.k === 'q' ? msgOf(q) : null, link = btn('会話を開く', { do: 'talk', x: q.id, c: 'plain1' });
  if (q.k === 'ask' && o) {
    const A = q.room ? { ...o.x.gact, title: q.t } : { ...o.x.ask, title: q.t }, end = (yes) => q.room ? roomDone(o.m, o.x, yes ? '許可しました' : '拒否しました') : settle(o.m, o.x, yes);
    allowBox(n, o.m, o.x, A, () => finish(q.id, `許可しました${scopeN(o.x)}`, () => end(true)), () => finish(q.id, '拒否しました', () => end(false))); const k = $('.tapok', n), d = el('<div class="pair"></div>'); k.before(d); d.append(k, el(link));
  } else if (q.k === 'q' && o && !o.x.q.multi) {
    const Q = o.x.q, box = el(`<div class="quiz"><div class="opts">${Q.opts.map((t, i) => `<button type="button"><span>${esc(t)}</span>${Q.rec === i ? '<small>おすすめ</small>' : ''}</button>`).join('')}</div><form class="addn"><input id="trayOth" placeholder="その他（回答を書く）" aria-label="その他の回答" autocomplete="off"><button class="ibtn">回答する</button></form>${link}</div>`); n.append(box);
    const go = (t) => { if (cant()) return; finish(q.id, `「${t}」と回答しました`, () => quizDone(o.m, o.x, t)); };
    $$('.opts button', box).forEach((b, i) => { b.onclick = () => { if (cant()) return; b.classList.add('on'); buzz(8); go(Q.opts[i]); }; }); $('form', box).onsubmit = (e) => { e.preventDefault(); const t = $('input', box).value.trim(); if (t) go(t); else say('回答を入力してください'); };
  } else if (q.k === 'task') {
    const k = q.task; VS = TR.v; n.innerHTML = `<p class="why1">${phrase(k.why || '理由は書かれていません。')}</p>${field(`re-${k.id}`, '', { ph: '返信を書く', area: 2, aria: `「${k.t}」への返信` })}<div class="acts">${btn('タスクを開く', { do: 'task', x: k.id })}${btn('返信して再開', { ink: 1, do: 'reply', x: k.id, c: 'grow' })}</div>`;
  } else if (q.k === 'secret') n.innerHTML = notice('この端末では入力できません。サーバーのターミナルで入力すると続きます。', { i: 'info' }); else n.innerHTML = acts(btn('会話で回答', { ink: 1, do: 'talk', x: q.id, c: 'wide' }));
}
/** 片づいた1件を、受けとった顔のところへたたむ。 */
async function finish(id, text, end) {
  const n = $(`[data-id="${id}"]`, tray), q = waiting().find((x) => x.id === id); if (!n || !q || TR.busy) return; TR.busy = true; const quick = calm.matches; buzz([12, 40, 20]); n.classList.add('fin'); $('.face', n)?.replaceWith(el(faceSVG(by(q.m) || extraFace(q.m), 46, 'idle'))); const b = $('.ibb', n), h0 = b.offsetHeight; b.innerHTML = `<p class="okl" role="status">${ico(I.ok, 20, 3)}${esc(text)}</p>`;
  b.animate([{ height: `${h0}px` }, { height: `${b.offsetHeight}px` }], { duration: quick ? 1 : 300, easing: 'cubic-bezier(.2,.9,.25,1)' }); await wait(quick ? 30 : 1000);
  if (n.isConnected) await n.animate([{ height: `${n.offsetHeight}px`, opacity: 1 }, { height: '0px', margin: '0', opacity: 0 }], { duration: quick ? 1 : 260, easing: 'ease-in', fill: 'forwards' }).finished.catch(() => {}); TR.busy = false; end(); if (trayOn()) drawTray(); refresh();
}
/** 裏で何かが届いたり終わったりしたら、中身を合わせる。押している途中や、書いている途中には動かさない。 */
const keyOf = () => [waiting().map((q) => q.id), needs().map((n) => n.id || n.b), INBOX.filter((q) => q.k === 'res').map((q) => q.id + (q.un ? 1 : 0) + (q.run ? 1 : 0)), S.view, S.test].join('|');
function syncTray() { drawSlip(); if (trayOn() && !TR.busy && TR.key !== keyOf() && !$('.hold.go', tray)) drawTray(); }
JUMP.inbox = () => openTray();
