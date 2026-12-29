// 会話：本体の中に入る。メインチャット、サイドチャット、グループの会話をここで描く。

/* ---------- 文章 ---------- */
const inline = (t) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
/** 見出し・箇条書き・引用・コードを含む文章。SOUL.md などの文書でも使う。 */
function md(t) {
  const out = []; let list = null; const flush = () => { if (list) { out.push(`<${list.k}>${list.L.map((l) => `<li>${inline(l)}</li>`).join('')}</${list.k}>`); list = null; } };
  const parts = t.split(/```(\w*)\n([\s\S]*?)```/);
  parts.forEach((p, i) => {
    if (i % 3 === 1) return; if (i % 3 === 2) { flush(); out.push(code(p.trimEnd(), { lang: parts[i - 1] })); return; }
    for (const b of p.split(/\n{2,}/)) { for (const l of b.split('\n')) { const u = /^- (.*)/.exec(l), o = /^\d+\. (.*)/.exec(l), h = /^(#{1,3}) (.*)/.exec(l), q = /^> (.*)/.exec(l); if (u || o) { const k = u ? 'ul' : 'ol'; if (list?.k !== k) flush(); (list ||= { k, L: [] }).L.push((u || o)[1]); continue; } flush(); if (!l.trim()) continue; if (h) out.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`); else if (q) out.push(`<blockquote>${inline(q[1])}</blockquote>`); else out.push(`<p>${inline(l)}</p>`); } flush(); }
  }); flush(); return out.join('');
}

/* ---------- 開く・閉じる ---------- */
const toEnd = (smooth = true) => requestAnimationFrame(() => { log.style.paddingBottom = ''; log.scrollTo({ top: log.scrollHeight, behavior: smooth && !calm.matches ? 'smooth' : 'auto' }); });
const near = () => log.scrollHeight - log.scrollTop - log.clientHeight < 160;
/** 開いた直後だけ、最も上の発言が中途半端に切れない位置に合わせる。 */
const snug = () => requestAnimationFrame(() => {
  log.style.paddingBottom = ''; log.scrollTop = log.scrollHeight; const y = log.getBoundingClientRect().top;
  // 承認の紙が画面より長いときは、ボタンより先に中身を見せる
  const a = $('.askc', log); if (a && a.offsetHeight > log.clientHeight - 120) { log.scrollTop = a.offsetTop - 30; return; }
  for (const n of log.children) { const r = n.getBoundingClientRect(), v = r.bottom - y; if (v > 1) { if (r.top < y + 18 && v < 84) { log.style.paddingBottom = `${108 + v}px`; log.scrollTop = log.scrollHeight; } break; } }
});
let chatOf = null, tagN = 0;
function openChat(m, keep) {
  if (!keep && !(S.scr === 'chat' && S.m === m)) hist.push(here()); if (S.scr !== 'chat' || S.m !== m) leaveDraft();
  S.m = m; m.away = false; for (const q of mates) { q.z = q === m ? 9 : 0; if (q !== m) q.e.t = 0; } m.e.t = 1; m.vx = m.vy = 0; buzz(8); setMe(m); show('chat'); drawChat(m);
  if (m.state === 'news') setTimeout(() => { if (S.m !== m) return; m.state = 'idle'; m.line = m.after || lastWords(m); m.smile(1.4); refresh(); }, 700);
  if (!keep) try { history.replaceState(null, '', '#' + m.id); } catch {}
}
const lastWords = (m) => { const q = [...m.threads[0].msgs].reverse().find((x) => x.a); return q ? plain(q).split(/[。\n]/)[0].slice(0, 26) : 'まだ会話はありません'; };
function closeChat() { const m = S.m; leaveDraft(); if (m) { m.boing(200); m.e.t = 0; } goBack(); }
const leaveDraft = () => { if (S.scr === 'chat' && chatOf && !S.edit) chatOf.draft = askT.value.trim() ? askT.value : ''; S.edit = null; S.chips = []; drawChips(); askT.value = ''; size(); finding(false); };
for (const k of ['back', 'liveBack', 'memBack', 'selfBack', 'webBack']) $(`#b-${k}`).innerHTML = ico(I.back, 26); $('#b-newBack').innerHTML = ico(I.x, 26);
$('#b-back').onclick = closeChat; $('#b-eye').onclick = () => { if (S.m.members) { goTo('room', S.m.id); return; } S.m.smile(.6); openSelf(S.m); }; $('#whoSub').onclick = () => hereSheet(S.m); $('#b-threads').onclick = () => S.m.members ? goTo('room', S.m.id) : openSide(S.m);
const ring = (v, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 20 20" aria-hidden="true" class="ring ${v > 85 ? 'hot' : ''}"><circle cx="10" cy="10" r="7.500" fill="none" stroke="currentColor" stroke-width="3.200" opacity=".25"/><circle cx="10" cy="10" r="7.500" fill="none" stroke="currentColor" stroke-width="3.200" stroke-linecap="round" stroke-dasharray="${v * .471} 60" transform="rotate(-90 10 10)"/></svg>`;
const modelIn = (m, t = thread(m)) => t.model || m.model || 'luna-mini', ctxIn = (m, t = thread(m)) => t.ctx ?? (m.th ? 8 + m.th * 5 : m.ctx ?? 10);
function who(m) {
  const g = !!m.members, t = titleOf(m); $('#who').textContent = m.name; $('#b-eye').setAttribute('aria-label', `${m.name}の${g ? '詳細' : 'プロフィール'}を開く`);
  $('#whoSub').innerHTML = `${ring(ctxIn(m))}<span>${esc(t)}</span>${g ? '' : `<span class="mdl">${esc(modelIn(m))}</span>`}`; $('#whoSub').setAttribute('aria-label', `${t}。使用率${ctxIn(m)}%。この会話の設定を開く`);
  $('#b-threads').innerHTML = ico(g ? I.users : I.threads, 26); $('#b-threads').setAttribute('aria-label', g ? 'メンバー' : '会話の一覧'); $('#b-threads').classList.toggle('dot', !g && m.threads.some((q, i) => i !== m.th && !q.archived && (q.unread || q.state === 'work')));
}
function drawChat(m) {
  const t = thread(m); chatOf = t; t.unread = 0; who(m); log.replaceChildren(); $('#over').replaceChildren(); $('#s-chat').classList.toggle('room', !!m.members);
  if (S.view === 'load') { log.append(el('<div class="loading"><i><u></u></i><span>会話を読み込んでいます</span></div>')); setDock('none'); return; }
  if (S.view === 'err') { log.append(el(`<div class="paper">${blank('会話を開けませんでした', '接続を確認して、もう一度お試しください。', btn('再試行', { do: 'reconnect', i: 'redo' }))}</div>`)); setDock('none'); return; }
  if (S.view === 'off') log.append(el(notice('接続が切れました。接続すると自動で続きます。', { i: 'warn', t: '再接続', do: 'reconnect', c: 'onpaper' }))); if (S.test) log.append(el(notice('テストモードです。送信はできません。', { i: 'lock', c: 'onpaper' })));
  const L = S.view === 'empty' ? [] : t.msgs; if (L.length > 6 && m.th === 0) log.append(el('<button class="older" data-do="older">前の会話を読み込む</button>'));
  for (const q of L) addMsg(m, q, false); if (!L.length) log.append(el(`<div class="a"><p>${m.th ? 'ご用件をどうぞ。この会話は、メインチャットとは別に保存されます。' : m.id === 'luna' ? '本の検索や館内の案内を承ります。' : `${esc(m.role)}を担当しています。ご用件をどうぞ。`}</p></div>`)); refoot();
  if (t.archived) { barAct({ t: '履歴に戻す', do: 'restore', i: 'box', ctx: { restore: () => { t.archived = false; drawChat(m); say('履歴に戻しました'); } } }); log.prepend(el(notice('アーカイブした会話です。閲覧のみできます。', { i: 'box', c: 'onpaper' }))); }
  else { setDock('chat'); askT.value = t.draft || ''; size(); dockTyping(askT.value.trim()); }
  if (m.doing || t.doing) doing(m); drawQueue(); snug(); livePill();
}
/** 下の帯を、1つの大きなボタンにする。 */
const barCtx = { v: {}, on: {} };
function barAct(a) { barCtx.on = a.ctx || {}; $('.actb').innerHTML = `${a.alt ? `<button class="alt"${bind(a.alt)}>${esc(a.alt.t)}</button>` : ''}<button class="main"${bind(a)}>${a.i ? ico(I[a.i], 22, 2.5) : ''}${esc(a.t)}</button>`; setDock('act'); }

/* ---------- 発言 ---------- */
function doing(m) { let d = $('.doing', log); if (!(m.doing && !m.doingTh) && m.doingTh !== thread(m) || !m.doing || S.m !== m || S.scr !== 'chat') { d?.remove(); return; } if (!d) d = el('<div class="doing in"><i><u></u></i><span></span></div>'); $('span', d).textContent = m.doing; log.append(d); }
const stKind = { bash: 'term', terminal: 'term', edit: 'edit', web: 'globe', calendar: 'today', memory: 'mates', files: 'file', image: 'image', computer: 'screen' };
const stepRow = (s, i) => `<button class="stepr" data-do="step" data-x="${i}">${ico(I[stKind[s.n.split('.')[0]]] || I.gear, 18)}<span>${esc(s.t)}</span><small class="${s.bad ? 'bad' : ''}">${s.run ? '実行中' : s.bad ? '失敗' : esc(s.ms)}</small></button>`;
const picSVG = (i = 0) => shotSVG(SHOT[i % 5], 40 + (++tagN));
function addMsg(m, q, anim = true) {
  const stick = near(); let n;
  if (q.me !== undefined) { n = el(`<div class="mine"><button class="me" data-do="mine">${(q.att || []).map((a, i) => a.k === 'image' ? `<span class="pic">${picSVG(i)}</span>` : `<span class="att">${ico(I.clip, 15)}${esc(a.n || a)}</span>`).join('')}<span>${esc(q.me)}</span></button>${q.st ? `<div class="fail">${ico(I.warn, 16)}<span>${q.st === 'fail' ? '送信できませんでした' : '送信できたか確認できません'}</span><button data-do="resend">再送信</button><button data-do="unsend">削除</button></div>` : ''}</div>`); }
  else if (q.a) n = el(`<div class="a">${md(q.a)}</div>`);
  else if (q.day) n = el(`<div class="day"><span>${esc(q.day)}</span></div>`);
  else if (q.sum) n = el(`<div class="sum">${ico(I.sum, 18)}<span>${esc(q.sum)}</span></div>`);
  else if (q.sys) n = el(`<div class="sys">${ico(I.reply, 16)}<span><b>${esc(q.sys[0])}</b>${esc(q.sys[1])}</span></div>`);
  else if (q.steps) n = el(`<details class="steps"${q.open ? ' open' : ''}><summary>${ico(I.go, 15, 2.8)}途中経過 ${q.steps.length}件・${esc(q.took)}</summary><div>${q.steps.map(stepRow).join('')}</div></details>`);
  else if (q.tag) n = el(`<div class="tag">${ico(I.clock, 17)}${esc(q.tag)}</div>`);
  else if (q.ok) n = el(`<div class="tag">${ico(I.ok, 17, 2.8)}${esc(q.ok)}</div>`);
  else if (q.code) n = el(code(q.code.t, { lang: q.code.lang }));
  else if (q.table) n = el(`<div class="paper tb"><table><thead><tr>${q.table.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${q.table.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
  else if (q.files) n = el(`<div class="files">${q.files.map((f, i) => `<button data-do="file" data-x="${i}">${f.k === 'image' ? `<span class="pic">${picSVG(3)}</span>` : `<span class="tile">${ico(I.doc, 20)}</span>`}<span><b>${esc(f.n)}</b><small>${esc(f.s)}</small></span></button>`).join('')}</div>`);
  else if (q.ask) n = askCard(m, q);
  else if (q.q) n = quizCard(m, q);
  else if (q.gact) n = roomCard(m, q);
  else if (q.letter) n = el(`<article class="paper doc"><h3>${esc(q.letter.title)}</h3><dl class="kv">${q.letter.rows.map((r) => `<dt class="n">${r[0]}</dt><dd class="${r[2] ? 'hot' : ''}">${esc(r[1])}</dd>`).join('')}</dl></article>`);
  else if (q.live) n = liveCard(m); else if (q.web) n = webCard(m); else if (q.log) { n = el('<article class="paper"><div class="tag">作業の記録</div><pre class="term"></pre></article>'); $('pre', n).textContent = mech.lines.join('\n'); }
  else if (q.chart) n = chartCard(m);
  if (!n) return; n.q = q; const d = $('.doing', log); const put1 = (x) => { if (anim) x.classList.add('in'); d ? d.before(x) : log.append(x); };
  if (q.by) { const prev = [...log.children].filter((x) => x.q).pop(); if (prev?.q.by !== q.by || prev.q.sys) { const p = by(q.by); if (p) put1(el(`<div class="by">${faceSVG(p, 30, 'idle')}<b>${esc(p.name)}</b>${m.lead === q.by ? '<i>リーダー</i>' : ''}<time>${esc(q.ts || '')}</time></div>`)); } }
  put1(n); if (anim && stick) toEnd(); return n;
}
/** 返信のひとまとまりの最後にだけ、時刻とコピーなどを置く。 */
function refoot() {
  $$('.foot', log).forEach((f) => f.remove()); let last = null; const close = () => { if (last && ['a', 'files', 'table', 'code', 'chart', 'letter'].some((k) => last.q[k])) { const q = last.q, f = el(`<div class="foot"><time>${esc(q.ts || '')}</time><button data-do="copya" aria-label="回答をコピー">${ico(I.copy, 19)}</button><button data-do="redo" aria-label="再生成">${ico(I.redo, 19)}</button><button data-do="more" aria-label="他の操作">${ico(I.more, 20)}</button></div>`); f.q = q; last.after(f); } last = null; };
  for (const n of [...log.children]) { if (!n.q) continue; if (n.q.me !== undefined || n.q.day || n.q.sum || n.q.tag || n.q.sys || (last && last.q.by !== n.q.by)) close(); if (n.q.me === undefined && !n.q.day) last = n; if (n.q.ask || n.q.q || n.q.live || n.q.web || n.q.log || n.q.gact || n.q.me !== undefined) last = null; } close();
}
wire($('#s-chat'), () => ({ v: {}, redraw() {}, on: {
  mine: (x, c, b) => mineMenu(b.closest('.mine').q), resend: (x, c, b) => { const q = b.closest('.mine').q; q.st = null; drawChat(S.m); say('同じ発言として再送しました'); answer(S.m, q.me); }, unsend: (x, c, b) => { const t = thread(S.m); t.msgs.splice(t.msgs.indexOf(b.closest('.mine').q), 1); drawChat(S.m); },
  step: (i, c, b) => stepSheet(b.closest('.steps').q.steps[i]), file: (i, c, b) => fileSheet(b.closest('.files').q.files[i]), copya: (x, c, b) => { const t = thread(S.m), i = t.msgs.indexOf(b.closest('.foot').q); copyText(b, t.msgs[i].a || t.msgs.slice(0, i).reverse().find((q) => q.a)?.a || ''); }, redo: (x, c, b) => redo(b.closest('.foot').q),
  more: (x, c, b) => { const q = b.closest('.foot').q; menu('この応答', [['この回答までで分岐', 'branch', () => branch(q), { s: '新しいサイドチャットで続ける' }], ['再生成', 'redo', () => redo(q)], ['コピー', 'copy', () => copyText(null, q.a || '')]]); }, reconnect: () => reconnect(),
  older: async (x, c, b) => { b.textContent = '読み込んでいます'; await wait(600); const h = log.scrollHeight; const d = el('<div class="day"><span>一昨日</span></div>'), q = { me: '図書館の現在の利用者数は？', ts: '15:20' }, a = { a: '登録者は24人です。今週の来館は9人でした。', ts: '15:20' }; b.remove(); const r1 = addMsg(S.m, q, false), r2 = addMsg(S.m, a, false); log.prepend(d, r1, r2); log.scrollTop += log.scrollHeight - h; },
} }));
const mineMenu = (q) => { const m = S.m, t = thread(m), ro = t.archived || S.test; menu('あなたの発言', [['コピー', 'copy', () => copyText(null, q.me)], !m.members && ['修正して再送', 'edit', () => startEdit(q), { off: ro, s: ro ? 'この会話では使えません' : 'ここから先の会話を作り直します' }], !m.members && ['この発言で分岐', 'branch', () => branch(q), { off: S.test }]].filter(Boolean), { s: `${q.ts || ''}${q.st ? '・未送信' : ''}` }); };
function startEdit(q) { S.edit = q; askT.value = q.me; size(); $('#chips').innerHTML = `<span class="ed">${ico(I.edit, 15)}修正して再送<button type="button" aria-label="修正をキャンセル">${ico(I.x, 15, 2.6)}</button></span>`; $('#chips button').onclick = () => { S.edit = null; askT.value = ''; size(); drawChips(); dockTyping(''); }; dockTyping(q.me); askT.focus({ preventScroll: true }); }
function branch(q) { const m = S.m, t = thread(m), i = t.msgs.indexOf(q), n = { title: `分岐: ${(q.me || plain(q)).slice(0, 10)}`, when: '今', msgs: t.msgs.slice(0, i + 1).filter((x) => !x.ask && !x.q && !x.live && !x.web && !x.log) }; m.threads.splice(1, 0, n); m.th = 1; drawChat(m); m.boing(260); say('サイドチャットに分岐しました'); }
function redo(q) { const m = S.m, t = thread(m); let i = t.msgs.indexOf(q); const me = t.msgs.slice(0, i).reverse().find((x) => x.me !== undefined); while (i > 0 && t.msgs[i - 1].me === undefined && !t.msgs[i - 1].day && !t.msgs[i - 1].tag) i--; if (q.by) { say('グループの応答は再生成できません'); return; } t.msgs.splice(i); drawChat(m); answer(m, me?.me || ''); }

function stepSheet(s) {
  sheet((v) => { const out = s.out.split('\n'), long = out.length > 4 && !v.all; return `<div class="shhead"><span class="tile">${ico(I[stKind[s.n.split('.')[0]]] || I.gear, 22)}</span><div><h2>${esc(s.t)}</h2><p class="sub"><code>${esc(s.n)}</code></p></div></div>${kv([['状態', s.run ? '実行中' : s.bad ? '失敗・終了コード 1' : '完了', s.bad], ['開始', '9:36:12'], ['所要時間', s.ms]])}<h3>入力</h3>${code(s.in, { lang: '入力' })}<h3>出力</h3>${code(long ? out.slice(0, 4).join('\n') : s.out, { lang: '出力' })}${out.length > 4 ? btn(v.all ? '折りたたむ' : `${out.length}行すべてを表示`, { do: 'all', c: 'wide' }) : ''}`; }, { all: (x, c) => { c.v.all = !c.v.all; c.redraw(); } });
}
function fileSheet(f) {
  sheet((v) => `<div class="shhead"><span class="tile">${ico(I[f.k === 'image' ? 'image' : 'doc'], 22)}</span><div><h2>${esc(f.n)}</h2><p class="sub">${esc(f.s)}・${S.m ? esc(S.m.name) : ''}が作成しました</p></div></div>${f.k === 'image' ? `<div class="bigpic">${picSVG(3)}</div>` : ''}${v.p !== undefined && v.p < 100 ? `<div class="prog" role="progressbar" aria-valuenow="${v.p}"><i style="width:${v.p}%"></i></div><p class="sub">ダウンロード中… ${v.p}%</p>` : ''}${rows([['開く', 'eye', 'この画面で読む'], ['保存', 'down', '端末に保存します'], ['他のアプリで開く', 'ext', f.k === 'image' ? '写真など' : 'エディタなど']].map(([t, i, s], k) => row(t, { i, s, do: 'go', x: k, off: v.p !== undefined && v.p < 100, chev: false })))}`, { go: async (k, c) => { for (let p = 0; p <= 100; p += 20) { c.v.p = p; c.redraw(); await wait(calm.matches ? 5 : 110); if (!sh.classList.contains('on')) return; } closeSheet(); if (k === '0' && f.k !== 'image') openDoc({ t: f.n, who: S.m?.id, text: `# ${f.n.replace(/\.\w+$/, '')}\n\nこれは${S.m?.name || 'エージェント'}が作成したファイルの内容です。\n\n- 会場は展望デッキ\n- 集合は18時45分\n- 持ち物は星図と温かい飲みもの`, ro: true }); else say(k === '1' ? '保存しました' : k === '2' ? '開けるアプリを選んでください（モックではここまで）' : '画像を表示しています'); } });
}

/* ---------- 返信 ---------- */
const live = (m) => S.scr === 'chat' && S.m === m;
const running = (m, t = thread(m)) => m.doingTh === t || m.th === 0 && m.busy;
async function answer(m, text, reply, th = thread(m)) {
  const who1 = m.members ? by(m.lead) || by(m.members[0]) : m;
  const txt = reply || (REPLIES[who1.id] || [[/./, '承知しました。完了したら、ここでお知らせします。']]).find(([re]) => re.test(text || ' '))?.[1] || 'わかりました。';
  if (intro.first && text) { intro.first = false; setTimeout(() => offerPush(m), calm.matches ? 60 : 1100); }
  const was = m.state === 'work' && m.busy; m.state = 'work'; m.awake = true; m.halt = false; m.doingTh = th; th.when = '今'; th.state = m.threads.indexOf(th) ? 'work' : undefined; if (live(m)) dockTyping(askT.value.trim());
  for (const w of [WORK_LINES[0], WORK_LINES[Math.random() < .5 ? 1 : 2]]) { m.doing = w; if (live(m) && thread(m) === th) { doing(m); toEnd(); } refresh(); await wait(1150); if (m.halt) break; }
  m.doing = null; doing(m); const msg = { a: txt, ts: hm(nowH()), ...(m.members ? { by: who1.id } : {}) };
  if (!m.halt && live(m) && thread(m) === th) await speak(m, msg); m.speakTo = null; if (m.halt) th.msgs.push({ tag: '応答を停止しました' }); else th.msgs.push(msg);
  m.awake = false; m.doingTh = null; th.state = undefined; const main = m.threads[0] === th, here1 = live(m) && thread(m) === th; if (!here1 && !main) th.unread = 1; m.state = was ? 'work' : here1 || !main ? 'idle' : 'news'; m.after = m.line = m.members ? `${who1.name}: ${txt.split(/[。\n]/)[0].replace(/\*\*/g, '')}` : txt.split(/[。\n]/)[0].replace(/\*\*/g, '').slice(0, 28);
  if (here1) { if (m.halt) addMsg(m, th.msgs[th.msgs.length - 1]); refoot(); dockTyping(askT.value.trim()); nextQueue(m, th); } if (!m.halt) m.smile(1.4); if (!live(m)) { m.boing(260); if (S.scr !== 'home') notify(`${m.name}から返信が届きました`); } refresh();
}
/** 話している間、目は自分のことばの先を追う。 */
async function speak(m, msg) {
  if (msg.by) { addMsg(m, msg); return; } const n = el('<div class="a in"></div>'); n.q = msg; log.append(n); toEnd(); const t = msg.a;
  for (let i = 0; i <= t.length; i += 2) {
    if (!live(m) || !n.isConnected || m.halt) { if (m.halt) msg.a = t.slice(0, i); return; } const stick = near(); n.innerHTML = md(t.slice(0, i)); const r = n.getBoundingClientRect(), a = app.getBoundingClientRect();
    m.speakTo = { x: 40 + (i * 17) % (world.W - 80), y: r.bottom - a.top }; if (stick) log.scrollTop = log.scrollHeight; if (calm.matches) i = t.length; await wait(/[。、\n]/.test(t[i] || '') ? 110 : 34);
  }
  const end = near(); n.innerHTML = md(t); if (end) toEnd();
}
const chat = {
  enter(prev) { if (prev === 'chat' && S.m) drawChat(S.m); },
  tick() {
    const m = S.m; for (const q of mates) { q.vx *= .9; q.vy *= .9; } if (!m) return; m.awake = S.view !== 'off'; m.look = m.speakTo || (dock.dataset.mode === 'dict' ? { x: world.W / 2 + Math.sin(world.t * 3) * 40, y: world.H - 40 } : document.activeElement === askT && world.t - world.ptr.t > .5 ? { x: 80 + (askT.value.length % 17) * 15, y: world.H - 44 } : null);
    m.wide.t = dock.dataset.mode === 'dict' ? .9 : document.activeElement === askT ? .5 : 0;
  },
};
{ // 目のあるところを下に引くと、本体が縮んで戻る
  const h = $('#chatTop'); let d = null; const fade = (v) => { log.style.opacity = $('#who').style.opacity = $('#whoSub').style.opacity = v; };
  h.addEventListener('pointerdown', (e) => { d = { y: e.clientY, id: e.pointerId, on: false }; });
  h.addEventListener('pointermove', (e) => { if (!d || d.id !== e.pointerId) return; const dy = e.clientY - d.y; if (!d.on && dy > 10) { d.on = true; h.setPointerCapture(e.pointerId); } if (d.on) { S.m.e.t = clamp(1 - dy / 430, .3, 1); fade(clamp(1 - dy / 110, 0, 1)); d.dy = dy; } });
  const up = (e) => { if (!d) return; const q = d; d = null; if (!q.on) return; fade(''); e.preventDefault(); h.addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true }); if (q.dy > 105) closeChat(); else S.m.e.t = 1; }; h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
}

/* ---------- 書く帯：コマンド・声・予約 ---------- */
function dockChat() { const m = S.m; askT.placeholder = S.test ? 'テストモードでは送信できません' : m.members ? '全員にメッセージ' : `${m.name}にメッセージ`; dockTyping(askT.value.trim()); }
function dockTyping(v) {
  if (dock.dataset.mode !== 'chat' || !S.m) return; const run = running(S.m) && !S.edit, k = v || S.chips.length ? 'send' : run && S.m.doing ? 'stop' : 'mic', b = $('#askS'); if (b.dataset.k !== k + run) { b.dataset.k = k + run; b.innerHTML = ico(I[{ send: run ? 'clock' : 'up', stop: 'stop', mic: 'mic' }[k]], 26, 2.6); b.setAttribute('aria-label', { send: run ? '送信方法を選択' : '送る', stop: '応答を停止', mic: '音声入力' }[k]); }
  b.dataset.do1 = k; slashPop(v); roomTo();
}
$('#askS').addEventListener('click', (e) => { if (dock.dataset.mode !== 'chat') return; const k = e.currentTarget.dataset.do1; if (k === 'mic') { e.preventDefault(); dictate(); } else if (k === 'stop') { e.preventDefault(); S.m.halt = true; buzz(14); } });
function over(id, html) { let n = $(`#over [data-o="${id}"]`); if (!html) { n?.remove(); return null; } if (!n) { n = el(`<div class="paper ov" data-o="${id}"></div>`); $('#over').append(n); } n.innerHTML = html; return n; }
function slashPop(v) {
  const m = /^\/(\S*)$/.exec(v); if (!m) { over('slash', ''); return; } const L = SLASH.filter((s) => s[0].startsWith(v)); if (!L.length) { over('slash', ''); return; }
  const n = over('slash', L.slice(0, 5).map((s) => `<button type="button" data-c="${s[0]}"><code>${s[0]}</code><span>${esc(s[1])}</span>${s[2] ? '<small>スキル</small>' : ''}</button>`).join('')); n.setAttribute('aria-label', 'コマンドの候補'); $$('[data-c]', n).forEach((b) => { b.onclick = () => { askT.value = b.dataset.c + ' '; askT.focus({ preventScroll: true }); dockTyping(askT.value.trim() + (['/model', '/compact', '/usage', '/undo', '/retry', '/title'].includes(b.dataset.c) ? '' : ' ')); over('slash', ''); }; });
}
function runSlash(v) {
  const m = S.m, [c, ...r] = v.split(' '), t = thread(m); if (c === '/compact') { compact(m); return true; } if (c === '/model') { if (r[0] && modelOf(r[0])) { t.model = r[0]; who(m); say(`この会話のモデルを ${r[0]} に変更しました`); } else goTo('model', `chat:${m.id}`); return true; }
  if (c === '/undo') { let i = t.msgs.length - 1; while (i >= 0 && t.msgs[i].me === undefined) i--; if (i >= 0) t.msgs.splice(i); drawChat(m); say('直前のやりとりを取り消しました'); return true; } if (c === '/usage') { hereSheet(m); return true; } if (c === '/title') { if (m.th) renameSheet(m, m.th); else say('メインチャットの名前は変えられません'); return true; } if (c === '/retry') { const q = [...t.msgs].reverse().find((x) => x.a); if (q) redo(q); return true; }
  if (!SLASH.some((s) => s[0] === c)) { say('このコマンドはアプリからは実行できません'); return true; } return false;
}
async function compact(m) { const t = thread(m); if (running(m)) { say('応答中は圧縮できません'); return; } closeSheet(); const d = el('<div class="sum in"><span class="spin"></span><span>要約しています。数分かかることがあります…</span></div>'); log.append(d); toEnd(); m.wide.t = 1; await wait(calm.matches ? 50 : 1900); t.ctx = 12; const q = { sum: `会話を圧縮しました。${ctxIn(m) + 34}% → 12%` }; t.msgs.push(q); if (live(m)) { d.remove(); addMsg(m, q); who(m); } }
function sendChat(v) {
  const m = S.m, t = thread(m), att = S.chips.map((n) => ({ n: n.n || n, k: /jpg|png/.test(n.n || n) ? 'image' : 'doc' })); if (!v && !att.length) return; if (S.test) { say('テストモードでは送信できません'); return; } if (S.view === 'off') { say('接続が戻ると送れます。下書きは残ります'); return; }
  const clear = () => { S.chips = []; drawChips(); askT.value = ''; t.draft = ''; size(); dockTyping(''); };
  if (v[0] === '/' && runSlash(v)) { clear(); return; } if (S.edit) { const i = t.msgs.indexOf(S.edit); S.edit = null; t.msgs.splice(i); clear(); drawChat(m); } else if (running(m)) { sendWhen(m, t, v, clear); return; }
  const msg = { me: v, att, ts: hm(nowH()), to: S.to }; t.msgs.push(msg); clear(); addMsg(m, msg); toEnd(); if (m.th && !t.title) { t.title = v.slice(0, 16); who(m); } answer(m, v);
}
/** 作業の途中に送るときは、補足するか、順番を待つかを選ぶ。 */
const sendWhen = (m, t, v, clear) => menu('作業中です。送信方法を選択', [['現在の作業に補足する', 'plus', () => { const q = { me: v, ts: hm(nowH()) }; t.msgs.push(q); addMsg(m, q); const o = { ok: '実行中の依頼に補足しました' }; t.msgs.push(o); addMsg(m, o); clear(); m.smile(1); }, { s: '進行中の依頼に追加の指示を伝えます', off: S.chips.length > 0 }], ['次の依頼として予約する', 'clock', () => { (t.queue ||= []).push(v); clear(); drawQueue(); }, { s: '前の依頼が完了すると、新しい依頼として実行します' }]]);
function drawQueue() {
  const m = S.m, t = thread(m), Q = t.queue || []; if (!Q.length || S.scr !== 'chat') { over('queue', ''); return; } const n = over('queue', `<div class="qh">予約 ${Q.length}件</div>${Q.map((q, i) => `<div class="qr"><span>${esc(q)}</span><button type="button" data-q="e${i}">編集</button><button type="button" data-q="s${i}">補足へ</button><button type="button" data-q="x${i}" aria-label="${i + 1}件目の予約を取り消す">${ico(I.x, 18, 2.6)}</button></div>`).join('')}`);
  $$('[data-q]', n).forEach((b) => { b.onclick = () => { const k = b.dataset.q[0], i = +b.dataset.q.slice(1); if (k === 'x') sure('予約を取り消しますか？', '取り消しが届く前に始まっていた場合は、その実行を中断します。', '予約を取り消す', () => { Q.splice(i, 1); drawQueue(); }); if (k === 'e') sheet(() => `<h2>予約を編集</h2>${field('v', '予約の内容', { v: Q[i], area: 3, hint: '保存すると、予約の最後に移動します。' })}${acts(btn('キャンセル', { do: 'close' }), btn('保存', { ink: 1, do: 'save' }))}`, { save: (x, c) => { const v = c.v.v ?? Q[i]; Q.splice(i, 1); Q.push(v); closeSheet(); drawQueue(); } }); if (k === 's') { const [v] = Q.splice(i, 1), q = { me: v, ts: hm(nowH()) }; t.msgs.push(q); addMsg(m, q); drawQueue(); say('現在の作業への補足に変更しました'); } }; });
}
function nextQueue(m, t) { if (!t.queue?.length || !live(m)) return; const v = t.queue.shift(), q = { me: v, ts: hm(nowH()) }; t.msgs.push(q); addMsg(m, q); drawQueue(); answer(m, v, null, t); }

/* 音声入力 */
let dictT = 0;
function dictate() {
  if (!V.mic) { sheet(`<h2>マイクを使えるようにしますか？</h2><p class="d">話した内容を文字にするために使います。マイクを使うのは、音声入力中だけです。</p>${acts(btn('後で', { do: 'close' }), btn('許可する', { ink: 1, do: 'ok' }))}`, { ok: () => { V.mic = 1; closeSheet(); dictate(); } }); return; }
  if (S.noStt) { sheet(`<h2>音声入力の準備ができていません</h2><p class="d">サーバーで音声認識の認証方法を選ぶと、ここから音声で入力できます。</p>${kv([['設定の場所', '<code>config.yaml の stt</code>'], ['現在の状態', '使えません', 1]])}${acts(btn('閉じる', { do: 'close' }), btn('再確認', { ink: 1, do: 'chk' }))}`, { chk: () => { S.noStt = false; closeSheet(); say('使えるようになりました'); } }); return; }
  setDock('dict'); const t0 = Date.now(), D = $('.dict'); D.innerHTML = `<button type="button" class="round" aria-label="キャンセル">${ico(I.x, 24)}</button><i class="wave" aria-hidden="true">${'<b></b>'.repeat(24)}</i><time>0:00</time><button type="button" class="round ok" aria-label="音声入力を完了">${ico(I.ok, 26, 2.8)}</button>`; const bars = $$('.wave b', D), [no, ok] = $$('button', D);
  clearInterval(dictT); dictT = setInterval(() => { const s = (Date.now() - t0) / 1000; $('time', D).textContent = `0:${String(Math.floor(s)).padStart(2, '0')}`; bars.forEach((b, i) => { b.style.transform = `scaleY(${.15 + .85 * Math.abs(Math.sin(s * 5 + i * .7) * Math.sin(s * 2.3 + i * .33))})`; }); }, 90);
  const end = () => { clearInterval(dictT); setDock('chat'); }; no.onclick = end; ok.onclick = async () => { clearInterval(dictT); $('.wave', D).innerHTML = '<em>文字に変換しています…</em>'; await wait(calm.matches ? 20 : 800); end(); askT.value = `${askT.value ? askT.value + ' ' : ''}観測会の椅子は、あと何脚必要ですか。`; size(); dockTyping(askT.value); askT.focus({ preventScroll: true }); };
}
const drawChips = () => $('#chips').replaceChildren(...S.chips.map((c, i) => { const s = el(`<span>${ico(/jpg|png/.test(c) ? I.image : I.clip, 15)}${esc(c)}<button type="button" aria-label="${esc(c)}を外す">${ico(I.x, 15, 2.6)}</button></span>`); $('button', s).onclick = () => { S.chips.splice(i, 1); drawChips(); dockTyping(askT.value.trim()); }; return s; }));
function attachSheet() {
  const add = (n) => { if (S.chips.length >= 10) { say('一度に添付できるのは10件までです'); return; } S.chips.push(n); drawChips(); dockTyping(askT.value.trim()); askT.focus({ preventScroll: true }); };
  menu('添付', [['写真を選ぶ', 'image', () => add(`観測写真_${12 + S.chips.length}.jpg`)], ['カメラで撮る', 'camera', () => add('撮影した写真.jpg')], ['ファイルを選ぶ', 'file', () => add('星図の貸出表.csv')], !S.m?.members && ['コマンドを使う', 'term', () => { askT.value = '/'; askT.focus({ preventScroll: true }); dockTyping('/'); }]], { s: '1回に10件、1件15MBまで' });
}

/* ---------- この会話：モデル・使用率・圧縮 ---------- */
function hereSheet(m) {
  const t = thread(m), c = ctxIn(m), g = !!m.members; sheet(() => { const c = ctxIn(m); return `<h2>${esc(titleOf(m))}</h2><p class="sub">${esc(m.name)}</p>
    ${g ? '' : rows(row('モデル', { i: 'brain', s: t.model ? 'この会話だけ' : `${m.name}の既定`, rh: `<code>${esc(modelIn(m))}</code>`, go: 'model', arg: `chat:${m.id}` }), row('思考の深さ', { i: 'gauge', r: THINK[t.think ?? m.think][0], go: 'model', arg: `chat:${m.id}` }))}
    <h3>この会話の長さ</h3><div class="tank" style="--v:${c}%;--c:${c > 85 ? 'var(--low)' : skin(m.color)}">${twice(`<span>使用率<b>${c}%</b></span><small>${(c * 2).toFixed(0)}k / 200k</small>`)}</div>${c > 60 ? note(c > 85 ? 'ほぼ上限です。圧縮すると続けられます。' : '上限に近づいています。') : ''}
    <div class="split">${[['会話', c * .52], ['ツールの結果', c * .27], ['記憶とルール', c * .13], ['添付', c * .08]].map(([n, v]) => `<div><span>${n}</span><i style="width:${Math.max(3, v / c * 100)}%"></i><b>${(v * 2).toFixed(1)}k</b></div>`).join('')}</div>${note('内訳は文字数からの推定です。')}
    ${kv([['入力トークン', '412k'], ['出力トークン', '38k'], ['キャッシュヒット', '71%'], ['費用', '$0.84'], ['5時間枠の残り', '62%']])}
    <div class="acts"><button class="obtn" data-do="find" style="flex:1">${ico(I.seek, 20)}この会話を検索</button><button class="ibtn" data-do="compact" style="flex:1"${running(m) ? ' disabled' : ''}>圧縮する</button></div>${running(m) ? note('応答中は圧縮できません。') : note('圧縮すると、古いやりとりを要約して空きを増やします。')}`; }, { find: () => { closeSheet(); finding(true); }, compact: () => compact(m) });
}
/* 会話の中を検索 */
let hitsF = [], hitI = 0; const FQ = $('#findQ');
function finding(on) { const was = dock.dataset.mode === 'find'; $$('mark.on,mark', log).forEach((k) => k.replaceWith(k.textContent)); if (!on) { if (was) setDock(S.scr === 'chat' ? 'chat' : 'none'); over('find', ''); FQ.value = ''; return; } setDock('find'); over('find', `<button type="button" data-k="0">${ico(I.up, 18)}さらに前を読み込んで検索</button><button type="button" data-k="1">${ico(I.clock, 18)}以前の依頼を検索</button><button type="button" data-k="2">${ico(I.seek, 18)}すべての会話から検索</button>`); $$('#over [data-k]').forEach((b) => { b.onclick = () => { const k = b.dataset.k, q = FQ.value; if (k === '0') { $('.older', log)?.click(); say('前の会話も読み込みました'); setTimeout(findIn, 700); } else if (k === '1') pastSheet(); else { finding(false); openPage('search'); pg.cur.v.q = q; drawPage(); } }; }); $('#findN').textContent = ''; FQ.focus({ preventScroll: true }); }
function findIn() {
  $$('mark', log).forEach((k) => { const p = k.parentNode; k.replaceWith(k.textContent); p.normalize(); }); const q = FQ.value.trim(); hitsF = []; if (!q) { $('#findN').textContent = ''; return; }
  const w = document.createTreeWalker(log, NodeFilter.SHOW_TEXT), T = []; while (w.nextNode()) if (w.currentNode.textContent.includes(q) && !w.currentNode.parentNode.closest('svg')) T.push(w.currentNode); for (let n of T) { let i; while ((i = n.textContent.indexOf(q)) >= 0) { const r = n.splitText(i), k = document.createElement('mark'); n = r.splitText(q.length); k.textContent = q; r.replaceWith(k); hitsF.push(k); } } hitI = hitsF.length - 1; stepHit(0);
}
function stepHit(d) { if (!hitsF.length) { $('#findN').textContent = FQ.value ? '一致なし' : ''; return; } hitsF[hitI]?.classList.remove('on'); hitI = (hitI + d + hitsF.length) % hitsF.length; const k = hitsF[hitI]; k.classList.add('on'); k.closest('details')?.setAttribute('open', ''); k.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' }); $('#findN').textContent = `${hitsF.length - hitI}/${hitsF.length}`; }
FQ.addEventListener('input', findIn); FQ.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); stepHit(e.shiftKey ? 1 : -1); } if (e.key === 'Escape') finding(false); }); $('#findU').innerHTML = ico(I.upc, 22); $('#findD').innerHTML = ico(I.dn, 22); $('#findX').innerHTML = ico(I.x, 22); $('#findU').onclick = () => stepHit(-1); $('#findD').onclick = () => stepHit(1); $('#findX').onclick = () => finding(false);
const pastSheet = () => sheet((v) => v.one !== undefined ? `<h2>依頼とその後の会話</h2><p class="sub">読み取り専用</p><div class="past"><div class="me">${esc(PAST[v.one][0])}</div><div class="a">${md(PAST[v.one][1])}</div></div>${acts(btn('依頼の一覧に戻る', { do: 'list', c: 'wide' }))}` : `<h2>以前の依頼を検索</h2>${seek('q', '依頼の要約から検索')}${rows(PAST.filter((p) => !v.q || p[0].includes(v.q)).map((p) => row(p[0], { s: p[2], do: 'one', x: PAST.indexOf(p) }))) || ''}${note('圧縮する前の内容は、開けない場合があります。')}`, { one: (i, c) => { c.v.one = i; c.redraw(); }, list: (x, c) => { c.v.one = undefined; c.redraw(); }, '~q': (x, c) => c.redraw() });
const PAST = [['彗星の撮影計画を作成', '月の出ていない火曜と水曜の深夜を提案しました。露出は**30秒**でそろえます。', '先週の月曜'], ['先月の観測回数を集計', '晴れ7回、曇り5回の**12回**でした。', '2週間前'], ['望遠鏡の説明書を要約', '準備・導入・撮影・撤収の4つに分けて要約しました。', '先月']];

/* ---------- 会話の一覧（右から出る） ---------- */
const sd = $('#side'); let sideM = null;
function newSide(m, title) { const t = { title: title || '', when: '今', msgs: [] }; m.threads.splice(1, 0, t); m.th = 1; return t; }
function openSide(m) { sideM = m; SDX.v = {}; drawSide(); sd.hidden = false; void sd.offsetWidth; sd.classList.add('on'); shade.classList.add('on'); }
function closeSide(now) { if (!sd.classList.contains('on')) return; sd.classList.remove('on'); if (!sh.classList.contains('on')) shade.classList.remove('on'); setTimeout(() => { if (!sd.classList.contains('on')) sd.hidden = true; }, now ? 0 : 320); }
const SDX = { v: {}, redraw: () => drawSide(), on: {
  close: () => closeSide(), open: (i) => { const m = sideM; closeSide(); leaveDraft(); m.th = +i; if (S.scr === 'chat' && S.m === m) drawChat(m); else openChat(m); }, more: (i) => sideMenu(sideM, +i), arc: (x, c) => { c.v.arc = !c.v.arc; drawSide(); }, new: () => { const m = sideM; closeSide(); leaveDraft(); newSide(m); if (S.scr === 'chat') drawChat(m); else openChat(m); m.smile(1.2); askT.focus({ preventScroll: true }); }, '~q': () => drawSide(),
  inchat: (q) => { closeSide(); finding(true); FQ.value = q; findIn(); }, retry: () => { setView('ok'); drawSide(); },
} }; wire(sd, () => SDX);
function drawSide() {
  const m = sideM, v = SDX.v, q = (v.q || '').trim(), f = document.activeElement?.id === 'f-q' && sd.contains(document.activeElement), one = (t, i) => `<div class="thr"><button data-do="open" data-x="${i}" ${i === m.th ? 'aria-current="true"' : ''}><span><b>${esc(titleOf(m, i))}</b><small>${t.draft ? '<i>下書き</i>' : ''}${esc(t.queue?.length ? `予約 ${t.queue.length}件` : t.msgs.length ? plain([...t.msgs].reverse().find((x) => x.a || x.me) || { a: '' }).slice(0, 22) : 'まだ会話はありません')}</small></span>${t.state === 'work' ? '<span class="spin" aria-label="実行中"></span>' : t.unread ? '<span class="udot" aria-label="未読"></span>' : `<time>${esc(i === m.th ? '表示中' : t.when)}</time>`}</button>${i ? `<button class="mm" data-do="more" data-x="${i}" aria-label="${esc(titleOf(m, i))}の操作">${ico(I.more, 22)}</button>` : `<span class="mm">${ico(I.pin, 19)}</span>`}</div>`; VS = v;
  const all = m.threads.map((t, i) => [t, i]), hit = q ? all.filter(([t, i]) => `${titleOf(m, i)} ${t.msgs.map(plain).join(' ')}`.includes(q)) : null, arc = all.filter(([t]) => t.archived), sides = all.filter(([t, i]) => i && !t.archived);
  let b = ''; if (S.view === 'load') b = '<div class="loading"><i><u></u></i><span>会話を読み込んでいます</span></div>'; else if (S.view === 'err') b = blank('会話を読み込めませんでした', '', btn('再読み込み', { do: 'retry', i: 'redo' })); else if (q) b = `${S.scr === 'chat' ? `<button class="inch" data-do="inchat" data-x="${esc(q)}">${ico(I.seek, 19)}この会話内で「${esc(q)}」を検索</button>` : ''}<h3 class="sh"><span>検索結果</span><small>${hit.length}件</small></h3>${hit.length ? hit.map(([t, i]) => one(t, i)).join('') : `<p class="note1">「${esc(q)}」は見つかりませんでした。</p>`}`;
  else b = `${one(m.threads[0], 0)}<h3 class="sh"><span>サイドチャット</span></h3>${sides.length && S.view !== 'empty' ? sides.map(([t, i]) => one(t, i)).join('') : '<p class="note1">サイドチャットはまだありません。用件ごとに分けて話せます。</p>'}${arc.length ? `<button class="fold" data-do="arc" aria-expanded="${!!v.arc}"><span>アーカイブ</span><small>${arc.length}</small>${ico(v.arc ? I.dn : I.go, 17, 2.8)}</button>${v.arc ? arc.map(([t, i]) => one(t, i)).join('') : ''}` : ''}`;
  sd.innerHTML = `<header>${faceSVG(m, 44, 'idle')}<h2>${esc(m.name)}</h2><button class="round" data-do="close" aria-label="閉じて会話に戻る">${ico(I.x, 24)}</button></header>${seek('q', 'このエージェントの会話を検索')}<div class="sdl scroll">${S.view === 'off' ? '<p class="note1">未接続のため、読み込み済みの会話だけを探しています。</p>' : ''}${b}</div><footer>${btn('新しいサイドチャット', { ink: 1, do: 'new', i: 'plus', c: 'wide' })}</footer>`; if (f) { const n = $('#f-q', sd); n.focus({ preventScroll: true }); n.setSelectionRange(99, 99); }
}
function sideMenu(m, i) {
  const t = m.threads[i], gone = () => { if (m.th === i) m.th = 0; else if (m.th > i) m.th--; m.threads.splice(i, 1); drawSide(); if (S.scr === 'chat') drawChat(m); }; menu(titleOf(m, i), [!t.archived && ['名前を変更', 'edit', () => renameSheet(m, i)], [t.archived ? '履歴に戻す' : 'アーカイブ', 'box', () => { t.archived = !t.archived; if (t.archived && m.th === i) { m.th = 0; if (S.scr === 'chat') drawChat(m); } drawSide(); say(t.archived ? 'アーカイブしました' : '履歴に戻しました'); }], ['削除', 'trash', () => sure('この会話を削除しますか？', 'サーバーから完全に削除します。元に戻せません。', '削除する', () => { gone(); say('削除しました'); }), { danger: 1 }]].filter(Boolean), { s: t.archived ? 'アーカイブ済み' : t.when });
}
const renameSheet = (m, i) => sheet(() => `<h2>会話の名前を変える</h2>${field('v', '名前', { v: titleOf(m, i) })}${acts(btn('キャンセル', { do: 'close' }), btn('保存', { ink: 1, do: 'save' }))}`, { save: (x, c) => { m.threads[i].title = (c.v.v ?? titleOf(m, i)).trim() || NAMELESS; closeSheet(); if (sd.classList.contains('on')) drawSide(); if (S.scr === 'chat') who(m); } });

/* ---------- 承認：渡された紙を、確認して食べさせる ---------- */
const SCOPES = [['once', '今回だけ'], ['session', 'この会話中'], ['always', '常に']];
/** 押し続けて許可するボタン。離すと戻る。キーボードと読み上げでは、1回押すだけで決まる。 */
function pressHold(b, m, ok) {
  const lab = $('span', b), h = { done: false, reset() { h.done = on = false; v = 0; b.style.setProperty('--v', 0); b.classList.remove('go'); word('長押しで許可'); } }, word = (t) => { lab.textContent = b.dataset.t = t; }; let raf, v = 0, on = false, t0;
  const step = (now) => { const dt = Math.min(40, now - (t0 || now)); t0 = now; v = clamp(v + (on ? dt / 720 : -dt / 260), 0, 1); b.style.setProperty('--v', v); m.wide.x = lerp(m.wide.x, v * 1.4, .3); if (v >= 1 && !h.done) { h.done = true; buzz([12, 40, 20]); ok(); return; } if (on || v > 0) raf = requestAnimationFrame(step); };
  b.addEventListener('pointerdown', (e) => { if (h.done) return; b.setPointerCapture(e.pointerId); on = true; t0 = 0; b.classList.add('go'); word('押し続けてください'); cancelAnimationFrame(raf); raf = requestAnimationFrame(step); });
  const off = () => { if (!on || h.done) return; on = false; t0 = 0; b.classList.remove('go'); word('長押しで許可'); }; for (const k of ['pointerup', 'pointercancel']) b.addEventListener(k, off);
  b.addEventListener('contextmenu', (e) => e.preventDefault()); b.addEventListener('click', (e) => { if (e.detail === 0 && !h.done) { h.done = true; ok(); } }); return h;
}
/** 回答を送れないときは、理由を出して止める。 */
const cant = () => { const t = S.test ? 'テストモードでは回答できません' : S.view === 'off' ? '接続していません。再接続してから回答してください' : ''; if (t) say(t); return !!t; };
const scopeN = (q) => q.scope ? `（${SCOPES.find((s) => s[0] === q.scope)[1]}）` : '';
/**
 * 承認の中身。会話、グループ、受信トレイのどこで開いても、同じものを同じ操作で許可する。
 * 出せるのは、コマンドと、サーバーが許した選択肢だけ。A: { title, cmd, choices }
 */
function allowBox(n, m, q, A, yes, no) {
  const L = SCOPES.filter(([k]) => A.choices?.includes(k)); if (L.length) q.scope ||= 'once';
  n.insertAdjacentHTML('beforeend', `<pre class="term" tabindex="0" aria-label="実行されるコマンド"></pre>
    ${L.length ? `<div class="seg" role="radiogroup" aria-label="許可の範囲">${L.map(([k, t]) => `<button type="button" role="radio" data-k="${k}" aria-checked="${k === q.scope}">${t}</button>`).join('')}</div>` : ''}
    <div class="acts"><button type="button" class="obtn no">拒否</button><button type="button" class="hold" data-t="長押しで許可"><span>長押しで許可</span></button></div><button type="button" class="tapok">長押しせずに許可する</button>`);
  $('pre', n).textContent = A.cmd; const segs = $$('.seg button', n); segs.forEach((b) => { b.onclick = () => { q.scope = b.dataset.k; segs.forEach((x) => x.setAttribute('aria-checked', x === b)); m.stuck = q.scope === 'always'; setTimeout(() => { m.stuck = false; }, 1100); buzz(5); }; });
  const allow = () => { if (cant()) { h.reset(); return; } if (q.scope === 'always' && V.bio) { h.reset(); verify('今後、このコマンドを確認なしで実行します。', () => { h.done = true; yes(); }); } else yes(); }, h = pressHold($('.hold', n), m, allow);
  $('.tapok', n).onclick = () => { if (!h.done && !cant()) sure('この操作を許可しますか？', `<b>${esc(A.title)}</b>${q.scope ? `<br>範囲: ${SCOPES.find((s) => s[0] === q.scope)[1]}` : ''}`, '許可する', () => { h.done = true; allow(); }, { danger: false }); };
  $('.no', n).onclick = () => { if (h.done || cant()) return; h.done = true; no(); };
}
function askCard(m, q) {
  const n = el(`<article class="paper askc" aria-label="承認の依頼"><small class="ey">許可を待っています</small><h3>${phrase(q.ask.title)}</h3></article>`);
  allowBox(n, m, q, q.ask, () => eat(m, n, () => settle(m, q, true)), async () => { await toss(n); settle(m, q, false); }); return n;
}
const toss = async (n) => { await n.animate([{ transform: 'none' }, { transform: 'translate(40px,-14px) rotate(4deg)', offset: .25 }, { transform: 'translate(-120%,60px) rotate(-24deg)', opacity: .2 }], { duration: calm.matches ? 1 : 520, easing: 'cubic-bezier(.5,0,.7,1)', fill: 'forwards' }).finished.catch(() => {}); n.remove(); };
async function eat(m, n, done, box = $('#s-chat')) {
  const r = n.getBoundingClientRect(), a = app.getBoundingClientRect(), [mx, my] = m.mouthAt(), dx = mx - (r.left - a.left + r.width / 2), dy = my - (r.top - a.top + r.height / 2);
  box.classList.add('gulp'); m.speakTo = { x: mx, y: r.top - a.top + 60 }; m.wide.t = 1; const k = n.cloneNode(true); k.style.cssText = `position:absolute;z-index:5;left:${r.left - a.left}px;top:${r.top - a.top}px;width:${r.width}px;margin:0;pointer-events:none;padding:19px 20px;box-shadow:0 14px 40px rgba(56,58,66,.24)`; box.append(k); n.style.visibility = 'hidden';
  if (!calm.matches && !m.members) setTimeout(() => { m.mouth.t = 1; }, 160);
  await k.animate([{ transform: 'none' }, { transform: 'translateY(16px) scale(.97)', offset: .22 }, { transform: `translate(${dx * .8}px,${dy * .72}px) scale(.42) rotate(-5deg)`, offset: .72 }, { transform: `translate(${dx}px,${dy}px) scale(.05) rotate(3deg)` }], { duration: calm.matches ? 1 : 760, easing: 'cubic-bezier(.55,0,.6,1)', fill: 'forwards' }).finished.catch(() => {});
  k.remove(); m.mouth.t = 0; m.speakTo = null; m.smile(2.2); buzz(20); n.animate([{ height: n.offsetHeight + 'px', marginBottom: '0px' }, { height: '0px', marginBottom: '-16px' }], { duration: calm.matches ? 1 : 260, easing: 'ease-out' }).finished.catch(() => {}).then(() => { n.remove(); }); await wait(calm.matches ? 1 : 340); box.classList.remove('gulp'); done();
}
const clearInbox = (m, k) => { INBOX.forEach((x) => { if (x.m === m.id && x.k === k && !x.room) x.gone = 1; }); };
function settle(m, q, yes) {
  const t = m.threads.find((x) => x.msgs.includes(q)); if (!t) return; const i = t.msgs.indexOf(q), ok = { ok: yes ? `許可しました${scopeN(q)}` : '拒否しました' }; t.msgs.splice(i, 1, ok); if (live(m) && thread(m) === t) addMsg(m, ok); clearInbox(m, 'ask'); m.state = 'idle';
  answer(m, '', m.id === 'luna' ? yes ? `ありがとうございます。${FRI}の19時に「観測会」を登録し、24人に招待を送信しました。\n\n出欠の回答は、今日の21時にまとめてお知らせします。` : '承知しました。予定には登録しません。日時を変更する場合はお知らせください。' : yes ? 'ありがとうございます。続けます。' : '承知しました。実行しません。', t);
}
/** 質問に答えたあとの続き。同じ用件のタスクも、いっしょに進む。 */
function quizDone(m, q, txt) {
  const Q = q.q, t = m.threads.find((x) => x.msgs.includes(q)), a = { me: txt, ts: hm(nowH()) }; if (!t) return; t.msgs.splice(t.msgs.indexOf(q), 1, a); if (live(m) && thread(m) === t) addMsg(m, a); clearInbox(m, 'q'); const k = TASKS.find((x) => x.id === 'k2'); if (m.id === 'letter' && !Q.multi && k?.stage === 'blocked') setStage(k, 'done', true);
  answer(m, '', m.id === 'luna' ? { '注文する': '注文しました。ランタン3つで4,440円です。明日の午前に届きます。', '数量を変更': '数量を教えてください。' }[txt] || '承知しました。カートに残したまま、注文はしません。' : txt === 'スキップ' ? '承知しました。後ほど決めましょう。' : txt.includes('送らない') ? '承知しました。今日の申し送りは送信せず、記録だけ残します。' : Q.multi ? `${txt}を含めて作成します。` : `${txt}に送信します。17時に、担当者名を添えてまとめます。`, t);
}
function quizCard(m, q) {
  const Q = q.q; q.sel ||= new Set(); const n = el(`<article class="paper quiz"><small class="ey">質問${Q.step ? ` ${Q.step}` : ''}</small><h3>${phrase(Q.text)}</h3>${Q.multi ? '<p class="note1">当てはまるものをすべて選べます</p>' : ''}<div class="opts">${Q.opts.map((o, i) => `<button type="button" ${Q.multi ? `role="checkbox" aria-checked="${q.sel.has(o)}"` : ''} data-i="${i}">${Q.multi ? `<i class="ck">${ico(I.ok, 15, 3.4)}</i>` : ''}<span>${esc(o)}</span>${Q.rec === i ? '<small>おすすめ</small>' : ''}</button>`).join('')}</div><form class="addn"><input class="oth" placeholder="その他（回答を書く）" aria-label="その他の回答" autocomplete="off" id="oth${++tagN}">${Q.multi ? '' : '<button class="ibtn">回答する</button>'}</form><div class="acts"><button type="button" class="obtn skip">${Q.step === '2/2' ? '戻る' : 'スキップ'}</button>${Q.multi ? `<button type="button" class="ibtn next" style="flex:1">${Q.step === '1/2' ? '次へ' : '確定して続行'}</button>` : ''}</div></article>`);
  const done = (txt) => { if (n.dataset.done) return; n.dataset.done = 1; buzz(10); setTimeout(() => eat(m, n, () => quizDone(m, q, txt)), 240); };
  $$('.opts button', n).forEach((b) => { b.onclick = () => { const o = Q.opts[b.dataset.i]; if (Q.multi) { q.sel.has(o) ? q.sel.delete(o) : q.sel.add(o); b.setAttribute('aria-checked', q.sel.has(o)); buzz(6); } else { b.classList.add('on'); done(o); } }; });
  $('form', n).onsubmit = (e) => { e.preventDefault(); const v = $('.oth', n).value.trim(); if (v) { if (Q.multi) { q.sel.add(v); say(`「${v}」を追加しました`); $('.oth', n).value = ''; } else done(v); } else say('回答を入力してください'); };
  $('.skip', n).onclick = () => done('スキップ'); $('.next', n)?.addEventListener('click', () => { const v = $('.oth', n).value.trim(); if (v) q.sel.add(v); if (!q.sel.size) { say('1つ以上選んでください'); return; } if (Q.step === '1/2') { q.first = [...q.sel]; const nq = { q: { text: 'どの文体で書きますか？', opts: ['親しみやすく', 'フォーマルに', 'カジュアルに'], multi: true, step: '2/2' }, first: q.first }, t = thread(m); t.msgs.splice(t.msgs.indexOf(q), 1, nq); const k = quizCard(m, nq); k.q = nq; n.replaceWith(k); toEnd(); } else done([...(q.first || []), ...q.sel].join('、')); }); return n;
}

/* ---------- グループの会話 ---------- */
const roomAsk = (m) => INBOX.find((x) => x.room === m.id) || { t: '承認が必要です' };
/** グループの用件が片づいたとき。開いていないグループでも、記録は残る。 */
function roomDone(m, q, ok, at) { const t = m.threads.find((x) => x.msgs.includes(q)), o = { ok }; if (!t) return; t.msgs.splice(t.msgs.indexOf(q), 1, o); if (live(m) && thread(m) === t) { const n = addMsg(m, o); if (at?.isConnected) at.before(n); } if (q.gact.kind === 'approval') INBOX.forEach((x) => { if (x.room === m.id) x.gone = 1; }); if (ok === '許可しました') m.smile(1.6); refresh(); }
function roomCard(m, q) {
  const A = q.gact, p = A.by && by(A.by), n = el(A.kind === 'approval' ? `<article class="paper askc"><div class="by">${faceSVG(p, 30, 'idle')}<b>${esc(p.name)}</b></div><h3>${phrase(roomAsk(m).t)}</h3></article>` : `<article class="paper askc"><h3>${A.kind === 'continue' ? '会話を続けますか？' : '応答を生成できませんでした'}</h3><p class="d">${A.kind === 'continue' ? '設定した回数に達しました。続けると、もう一巡します。' : '時間内に終わりませんでした。'}</p><div class="acts">${A.kind === 'continue' ? '<button type="button" class="ibtn yes" style="flex:1">続ける</button>' : '<button type="button" class="obtn no">破棄</button><button type="button" class="ibtn yes" style="flex:1.4">再試行</button>'}</div></article>`);
  if (A.kind === 'approval') { allowBox(n, m, q, { ...A, title: roomAsk(m).t }, () => { const at = n.nextElementSibling; eat(m, n, () => roomDone(m, q, '許可しました', at)); }, async () => { const at = n.nextElementSibling; await toss(n); roomDone(m, q, '拒否しました', at); }); return n; }
  const fin = (ok) => { const at = n.nextElementSibling; n.remove(); roomDone(m, q, ok, at); }; $('.yes', n).onclick = () => { fin(A.kind === 'continue' ? '続けます' : '再試行します'); answer(m, '', '当日の進行を決めましょう。18時に望遠鏡、18時半に椅子、19時に開始でいかがですか。'); }; $('.no', n)?.addEventListener('click', () => sure('この応答を破棄しますか？', 'この試行は元に戻せません。', '破棄する', () => fin('破棄しました'))); return n;
}
/** 誰に答えてほしいか。帯の中に、宛先の小さなしるしを出す。 */
function roomTo() {
  const m = S.m; if (!m?.members || S.chips.length) return; const p = by(S.to), C = $('#chips'); C.innerHTML = `<button type="button" class="to">${ico(I.at, 15)}${S.to === 'all' ? '全員' : p ? esc(p.name) : '指名しない'}${ico(I.dn, 14, 3)}</button>`;
  $('.to', C).onclick = () => sheet(() => `<h2>回答者を選択</h2>${radio('to', [['', '指名しない', { all: '全員が順に回答します', lead: `リーダーの${nameOf(m.lead)}が担当を選びます`, auto: '内容に応じて選びます' }[m.route]], ['all', '全員', `${m.members.length}人全員が回答します`], ...m.members.map((id) => [id, nameOf(id), by(id)?.role, { lead: faceOf(id, 36, 'idle') }])], S.to || '')}`, { to: (v) => { S.to = v; closeSheet(); roomTo(); return false; } });
}
