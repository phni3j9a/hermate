// 新しいエージェント：横にスワイプして形を選ぶ。自分で描きたいときは、一筆で描く。

/** 並べる順番。となり合う形が似ないようにしている。 */
const LINE = ['sora', 'masu', 'kumo', 'haru', 'ren', 'hana', 'tsumugi', 'yui', 'mitsu', 'tomo', 'mebae', 'test'];
const born0 = () => ({ name: '', role: '', state: 'idle', line: 'はじめまして', model: 'luna-mini', think: 2, soul: ['初めての作業は、進め方を先に相談する'], skills: [], threads: [], th: 0, ctx: 2, folder: '' });
/**
 * L: 並んでいる候補。pos: まんなかに来ている番号（小数）。out: 1 で全員が画面の外。
 * hue: 自分で選んだ色。空の間は、候補がそれぞれの色を持つ。kind: pick=選ぶ / draw=描く / go=追加している
 */
const mk = { L: [], pos: new Spring(0, 170, 21), out: new Spring(1, 120, 20), y: new Spring(300, 150, 22), R: new Spring(100, 150, 22), hue: '', kind: 'pick', hold: null, moved: false, told: '' };
let born = null, redrawOf = null, stroke = null;
const dc = $('#draw'), dx = dc.getContext('2d'), nw = $('#s-new'), stage = $('#newStage'), forms = $('#newForms'), hues = $('#newHues');
const wrapAt = (i) => ((i % mk.L.length) + mk.L.length) % mk.L.length;
/** 番号 i が、まんなかから何個分はなれているか。並びは輪になっている。 */
const apart = (i, p = mk.pos.x) => { const n = mk.L.length, d = ((i - p) % n + n) % n; return d > n / 2 ? d - n : d; };
/** となりの候補までの距離。体が小さい低い画面では、間をつめる。 */
const gapX = () => Math.min(world.W * .49, mk.R.x * 2.35);

function openNew() {
  if (S.test) { say('テストモードでは追加できません'); return; }
  if (S.scr !== 'new') hist.push(here());
  const faces = new Set(mates.map((m) => m.src)), worn = new Set(mates.map((m) => m.color));
  const first = Math.max(0, LINE.findIndex((k) => !faces.has(SHAPES[k]))), c0 = Math.max(0, PALETTE.findIndex((c) => !worn.has(c)));
  mk.L = LINE.map((k, i) => Object.assign(new Mate({ ...born0(), id: `n${Date.now()}${i}`, color: PALETTE[(c0 + i - first + LINE.length * 8) % 8], src: SHAPES[k] }), { form: k, dozing: true }));
  mk.hue = ''; mk.pos.set(first - 1.4); mk.told = ''; $('#newHint').classList.remove('off'); newForm(); pickMode(first);
}

/* ---------- 選ぶ ---------- */
function pickMode(i) {
  redrawOf = null; stroke = null; mk.kind = 'pick'; mk.hold = null; mk.moved = false; nw.dataset.k = 'pick'; mk.out.set(1).t = 0; mk.pos.t = i; born = null;
  $('#b-newBack').innerHTML = ico(I.x, 26); $('#b-newBack').setAttribute('aria-label', 'キャンセル');
  $('#b-newDraw').innerHTML = `${ico(I.edit, 18)}${mk.L.some((m) => m.form === 'mine') ? '描き直す' : '自分で描く'}`;
  forms.innerHTML = mk.L.map((m, k) => `<button type="button" role="radio" data-i="${k}" aria-label="${formN(m)}"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="${outline(m.goal, 40)}Z"/></svg></button>`).join('');
  choose(wrapAt(i), true); if (S.scr !== 'new') show('new'); else paint();
}
/** まんなかの候補が変わった。起きて、画面の色もその色になる。 */
function choose(i, quiet) {
  const m = mk.L[i]; if (m === born) return; born = m; S.m = m; setMe(m); m.wide.v = 7; m.nextBlink = world.t + .5; if (!quiet) { m.boing(150); buzz(6); paint(); }
  $$('button', forms).forEach((b, k) => { b.setAttribute('aria-checked', k === i); b.tabIndex = k === i ? 0 : -1; }); drawHues();
}
const drawHues = () => { hues.innerHTML = PALETTE.map((c, i) => `<button type="button" role="radio" data-c="${c}" aria-checked="${born.color === c}" aria-label="${HUES[i]}"><i style="background:${skin(c)}"></i></button>`).join(''); };
/** 番号 i まで、近いほうの向きで動かす。 */
const goForm = (i) => { if (mk.kind !== 'pick') return; mk.pos.t = Math.round(mk.pos.t + apart(i, mk.pos.t)); $('#newHint').classList.add('off'); };
const step = (n) => goForm(Math.round(mk.pos.t) + n);
$('#b-formPrev').onclick = () => { if (!mk.moved) step(-1); }; $('#b-formNext').onclick = () => { if (!mk.moved) step(1); };
forms.onclick = (e) => { const b = e.target.closest('button'); if (b) goForm(+b.dataset.i); };
forms.onkeydown = (e) => { const n = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!n) return; e.preventDefault(); step(n); $$('button', forms)[wrapAt(mk.pos.t)].focus(); };
hues.onclick = (e) => { const b = e.target.closest('button'); if (!b || !born) return; mk.hue = b.dataset.c; for (const m of mk.L) m.setColor(mk.hue); born.boing(200); born.smile(.7); setMe(born); buzz(8); paint(); drawHues(); $(`[data-c="${mk.hue}"]`, hues).focus({ preventScroll: true }); };

// 指の動きは、8px を超えたら横の移動として扱う。それまでは押しただけかもしれない。
stage.addEventListener('pointerdown', (e) => { mk.moved = false; if (mk.kind !== 'pick' || e.button) return; mk.hold = { id: e.pointerId, x: e.clientX, p: mk.pos.x, lx: e.clientX, lt: e.timeStamp, v: 0 }; });
stage.addEventListener('pointermove', (e) => {
  const h = mk.hold; if (!h || h.id !== e.pointerId) return; if (!mk.moved && Math.abs(e.clientX - h.x) < 8) return;
  if (!mk.moved) { mk.moved = true; h.x = e.clientX; h.p = mk.pos.x; stage.setPointerCapture(e.pointerId); $('#newHint').classList.add('off'); }
  mk.pos.set(h.p - (e.clientX - h.x) / gapX()); const q = Math.max(1, e.timeStamp - h.lt); h.v = lerp(h.v, -(e.clientX - h.lx) / gapX() / q * 1000, .5); h.lx = e.clientX; h.lt = e.timeStamp;
});
const letGo = (e) => {
  const h = mk.hold; mk.hold = null; if (!h || h.id !== e.pointerId) return;
  if (!mk.moved) { if (e.type === 'pointerup' && e.target === stage && born) { const [x, y] = at(e); born.poke(Math.atan2(y - born.y, x - born.x), 420); born.smile(.8); buzz(8); } return; }
  const v = e.timeStamp - h.lt > 90 ? 0 : h.v, went = mk.pos.x - h.p; let to = Math.round(mk.pos.x + clamp(v * .16, -2.4, 2.4));
  if (to === Math.round(h.p) && Math.abs(went) > .16) to += Math.sign(went);
  mk.pos.t = to; mk.pos.v = clamp(v, -9, 9);
};
stage.addEventListener('pointerup', letGo); stage.addEventListener('pointercancel', letGo);
// トラックパッドの横スクロール
let wheelX = 0, wheelT = 0;
stage.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return; e.preventDefault(); if (e.timeStamp - wheelT < 240) return; wheelX += e.deltaX; if (Math.abs(wheelX) > 40) { step(Math.sign(wheelX)); wheelX = 0; wheelT = e.timeStamp; } }, { passive: false });

function newForm() {
  const F = $('#newForm'), v = { model: 'luna-mini' }; nw.classList.remove('adv');
  F.innerHTML = '<div class="scroll"><input class="nm" id="nName" placeholder="名前" maxlength="12" aria-label="名前" autocomplete="off"><textarea id="nRole" rows="2" placeholder="担当する仕事" aria-label="担当する仕事"></textarea><div id="nMore"></div></div><button class="ibtn big">追加する</button>';
  const adv = () => `<div class="folds"><button type="button" class="fold big" id="nAdv" aria-expanded="${!!v.adv}"><span>詳細設定</span><small></small>${ico(v.adv ? I.dn : I.go, 18, 2.6)}</button>${v.adv ? `<div class="foldb"><label class="fl" for="nSoul">性格とルール</label><textarea id="nSoul" rows="3" placeholder="ルールや話し方など">${esc(v.soul || '')}</textarea><label class="fl">モデル</label><div class="pills hs" role="radiogroup" aria-label="モデル">${MODELS.filter((q) => FAVM.has(q.id)).map((q) => `<button type="button" role="radio" aria-checked="${q.id === v.model}" data-m="${q.id}">${q.id}</button>`).join('')}</div><label class="fl">スキルを引き継ぐ</label><div class="crew hs" role="radiogroup" aria-label="スキルを引き継ぐ">${bots().filter((q) => q.skills.length).slice(0, 5).map((q) => `<button type="button" role="radio" aria-checked="${v.from === q.id}" data-from="${q.id}">${faceSVG(q, 44, 'idle')}<span>${esc(q.name)}</span></button>`).join('')}</div></div>` : ''}</div>`;
  const more = () => {
    $('#nMore').innerHTML = adv(); nw.classList.toggle('adv', !!v.adv); $('#nAdv').onclick = () => { v.adv = !v.adv; more(); $('#nAdv').focus({ preventScroll: true }); }; if (v.adv) $('#nSoul').oninput = (e) => { v.soul = e.target.value; };
    $$('[data-m]', F).forEach((b) => { b.onclick = () => { v.model = b.dataset.m; more(); }; }); $$('[data-from]', F).forEach((b) => { b.onclick = () => { v.from = v.from === b.dataset.from ? '' : b.dataset.from; more(); }; });
  }; more();
  F.onsubmit = async (e) => {
    e.preventDefault(); const m = born; if (!m || mk.kind !== 'pick') return; mk.kind = 'go'; mk.hold = null; mk.pos.t = mk.L.indexOf(m) + Math.round((mk.pos.x - mk.L.indexOf(m)) / mk.L.length) * mk.L.length; mk.out.t = 1; m.smile(2.4); m.boing(420); buzz([10, 60, 14]);
    m.name = $('#nName').value.trim() || '新しいエージェント'; m.role = $('#nRole').value.trim() || '役割は未設定'; m.model = v.model; const so = (v.soul || '').trim(); if (so) m.soulText = `# ${m.name}の役割\n\n${so}`; if (v.from) m.skills = by(v.from).skills.map((k) => [k[0], k[1], 0]);
    m.threads = [{ when: '今', msgs: [{ a: `はじめまして。${m.name}です。${m.role === '役割は未設定' ? '何から始めますか。' : `「${m.role}」ですね。まず、現在の進め方を教えてください。`}`, ts: hm(nowH()) }] }]; m.state = 'news'; m.dozing = false;
    await wait(calm.matches ? 0 : 260); if (S.scr !== 'new' || mk.kind !== 'go') return;
    m.vx = m.vy = 0; m.look = null; mates.push(m); born = null; mk.L = []; if (S.view === 'empty') setView('ok'); labels(); toRoot('home'); say(`${m.name}を追加しました`);
  };
}

/* ---------- 一筆で描く ---------- */
function redrawBody(m) { hist.push(() => { openSelf(m, true); selfOn.v.look = true; drawSelf(m); }); mk.L = []; drawPad(); redrawOf = m; }
function drawPad() {
  born = null; stroke = null; mk.kind = 'draw'; mk.hold = null; mk.out.t = 1; nw.dataset.k = 'draw'; $('#b-newBack').innerHTML = ico(I.back, 26); $('#b-newBack').setAttribute('aria-label', '戻る');
  padText(true); if (S.scr !== 'new') show('new'); else paint(); fitPad();
}
const padText = (on) => { $('#newText').style.opacity = on ? '' : 0; $('#b-newPick').hidden = !on; };
function fitPad() { const d = Math.min(2.5, devicePixelRatio || 1); dc.width = world.W * d; dc.height = world.H * d; dx.setTransform(d, 0, 0, d, 0, 0); hint(); }
function hint() { dx.clearRect(0, 0, world.W, world.H); const s = shapeOf(SHAPES.minato), cx = world.W / 2, cy = world.H * .4, R = Math.min(world.W * .32, 128); dx.beginPath(); for (let i = 0; i <= N; i++) { const q = i % N, x = cx + COS[q] * s[q] * R, y = cy + SIN[q] * s[q] * R; i ? dx.lineTo(x, y) : dx.moveTo(x, y); } dx.setLineDash([3, 15]); dx.lineCap = 'round'; dx.lineWidth = 6; dx.strokeStyle = S.dark ? 'rgba(220,223,228,.3)' : 'rgba(56,58,66,.22)'; dx.stroke(); dx.setLineDash([]); }
$('#b-newBack').onclick = () => goBack(); $('#b-newPick').onclick = () => goBack(); $$('#newText h2, #newText p').forEach((h) => put(h, h.textContent));
$('#b-newDraw').onclick = () => { if (mk.kind !== 'pick') return; const i = mk.L.indexOf(born); hist.push(() => pickMode(i)); drawPad(); };
dc.addEventListener('pointerdown', (e) => { dc.setPointerCapture(e.pointerId); stroke = [[e.offsetX, e.offsetY]]; dx.clearRect(0, 0, world.W, world.H); padText(false); });
dc.addEventListener('pointermove', (e) => { if (!stroke) return; for (const q of e.getCoalescedEvents?.() || [e]) { const p = [q.offsetX, q.offsetY], l = stroke[stroke.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) < 3) continue; dx.beginPath(); dx.moveTo(...l); dx.lineTo(...p); dx.lineWidth = 11; dx.lineCap = 'round'; dx.strokeStyle = S.dark ? '#dcdfe4' : '#383a42'; dx.stroke(); stroke.push(p); } });
const endStroke = () => {
  const p = stroke; stroke = null; if (!p) return; const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), wide = (a) => Math.max(...a) - Math.min(...a);
  if (p.length < 8 || wide(xs) < 60 || wide(ys) < 60) { say('もう少し大きく描いてください'); padText(true); hint(); return; }
  const f = shapeFromStroke(p); redrawOf ? reshape(f) : drawn(f);
};
dc.addEventListener('pointerup', endStroke); dc.addEventListener('pointercancel', endStroke);
function reshape(f) { const m = redrawOf; redrawOf = null; m.setPic(null); m.setShape(f.shape); m.x = f.cx; m.y = f.cy; m.R.set(f.R); goBack(); m.boing(340); m.smile(1.6); }
/** 描いた形も候補の列に並ぶ。ほかの形と、スワイプで見比べられる。 */
function drawn(f) {
  hist.pop(); const cur = wrapAt(Math.round(mk.pos.t)), old = mk.L.findIndex((m) => m.form === 'mine'); let i = old < 0 ? cur + 1 : old, m = mk.L[old];
  if (m) m.setShape(f.shape); else { m = Object.assign(new Mate({ ...born0(), id: `n${Date.now()}d`, color: mk.hue || PALETTE[(PALETTE.indexOf(mk.L[cur].color) + 4) % 8], src: f.shape }), { form: 'mine', dozing: true }); mk.L.splice(i, 0, m); }
  m.x = f.cx; m.y = f.cy; m.R.set(f.R); m.s.set(m.goal); for (let k = 0; k < N; k++) { m.r[k] = f.R * m.s[k]; m.rv[k] = 0; } m.from = { x: f.cx, y: f.cy, R: f.R }; m.fly = new Spring(1, 70, 14); m.fly.t = 0; m.wake = world.t + (calm.matches ? 0 : .7);
  mk.pos.set(i); pickMode(i); m.boing(320); buzz([10, 60, 14]);
}

/* ---------- 毎フレームの動き ---------- */
const formN = (m) => FORM_N[m.form] || '描いた形';
const fresh = {
  tick(dt) {
    for (const q of mates) toward(q, q.x < world.W / 2 ? -100 : world.W + 100, q.y, 40, dt, 50, 13);
    const n = mk.L.length; if (!n) return; mk.out.step(dt); if (!(mk.hold && mk.moved)) mk.pos.step(dt);
    if (mk.kind === 'pick') { const h = stage.offsetHeight; mk.y.t = stage.offsetTop + h * .5; mk.R.t = clamp(Math.min(h * .37, world.W * .285), 30, 116); if (mk.out.x < .4) choose(wrapAt(Math.round(mk.pos.x))); }
    mk.y.step(dt); mk.R.step(dt); const gap = gapX(), out = clamp(mk.out.x, 0, 1), a = document.activeElement?.id;
    mk.L.forEach((m, i) => {
      const d = apart(i), k = Math.abs(d), me = m === born, stay = me && mk.kind === 'go'; m.near = k < world.W / 2 / gap + 1; if (!m.near) { m.px0 = null; return; }
      // まんなかほど大きく、はなれるほど小さく低い。月の上を転がるように傾く
      const t = clamp(1 - k, 0, 1), q = t * t * (3 - 2 * t), broad = Math.min(1, 1.17 / Math.max(m.goal[0], m.goal[N / 2]));
      let x = world.W / 2 + d * gap + (stay ? 0 : Math.sign(d) * out * gap), y = mk.y.x + Math.min(k, 1.6) ** 2 * mk.R.x * .3, R = mk.R.x * broad * lerp(.5, 1, q) * (stay ? 1 : 1 - out);
      if (m.fly) { const f = m.fly.step(dt); x = lerp(x, m.from.x, f); y = lerp(y, m.from.y, f); R = lerp(R, m.from.R, f); if (Math.abs(f) < .004 && Math.abs(m.fly.v) < .02) m.fly = null; }
      m.vx = m.px0 === null || m.px0 === undefined ? 0 : clamp(lerp(m.vx, (x - m.px0) / Math.max(dt, .004), .4), -2200, 2200); m.vy = 0; m.px0 = x; m.x = x; m.y = y; m.R.set(Math.max(0, R)); m.rot.set(d * .5); m.eyeUp.t = .2; m.eyeK.t = 1.05;
      m.dozing = !me || world.t < (m.wake || 0); m.look = me && (a === 'nName' || a === 'nRole') ? { x: 60 + document.activeElement.value.length * 14 % 260, y: world.H * .72 } : null; m.update(dt, world.t);
    });
    // 止まったところで、読み上げに形の名前を渡す
    if (born && !mk.hold && Math.abs(mk.pos.x - mk.pos.t) < .02 && mk.told !== born.id) { if (mk.told) $('#newSay').textContent = formN(born); mk.told = born.id; }
  },
  over(c) { mk.L.filter((m) => m.near).sort((a, b) => Math.abs(b.x - world.W / 2) - Math.abs(a.x - world.W / 2)).forEach((m) => m.draw(c)); },
};
JUMP.new = () => openNew();
