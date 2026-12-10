/** RFB 3.8, SecurityType None. Raw is deliberately used instead of Tight/zlib: no codec or CDN. */
export function rfbHtml(url: string): string {
  const endpoint = JSON.stringify(url).replace(/</g, '\\u003c');
  return String.raw`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src ws: wss:">
<style>*{box-sizing:border-box}body{margin:0;background:#17191c}canvas{width:100%;height:auto;display:block;touch-action:pinch-zoom}input{position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none}</style>
<canvas aria-label="デスクトップ"></canvas><input aria-label="デスクトップへの入力" autocapitalize="off" autocomplete="off" spellcheck="false"><script>
const canvas = document.querySelector('canvas'),
  ctx = canvas.getContext('2d'),
  input = document.querySelector('input');
const post = (type, extra = {}) => window.ReactNativeWebView.postMessage(JSON.stringify({
  type,
  ...extra
}));
const ws = new WebSocket(${endpoint});
ws.binaryType = 'arraybuffer';
const send = a => ws.send(Uint8Array.from(a)),
  pair = n => [n >> 8, n & 255];
const u16 = (a, i) => a[i] * 256 + a[i + 1],
  u32 = (a, i) => u16(a, i) * 65536 + u16(a, i + 2);
function size(w, h) {
  if (!w || !h || w * h > 16777216) throw Error('画面サイズに対応していません');
  canvas.width = w;
  canvas.height = h;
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
  send([2, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 1, 255, 255, 255, 33]);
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
let pointer = null;
function point(e, mask) {
  if (viewOnly || !ready || ws.readyState !== 1) return;
  const r = canvas.getBoundingClientRect(),
    coord = (p, start, length, max) => Math.min(max - 1, Math.max(0, Math.floor((p - start) * max / length)));
  send([5, mask, ...pair(coord(e.clientX, r.left, r.width, canvas.width)), ...pair(coord(e.clientY, r.top, r.height, canvas.height))]);
}
canvas.onpointerdown = e => {
  if (!viewOnly && e.isPrimary) {
    pointer = e.pointerId;
    canvas.setPointerCapture(pointer);
    point(e, 1);
  }
};
canvas.onpointermove = e => {
  if (pointer === e.pointerId) point(e, 1);
};
canvas.onpointerup = canvas.onpointercancel = e => {
  if (pointer === e.pointerId) {
    point(e, 0);
    pointer = null;
  }
};
function key(k) {
  if (!viewOnly && ready && ws.readyState === 1) for (const down of [1, 0]) send([4, down, 0, 0, k >>> 24, k >>> 16, k >>> 8, k]);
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
  if (e.inputType === 'deleteContentBackward' || e.inputType === 'insertLineBreak') {
    e.preventDefault();
    key(e.inputType === 'deleteContentBackward' ? 65288 : 65293);
  }
};
// Sentinel keeps a mobile IME's delete action available when the remote text is not mirrored here.
const sentinel = '\u200b';
input.value = sentinel;
const commit = () => {
  const text = input.value.startsWith(sentinel) ? input.value.slice(1) : input.value;
  for (const ch of text) {
    const n = ch.codePointAt(0);
    key(n < 256 ? n : n + 0x1000000);
  }
  input.value = sentinel;
};
input.oninput = e => {
  if (!e.isComposing) commit();
};
input.oncompositionend = commit;
window.screenControl = (only, keyboard) => {
  viewOnly = only;
  if (only) {
    input.blur();
    pointer = null;
  } else if (keyboard) {
    document.activeElement === input ? input.blur() : input.focus();
  }
};
</script>`;
}
