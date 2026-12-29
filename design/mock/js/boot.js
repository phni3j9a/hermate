// はじまり：時間を進め、画面の大きさと夜昼に合わせ、最初の画面を出す。

/* ---------- 時間が進む ---------- */
const mech = { lines: ['✓ ファン 1,180 rpm（基準 1,150±60）', '… 温度センサー 3個を確認中'], q: ['  A −41.2°C  B −41.0°C  C −41.3°C', '✓ 温度センサー 正常', '… 鏡面の結露を確認中', '✓ 結露なし', '✓ すべて正常。記録を保存しました'] };
let beat = 0;
setInterval(() => {
  if (document.hidden || S.view !== 'ok') return;
  beat++;
  const m = by('mech'), k = taskOf('k4');
  if (!m || !mech.q.length || beat % 3) return;
  mech.lines.push(mech.q.shift());
  const pre = live(m) && $('.term', log);
  if (pre && m.th === 0) { const st = near(); pre.textContent = mech.lines.join('\n'); if (st) toEnd(); }
  if (mech.q.length === 3 && k) { k.p = 2; beads(k); }
  if (mech.q.length) return;
  m.busy = false;
  if (k) { k.p = 3; if (k.stage === 'running') setStage(k, 'done', true); }
  const t = m.threads.find((x) => x.msgs.some((q) => q.log)) || m.threads[0], a = { a: '点検が完了しました。ファン、温度、結露はいずれも正常です。今夜の観測は予定どおり開始できます。', ts: hm(nowH()) };
  t.msgs.push(a);
  const h = live(m) && thread(m) === t;
  if (h) { addMsg(m, a); refoot(); dockTyping(askT.value.trim()); }
  m.state = h ? 'idle' : 'news'; m.line = m.after = '冷却点検が完了しました'; m.smile(2); m.boing(240);
  if (!h && S.scr !== 'home') notify('整備士の点検が完了しました');
  refresh();
}, 3400);
by('research').busy = by('mech').busy = true;

/* ---------- 画面の大きさと夜昼 ---------- */
const SC = { home, today, board, tools, chat, page, live: liveSc, web: webSc, self: selfSc, new: fresh, intro: introSc, gate: gateSc, mem: { covers: true, enter(prev) { if (prev === 'mem' && S.m) fillMem(S.m); }, tick(dt) { if (Mem.on) Mem.frame(dt, world.t); } } };
let faceY = 88;
for (const k in SC) {
  const t = SC[k].tick;
  SC[k].tick = (dt) => {
    runWindows(dt);
    const F = world.face, [y, h = 42, gap = 31 / 42] = SC[k].face?.() || [faceY], near = (a, b) => Math.abs(a - b) < .5 ? b : lerp(a, b, ease(9, dt));
    F.y = near(F.y, y); F.h = near(F.h, h); F.gap = near(F.gap, h * gap);
    t.call(SC[k], dt);
  };
}
function fit() {
  const W = app.clientWidth, H = app.clientHeight;
  if (!W || !H) return;
  world.resize(W, H); faceY = (parseFloat(getComputedStyle(app).getPropertyValue('--top')) || 8) + 38;
  if (Mem.on) Mem.resize(W, H);
  homeTop = $('#s-home .top').offsetHeight + 12; $('#homeList').style.top = `${homeTop - 8}px`;
  if (S.scr === 'board') piles.scrollLeft = pileX(pile);
  if (S.scr === 'live') livePanel();
  if (S.scr === 'new' && mk.kind === 'draw') fitPad();
}
const media = matchMedia('(prefers-color-scheme: dark)'), root = document.documentElement;
const host = () => { const t = root.dataset.theme; return t ? t === 'dark' : media.matches; };
const dye = () => { for (const [a, b] of Object.entries(NIGHTLY)) root.style.setProperty('--x' + a.slice(1), S.dark ? b : a); };
function setDark(on) {
  S.dark = on; app.classList.toggle('dark', on); world.dark.t = on ? 1 : 0; dye(); paint();
  if (S.scr === 'new' && mk.kind === 'draw') hint();
  if (S.scr === 'home') drawHome();
}
function themeOn() { setDark(V.theme === 'auto' ? host() : V.theme === 'dark'); if (MP.tab === 'state') drawMap(); }
media.addEventListener('change', themeOn);
new MutationObserver(themeOn).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

/* ---------- キーボード ---------- */
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (document.body.classList.contains('mapped')) { document.body.classList.remove('mapped'); return; }
  if (sh.classList.contains('on')) { closeSheet(); return; }
  if (sd.classList.contains('on')) { closeSide(); return; }
  if (trayOn()) { closeTray(); return; }
  if (asking()) { endAsk(); return; }
  if (dock.dataset.mode === 'find') { finding(false); return; }
  if (BD.sel) { BD.sel = null; drawBoard(); return; }
  if (S.scr === 'mem') { closeMem(); return; }
  if (hist.length && S.scr !== 'gate') goBack(); else if (S.scr === 'intro') inBack(); else if (S.scr === 'gate') gateBack();
});
// シートや受信トレイが開いている間は、Tab キーを中にとどめる
for (const box of [sh, tray]) box.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const L = $$('button:not(:disabled),input:not(:disabled),textarea,[tabindex="0"]', box).filter((n) => n.offsetParent);
  if (!L.length) return;
  const i = L.indexOf(document.activeElement);
  if (e.shiftKey ? i <= 0 : i === L.length - 1) { e.preventDefault(); L[e.shiftKey ? L.length - 1 : 0].focus(); }
});

/* ---------- 行き先を URL で覚える ---------- */
const ARG = { card: 'k3', routine: 'r1', routineedit: 'new', runs: 'r1', run: 'r1:n2', appd: 'gcal', mcp: 'telescope', vaultitem: 'v1', room: 'room', provider: 'gemini', edit: 'luna', boardedit: 'new', model: 'chat:luna' };
const route = () => {
  const h = location.hash.slice(1), t = TOUR.find((q) => q.hash === h);
  if (h === 'dark') { V.theme = 'dark'; themeOn(); }
  else if (t) visit(t);
  else if (ROOTS[h]) base(h);
  else if (h === 'doc') { base(); soulDoc(by('luna')); }
  else if (PAGES[h]) pageTo(h, ARG[h])();
  else if (JUMP[h]) { base(); JUMP[h](); }
  else if (by(h)) talk(h);
};
addEventListener('hashchange', route);

/* ---------- 最初の画面 ---------- */
function start(saved) {
  world.init($('#world'));
  S.dark = V.theme === 'auto' ? host() : V.theme === 'dark'; app.classList.toggle('dark', S.dark); world.dark.set(S.dark ? 1 : 0); dye();
  $('#b-bdFind').innerHTML = ico(I.seek, 24); $('#b-bdNew').innerHTML = ico(I.plus, 25); $('#b-bdMore').innerHTML = ico(I.more, 25);
  drawTabs(); fit(); new ResizeObserver(fit).observe(app); labels(); drawBoard(); refresh();
  homeTop = $('#s-home .top').offsetHeight + 12; homeSpots(); world.face.y = faceY; world.ground = TONE().home; show('home'); drawMap(); stateMark();
  document.fonts?.ready.then(() => { homeTop = $('#s-home .top').offsetHeight + 12; refresh(); });
  const clockT = () => { const d = new Date(); $('#barT').textContent = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
  clockT(); setInterval(clockT, 15000);
  if (Array.isArray(saved?.seen)) { saved.seen.forEach((x) => visited.add(x)); drawMap(); }
  const h = saved?.hash || location.hash;
  if (!h || h.length < 2 || h === '#home') return;
  setTimeout(() => {
    if (location.hash !== h) location.hash = h; else route();
    if (saved?.text) setTimeout(() => { askT.value = saved.text; size(); }, 700);
  }, 400);
}
// 入れ替わっても、見ていた場所と書きかけの文は残す
window.claude?.hot?.snapshot?.(() => ({ hash: location.hash, text: ['chat', 'ask'].includes(dock.dataset.mode) ? askT.value : '', seen: [...visited] }));
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
window.hermate = { S, V, TR, openTray, closeTray, trayOn, waiting, REWORK, BD, world, mates, desk, shop, by, td, Mem, GROUPS, TOUR, FIRST, MOVED, ALLE, intro, gate, STATES, visit, setView, setDark, themeOn, toRoot, goTo, goBack, openChat, setCrowd, setTest, setDemo, PAGES, SC, hist };
