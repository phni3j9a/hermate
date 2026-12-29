// bun poc/test-groups-computer.ts — Groups (Phase 2D) and Computer Use display logic against a fake gateway
// (real HermesClient guards, no network) and the WebView RFB client against a fragmented byte stream.
import assert from 'node:assert/strict';
import { HermesClient, TEST_PROFILE, TEST_PROFILE_ONLY } from '../src/hermes/transport/client';
import { groupsApi, rosterBlocked } from '../src/hermes/groups/groups-api';
import { attachmentKind, checkGroupAttachments } from '../src/hermes/groups/groups-api';
import { pendingAction, pausedActions, timeline, isLead } from '../src/hermes/groups/group-format';
import type { Room, RoomEvent } from '../src/hermes/vendor/gateway-contract.generated';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import * as dapi from '../src/hermes/computer/display-api';
import { rfbHtml as dhtml } from '../src/hermes/computer/rfb-html';

assert.equal(TEST_PROFILE_ONLY, false, 'production profiles are unlocked by default');
{
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const profile = 'default',
    members = [{ member_id: 'a', profile, display_name: 'レン' }];
  const room: Room = {
    room_id: 'r',
    members,
    name: '仕事',
    revision: 1,
    authority_gateway_id: 'gw',
    authority_epoch: 1,
    created_at: 1,
    updated_at: 1,
  };
  const base = { room_id: 'r', profile };
  const event = (seq: number, kind: string, payload: Record<string, unknown>): RoomEvent => ({
    seq,
    room_id: 'r',
    event_id: `e${seq}`,
    kind,
    payload,
    actor: { kind: 'user', id: 'desktop' },
    created_at: 1,
  });
  const events = [
    event(1, 'message.user', { text: '質問', thread_id: 't' }),
    event(2, 'message.member', { text: '回答', member_id: 'a' }),
    event(3, 'room.assignment', { lead_member_id: 'a', member_ids: ['a'] }),
    event(4, 'room.activity', { status: 'bounded', discussion_event_id: 'e1', thread_id: 't' }),
  ];
  const ctx = { purpose: '目的', notes: 'メモ', routing: 'lead' as const, lead_member_id: 'a' };
  const client = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
  Object.assign(client, {
    snap: { ...client.getSnapshot(), state: 'connected', writable: true },
    rpc: {
      request: async (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        switch (method) {
          case 'groups.list':
            return params.offset ? { rooms: [room] } : { rooms: [{ ...room, disbanded_at: 5 }], next_offset: 1 };
          case 'groups.capabilities':
            return { max_log_limit: 2 };
          case 'groups.send':
            return { client_event_id: params.event_id === 'unconfirmed' ? 'other' : params.event_id };
          case 'groups.members.update':
            return { room: { ...room, members: params.members, revision: room.revision + 1 } };
          case 'groups.state':
            return { room, context: ctx };
          case 'groups.log':
            return params.since_seq
              ? { events: events.slice(2), cursor: 4 }
              : { events: events.slice(0, 2), cursor: 2, has_more: true };
          default:
            return {};
        }
      },
    },
  });
  const api = groupsApi(client),
    uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
  const last = () => calls[calls.length - 1];
  const check = (method: string, params: Record<string, unknown>) => assert.deepEqual(last(), { method: `groups.${method}`, params });
  assert.deepEqual(await api.list(), [room]);
  check('list', { profile, offset: 1, include_disbanded: false });
  const cap = await api.capabilities();
  check('capabilities', { profile });
  const state = await api.state('r');
  check('state', base);
  assert(isLead(members[0], state.context));
  const page = await api.log('r', 0, cap.max_log_limit);
  check('log', { ...base, since_seq: 0, limit: 2 });
  const tail = await api.log('r', page.cursor, cap.max_log_limit);
  check('log', { ...base, since_seq: 2, limit: 2 });
  assert.deepEqual(
    timeline([...page.events, ...tail.events], members).map((i) => i.body),
    ['質問', '回答', 'レン が レン に依頼', '発言数の上限に達しました'],
  );
  assert.deepEqual(pausedActions(events, 1), [{ kind: 'continue', discussion: 'e1' }]);
  const changedEvent = event(10, 'room.members_changed', {
    previous_members: members,
    members: [...members, { member_id: 'b', profile: 'other', handle: 'b', display_name: '新人' }],
    expected_revision: 1,
  });
  const [changedItem] = timeline([changedEvent], [...members, { member_id: 'b', profile: 'other', handle: 'b', display_name: '新人' }]);
  assert.equal(changedItem.kind, 'system');
  assert.equal(changedItem.body, 'メンバーに 新人 を追加しました');
  assert.equal(timeline([{ ...changedEvent, payload: { previous_members: members, members: [] } }], members)[0].body,
    'メンバーから レン を外しました');
  const removed = event(5, 'room.members_changed', { previous_members: members, members: [] });
  const history = timeline([...events, removed], []);
  assert.equal(history[1].label, 'レン');
  assert.equal(history[2].body, 'レン が レン に依頼');
  assert.deepEqual(pausedActions([...events, removed], 1), [], 'a roster change ends the old discussion');
  assert.deepEqual(pausedActions([...events, event(5, 'room.stop_requested', {})], 1), []);
  await api.create(' 仕事 ', members);
  const rid = last().params.room_id;
  assert.match(String(rid), uuid);
  check('create', { profile, room_id: rid, name: '仕事', members });
  const editedMembers = [
    { member_id: 'a', profile, display_name: 'レン', handle: 'ren' },
    { member_id: 'b', profile: 'other', handle: 'b', display_name: 'ビー', target: { kind: 'local', profile: 'other' } },
  ];
  const edited = await api.updateMembers(room, editedMembers, 'edit-1');
  check('members.update', { profile, room_id: 'r', event_id: 'edit-1', expected_revision: room.revision, members: editedMembers });
  assert.deepEqual(edited.room.members, editedMembers);
  // Retrying the same edit reuses the caller's event id (the API never invents a fresh one).
  await api.updateMembers(room, editedMembers, 'edit-1');
  check('members.update', { profile, room_id: 'r', event_id: 'edit-1', expected_revision: room.revision, members: editedMembers });
  await api.send(room, '@all 質問');
  const eid = last().params.event_id;
  assert.match(String(eid), uuid);
  check('send', { ...base, event_id: eid, payload: { text: '@all 質問', thread_id: eid, attachments: [] } });
  await assert.rejects(() => api.send(room, '質問', 'unconfirmed'), /送信を確認/);
  const file = { attachment_id: 'f1', name: 'notes.pdf', kind: 'pdf', size: 1, mime: 'application/pdf' };
  const upload = { upload_id: 'u1', kind: 'pdf', name: file.name, mime: file.mime, data_base64: 'YQ==' };
  await api.upload(room, upload);
  check('attachment.upload', { ...base, ...upload });
  await api.send(room, '', 'e-file', [file]);
  check('send', { ...base, event_id: 'e-file', payload: { text: '', thread_id: 'e-file', attachments: [file] } });
  const owner = { member_id: 'a', tool_id: 'call-a' };
  const start = event(5, 'tool.start', { ...owner, name: 'web_search', args: { query: 'hi' } });
  const done = event(6, 'tool.completed', { ...owner, result: { hits: 1 } });
  const [reply, user, ...extra] = timeline([start, done, events[1], event(7, 'message.user', { attachments: [file] })], members);
  assert.equal(reply.kind, 'bot');
  assert.deepEqual(reply.tools, [{ type: 'tool', toolId: 'call-a', name: 'web_search', preview: '', progress: '',
    output: '{\n  "hits": 1\n}', status: 'done', startedAt: 1000, endedAt: 1000, args: { query: 'hi' } }]);
  assert.equal(user.kind, 'user');
  assert.equal(user.body, '');
  assert.deepEqual(user.attachments, [file]);
  assert.deepEqual(extra, []);
  const [trailing] = timeline([start], members);
  assert.equal(trailing.kind, 'bot');
  assert.equal(trailing.body, '');
  assert.equal(trailing.tools[0].status, 'running');
  assert.equal(timeline([event(8, 'tool.complete', { ...owner, result: { error: 'oops' } })], members)[0].tools[0].status, 'error');
  assert.deepEqual(timeline([event(9, 'tool.output_risk', owner)], members), []);
  assert.deepEqual(['image/png', 'application/pdf', 'text/plain'].map(attachmentKind), ['image', 'pdf', 'file']);
  const limits = (...sizes: (number | null)[]) => checkGroupAttachments(sizes.map((size) => ({ name: 'file', size })));
  assert.equal(limits(12_000_000, 12_000_000, null), null);
  assert.equal(limits(...Array(8).fill(0)), null);
  assert(limits(...Array(9).fill(0)));
  assert(limits(12_000_001), 'one upload frame must stay under OkHttp 16 MiB once base64-encoded');
  assert(limits(12_000_000, 12_000_000, 1_000_001));
  await api.stop(room);
  check('stop', { ...base, cancel_id: last().params.cancel_id });
  assert.match(String(last().params.cancel_id), uuid);
  const attempt = { member_id: 'a', task_id: 't', execution_generation: 2 };
  for (const choice of ['once', 'deny'] as const) {
    await api.approve(room, attempt, 'q', choice);
    check('approve', { ...base, ...attempt, request_id: 'q', choice });
  }
  await api.retry(room, attempt);
  check('retry', { ...base, ...attempt });
  await api.discard(room, attempt);
  check('discard', { ...base, ...attempt });
  await api.continue(room, 'e1');
  check('continue', { ...base, discussion_event_id: 'e1' });
  await api.context('r', ctx);
  check('context', { ...base, ...ctx, event_id: last().params.event_id });
  assert.match(String(last().params.event_id), uuid);
  await api.rename('r', ' 名前 ');
  check('rename', { ...base, name: '名前', event_id: last().params.event_id });
  await api.promote('r', '復旧');
  check('promote', { ...base, reason: '復旧', confirm: true });
  await api.demote('r', 'gw', 2);
  check('demote', { ...base, observed_gateway_id: 'gw', observed_epoch: 2 });
  await api.disband(room);
  check('disband', { ...base, cancel_id: last().params.cancel_id });
  const approval = { kind: 'approval', ...attempt, request_id: 'q', approval: { choices: ['once', 'deny'], command: 'pwd' } };
  assert.deepEqual(pendingAction(approval), { kind: 'approval', attempt, request: 'q', preview: 'pwd', command: 'pwd', description: '', allow: true, deny: true });
  assert.equal(pendingAction({ ...approval, execution_generation: 0 }), null);
  assert.deepEqual(pendingAction({ kind: 'retry', ...attempt }), { kind: 'retry', attempt });
  // Production mode (TEST_PROFILE_ONLY === false): multi-profile rooms are allowed, while guarded client still blocks.
  const foreign = { ...room, members: [{ profile: 'default' }, { profile: 'other' }] };
  assert.equal(rosterBlocked(foreign.members), false);
  await api.create('複数Bot', foreign.members);
  await api.send(foreign, 'hi');
  const guarded = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true });
  Object.assign(guarded, { snap: { ...guarded.getSnapshot(), state: 'connected', writable: true }, rpc: (client as unknown as { rpc: unknown }).rpc });
  const count = calls.length;
  // Even though readRpc's regex accepts the name, context must take writeRpc's profile guard when guarded.
  await assert.rejects(async () => groupsApi(guarded, 'other').context('r', ctx), /Test authority required/);
  assert.equal(calls.length, count);
}
// ---------------------------------------------------------------- display (Computer Use)
{
const dcalls: unknown[] = [];
const fakeDisplayRpc = { request: async (m: string, p: unknown) => { dcalls.push([m, p]); return {}; } };
const dclient = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} } });
Object.assign(dclient, { rpc: fakeDisplayRpc, snap: { ...dclient.getSnapshot(), state: 'connected', writable: true } });
const dguarded = new HermesClient({ storage: { load: async () => null, save: async () => {}, clear: async () => {} }, testProfileOnly: true });
Object.assign(dguarded, { rpc: fakeDisplayRpc, snap: { ...dguarded.getSnapshot(), state: 'connected', writable: true } });
await dapi.displayStatus(dclient, 'other'); await dapi.displayThumbnail(dclient, 'other'); await dapi.displayStart(dclient);
await dapi.displayObserve(dclient); await dapi.displayObserve(dclient, TEST_PROFILE, 'id'); await dapi.displayAcquire(dclient,TEST_PROFILE,'id'); await dapi.displayRelease(dclient,TEST_PROFILE,'id'); await dapi.displayStop(dclient);
const dp = { profile: 'default' }, tv = { profile: TEST_PROFILE, viewer_id: 'id' };
assert.deepEqual(dcalls, [['display.status',{profile:'other'}],['display.thumbnail',{profile:'other'}],['display.start',dp],['display.observe',dp],['display.observe',tv],['display.lease.acquire',tv],['display.lease.release',tv],['display.stop',dp]]);
for (const f of [dapi.displayStart,dapi.displayStop,dapi.displayObserve,dapi.displayAcquire,dapi.displayRelease]) await assert.rejects(f(dguarded,'other','id'), /Test authority required/);
assert.equal(dcalls.length,8);
for (const [scheme,ws] of [['http','ws'],['https','wss']]) {
 const u = new URL(dapi.displayWsUrl(scheme+'://gateway:9120','/custom/ws','one+/=?&')); assert.equal(u.protocol,ws+':'); assert.equal(u.pathname,'/custom/ws'); assert.equal(u.searchParams.get('display_ticket'),'one+/=?&');
}
assert.throws(()=>dapi.displayWsUrl('https://a','//elsewhere/path','secret'));
assert.deepEqual([4401,4001,4000,4403,1000,1001,1003,1006].map(dapi.classifyClose),['reobserve','stopped','control-taken','forbidden','closed','closed','error','error']);
const dhash=createHash('sha256').update('id').digest('hex'), dl={holder:'human' as const,viewer_hash:dhash.slice(0,12),since:1,epoch:1}, ds={supported:true,installed:true,running:true};
assert.ok(dapi.holdsLease(dl,dhash)); assert.ok(!dapi.holdsLease(dl));
assert.deepEqual([dapi.screenMode(ds,dl,dhash),dapi.screenMode(ds,dl,'foreign'),dapi.screenMode(ds,{...dl,holder:'agent'}),dapi.screenMode({...ds,running:false},dl),dapi.screenMode({...ds,running:false,installed:false},dl)],['you','other-human','bot','off','unavailable']);
const dpage=dhtml('wss://gateway/custom','#abc'); assert.match(dpage,/background:#abc/);
assert.ok(!dhtml('wss://gateway/custom','red;}</style><script>').includes('red;}</style><script>'));  assert.match(dpage,/<canvas/); assert.match(dpage,/RFB 003\.008/); assert.doesNotMatch(dpage,/https?:\/\/|<script\s+src/i);
{
 const sent:number[][]=[],events:string[]=[],pixels:number[][]=[];
 class Socket { static last:Socket; readyState=1; closed?: number; onmessage!: (e:{data:Uint8Array})=>void; constructor(){Socket.last=this} send(arr:Uint8Array){sent.push([...arr])} close(code?: number){this.closed=code} }
 const focusEvents:string[]=[];
 const input=Object.assign(new EventTarget(), {value:'',blur() {focusEvents.push('blur')},focus(){focusEvents.push('focus')}, oninput:null as null | ((event:object)=>void),
   onbeforeinput:null as null | ((event:object)=>void)});
 const rect={left:0,top:50,width:100,height:100}, node=()=>({style:{} as Record<string,string>}), stage=node(), cursor={...node(),hidden:true}, tag={...node(),hidden:true,textContent:''}, body=node();
 type Finger={pointerId:number;clientX:number;clientY:number};
 const noop=(_e:Finger)=>{};
 const canvas={getBoundingClientRect:()=>rect,onpointerdown:noop,onpointerup:noop,onpointermove:noop,onpointercancel:noop,getContext:()=>({putImageData:(i:{data:Uint8Array})=>pixels.push([...i.data])})};
 let timer: (()=>void)|undefined, lastPost:Record<string,unknown>={};
 const env={WebSocket:Socket,ImageData:class{constructor(public data:Uint8Array){}},setTimeout:(fn:()=>void)=>{timer=fn;return 1},clearTimeout:()=>{timer=undefined},document:{body,querySelector:(s:string)=>({'#stage':stage,'#tag':tag,'#cursor':cursor,canvas,input})[s]},window:{innerWidth:100,innerHeight:200,screenPad:(_dx:number,_dy:number,_mask:number)=>{},screenControl:(_only:boolean,_keyboard:boolean)=>{},screenModifier:(_name:string,_on:boolean)=>{},screenKey:(_name:string)=>{},screenTag:(_t:object)=>{},screenTheme:(_bg:string)=>{},screenZoomReset:()=>{},screenPause:undefined as undefined | (() => void),ReactNativeWebView:{postMessage:(s:string)=>{lastPost=JSON.parse(s);events.push(String(lastPost.type))}}}};
 runInNewContext(dpage.split('<script>')[1].split('</script>')[0],env);
 for(const b of [...new TextEncoder().encode('RFB 003.008\n'),1,1,0,0,0,0,0,100,0,100,...Array(20).fill(0),0,0,0,1,0,0,0,0,0,1,0,1,0,0,0,0,12,34,56,0]) Socket.last.onmessage({data:Uint8Array.of(b)});
 assert.deepEqual(events,['size','connected']);assert.deepEqual(pixels,[[12,34,56,255]]);assert.deepEqual(sent.map(s=>s.length),[12,1,1,20,20,10,10]);
 assert.deepEqual(sent[4],[2,0,0,4,0,0,0,0,0,0,0,1,255,255,255,33,87,77,86,102]);
 assert.equal(stage.style.transform,'translate(0px,50px) scale(1)');
 const win=env.window,p=(x:number,y:number,id=1)=>({pointerId:id,clientX:x,clientY:y}), a=p(20,80), b=p(80,80,2);
 const down=(e:Finger)=>canvas.onpointerdown(e),up=(e:Finger)=>canvas.onpointerup(e),move=(e:Finger)=>canvas.onpointermove(e);
 const ptr=(mask:number,x:number,y:number)=>[5,mask,0,x,0,y], key=(mask:number,k:number)=>[4,mask,0,0,0,0,k>>8,k&255];
 win.screenTag({name:'Bot',bg:'#112233',fg:'#fff'});assert.ok(tag.hidden);
 Socket.last.onmessage({data:Uint8Array.from([0,0,0,1,0,23,0,31,0,0,0,0,87,77,86,102])});
 assert.ok(!events.includes('error'));assert.ok(!tag.hidden);assert.equal(tag.style.left,'23%');assert.equal(tag.style.top,'31%');
 win.screenTheme('red;}</style><script>');assert.equal(body.style.backgroundColor,'#333');
 sent.length=0;
 down(a);up(a);down(a);up(a);assert.deepEqual(lastPost,{type:'zoom',scale:2});win.screenZoomReset();
 input.value='A';input.oninput!({});win.screenKey('Tab'); assert.equal(sent.length,0,'watchers send no input');
 const pad=win.screenPad;
 pad(12,6,0);pad(0,0,1);assert.ok(cursor.hidden);assert.equal(sent.length,0,'watchers cannot use the pad');
 win.screenControl(false,false);
 assert.ok(!cursor.hidden);assert.equal(cursor.style.left,'23%');assert.equal(cursor.style.top,'31%');
 pad(0,0,0);assert.deepEqual(sent.splice(0),[ptr(0,23,31)],'pad starts at the observed cursor');
 down(a);assert.equal(sent.length,0);up(a);
 assert.deepEqual(sent.splice(0),[ptr(1,20,30),ptr(0,20,30)]);
 for (const mask of [1,4,8,16]) {
   pad(0,0,mask);pad(0,0,0);
   assert.deepEqual(sent.splice(0),[ptr(mask,20,30),ptr(0,20,30)],'pad clicks and wheel follow a direct tap');
 }
 pad(1,0,0);pad(1,0,0);pad(0,-12,1);pad(0,0,0);
 assert.deepEqual(sent.splice(0),[ptr(0,20,30),ptr(0,21,30),ptr(1,21,5),ptr(0,21,5)],'fine motion accumulates and swipes accelerate');
 pad(NaN,0,1);pad(0,Infinity,0);pad(0,0,64);
 assert.equal(sent.length,0,'ignore malformed pad input');
 down(a);assert.ok(timer);timer();up(a);assert.deepEqual(sent.splice(0),[ptr(4,20,30),ptr(0,20,30)]);
 down(a);move(p(40,80));down(b);up(a);up(b);
 assert.deepEqual(sent.splice(0),[ptr(1,20,30),ptr(1,40,30),ptr(0,40,30)]);
 for(const dy of [-24,24]) {
   down(a);down(b);move(p(20,80+dy));move(p(80,80+dy,2));up(a);up(b);
   assert.deepEqual(sent.splice(0),[ptr(dy<0?16:8,50,30+dy),ptr(0,50,30+dy)]);
 }
 win.screenModifier('ctrl',true);win.screenKey('Tab');win.screenKey('Enter');
 assert.deepEqual(sent.splice(0),[key(1,0xffe3),key(1,0xff09),key(0,0xff09),key(0,0xffe3),key(1,0xff0d),key(0,0xff0d)]);
 assert.deepEqual(lastPost,{type:'modifiers',ctrl:false,alt:false});
 win.screenModifier('ctrl',true);win.screenModifier('alt',true);
 input.value='あA';input.oninput!({});assert.deepEqual(sent.splice(0),[
   key(1,0xffe3),key(1,0xffe9),[4,1,0,0,1,0,48,66],[4,0,0,0,1,0,48,66],key(0,0xffe9),key(0,0xffe3),key(1,65),key(0,65)
 ]);
 // Android/Chromium can finish the IME conversion with no non-composing input event.
 const compose=(text:string)=>{input.value='\u200b'+text;input.oninput!({isComposing:true})};
 const finishComposition=()=>input.dispatchEvent(new Event('compositionend'));
 compose('にほん');
 input.onbeforeinput!({inputType:'deleteContentBackward',isComposing:true,preventDefault:()=>assert.fail('IME owns the edit')});
 compose('日本');
 assert.equal(sent.length,0,'a composition only edits the local field');
 finishComposition();
 input.oninput!({isComposing:false});
 assert.deepEqual(sent.splice(0),[
   [4,1,0,0,1,0,0x65,0xe5],[4,0,0,0,1,0,0x65,0xe5],[4,1,0,0,1,0,0x67,0x2c],[4,0,0,0,1,0,0x67,0x2c]
 ],'the converted text is sent exactly once');
 compose('abc');finishComposition();
 assert.deepEqual(sent.splice(0),[key(1,97),key(0,97),key(1,98),key(0,98),key(1,99),key(0,99)]);
 compose('a');win.screenKey('Enter');finishComposition();
 assert.deepEqual(sent.splice(0),[key(1,97),key(0,97),key(1,0xff0d),key(0,0xff0d)],'toolbar Enter follows the pending word');
 input.value='伊\u200b';finishComposition();
 assert.deepEqual(sent.splice(0),[[4,1,0,0,1,0,0x4f,0x0a],[4,0,0,0,1,0,0x4f,0x0a]],'IME cancellation may leave the sentinel after the text');
 compose('discard');win.screenControl(true,false);win.screenControl(false,false);finishComposition();
 assert.equal(sent.length,0,'pending input cannot cross a lease change');
 focusEvents.length=0;
 win.screenControl(false,true);
 Object.assign(env.document,{activeElement:input}); // Android Back hides the IME but leaves the input focused.
 win.screenControl(false,true);win.screenControl(false,false);
 assert.deepEqual(focusEvents,['focus','blur','focus','blur']);
 assert.deepEqual(lastPost,{type:'keyboard'},'request the native IME only after the DOM input receives focus');
 win.screenControl(true,false);down(a);down(b);move(p(110,80,2));up(a);up(b);
 assert.deepEqual(lastPost,{type:'zoom',scale:1.5});assert.equal(sent.length,0);
 win.screenControl(false,false);down(a);move(p(0,80));up(p(0,80));assert.equal(sent.length,0,'zoomed drag pans locally');
 Object.assign(rect,{left:-30,top:25,width:150,height:150});down(a);up(a);
 assert.deepEqual(sent.splice(0),[ptr(1,33,36),ptr(0,33,36)],'click uses transformed canvas bounds');
 pad(12,0,0);assert.deepEqual(sent.splice(0),[ptr(0,50,36)],'zoom also scales relative motion');
 pad(100,-100,0);assert.deepEqual(sent.splice(0),[ptr(0,99,0)],'clamp to framebuffer');
 assert.equal(stage.style.transform,'translate(-50px,25px) scale(1.5)','zoomed viewport follows the pad');
 pad(-100,100,1);win.screenControl(true,false);
 assert.deepEqual(sent.splice(0),[ptr(1,0,99),ptr(0,0,99)],'changing control releases a held button');
 assert.ok(cursor.hidden);
 win.screenControl(false,false);pad(0,0,1);
 assert.deepEqual(sent.splice(0),[ptr(1,50,50)],'start at center without recent cursor data');
 // screenPause closes with the non-clean 4002 code and ignores late frames/input.
 compose('discard');assert.ok(win.screenPause);win.screenPause();assert.equal(Socket.last.closed,4002);
 assert.deepEqual(sent.splice(0),[ptr(0,50,50)],'pause releases a held button before closing');
 pad(1,0,1);assert.equal(sent.length,0,'paused pad sends no input');
 assert.equal(input.value,'\u200b');finishComposition();
 const beforePause=events.length;Socket.last.onmessage({data:Uint8Array.from([0,0,0,1,0,23,0,31,0,0,0,0,87,77,86,102])});
 assert.equal(events.length,beforePause,'paused page drops late frames');
 win.screenControl(false,false);down(a);move(p(90,80));up(a);assert.equal(sent.length,0,'paused page sends no input');
}
}
console.log('groups-computer: ok');
