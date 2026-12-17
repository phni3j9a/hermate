import assert from 'node:assert/strict';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { parseActMessage } from '../src/features/browser/act';
import { buildActScript, PREVIEW_ACT_MESSAGE, type PreviewActAction, type PreviewActResult } from '../src/features/browser/act-engine';

GlobalRegistrator.register({ url: 'https://example.org/' });
Element.prototype.getBoundingClientRect = function () {
  return new DOMRect(0, 0, parseFloat(getComputedStyle(this).width) || 40, 40);
};
Object.defineProperty(document, 'elementFromPoint', { value: undefined, configurable: true });
const messages: string[] = [];
Object.assign(window, { ReactNativeWebView: { postMessage: (s: string) => messages.push(s) } });
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
const input = (s: string) => $(s) as HTMLInputElement;
async function act(action: PreviewActAction, success = true, origin = location.origin): Promise<PreviewActResult> {
  const n = messages.length;
  const token = `tok"\n');throw Error();//${n}`;
  const script = buildActScript(token, action, origin);
  assert.ok(script.endsWith('true;'));
  assert.equal((0, eval)(script), true);
  if (messages.length === n) await sleep(260);
  assert.equal(messages.length, n + 1, JSON.stringify(action));
  const posted = JSON.parse(messages[n]);
  assert.equal(posted.type, PREVIEW_ACT_MESSAGE);
  assert.equal(posted.token, token);
  assert.equal(posted.result.success, success, JSON.stringify({ action, result: posted.result }));
  // Every engine answer must pass the RN-side validator unchanged (no stripped or rejected fields).
  assert.deepEqual(parseActMessage(messages[n], token), posted.result);
  return posted.result;
}
const elements = () => act({ kind: 'elements' });

document.body.innerHTML = `<button id="go">Sign in</button><input placeholder="Email"><a href="#">News</a>
  <button>Inbox</button><button>Account</button><button>Quit</button><button style="width:1px">Tiny</button>
  <button hidden>Hidden</button><div inert><button>Ignore</button></div>`;
assert.deepEqual(await act({kind:'type',selector:'input',text:'wrong page'},false,'https://other.example'),
  {success:false,error:'The page changed before the action ran. Call elements to see the current page.'});
assert.equal(input('input').value,'');
assert.equal(Reflect.has(window,Symbol.for('hermate.preview.act')),false);
assert.deepEqual((await elements()).elements!.map(e => e.ref),
  ['btn-sign-in', 'inp-email', 'lnk-news', 'btn-inbox', 'btn-account', 'btn-quit']);
input('input').value = 'hello';
$('a').remove();
document.body.insertAdjacentHTML('beforeend', '<button>Help</button>');
assert.deepEqual((await elements()).delta, {
  same: 4, added: [{role:'button',label:'Help',ref:'btn-help'}],
  changed: [{ref:'inp-email',value:'hello'}], removed: ['lnk-news'],
});
$('#go').outerHTML = '<button id="go">Login</button>';
assert.deepEqual((await elements()).delta, {same:5, rebound:['btn-sign-in']});
assert.equal((await act({kind:'elements', max:1, full:true})).elements!.length, 1);
assert.deepEqual((await elements()).delta, {same:6});
// The host cancelled the click and injected a fresh survey before its settle timer fired.
(0, eval)(buildActScript('superseded', {kind:'click',selector:'#go'}, location.origin));
await act({kind:'elements',full:true});
document.body.insertAdjacentHTML('beforeend','<button>Later</button>');
await sleep(260);
const superseded = parseActMessage(messages.at(-1)!, 'superseded')!;
assert.ok(superseded.success && superseded.note && !superseded.elements && !superseded.delta);
assert.equal((await elements()).delta!.added![0].label,'Later');
history.pushState({}, '', '/new');
assert.match((await act({kind:'click',ref:'btn-sign-in'},false)).error!, /navigated.*elements/i);
document.body.innerHTML = '<button>Go</button>'.repeat(130);
assert.equal((await act({kind:'elements',max:500})).elements!.length,120);
assert.match((await act({kind:'click', selector:'[bad='}, false)).error!, /selector/);

document.body.innerHTML = `<label for="pass">Copy hushbox</label><input type="password" id="pass" value="hushbox" aria-label="hushbox" placeholder="Password">
  <input type="hidden" name="csrf_token" value="invisible42"><button>invisible42</button><input name="api_token" value="private99" title="private99">
  <textarea data-secret>protected11</textarea><input autocomplete="one-time-code" value="another55"><button>Send <b data-secret>protected12</b></button>`;
const firstSecret = messages.length;
assert.equal((await elements()).elements!.find(e => e.selector === '#pass')!.value, 'filled');
input('#pass').type = 'text';
const holder = Symbol.for('hermate.preview.act');
assert.equal(Object.getOwnPropertyDescriptor(window,holder)?.enumerable,false);
Reflect.set(window,holder,{ book:[null] });
await act({kind:'elements',full:true});
await act({kind:'click',selector:'#pass'});
await act({kind:'type',selector:'#pass',text:'changed77'});
document.body.innerHTML = '<input type="password" id="pw" value="hidden44"><input type="password" name="pw2" value="hidden55">';
await elements();
document.body.innerHTML = '<input type="text" id="pw" value="hidden44"><input type="text" name="pw2" value="hidden55">';
assert.deepEqual((await act({kind:'elements',full:true})).elements!.map(e => e.value),['filled','filled']);
assert.doesNotMatch(messages.slice(firstSecret).join(''), /hushbox|invisible42|private99|protected1[12]|another55|changed77|hidden44|hidden55/i);

document.body.innerHTML = `<input type="hidden" value="1"><input type="hidden" value="Continue">
  <input data-secret value="123" aria-label="123"><button>Step 1: Continue 123</button>`;
const short = (await act({kind:'elements',full:true})).elements!;
assert.deepEqual(short.map(e => e.label),['','Step 1: Continue 123']);
assert.equal(short[0].value,'filled');
document.body.innerHTML = '<div data-secret contenteditable aria-label="PIN 839">839</div>';
const pin = (await act({kind:'elements',full:true})).elements![0];
assert.deepEqual([pin.label,pin.value],['','filled']);
assert.doesNotMatch(pin.ref,/839/);
document.body.innerHTML = '<input type="hidden" value="521" title="PIN 521">';
assert.equal((await act({kind:'pin',selector:'input'})).acted,'pinned input');
await act({kind:'unpin'});

document.body.innerHTML = `<button>Button</button><a href="#link">Link</a><input type="checkbox" id="box"><label for="box">Toggle</label>
  <form><input id="field" placeholder="Field"><textarea placeholder="Memo"></textarea></form><div contenteditable="true">old</div>
  <select><option value="a">Alpha</option><option value="b">Beta</option></select>`;
let clicks = 0;
for (const el of document.querySelectorAll('button,a')) el.addEventListener('click', e => { e.preventDefault(); clicks++; });
const events: string[] = [];
for (const name of ['pointerdown','mousedown','pointerup','mouseup','pointerover','pointerenter','mouseover','mouseenter','pointermove','mousemove']) {
  $('button').addEventListener(name, () => events.push(name));
}
const baseline = (await act({kind:'elements',full:true})).elements;
const settled = await act({kind:'click',ref:'btn-button',full:true});
assert.deepEqual(settled.point, {x:20,y:20});
assert.deepEqual(settled.elements,baseline);
assert.equal(settled.delta,undefined);
await act({kind:'click',selector:'a'});
assert.equal(clicks,2);
await act({kind:'click',selector:'#box'});
assert.equal(input('#box').checked,true);
await act({kind:'click',selector:'label'});
assert.equal(input('#box').checked,false);
await act({kind:'hover',selector:'button'});
assert.deepEqual(events, ['pointerdown','mousedown','pointerup','mouseup','pointerover','pointerenter','mouseover','mouseenter','pointermove','mousemove']);
const field = input('#field');
let tracked = false, submits = 0;
const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!;
Object.defineProperty(field,'value',{get:native.get,set:() => {tracked = true;}});
field.form!.requestSubmit = () => { submits++; };
const changes: string[] = [];
field.addEventListener('input', e => changes.push((e as InputEvent).data!));
field.addEventListener('change', () => changes.push('change'));
const text = `'); throw Error(); //`;
await act({kind:'type',selector:'#field',text,submit:true});
assert.equal(tracked,false);
assert.equal(field.value,text);
assert.deepEqual(changes,[text,'change']);
assert.equal(submits,1);
await act({kind:'type',selector:'textarea',text:'Memo text'});
assert.equal(input('textarea').value,'Memo text');
await act({kind:'type',selector:'[contenteditable]',text:'New'});
assert.equal($('[contenteditable]').textContent,'New');
await act({kind:'type',selector:'select',text:'Beta'});
assert.equal(input('select').value,'b');
await act({kind:'type',selector:'select',text:'a'});
assert.equal(input('select').value,'a');
const press = (key:string,selector='#field') => act({kind:'press',selector,key});
await press('Enter');
assert.equal(submits,2);
field.addEventListener('keydown', e => e.preventDefault(), {once:true});
await press('Enter');
assert.equal(submits,2);
const memo = input('textarea'), editor = $('[contenteditable]');
const lineBreaks: string[] = [];
for (const el of [memo,editor]) el.addEventListener('input', e => lineBreaks.push((e as InputEvent).inputType));
memo.setSelectionRange(4,5);
await press('Enter','textarea');
assert.deepEqual([memo.value,memo.selectionStart,memo.selectionEnd],['Memo\ntext',5,5]);
const selection = window.getSelection()!;
selection.collapse(editor.firstChild,1);
await press('Enter','[contenteditable]');
assert.equal(editor.innerHTML,'N<br>ew');
assert.ok(selection.isCollapsed && selection.anchorNode === editor && selection.anchorOffset === 2);
assert.deepEqual(lineBreaks,['insertLineBreak','insertLineBreak']);
$('form').appendChild($('select'));
let keyUps = 0;
$('select').addEventListener('keyup', () => keyUps++);
await press('Enter','select');
assert.equal(keyUps,1);
assert.equal(submits,2);
await press('Tab');
assert.ok(document.activeElement === $('textarea'));
await press('Shift+Tab','textarea');
assert.ok(document.activeElement === field);
field.setSelectionRange(1,1);
await press('Backspace');
await press('Delete');
assert.equal(field.value,text.slice(2));
await press('Space','button');
assert.equal(clicks,3);
assert.match((await act({kind:'press',selector:'body',key:'x'},false)).error!, /allowShortcut/);
await act({kind:'press',selector:'body',key:'x',allowShortcut:true});
const scrolls: number[] = [];
Object.assign(window,{scrollBy:({top}:ScrollToOptions) => scrolls.push(top!)});
Object.assign($('form'),{scrollBy:({top}:ScrollToOptions) => scrolls.push(2 * top!)});
await act({kind:'scroll',to:'top'});
await act({kind:'scroll',to:'bottom'});
await act({kind:'scroll',amount:-120});
await act({kind:'scroll',selector:'form',amount:42});
assert.deepEqual(scrolls,[-1e7,1e7,-120,84]);
const overlay = () => document.documentElement.querySelector<HTMLElement>(':scope > div[aria-hidden="true"]');
const count = (await act({kind:'elements',full:true})).elements!.length;
const attachShadow = Element.prototype.attachShadow;
Element.prototype.attachShadow = function () { return attachShadow.call(this,{mode:'open'}); };
const pinned = await act({kind:'pin',selector:'button',text:'<input>',full:true});
Element.prototype.attachShadow = attachShadow;
assert.equal(overlay()!.shadowRoot!.querySelector('span')!.style.top,'42px');
assert.match(pinned.acted!,/^pinned/);
assert.equal(pinned.elements!.length,count);
assert.equal(overlay()!.style.pointerEvents,'none');
assert.equal((await act({kind:'elements',full:true})).elements!.length,count);
await act({kind:'unpin',selector:'button'});
assert.ok(!overlay());
assert.equal((await act({kind:'hold'})).acted,'held the field');
assert.ok(overlay());
await act({kind:'pin',selector:'button'});
await act({kind:'unpin',selector:'button'});
const marks = Reflect.get(window,holder);
assert.ok(!marks.hold.has($('button')) && !marks.pins.has($('button')) && marks.hold.has($('a')));
await act({kind:'unpin',selector:'button'},false);
assert.equal((await act({kind:'unpin'})).acted,'cleared every pin');
assert.ok(!overlay());
assert.equal((await act({kind:'strobe'})).acted,'strobed the field');
assert.ok(overlay());
await sleep(1800);
assert.ok(!overlay());
await act({kind:'pin',selector:'button'});
$('button').remove();
await sleep(60);
assert.ok(!overlay());
const queryAll = document.querySelectorAll;
$('a').addEventListener('click', () => {
  document.querySelectorAll = () => { throw Error('simulated settle failure'); };
}, {once:true});
assert.match((await act({kind:'click',selector:'a'})).note!, /re-read/);
document.querySelectorAll = queryAll;
document.body.innerHTML = '<button><b>Tap</b></button><select></select><input><textarea></textarea><div contenteditable="true"></div>' +
  '<p id="card" onclick=""><a href="#">Inner</a><embed><label><input type="checkbox" id="box"><s>Box</s>' +
  '<a href="#" id="terms">Terms</a></label></p><i id="other">Other</i>';
let hits = 0, downs = 0;
document.addEventListener('click', () => hits++);
document.addEventListener('mousedown', () => downs++);
const hitTest = (selector?: string) => Object.defineProperty(document, 'elementFromPoint', {
  value: selector ? () => $(selector) : undefined, configurable: true,
});
for (const [selector,hit,nativeTap] of [
  ['button',undefined,true], ['button','button',false], ['button','input',true], ['select','select',true],
  ['input','input',true], ['textarea','textarea',true], ['div','div',true],
  // Frames, nested controls and labels of nested controls are not the target.
  ['#card','#card embed',true], ['#card','#card a',true], ['#card','s',true], ['#box','#terms',true],
] as const) {
  hitTest(hit);
  const before = hits;
  await act({kind:'click',selector,nativeTap});
  assert.equal(hits,before + 1);
}
hitTest('b');
const raf = window.requestAnimationFrame;
const beforeFallback = hits;
Reflect.set(window,'requestAnimationFrame',undefined);
await act({kind:'click',selector:'button',nativeTap:true});
window.requestAnimationFrame = raf;
Object.defineProperty(window,'visualViewport',{value:{offsetLeft:30,offsetTop:0,width:40,height:30},configurable:true});
await act({kind:'click',selector:'button',nativeTap:true});
assert.equal(hits,beforeFallback+2);
Object.defineProperty(window,'visualViewport',{value:{offsetLeft:10,offsetTop:5,width:40,height:30},configurable:true});
const beforeTap = [hits,downs];
const startTap = async (token: string) => {
  const n = messages.length;
  (0,eval)(buildActScript(token,{kind:'click',selector:'button',nativeTap:true,full:true},location.origin));
  await sleep(50);
  assert.equal(messages.length,n+1);
  assert.deepEqual(JSON.parse(messages[n]),{type:PREVIEW_ACT_MESSAGE,token,tap:{x:0.25,y:0.5}});
  assert.deepEqual([hits,downs],beforeTap);
};
await startTap('native');
const trustedClick = () => {
  const event = new MouseEvent('click',{bubbles:true});
  Object.defineProperty(event,'isTrusted',{value:true});
  return event;
};
$('button').dispatchEvent(new MouseEvent('click',{bubbles:true}));
$('#other').dispatchEvent(trustedClick());
$('#terms').dispatchEvent(trustedClick());
await sleep(260);
assert.ok(JSON.parse(messages.at(-1)!).tap); // untrusted or unrelated clicks are ignored
$('b').dispatchEvent(trustedClick());
await sleep(260);
beforeTap[0] = hits;
const tapped = parseActMessage(messages.at(-1),'native')!;
assert.match(tapped.acted!,/^clicked /);
assert.ok(tapped.success && tapped.elements);
hitTest('s'); // label text activates the checkbox it wraps
(0,eval)(buildActScript('label',{kind:'click',selector:'#box',nativeTap:true},location.origin));
await sleep(50);
assert.ok(JSON.parse(messages.at(-1)!).tap);
$('s').dispatchEvent(trustedClick());
await sleep(260);
assert.match(parseActMessage(messages.at(-1),'label')!.acted!,/^clicked /);
hitTest('b');
beforeTap[0] = hits;
await startTap('leave');
window.dispatchEvent(new Event('pagehide'));
assert.match(parseActMessage(messages.at(-1),'leave')!.note!,/navigated/);
await startTap('miss');
await sleep(1800);
const missed = parseActMessage(messages.at(-1),'miss')!;
assert.ok(missed.success && missed.elements);
assert.match(missed.note!,/no click/);
assert.deepEqual([hits,downs],beforeTap);
hitTest();
Reflect.deleteProperty(window,'visualViewport');
const long = '界'.repeat(900);
document.body.innerHTML = Array.from({length:120}, (_,i) => `<input id="${long}${i}" placeholder="${long}" value="${long}">`).join('');
const large = (await act({kind:'elements',full:true})).elements!;
assert.equal(large.length,120);
assert.equal(large[0].label.length,80);
assert.equal(large[0].value!.length,60);
assert.ok(new TextEncoder().encode(messages.at(-1)).length < 220000);
await GlobalRegistrator.unregister();
console.log('preview.act engine OK');
