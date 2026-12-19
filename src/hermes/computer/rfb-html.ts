const colorPattern = /^(?:#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:\d|\d?\.\d+)\s*\))$/i;

/** Non-clean close: the gateway only hands control back on 1000/1001, so a paused viewer keeps a human lease. */
export const RFB_PAUSE_CLOSE = 4002;

/** RFB 3.8, SecurityType None. Raw is deliberately used instead of Tight/zlib: no codec or CDN. */
export function rfbHtml(url: string, bg: string): string {
  const endpoint = JSON.stringify(url).replace(/</g, '\\u003c');
  // Keep a normal, selectable line box even for the transparent IME field. With a 1px box
  // Android WebView reset the caret and ended Gboard composition after the first character.
  return String.raw`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ws: wss:">
<style>*{box-sizing:border-box}html,body{height:100%;margin:0;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}body{background:${colorPattern.test(bg) ? bg : '#333'}}#stage{position:absolute;transform-origin:0 0}canvas{width:100%;height:100%;display:block;touch-action:none}#tag{position:absolute;transform-origin:0 0;height:17px;padding:0 7px;border-radius:9px;font:600 10px/17px system-ui,sans-serif;white-space:nowrap;pointer-events:none}input{position:fixed;top:0;left:0;width:100%;height:40px;font-size:16px;opacity:0;pointer-events:none;-webkit-user-select:text;user-select:text}</style>
<style>#cursor{position:absolute;transform-origin:0 0;pointer-events:none;width:15px;height:15px;border:2px solid white;border-radius:50%;box-shadow:0 0 0 1px #151515,inset 0 0 0 1px #151515}</style>
<div id="stage"><canvas aria-label="デスクトップ"></canvas><span id="cursor" hidden></span><span id="tag" hidden></span></div><input aria-label="デスクトップへの入力" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false"><script>
const canvas = document.querySelector('canvas'),
  ctx = canvas.getContext('2d'),
  input = document.querySelector('input');
const post = (type, extra = {}) => window.ReactNativeWebView.postMessage(JSON.stringify({
  type,
  ...extra
}));
const ws = new WebSocket(${endpoint});
let paused = false;
ws.binaryType = 'arraybuffer';
const send = a => ws.send(Uint8Array.from(a)),
  pair = n => [n >> 8, n & 255];
const u16 = (a, i) => a[i] * 256 + a[i + 1],
  u32 = (a, i) => u16(a, i) * 65536 + u16(a, i + 2);
const safeColor = c => typeof c === 'string' && ${colorPattern}.test(c) ? c : '#333';
window.screenTheme = bg => { document.body.style.backgroundColor = safeColor(bg); };
const stage = document.querySelector('#stage'), tag = document.querySelector('#tag'), cursor = document.querySelector('#cursor');
let scale = 1, fit = 1, tx = 0, ty = 0, local = null, remote = null, named = false, buttons = 0;
const pointerPosition = () => local || remote || {x:canvas.width >> 1,y:canvas.height >> 1};
function drawTag() {
  const pos = viewOnly ? remote : pointerPosition();
  cursor.hidden = viewOnly;
  tag.hidden = !named || !pos;
  if (!pos) return;
  const left = Math.round(pos.x) * 100 / canvas.width + '%', top = Math.round(pos.y) * 100 / canvas.height + '%';
  if (!cursor.hidden) {
    cursor.style.left = left;
    cursor.style.top = top;
    cursor.style.transform = 'scale(' + 1/scale + ') translate(-50%,-50%)';
  }
  if (!tag.hidden) {
    tag.style.left = left;
    tag.style.top = top;
    tag.style.transform = 'scale(' + 1/scale + ') translate(-2px,13px)';
  }
}
window.screenTag = t => {
  named = !!t;
  if (t) { tag.textContent = t.name; tag.style.backgroundColor = safeColor(t.bg); tag.style.color = safeColor(t.fg); }
  drawTag();
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function layout(follow = false) {
  const W = window.innerWidth, H = window.innerHeight;
  fit = Math.min(W/canvas.width, H/canvas.height);
  const w = fit*canvas.width, h = fit*canvas.height;
  // Keep the trackpad cursor in view without overriding deliberate pinch/pan gestures.
  if (follow && scale > 1 && !viewOnly && local) {
    const reveal = (p, limit) => clamp(p, 16, limit-16) - p;
    tx += reveal(tx + local.x*fit*scale, W);
    ty += reveal(ty + local.y*fit*scale, H);
  }
  const place = (v, gap) => gap >= 0 ? gap/2 : clamp(v, gap, 0);
  tx = place(tx, W-w*scale); ty = place(ty, H-h*scale);
  stage.style.width = w+'px'; stage.style.height = h+'px';
  stage.style.transform = 'translate('+tx+'px,'+ty+'px) scale('+scale+')';
  drawTag();
}
function zoom(next, from, to) {
  const old = scale; scale = clamp(next, 1, 5);
  tx = to.x - (from.x-tx)*scale/old; ty = to.y - (from.y-ty)*scale/old;
  // RN only needs zoomed / not zoomed: one message per crossing, not one per pinch frame
  layout(); if ((scale > 1) !== (old > 1)) post('zoom', {scale});
}
window.screenZoomReset = () => zoom(1, {x:0,y:0}, {x:0,y:0});
window.onresize = () => layout(true);
function size(w, h) {
  if (!w || !h || w * h > 16777216) throw Error('画面サイズに対応していません');
  if (ready) abortOne();
  canvas.width = w;
  canvas.height = h; local = remote = null; layout();
  post('size', {
    width: w,
    height: h
  });
}
const request = inc => send([3, inc, 0, 0, 0, 0, ...pair(canvas.width), ...pair(canvas.height)]);
let ready = false,
  viewOnly = true;
// Each yield asks for exactly N bytes. WS frame boundaries have no RFB meaning.
function* protocol() {
  const version = String.fromCharCode(...(yield 12));
  if (version !== 'RFB 003.008\n') throw Error('RFB 3.8 が必要です');
  send(Array.from(version, c => c.charCodeAt(0)));
  const n = (yield 1)[0];
  if (!n || !(yield n).includes(1)) throw Error('画面の認証方式に対応していません');
  send([1]);
  if (u32(yield 4, 0) !== 0) throw Error('画面の認証に失敗しました');
  send([1]);
  const init = yield 24;
  size(u16(init, 0), u16(init, 2));
  const nameLen = u32(init, 20);
  if (nameLen > 65536) throw Error('画面名が長すぎます');
  if (nameLen) yield nameLen;
  // Little-endian RGBX bytes (red shift 0, green 8, blue 16), then Raw, CopyRect and DesktopSize.
  send([0, 0, 0, 0, 32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16, 0, 0, 0]);
  send([2, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 1, 255, 255, 255, 33, 0x57, 0x4d, 0x56, 0x66]);
  request(0);
  while (true) {
    const type = (yield 1)[0];
    if (type === 2) continue;
    if (type === 3) {
      const len = u32(yield 7, 3);
      if (len > 262144) throw Error('クリップボードが大きすぎます');
      if (len) yield len;
      continue;
    }
    if (type !== 0) throw Error('画面メッセージに対応していません');
    const count = u16(yield 3, 1);
    let resized = false;
    for (let i = 0; i < count; i++) {
      const r = yield 12,
        x = u16(r, 0),
        y = u16(r, 2),
        w = u16(r, 4),
        h = u16(r, 6),
        enc = u32(r, 8) | 0;
      if (enc === -223) {
        size(w, h);
        resized = true;
        continue;
      }
      if (enc === 0x574d5666) { remote = {x,y}; drawTag(); continue; }
      if (!w || !h || x + w > canvas.width || y + h > canvas.height) throw Error('画面の範囲が不正です');
      if (enc === 0) {
        const px = yield w * h * 4;
        for (let j = 3; j < px.length; j += 4) px[j] = 255;
        ctx.putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, px.length), w, h), x, y);
      } else if (enc === 1) {
        const s = yield 4;
        ctx.drawImage(canvas, u16(s, 0), u16(s, 2), w, h, x, y, w, h);
      } else throw Error('画面の圧縮方式に対応していません');
    }
    if (!ready && count) {
      ready = true;
      post('connected');
    }
    request(resized ? 0 : 1);
  }
}
const parser = protocol();
let need = parser.next().value,
  partial = null,
  filled = 0;
ws.onmessage = e => {
  if (paused) return;
  try {
    const frame = new Uint8Array(e.data);
    let pos = 0;
    while (pos < frame.length) {
      const take = Math.min(need - filled, frame.length - pos),
        part = frame.subarray(pos, pos + take);
      pos += take;
      if (!partial && take === need) {
        need = parser.next(part).value;
        continue;
      }
      if (!partial) partial = new Uint8Array(need);
      partial.set(part, filled);
      filled += take;
      if (filled === need) {
        need = parser.next(partial).value;
        partial = null;
        filled = 0;
      }
    }
  } catch (e) {
    post('error', {
      reason: e.message
    });
    ws.onmessage = null;
    ws.close();
  }
};
ws.onclose = e => post('closed', {
  code: e.code,
  reason: e.reason
});
ws.onerror = () => {}; // CloseEvent carries the retry decision.
function pointer(x, y, mask, follow = false) {
  if (paused || viewOnly || !ready || ws.readyState !== 1 || !Number.isFinite(x) || !Number.isFinite(y)) return;
  // Preserve subpixel motion across samples; direct taps and pad gestures share this position.
  local = {x:clamp(x,0,canvas.width-1), y:clamp(y,0,canvas.height-1)};
  remote = null; buttons = mask;
  send([5, mask, ...pair(Math.round(local.x)), ...pair(Math.round(local.y))]);
  if (follow && scale > 1) layout(true); else drawTag();
}
function point(p, mask) {
  const r = canvas.getBoundingClientRect();
  pointer(Math.floor((p.x-r.left)*canvas.width/r.width), Math.floor((p.y-r.top)*canvas.height/r.height), mask);
}
window.screenPad = (dx, dy, mask) => {
  if (![0,1,4,8,16].includes(mask) || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
  const p = pointerPosition();
  // Short steps allow fine adjustment, longer swipes traverse the screen with fewer lifts.
  const gain = (0.3 + Math.min(Math.hypot(dx,dy)/6, 1.8)) / (fit*scale || 1);
  pointer(p.x + dx*gain, p.y + dy*gain, mask, true);
};
const click = (p, mask) => { point(p, mask); point(p, 0); };
const fingers = new Map(), position = e => ({x:e.clientX,y:e.clientY}), dist = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
let one, two, timer, lastTap;
function abortOne() {
  clearTimeout(timer);
  if (buttons && local) pointer(local.x,local.y,0);
  one = null;
}
function geometry() {
  const [a,b] = fingers.values();
  return {x:(a.x+b.x)/2, y:(a.y+b.y)/2, d:Math.max(1,dist(a,b))};
}
canvas.oncontextmenu = e => e.preventDefault();
canvas.onpointerdown = e => {
  const p = position(e); fingers.set(e.pointerId,p); canvas.setPointerCapture?.(e.pointerId);
  if (fingers.size === 1) {
    one = {start:p,last:p,time:Date.now(),kind:'tap'};
    if (!viewOnly) timer = setTimeout(() => { one.kind = 'held'; click(one.start,4); },450);
  } else {
    abortOne(); lastTap = null;
    two = fingers.size === 2 ? {start:geometry(), last:geometry(), kind:'pending', remainder:0} : null;
  }
};
canvas.onpointermove = e => {
  if (!fingers.has(e.pointerId)) return;
  const p = position(e); fingers.set(e.pointerId,p);
  if (one) {
    if (one.kind === 'tap' && dist(p,one.start)>10) {
      clearTimeout(timer); lastTap = null;
      one.kind = scale>1 || viewOnly ? 'pan' : 'drag';
      if (one.kind === 'drag') point(one.start,1);
    }
    if (one.kind === 'drag') point(p,1);
    if (one.kind === 'pan') zoom(scale,one.last,p);
    if (one.kind !== 'tap') one.last = p;
  } else if (two && fingers.size === 2) {
    const g = geometry();
    if (two.kind === 'pending') {
      if (Math.abs(g.d-two.start.d)>24) two.kind = 'pinch';
      else if (Math.abs(g.y-two.start.y)>12) two.kind = viewOnly ? 'pan' : 'wheel';
      else return;
    }
    if (two.kind === 'wheel') {
      two.remainder += g.y-two.last.y;
      while (Math.abs(two.remainder)>=24) {
        const down = two.remainder<0; click(g,down ? 16 : 8); two.remainder += down ? 24 : -24;
      }
    } else zoom(two.kind === 'pinch' ? scale*g.d/two.last.d : scale,two.last,g);
    two.last = g;
  }
};
function finish(e,cancel) {
  if (!fingers.delete(e.pointerId)) return;
  const p = position(e), now = Date.now(); clearTimeout(timer);
  if (one?.kind === 'drag') point(p,0);
  if (!cancel && one?.kind === 'tap' && dist(p,one.start)<=10 && now-one.time<450) {
    if (!viewOnly) click(p,1);
    else if (lastTap && now-lastTap.time<=300 && dist(lastTap,p)<=24) {
      zoom(scale>1?1:2,p,p); lastTap = null;
    } else lastTap = {...p,time:now};
  }
  one = two = null;
}
canvas.onpointerup = e => finish(e,false);
canvas.onpointercancel = e => finish(e,true);
const mods = {ctrl:false,alt:false};
window.screenModifier = (name,on) => { if (!viewOnly && (name==='ctrl' || name==='alt')) mods[name] = !!on; };
function key(k) {
  if (paused || viewOnly || !ready || ws.readyState !== 1) return;
  const held = [mods.ctrl && 0xffe3, mods.alt && 0xffe9].filter(Boolean);
  const event = (k,down) => send([4,down,0,0,k>>>24,k>>>16,k>>>8,k]);
  for (const m of held) event(m,1);
  event(k,1); event(k,0);
  for (const m of held.reverse()) event(m,0);
  if (held.length) { mods.ctrl = mods.alt = false; post('modifiers',mods); }
}
const special = {
  Backspace: 65288,
  Tab: 65289,
  Enter: 65293,
  Escape: 65307,
  ArrowLeft: 65361,
  ArrowUp: 65362,
  ArrowRight: 65363,
  ArrowDown: 65364
};
input.onkeydown = e => {
  if (special[e.key] && !e.isComposing) {
    e.preventDefault();
    key(special[e.key]);
  }
};
input.onbeforeinput = e => {
  if (e.isComposing) return;
  if (e.inputType === 'deleteContentBackward' || e.inputType === 'insertLineBreak') {
    e.preventDefault();
    key(e.inputType === 'deleteContentBackward' ? 65288 : 65293);
  }
};
// Sentinel keeps a mobile IME's delete action available when the remote text is not mirrored here.
const sentinel = '\u200b';
input.value = sentinel;
const commit = () => {
  // Chromium can insert before the sentinel after cancelling an IME composition.
  const text = input.value.replace(sentinel, '');
  for (const ch of text) {
    const n = ch.codePointAt(0);
    key(n < 256 ? n : n + 0x1000000);
  }
  input.value = sentinel;
};
// An explicit toolbar key (e.g. Enter) must not overtake a word still held by the phone IME.
window.screenKey = name => {
  if (!Object.hasOwn(special,name)) return;
  if (input.value !== sentinel) commit();
  key(special[name]);
};
input.oninput = e => {
  if (!e.isComposing) commit();
};
// Chromium can mark even the final input as composing. There is no oncompositionend IDL handler.
input.addEventListener('compositionend', commit);
function discardInput() {
  input.blur();
  input.value = sentinel;
  mods.ctrl = mods.alt = false;
}
window.screenControl = (only, keyboard) => {
  if (only !== viewOnly) {
    abortOne(); fingers.clear(); two = lastTap = local = null;
    viewOnly = only; drawTag();
  }
  if (only) {
    discardInput();
  } else if (keyboard === true && !paused) {
    // Android Back can dismiss the keyboard without blurring the field.
    if (document.activeElement === input) input.blur();
    input.focus();
    if (document.activeElement === input) post('keyboard');
  } else if (keyboard === false) {
    input.blur();
  }
};
window.screenPause = () => {
  if (paused) return;
  abortOne();
  paused = true;
  discardInput();
  try { ws.close(${RFB_PAUSE_CLOSE}); } catch {}
};
</script>`;
}
