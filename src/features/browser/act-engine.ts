// Shared contract between the in-page preview.act engine (built here) and the RN bridge (act.ts).
// Mirrors Hermes Desktop apps/desktop/src/lib/preview-act/types.ts (MIT, Nous Research).

/** Wire tag of messages the injected script posts back. */
export const PREVIEW_ACT_MESSAGE = 'hermate.preview.act';
export const PREVIEW_ACT_MAX_ELEMENTS = 120;
export const PREVIEW_ORIGIN_CHANGED = 'The page changed before the action ran. Call elements to see the current page.';

export type PreviewActKind = 'elements' | 'click' | 'type' | 'press' | 'hover' | 'scroll' | 'strobe' | 'pin' | 'hold' | 'unpin';

export interface PreviewElement {
  ref: string;
  role: string;
  label: string;
  selector?: string;
  value?: string;
  disabled?: boolean;
}

export interface PreviewElementChange {
  ref: string;
  label?: string;
  value?: string;
  disabled?: boolean;
}

export interface PreviewActDelta {
  added?: PreviewElement[];
  changed?: PreviewElementChange[];
  removed?: string[];
  rebound?: string[];
  same?: number;
}

export interface PreviewActAction {
  kind: PreviewActKind;
  ref?: string;
  selector?: string;
  text?: string;
  key?: string;
  submit?: boolean;
  full?: boolean;
  to?: 'top' | 'bottom';
  amount?: number;
  max?: number;
  allowShortcut?: boolean;
  nativeTap?: boolean; // Bridge capability, never taken from agent parameters.
}

export interface PreviewActResult {
  success: boolean;
  acted?: string;
  error?: string;
  note?: string;
  url?: string;
  title?: string;
  tag?: string;
  typable?: boolean;
  point?: { x: number; y: number };
  elements?: PreviewElement[];
  delta?: PreviewActDelta;
}

/**
 * One self-contained script for WebView.injectJavaScript. It may request a native tap, then posts exactly one final
 * `JSON.stringify({ type: PREVIEW_ACT_MESSAGE, token, result })` through window.ReactNativeWebView.postMessage,
 * where `result` is a PreviewActResult (engine exceptions become `{ success: false, error }`). Ends with `true;`.
 */
export function buildActScript(token: string, action: PreviewActAction, origin: string): string {
  return `(${engine})(${JSON.stringify(token)},${JSON.stringify(action)},${JSON.stringify(origin)});true;`;
}

// Adapted from Hermes Desktop preview-act and preview-secret (MIT, Nous Research).
// Hermes on RN cannot stringify function bodies. Keep all page code in this literal.
const engine = String.raw`async function (token, action, origin) {
  'use strict';
  let sent = false;
  function finish(result) {
    if (sent) return;
    sent = true;
    try {
      const encode = () => JSON.stringify({ type: '${PREVIEW_ACT_MESSAGE}', token, result });
      let message;
      try {
        message = encode();
        // Selectors are optional. Extremely long ids can dwarf the actual inventory.
        if (new TextEncoder().encode(message).length > 200000) {
          for (const item of result.elements || result.delta?.added || []) delete item.selector;
          message = encode();
          if (new TextEncoder().encode(message).length > 220000) throw Error();
        }
      } catch {
        result = { success: false, error: 'Could not encode the preview result within the message limit.' };
        message = encode();
      }
      window.ReactNativeWebView.postMessage(message);
    } catch { /* The native bridge may already be gone during navigation. */ }
  }

  try {
    if (location.origin !== origin) return finish({success:false, error:${JSON.stringify(PREVIEW_ORIGIN_CHANGED)}});
    const cap = ${PREVIEW_ACT_MAX_ELEMENTS};
    const { kind } = action;
    const doc = document;
    const key = Symbol.for('hermate.preview.act');
    let state;
    try {
      const s = window[key];
      if (s && Array.isArray(s.book) && s.book.length <= 1000 &&
          s.book.every(b => b.el instanceof Element && typeof b.ref === 'string' && typeof b.name === 'string') &&
          s.coins instanceof Map && s.pins instanceof Map && (!s.draw || typeof s.draw === 'function') &&
          s.hold instanceof Map && s.strobe instanceof Map) state = s;
    } catch {}
    if (!state) {
      state = { book: [], coins: new Map(), pins: new Map(), hold: new Map(), strobe: new Map() };
      try { Object.defineProperty(window, key, { configurable: true, writable: true, value: state }); } catch {}
    }
    const generation = state.generation = (state.generation || 0) + 1;
    // Keep password history independent of the ref book (including navigation and resets).
    let passwords = new WeakSet();
    try {
      const boxes = Symbol.for('hermate.preview.password-boxes');
      if (window[boxes] instanceof WeakSet) passwords = window[boxes];
      else Object.defineProperty(window, boxes, { configurable: true, value: passwords });
    } catch {}
    let passwordKeys = new Set();
    try {
      const keys = Symbol.for('hermate.preview.password-keys');
      if (window[keys] instanceof Set) passwordKeys = window[keys];
      else Object.defineProperty(window, keys, { configurable: true, value: passwordKeys });
    } catch {}
    const clamp = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;
    const flat = s => s.trim().replace(/\s+/g, ' ').toLowerCase();
    const credential = /key|token|secret|password|auth|session|credential|one-time-code/i;
    const secretValue = el => flat(typeof el.value === 'string' ? el.value : el.textContent || '');
    let guarded, held;
    function readSecrets() {
      guarded = new Set();
      held ??= new Set();
      for (const el of doc.querySelectorAll('input,textarea,select,[data-secret],[autocomplete]')) {
        if (el instanceof HTMLInputElement) {
          if (el.type === 'password') {
            if (el.id) passwordKeys.add(el.id);
            if (el.name) passwordKeys.add(el.name);
            passwords.add(el);
          } else if (passwordKeys.has(el.id) || passwordKeys.has(el.name)) passwords.add(el);
        }
        if (passwords.has(el) || el.closest('[data-secret]') ||
            credential.test(el.getAttribute('autocomplete') || '') ||
            (el.matches('input,textarea,select') && (credential.test(el.name) || credential.test(el.id)))) {
          guarded.add(el);
          const value = secretValue(el);
          if (value) held.add(value);
          if (typeof el.defaultValue === 'string' && flat(el.defaultValue)) held.add(flat(el.defaultValue));
        } else if (el.type === 'hidden') guarded.add(el);
      }
    }
    // Check complete candidates before truncating or coining refs, including copies
    // in separate labels, outputs and hints, even if the page omitted the ARIA tie.
    function safe(s, el) {
      if (!s) return s;
      const text = flat(s);
      if (el && secret(el)) {
        const own = secretValue(el), initial = typeof el.defaultValue === 'string' && flat(el.defaultValue);
        if ((own && text.includes(own)) || (initial && text.includes(initial))) return '';
      }
      for (const value of held) if (value.length >= 4 && text.includes(value)) return '';
      return s;
    }
    function secret(el) {
      for (; el; el = el.parentElement) if (guarded.has(el)) return true;
      return false;
    }
    function textOf(el) {
      if (!el || secret(el)) return '';
      const walker = doc.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: node => guarded.has(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
      });
      let text = '', n = 0;
      while (walker.nextNode()) {
        if (++n > 2000) return held.size ? '' : text;
        text += walker.currentNode.nodeValue || '';
      }
      return text.trim().replace(/\s+/g, ' ');
    }
    function labelOf(el) {
      const attr = name => safe(el.getAttribute(name),el);
      const source = doc.getElementById(el.getAttribute('aria-labelledby') || '') || el;
      return clamp(attr('aria-label') || safe(textOf(source),el) || attr('placeholder') || attr('title') ||
        attr('alt') || attr('name') || (!secret(el) && attr('value')) || '', 80);
    }
    function valueOf(el) {
      if (el.type === 'checkbox' || el.type === 'radio') return el.checked ? 'checked' : 'unchecked';
      if (['checkbox','radio','switch'].includes(el.getAttribute('role'))) {
        return el.getAttribute('aria-checked') === 'true' ? 'checked' : 'unchecked';
      }
      if (secret(el)) return secretValue(el) ? 'filled' : '';
      return typeof el.value === 'string' ? clamp(safe(el.value), 60) : '';
    }
    function metadata() {
      const url = safe(doc.location.href);
      return { title: clamp(safe(doc.title), 4096), ...(/^https?:\/\//i.test(url) && url.length <= 8192 ? {url} : {}) };
    }
    const fail = error => ({ success: false, error, ...metadata() });
    const describe = el => {
      const label = labelOf(el);
      return el.tagName.toLowerCase().slice(0, 64) + (label ? ' "' + label + '"' : '');
    };
    function shown(el) {
      if (!el.isConnected || el.closest('[hidden],[inert],[aria-hidden="true"]') || el.type === 'hidden') return false;
      if (el.checkVisibility && !el.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) return false;
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0' &&
        (!style.clip || style.clip === 'auto') && !(style.clipPath || '').includes('inset(50%');
    }
    function visible(el) {
      if (!shown(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.right <= 0 || r.bottom <= 0 || r.width < 3 || r.height < 3) return false;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (doc.elementFromPoint && x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight) {
        const hit = doc.elementFromPoint(x, y);
        return !!hit && (el.contains(hit) || hit.contains(el));
      }
      return true;
    }
    const stems = {button:'btn', summary:'btn', a:'lnk', link:'lnk', 'input:search':'srch', searchbox:'srch',
      'input:checkbox':'chk', checkbox:'chk', 'input:radio':'rdo', radio:'rdo', select:'sel', combobox:'sel',
      textarea:'txt', switch:'sw', tab:'tab', menuitem:'mi', option:'opt', textbox:'inp'};
    const slug = s => s.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().replace(/^-/, '').slice(0,24).replace(/-$/, '');
    function coin(role, name) {
      const stem = Object.prototype.hasOwnProperty.call(stems, role) ? stems[role] : role.startsWith('input') ? 'inp' : 'el';
      const base = [stem, slug(name)].filter(Boolean).join('-');
      let n = state.coins.get(base) || 0;
      let ref = base;
      while (state.coins.has(ref)) ref = base + '-' + (++n);
      state.coins.set(base, n);
      state.coins.set(ref, 0);
      return ref;
    }
    // Desktop's anchortree re-bind ladder (without the geometry tie-break).
    function affinity(a,b) {
      if (a.role !== b.role) return 0;
      if (a.stable && b.stable) return a.stable === b.stable ? 1 : 0;
      const one = a.name.toLowerCase().split(/\s+/), two = b.name.toLowerCase().split(/\s+/);
      const shared = one.filter(w => two.includes(w)).length;
      const alike = shared * 2 >= one.length + two.filter(w => !one.includes(w)).length;
      return (a.name === b.name ? 0.6 : alike ? 0.4 : 0) + (a.path === b.path ? 0.3 : 0);
    }
    const candidates = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,label[for],' +
      '[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="tab"],[role="menuitem"],' +
      '[role="switch"],[role="option"],[role="combobox"],[role="searchbox"],[role="textbox"],' +
      '[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"],[onclick],[tabindex]:not([tabindex="-1"])';
    function survey(max = cap, full = false) {
      const fresh = state.url !== doc.location.href;
      if (fresh) {
        state.book = [];
        state.coins.clear();
        if (state.markUrl !== doc.location.href) clearMarks();
      }
      const known = new Map(state.book.map(b => [b.el,b]));
      const pool = state.book.filter(b => !doc.contains(b.el));
      const kept = [], elements = [], added = [], changed = [], removed = [], rebound = [];
      const claimed = new Set();
      let same = 0;
      for (const el of doc.querySelectorAll(candidates)) {
        if (elements.length >= Math.max(1, Math.min(cap, Math.floor(max)))) break;
        if (!visible(el)) continue;
        const tag = el.tagName.toLowerCase();
        const role = (safe(el.getAttribute('role'),el) || (tag === 'input' ? 'input:' + el.type : tag)).slice(0,64);
        const label = labelOf(el), value = valueOf(el), name = label || value;
        if (!name) continue;
        const disabled = !!el.disabled;
        const near = el.closest('main,nav,header,footer,aside,[role="main"],[role="navigation"],[role="banner"],' +
          '[role="contentinfo"],[role="complementary"],[role="search"],form[aria-label],section[aria-label]');
        const path = near ? near.tagName + '#' + slug(near.getAttribute('aria-label') || '') : 'root';
        const testId = el.getAttribute('data-testid');
        const stable = el.id || testId || el.getAttribute('name') || el.getAttribute('aria-label');
        const now = { el, role, name, label, value, disabled, path, stable };
        const entry = { role, label };
        if (value) entry.value = value;
        if (disabled) entry.disabled = true;
        const selector = safe(el.id,el) ? '#' + CSS.escape(el.id) : safe(testId,el) ? '[data-testid="' + CSS.escape(testId) + '"]' : '';
        if (selector && selector.length <= 1000) entry.selector = selector;
        const old = known.get(el);
        if (old) {
          entry.ref = old.ref;
          const moved = { ref: old.ref };
          for (const field of ['label','value','disabled']) if (old[field] !== now[field]) moved[field] = now[field];
          if (Object.keys(moved).length > 1) changed.push(moved);
          else same++;
        } else {
          let best, score = 0;
          for (const b of pool) {
            if (claimed.has(b.ref)) continue;
            const match = affinity(b, now);
            if (match >= 0.6 && match > score) { best = b; score = match; }
          }
          if (best) {
            entry.ref = best.ref;
            rebound.push(best.ref);
          } else {
            entry.ref = coin(role, name);
            added.push(entry);
          }
        }
        claimed.add(entry.ref);
        kept.push({...now, ref:entry.ref});
        elements.push(entry);
      }
      state.field = kept.slice();
      for (const b of state.book) {
        if (claimed.has(b.ref)) continue;
        if (kept.length < 1000 && visible(b.el)) kept.push(b);
        else removed.push(b.ref);
      }
      state.book = kept;
      state.url = doc.location.href;
      if (fresh || full || (added.length + changed.length) * 2 >= elements.length) {
        return elements.length ? {elements} : {elements, note:'No interactive elements found — the page may still be loading.'};
      }
      const delta = {same};
      for (const [k, v] of Object.entries({added, changed, removed, rebound})) if (v.length) delta[k] = v;
      return {delta};
    }

    function clearMarks() {
      state.markUrl = null;
      state.pins.clear();
      state.hold.clear();
      state.strobe.clear();
      if (state.draw) state.draw();
    }
    function drawMarks() {
      state.markUrl = doc.location.href;
      if (state.draw) return state.draw();
      const root = doc.createElement('div');
      root.setAttribute('aria-hidden','true');
      root.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none!important;z-index:2147483647;overflow:hidden';
      const layer = root.attachShadow ? root.attachShadow({mode:'closed'}) : root;
      let frame;
      function schedule() {
        if (!frame) frame = window.requestAnimationFrame(draw);
      }
      const observer = new MutationObserver(schedule);
      function draw() {
        window.cancelAnimationFrame(frame);
        frame = 0;
        observer.disconnect();
        layer.replaceChildren();
        for (const marks of [state.strobe, state.hold, state.pins]) {
          for (const [el, text] of marks) {
            if (!shown(el)) { marks.delete(el); continue; }
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) { marks.delete(el); continue; }
            if (r.bottom <= 0 || r.right <= 0 || r.top >= window.innerHeight || r.left >= window.innerWidth) continue;
            const color = marks === state.pins ? '#c34c00' : '#2266ee';
            const box = doc.createElement('div');
            box.style.cssText = 'position:absolute;pointer-events:none;outline:2px solid ' + color + ';border-radius:4px';
            Object.assign(box.style, {left:r.left+'px', top:r.top+'px', width:r.width+'px', height:r.height+'px'});
            if (text) {
              const badge = doc.createElement('span');
              badge.style.cssText = 'position:absolute;pointer-events:none;color:white;white-space:nowrap;font:bold 11px/16px sans-serif;padding:0 3px;background:' + color;
              badge.style.top = r.top >= 22 ? '-18px' : Math.max(0,Math.min(r.bottom + 2,window.innerHeight - 16)) - r.top + 'px';
              badge.textContent = text;
              box.appendChild(badge);
            }
            layer.appendChild(box);
          }
        }
        if (!state.pins.size && !state.hold.size && !state.strobe.size) {
          root.remove();
          window.removeEventListener('scroll',schedule,true);
          window.removeEventListener('resize',schedule);
          state.draw = null;
          return;
        }
        if (!root.isConnected) doc.documentElement.appendChild(root);
        observer.observe(doc.documentElement, {subtree:true, childList:true, attributes:true,
          attributeFilter:['style','class','hidden','aria-hidden','inert']});
      }
      window.addEventListener('scroll',schedule,true);
      window.addEventListener('resize',schedule);
      state.draw = draw;
      draw();
    }

    function resolve() {
      const ref = action.ref?.trim();
      if (ref) {
        if (state.url !== doc.location.href) return fail('The page navigated since the last snapshot. Call elements again.');
        const bound = state.book.find(b => b.ref === ref);
        if (!bound) return fail('Unknown element ref. Call elements to get current refs.');
        if (!doc.contains(bound.el)) return fail('The element was removed from the page. Call elements again.');
        return {el:bound.el};
      }
      if (!action.selector?.trim()) return fail('Pass a ref from elements, or a CSS selector.');
      try {
        const el = doc.querySelector(action.selector);
        return el ? {el} : fail('No element matches that selector.');
      } catch { return fail('Not a valid CSS selector.'); }
    }
    function setValue(el, value) {
      // Bypass React's per-instance value tracker so the input event observes the change.
      const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : el.tagName === 'SELECT' ?
        HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
    }
    function input(el, data, inputType) {
      const EventClass = typeof InputEvent === 'function' ? InputEvent : Event;
      el.dispatchEvent(new EventClass('input', {bubbles:true, composed:true, data, inputType}));
    }
    function edit(el, back) {
      const text = el.value;
      let start = el.selectionStart, end = el.selectionEnd;
      if (start == null || el.readOnly) return;
      if (start === end) {
        if (back) start -= Array.from(text.slice(0,start)).pop()?.length || 0;
        else if (end < text.length) end += String.fromCodePoint(text.codePointAt(end)).length;
      }
      if (start === end || start >= text.length) return;
      setValue(el, text.slice(0,start) + text.slice(end));
      el.setSelectionRange(start,start);
      input(el,null,back ? 'deleteContentBackward' : 'deleteContentForward');
    }
    const isEditable = el => el.isContentEditable || el.matches('[contenteditable]:not([contenteditable="false"])');
    function newline(el) {
      if (el.tagName === 'TEXTAREA') {
        if (el.readOnly) return;
        const start = el.selectionStart;
        setValue(el,el.value.slice(0,start) + '\n' + el.value.slice(el.selectionEnd));
        el.setSelectionRange(start+1,start+1);
      } else {
        const selection = window.getSelection();
        let range = selection.rangeCount && selection.getRangeAt(0);
        if (!range || !el.contains(range.commonAncestorContainer)) {
          range = doc.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        try { if (doc.execCommand?.('insertLineBreak')) return; } catch {}
        range.deleteContents();
        const line = doc.createElement('br');
        range.insertNode(line);
        range.setStartAfter(line);
        selection.collapse(range.startContainer,range.startOffset);
      }
      input(el,null,'insertLineBreak');
    }
    function press(el, raw) {
      const shiftKey = raw === 'Shift+Tab';
      const key = shiftKey ? 'Tab' : raw === 'Space' ? ' ' : raw;
      const printable = [...key].length === 1;
      if (printable && ['BODY','HTML'].includes(el.tagName) && action.allowShortcut !== true) {
        return fail('Refused a printable page shortcut. Pass allowShortcut to opt in.');
      }
      const code = key === ' ' ? 'Space' : /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key : key;
      const event = type => el.dispatchEvent(new KeyboardEvent(type, {key, code, shiftKey, bubbles:true,
        cancelable:true, composed:true, ...(key === 'Enter' ? {keyCode:13, which:13} : {})}));
      el.focus();
      let allowed = event('keydown');
      if (allowed && (printable || key === 'Enter')) allowed = event('keypress');
      if (!event('keyup') || !allowed || !el.isConnected) return false;
      if (key === 'Tab') {
        const tabs = [...doc.querySelectorAll(candidates)].filter(e => e.tabIndex >= 0 && !e.disabled && shown(e));
        tabs.sort((a,b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity));
        const i = tabs.indexOf(el);
        tabs[((i < 0 && shiftKey ? 0 : i) + (shiftKey ? -1 : 1) + tabs.length) % tabs.length]?.focus();
      } else if (key === 'Enter' && (el.tagName === 'TEXTAREA' || isEditable(el))) {
        newline(el);
      } else if ((key === 'Enter' || key === ' ') && el.matches('button,a[href],[role="button"],[role="link"],input[type="submit"],input[type="button"]')) {
        el.click();
      } else if (key === 'Enter' && el.form && el.tagName === 'INPUT' &&
          /^(text|search|email|url|tel|password|number|date|month|week|time|datetime-local)$/.test(el.type)) {
        const form = el.form;
        if (typeof form.requestSubmit === 'function') form.requestSubmit();
        else form.querySelector('button:not([type]),button[type="submit"],input[type="submit"]')?.click();
        return true;
      } else if ((key === 'Backspace' || key === 'Delete') && el.matches('input,textarea')) {
        edit(el,key === 'Backspace');
      }
      return false;
    }
    // Every label activates its control, with or without a for attribute.
    const controls = candidates + ',label';
    async function nativeClick(el,description,result) {
      await new Promise(resolve => window.requestAnimationFrame(resolve));
      if (location.origin !== origin) return fail(${JSON.stringify(PREVIEW_ORIGIN_CHANGED)});
      if (generation !== state.generation || !doc.contains(el)) return fail('The page changed. Call elements again.');
      if (el.disabled || el.matches(':disabled')) return fail(description + ' is disabled.');
      const r = el.getBoundingClientRect();
      const point = result.point;
      point.x = r.left + r.width/2;
      point.y = r.top + r.height/2;
      const vp = window.visualViewport;
      const x = (point.x - (vp?.offsetLeft ?? 0)) / (vp?.width ?? window.innerWidth);
      const y = (point.y - (vp?.offsetTop ?? 0)) / (vp?.height ?? window.innerHeight);
      const hit = x >= 0 && x < 1 && y >= 0 && y < 1 && doc.elementFromPoint?.(point.x,point.y);
      // A real touch reaches whatever is on top: never frames, nor a separate control nested in the target.
      const owner = hit && hit.closest(controls);
      const reaches = hit && !/^(IFRAME|FRAME|OBJECT|EMBED)$/.test(hit.tagName) && (el.contains(hit)
        ? !owner || owner === el || !el.contains(owner) : owner?.tagName === 'LABEL' && owner.control === el);
      if (!reaches) return synthetic(el,result);

      // Once posted, only the bridge can determine that dispatch never started.
      return new Promise(resolve => {
        const done = () => {
          clearTimeout(timer);
          window.removeEventListener('click',click,true);
          window.removeEventListener('pagehide',leave);
          resolve(result);
        };
        const click = event => {
          if (!event.isTrusted) return;
          const owner = (event.composedPath?.() || []).find(n => n === el || n.matches?.(controls));
          if (owner === el || (owner?.tagName === 'LABEL' && owner.control === el)) done();
        };
        const leave = () => {
          done();
          finish({...result,note:'The page navigated before it could be re-read.'});
        };
        const timer = setTimeout(() => {
          result.acted = 'sent a tap to ' + description;
          result.note = 'Tap sent but no click was observed. Call elements to check the page.';
          done();
        },1500);
        window.addEventListener('click',click,true);
        window.addEventListener('pagehide',leave,{once:true});
        window.ReactNativeWebView.postMessage(JSON.stringify({type:'${PREVIEW_ACT_MESSAGE}',token,tap:{x,y}}));
      });
    }
    function synthetic(el,result) {
      const {point} = result;
      const events = kind === 'hover' ? ['pointerover','pointerenter','mouseover','mouseenter','pointermove','mousemove'] :
        ['pointerdown','mousedown','pointerup','mouseup'];
      for (const name of events) {
        const ctor = name.startsWith('pointer') ? window.PointerEvent : window.MouseEvent;
        if (!ctor) continue;
        const accepted = el.dispatchEvent(new ctor(name,{bubbles:!name.endsWith('enter'),cancelable:true,
          clientX:point.x,clientY:point.y,buttons:name.endsWith('down') ? 1 : 0,pointerType:'mouse',isPrimary:true}));
        if (accepted && name === 'mousedown') el.focus?.();
      }
      if (kind === 'click') {
        if (typeof el.click === 'function') el.click();
        else el.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,clientX:point.x,clientY:point.y}));
      }
      return result;
    }
    function act() {
      if (state.markUrl && state.markUrl !== doc.location.href) clearMarks();
      readSecrets();
      if (kind === 'elements' || kind === 'hold' || kind === 'strobe') {
        const result = { success:true, ...survey(action.max, action.full), ...metadata() };
        if (kind !== 'elements') {
          const marks = state[kind];
          marks.clear();
          for (const b of state.field) marks.set(b.el,b.ref);
          drawMarks();
          result.acted = kind === 'hold' ? 'held the field' : 'strobed the field';
          if (kind === 'strobe') {
            clearTimeout(state.timer);
            state.timer = setTimeout(() => { marks.clear(); state.draw?.(); },1700);
          }
        }
        return result;
      }
      const targeted = action.selector || action.ref;
      if (kind === 'unpin' && !targeted) {
        clearMarks();
        return {success:true, acted:'cleared every pin'};
      }
      const target = kind === 'scroll' && !targeted ? {} : resolve();
      if (target.error) return target;
      const {el} = target;
      const description = el && describe(el);
      if (kind === 'scroll') {
        const top = action.to === 'top' ? -1e7 : action.to === 'bottom' ? 1e7 : action.amount ?? Math.round(window.innerHeight * 0.9);
        const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        (el || window).scrollBy({top,behavior});
        return {success:true, acted:el ? 'scrolled ' + description : 'scrolled the page'};
      }
      el.scrollIntoView?.({behavior:'instant',block:'center',inline:'nearest'});
      if (kind === 'pin' || kind === 'unpin') {
        if (kind === 'pin') state.pins.set(el,clamp(action.text || '',60));
        else {
          const pinned = state.pins.delete(el);
          if (!state.hold.delete(el) && !pinned) return fail('This element is not pinned or held.');
        }
        drawMarks();
        return {success:true, acted:(kind === 'pin' ? 'pinned ' : 'unpinned ') + description};
      }
      if (kind !== 'hover' && (el.disabled || el.matches(':disabled'))) return fail(description + ' is disabled.');
      const r = el.getBoundingClientRect();
      const point = {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};
      const tag = el.tagName.slice(0,64);
      const editable = isEditable(el);
      const typable = tag === 'INPUT' || tag === 'TEXTAREA' || editable;
      let acted;
      if (kind === 'hover' || kind === 'click') {
        const result = {success:true, acted:(kind === 'click' ? 'clicked ' : 'hovered over ') + description, tag, typable, point};
        const textField = editable || tag === 'TEXTAREA' || (tag === 'INPUT' && /^(text|search|tel|url|email|password|number)$/.test(el.type));
        if (kind === 'click' && action.nativeTap && tag !== 'SELECT' && !textField &&
            typeof window.requestAnimationFrame === 'function' && typeof doc.elementFromPoint === 'function') {
          return nativeClick(el,description,result);
        }
        return synthetic(el,result);
      } else if (kind === 'type') {
        const text = action.text ?? '';
        if (!typable && tag !== 'SELECT') return fail(description + ' is not a text field.');
        if (el.readOnly || (tag === 'INPUT' && /^(file|hidden|checkbox|radio|submit|reset|button|image)$/.test(el.type))) {
          return fail('This field cannot be edited.');
        }
        if (secret(el) && flat(text)) held.add(flat(text));
        el.focus();
        if (editable) el.textContent = text;
        else if (tag === 'SELECT') {
          const options = Array.from(el.options);
          const option = options.find(o => o.value === text) || options.find(o => (o.label || o.text).trim() === text);
          if (!option || option.disabled) return fail('No available option matches that value or text.');
          setValue(el,option.value);
        } else setValue(el,text);
        input(el,text,'insertText');
        el.dispatchEvent(new Event('change',{bubbles:true}));
        const submitted = action.submit && press(el,'Enter');
        acted = 'typed into ' + (safe(description,el) || tag.toLowerCase()) + (submitted ? ' and submitted' : '');
      } else if (kind === 'press') {
        if (!action.key) return fail('Pass the key to press, e.g. Enter or Escape.');
        const outcome = press(el,action.key);
        if (outcome?.error) return outcome;
        acted = 'pressed ' + clamp(safe(action.key,el),64) + ' on ' + description;
      } else return fail('Unknown preview action.');
      return {success:true, acted, tag, typable, point};
    }
    let result = act();
    // Pages such as Zone.js apps replace window.Promise, so instanceof would miss the async click.
    if (typeof result?.then === 'function') result = await result;
    if (sent) return;
    if (result.success && ['click','type','press','hover','scroll'].includes(kind)) {
      const leave = () => finish({...result, note:'The page navigated before it could be re-read.'});
      window.addEventListener('pagehide',leave,{once:true});
      setTimeout(() => {
        try {
          window.removeEventListener('pagehide',leave);
          if (sent) return;
          if (generation !== state.generation) return finish({...result, note:'A newer action started before the page could be re-read.'});
          readSecrets();
          Object.assign(result,survey(cap,action.full),metadata());
        } catch { result.note = 'The page changed before it could be re-read. Call elements again.'; }
        finish(result);
      },220);
    } else {
      if (result.success && action.full && !result.elements) Object.assign(result,survey(cap,true),metadata());
      finish(result);
    }
  } catch {
    finish({success:false, error:'The preview action could not run on this page.'});
  }
}`;
