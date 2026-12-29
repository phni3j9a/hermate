// bun poc/test-gate-logic.ts — pure gate view rules: URL stages, face dozing/worry, setup guide, offline data,
// lock overlay security and gate colour contrast.
import assert from 'node:assert/strict';
import {
  GATE_GOOD, READY_LOCK_LABEL, READY_LOCK_SUB, READY_START_LABEL, SETUP_MODE_OPTIONS, SETUP_PROMPT_LABEL,
  SETUP_SHARE_BUTTON, SETUP_STEPS, SIGN_IN_AUTH_ERROR, SIGN_IN_REQUIRED, URL_EXAMPLE, WELCOME_BODY,
  WELCOME_DEMO_LABEL, WELCOME_HEADING, classifyGateUrl, externalPrimaryTarget, formatLastConnection, gateGood,
  gateLockGround, inputLookPoint, isUrlErrorStage, offlineGround, offlinePhase, offlineView, parseSignInPaste,
  probeSmiles, readyHeading, readyNameLabel, readyStageRegion, selectedPasswordProvider, serverOptionsLine,
  setupGuideContent, setupPrompt, signInFaceCue, signInFailureMessage, signInSlabTop, urlNotice,
  urlStageForInput, welcomeActions, welcomeGround, welcomePcLayout,
} from '../src/features/auth/gate-logic';
import {
  lockPresentation, unlockCelebrationMs, type LockPresentationInput,
} from '../src/features/lock/lock-logic';
import { AGENT_PALETTE, THEMES, agentColor, agentSurface, contrast } from '../src/theme/tokens';
import { GUIDE_FACE_LIGHT, LEAD_FACE_LIGHT } from '../src/features/agent-world/gate-scenes';

// URL classification maps onto the four gate stages, including the http/localhost rule.
for (const [input, expected] of [
  ['', 'empty'], ['   ', 'empty'],
  ['https://my-pc.tailnet.ts.net', 'ok'], ['my-pc.tailnet.ts.net', 'ok'],
  ['http://127.0.0.1:9120', 'ok'], ['http://localhost:9120', 'ok'], ['https://x.ts.net:8444', 'ok'],
  ['http://192.168.1.10:9120', 'http'], ['http://100.64.0.1:9120', 'http'],
  ['https://x/path', 'path'], ['https://x/?q=1', 'path'], ['https://x/#a', 'path'], ['https://u:p@x', 'path'],
  ['ht!tp:/bad', 'path'], ['ftp://x', 'path'],
] as const) assert.equal(classifyGateUrl(input), expected, input);
assert.equal(signInSlabTop(820, 0, 32), 204);
assert.equal(signInSlabTop(390, 245, 24), 24);
assert.equal(signInSlabTop(640, 320, 24), 140);
assert.equal(urlStageForInput(''), 'idle');
assert.equal(urlStageForInput('https://x.ts.net'), 'look');
assert.equal(urlStageForInput('http://192.168.1.2'), 'http');
assert.equal(urlStageForInput('https://x/path'), 'path');

// Notices carry the existing safety wording and never a mock host.
assert.match(urlNotice('http')!.text, /localhost と 127\.0\.0\.1 以外は https:\/\/ が必要です/);
assert.match(urlNotice('http')!.text, /Tailscale Serve/);
assert.match(urlNotice('path')!.text, /パスやクエリ、ユーザー情報を含めず/);
assert.ok(urlNotice('path')!.text.includes(URL_EXAMPLE));
assert.match(urlNotice('down')!.text, /URL、HTTPS の設定、VPN やネットワークの接続を確認してください/);
assert.equal(urlNotice('idle'), null); assert.equal(urlNotice('look'), null); assert.equal(urlNotice('up'), null);
for (const stage of ['idle', 'http', 'path', 'look', 'up', 'down'] as const) {
  const notice = urlNotice(stage);
  if (notice) assert(!/moon\.example|1\.1\.2|9:38/.test(notice.text));
  assert.equal(isUrlErrorStage(stage), stage === 'http' || stage === 'path' || stage === 'down');
}

assert.equal(serverOptionsLine({ server: { version: '1.2.3', authRequired: true, authProviders: [], authFlows: [], latencyMs: 1 } }),
  'Hermes Agent 1.2.3・接続できます');
assert.equal(serverOptionsLine({ server: { version: ' ', authRequired: false, authProviders: [], authFlows: [], latencyMs: 0 } }), '接続できます');
const oldServer = { version: '1.1.1', authRequired: true, authProviders: ['basic'], authFlows: ['password'], latencyMs: 1 };
assert.equal(serverOptionsLine({ server: oldServer }), 'Hermes Agent 1.1.1・接続できます');
assert.match(urlNotice('up', oldServer.version)!.text, /v1\.1\.2 以上への更新をおすすめ/);
// nanoHermes is named correctly and never gets the old Hermes Agent update warning.
const nanoOld = { ...oldServer, backend: 'nanohermes' as const };
assert.equal(serverOptionsLine({ server: nanoOld }), 'nanoHermes 1.1.1・接続できます');
assert.equal(urlNotice('up', nanoOld.version, nanoOld.backend), null);
assert.match(urlNotice('up', nanoOld.version, 'hermes')!.text, /v1\.1\.2 以上への更新をおすすめ/);
assert.equal(urlNotice('up', '1.1.1', 'nanohermes'), null);
assert.equal(isUrlErrorStage('up'), false);
assert.equal(urlNotice('look', oldServer.version), null, 'a new probe must not keep a stale notice');
for (const version of ['1.1.2', '1.1.10', 'v1.1.2', 'demo', 'unknown', '', 'bad']) {
  assert.equal(urlNotice('up', version), null, version);
  assert.match(serverOptionsLine({ server: { ...oldServer, version } }), /接続できます$/);
}

assert.equal(probeSmiles('look', 'up'), true);
assert.equal(probeSmiles('down', 'up'), true);
assert.equal(probeSmiles('up', 'up'), false);
assert.equal(probeSmiles('idle', 'look'), false);
assert.equal(probeSmiles('look', 'down'), false);

// Provider selection and external sign-in logic.
const providers = [{ name: 'basic', displayName: 'Hermes' }, { name: 'directory', displayName: '社内名簿' }];
assert.equal(selectedPasswordProvider(providers, 'directory')?.name, 'directory');
assert.equal(selectedPasswordProvider(providers, 'missing')?.name, 'basic');
assert.equal(selectedPasswordProvider([], 'basic'), undefined);
assert.equal(externalPrimaryTarget([{ name: 'nous', displayName: 'Nous' }], 1, 'nous'), 'nous');
assert.equal(externalPrimaryTarget([{ name: 'nous', displayName: 'Nous' }], 1, 'other'), null);
assert.equal(externalPrimaryTarget([{ name: 'nous', displayName: 'Nous' }], 0, null), 'nous');
assert.equal(externalPrimaryTarget([{ name: 'a', displayName: 'A' }, { name: 'b', displayName: 'B' }], 0, null), null);

// Face cue: hidden password or token focus MUST doze; visible password wakes; errors/URL issues worry.
const cue = (o: Partial<Parameters<typeof signInFaceCue>[0]>) => signInFaceCue({
  focusedField: null, passwordVisible: false, urlStage: 'idle', authFailed: false, ...o,
});
assert.equal(cue({ focusedField: 'password', passwordVisible: false }).dozing, true);
assert.equal(cue({ focusedField: 'password', passwordVisible: false }).awake, false);
assert.equal(cue({ focusedField: 'password', passwordVisible: true }).dozing, false);
assert.equal(cue({ focusedField: 'password', passwordVisible: true }).awake, true);
assert.equal(cue({ focusedField: 'token', passwordVisible: true }).dozing, true);
assert.equal(cue({ focusedField: 'token', passwordVisible: true }).awake, false);
assert.equal(cue({ focusedField: 'token', passwordVisible: false }).dozing, true);
assert.equal(cue({ focusedField: 'user', passwordVisible: false }).dozing, false);
assert.equal(cue({ focusedField: 'server', passwordVisible: false }).dozing, false);
assert.equal(cue({}).dozing, false);
assert.equal(cue({ focusedField: 'password' }).lookMode, 'input');
assert.equal(cue({ urlStage: 'look' }).lookMode, 'scan');
assert.equal(cue({}).lookMode, null);
for (const stage of ['http', 'path', 'down'] as const) assert.equal(cue({ urlStage: stage }).worry, true, stage);
assert.equal(cue({ urlStage: 'up' }).worry, false);
assert.equal(cue({ authFailed: true }).worry, true);
assert.equal(cue({ authFailed: true, focusedField: 'password', passwordVisible: false }).dozing, true);
assert.equal(cue({}).eyeUp, 0.3); assert.equal(cue({}).eyeK, 1);
assert.deepEqual(inputLookPoint({ x: 20, y: 30 }, 0), { x: 44, y: 50 });
assert.deepEqual(inputLookPoint({ x: 20, y: 30 }, 10), { x: 134, y: 50 });
assert.deepEqual(inputLookPoint({ x: 20, y: 30 }, 999), { x: 274, y: 50 });

// Failure messages preserve existing auth guidance.
assert.equal(signInFailureMessage('password', 'auth'), 'ユーザー名かパスワードが違います。');
assert.equal(signInFailureMessage('token', 'auth'), SIGN_IN_AUTH_ERROR.token);
assert.equal(signInFailureMessage('external', 'auth'), SIGN_IN_AUTH_ERROR.external);
assert.equal(signInFailureMessage('external', 'browser'), 'ブラウザを開けませんでした。開いたままのログイン画面を閉じてから、もう一度お試しください');
assert.equal(signInFailureMessage('external', 'timeout'), 'ログインの完了を確認できませんでした。もう一度お試しください');
assert.equal(signInFailureMessage('external', 'unsupported'), 'この端末では外部ログインを利用できません');
assert.equal(signInFailureMessage('password', 'cancelled'), null);
assert.equal(signInFailureMessage('password', 'unreachable'), null);
assert.match(signInFailureMessage('password', 'other')!, /サインインできませんでした/);
assert.equal(SIGN_IN_REQUIRED, 'ユーザー名とパスワードを入力してください。');

// SetupGuide: two modes, three real steps, full onboarding prompt.
assert.deepEqual(SETUP_MODE_OPTIONS.map((o) => [o.value, o.label]), [['fresh', '新規に導入'], ['existing', '導入済み']]);
assert.equal(SETUP_STEPS.length, 3);
assert.match(SETUP_STEPS[0], /Claude Code、Codex、Cursor、Gemini CLI/);
assert.match(SETUP_STEPS[1], /URL とユーザー名/);
assert.match(SETUP_STEPS[2], /その URL でサインイン/);
assert.equal(SETUP_PROMPT_LABEL, 'PC の AI に貼る依頼文');
assert.equal(SETUP_SHARE_BUTTON, 'PC に送る');
for (const mode of ['fresh', 'existing'] as const) {
  const content = setupGuideContent(mode);
  assert.equal(content.mode, mode); assert.equal(content.steps, SETUP_STEPS);
  assert.equal(content.prompt, setupPrompt(mode));
  assert.match(content.prompt, /Hermes Gateway の Webapp listener/);
  assert.match(content.prompt, /未認証での tailscale funnel や 0\.0\.0\.0 での外部公開はしない/);
  assert.match(content.prompt, /localhost と 127\.0\.0\.1 以外では HTTPS が必須/);
  assert.match(content.prompt, /GET \/api\/status と GET \/api\/auth\/providers/);
}
assert.notEqual(setupGuideContent('fresh').prompt, setupGuideContent('existing').prompt);

// Offline states and real data only.
for (const [input, expected] of [
  [{ reason: 'auth', state: 'auth_expired' }, 'auth'],
  [{ reason: 'down', state: 'auth_expired' }, 'auth'],
  [{ reason: 'down', state: 'connecting' }, 'trying'],
  [{ reason: 'down', state: 'reconnecting' }, 'trying'],
  [{ reason: 'down', state: 'connected' }, 'back'],
  [{ reason: 'down', state: 'offline' }, 'down'],
  [{ reason: 'down', state: 'signed_out' }, 'down'],
] as const) assert.equal(offlinePhase(input), expected, JSON.stringify(input));

const now = new Date(2026, 0, 15, 12, 0);
const sameDay = new Date(2026, 0, 15, 9, 38).getTime();
const yesterday = new Date(2026, 0, 14, 21, 5).getTime();
const older = new Date(2026, 0, 3, 7, 0).getTime();
assert.equal(formatLastConnection(sameDay, now), '最後の接続　今日 9:38');
assert.equal(formatLastConnection(yesterday, now), '最後の接続　昨日 21:05');
assert.equal(formatLastConnection(older, now), '最後の接続　1/3 7:00');
assert.equal(formatLastConnection(null, now), '最後の接続　記録はありません');

const origin = 'https://my-pc.tailnet.ts.net:8444';
const down = offlineView({ phase: 'down', origin, lastConnectedAt: sameDay, now });
assert.equal(down.title, 'サーバーに接続できません');
assert.deepEqual(down.checks, [
  'この端末がネットワークに接続しているか', 'VPN（Tailscale など）がオンになっているか', 'サーバーで Hermes が動いているか',
]);
assert.equal(down.lastConnection, '最後の接続　今日 9:38');
assert.deepEqual(down.primary, { kind: 'reconnect', label: '再接続' });
assert.deepEqual(down.secondary.map((a) => [a.kind, a.label]), [['old', '前回の内容を見る'], ['server', '接続先を確認']]);
const trying = offlineView({ phase: 'trying', origin, lastConnectedAt: sameDay, now });
assert.equal(trying.title, '再接続しています');
assert.equal(trying.body, 'my-pc.tailnet.ts.net に接続しています。');
assert.deepEqual(trying.primary, { kind: 'cancel', label: 'キャンセル' });
assert.equal(offlineView({ phase: 'trying', origin: null, lastConnectedAt: null, now }).body, '接続先に接続しています。');
const back = offlineView({ phase: 'back', origin, lastConnectedAt: sameDay, now });
assert.equal(back.title, '接続が戻りました');
assert.equal(back.body, '会話とエージェントの状態を更新しました。');
assert.deepEqual(back.primary, { kind: 'back', label: 'チャットに戻る' });
const auth = offlineView({ phase: 'auth', origin, lastConnectedAt: sameDay, now });
assert.equal(auth.title, 'もう一度サインインしてください');
assert.match(auth.body, /サインインの有効期限が切れました/);
assert.deepEqual(auth.primary, { kind: 'signin', label: 'サインイン' });
assert.equal(auth.checks, undefined); assert.equal(auth.lastConnection, undefined);
assert(!JSON.stringify([down, trying, back, auth]).includes('moon.example'));
assert(!JSON.stringify([down, trying, back, auth]).includes('1.1.2'));

// Lock presentation: covered states always win over a stale celebration timer.
const base: LockPresentationInput = {
  settings: { enabled: true, grace: '0' }, locked: true, since: null, busy: false, error: '', celebrating: false,
};
const locked = lockPresentation(base);
assert.deepEqual([locked.overlay, locked.phase, locked.face, locked.title, locked.showUnlock], [true, 'locked', 'sleeping', 'ロック中', true]);
const rebackgrounded = lockPresentation({ ...base, locked: false, since: 1000, celebrating: true });
assert.deepEqual([rebackgrounded.covered, rebackgrounded.overlay, rebackgrounded.phase, rebackgrounded.face, rebackgrounded.title],
  [true, true, 'locked', 'sleeping', 'ロック中']);
const relocked = lockPresentation({ ...base, celebrating: true });
assert.deepEqual([relocked.phase, relocked.face, relocked.title], ['locked', 'sleeping', 'ロック中']);
const stillCovered = lockPresentation({ ...base, settings: null, locked: false, since: null, error: '認証できませんでした', celebrating: true });
assert.deepEqual([stillCovered.overlay, stillCovered.phase, stillCovered.showRetry, stillCovered.face],
  [true, 'error', true, 'sleeping']);
const loading = lockPresentation({ ...base, settings: null, locked: false, since: null });
assert.deepEqual([loading.covered, loading.overlay, loading.phase], [true, false, 'loading']);
const celebrating = lockPresentation({ ...base, locked: false, celebrating: true });
assert.deepEqual([celebrating.covered, celebrating.overlay, celebrating.phase, celebrating.face, celebrating.title, celebrating.showUnlock],
  [false, true, 'celebrating', 'happy', 'ロックを解除しました', false]);
const open = lockPresentation({ ...base, locked: false });
assert.deepEqual([open.covered, open.overlay, open.phase], [false, false, 'open']);
assert.equal(lockPresentation({ ...base, locked: true, error: '認証をキャンセルしました。' }).showError, true);
assert.ok(unlockCelebrationMs(true) < unlockCelebrationMs(false));

// Gate colours keep text at >= 4.5:1 in both themes.
const light = THEMES.light, dark = THEMES.dark;
assert(welcomeGround(light.bg, light.surface, false) === '#FFFFFF');
assert(welcomeGround(dark.bg, dark.surface, true) === dark.bg);
assert.equal(offlineGround(light.bg, false), '#EBEBEC');
assert.equal(offlineGround(dark.bg, true), dark.bg);
for (const entry of AGENT_PALETTE) {
  const lg = gateLockGround(entry.light, false, light.bg);
  assert.equal(lg, agentColor(entry.light, false));
  assert.ok(contrast(light.fg, lg) >= 4.5, `light lock fg on ${entry.name}: ${contrast(light.fg, lg)}`);
  const dg = gateLockGround(entry.light, true, dark.bg);
  assert.ok(contrast(dark.fg, dg) >= 4.5, `dark lock fg on ${entry.name}: ${contrast(dark.fg, dg)}`);
  assert.ok(contrast(dark.invfg, dark.inv) >= 4.5, 'dark lock button');
}
assert.ok(contrast(gateGood(false), light.surface) >= 4.5);
assert.ok(contrast(gateGood(true), dark.surface) >= 4.5);
for (const theme of [light, dark]) assert.ok(contrast(gateGood(theme.dark), theme.fill) >= 4.5);
assert.ok(contrast(light.fg, light.bg) >= 4.5 && contrast(dark.fg, dark.bg) >= 4.5);
assert.equal(GATE_GOOD.light, '#357A3C'); assert.equal(GATE_GOOD.dark, '#98C379');
for (const [name, hex] of [['signin', LEAD_FACE_LIGHT], ['guide', GUIDE_FACE_LIGHT]] as const) {
  for (const [mode, th] of [['light', light], ['dark', dark]] as const) {
    const bg = agentSurface(hex, th);
    assert.ok(contrast(th.fg, bg) >= 4.5, `${mode} ${name} fg ${contrast(th.fg, bg)}`);
    assert.ok(contrast(th.fg2, bg) >= 4.5, `${mode} ${name} fg2 ${contrast(th.fg2, bg)}`);
  }
}
for (const [mode, th] of [['light', light], ['dark', dark]] as const) {
  const bg = offlineGround(th.bg, th.dark);
  assert.ok(contrast(th.fg, bg) >= 4.5, `${mode} offline fg`);
  assert.ok(contrast(th.fg2, bg) >= 4.5, `${mode} offline fg2`);
}

// Welcome: copy and first-time/revisit branching; the PC frame stays above the copy and holds the cast.
assert.equal(WELCOME_HEADING, 'エージェントは、あなたの PC で動きます');
assert.equal(WELCOME_BODY, '接続先は、自分の Hermes だけです。Hermate 開発元のサーバーは経由しません。');
assert.deepEqual(welcomeActions(true).map((a) => [a.key, a.label]), [
  ['guide', 'PC の準備を始める'], ['signin', '準備済みの PC にサインイン'], ['demo', WELCOME_DEMO_LABEL],
]);
assert.deepEqual(welcomeActions(false).map((a) => [a.key, a.label]), [
  ['signin', 'サインイン'], ['guide', '別の PC を準備する'], ['demo', WELCOME_DEMO_LABEL],
]);
assert.equal(welcomeActions(true)[0].primary, true);
assert.equal(welcomeActions(false)[0].primary, true);
assert.equal(welcomeActions(true)[2].plain, true);
for (const [width, height, insetTop, fromIntro] of [
  [390, 500, 24, false], [390, 500, 24, true], [320, 420, 32, false], [320, 380, 32, true], [200, 160, 20, false],
] as const) {
  const layout = welcomePcLayout({ width, height, insetTop, fromIntro });
  const { box, region } = layout;
  assert.ok(box.w >= 0 && box.h >= 0, 'non-negative frame');
  if (box.h > 30) {
    assert.ok(box.x >= 0 && box.x + box.w <= width + 1e-6, `frame inside width ${width}`);
    assert.ok(box.y >= 0 && box.y + box.h + 22 <= Math.max(0, height - 16) + 1e-6, `frame above copy ${width}x${height}`);
    assert.ok(region.x0 >= box.x && region.x1 <= box.x + box.w && region.x0 < region.x1, 'region in frame x');
    assert.ok(region.y0 >= box.y && region.y1 <= box.y + box.h && region.y0 < region.y1, 'region in frame y');
  }
  if (fromIntro && height > 300) {
    const revisit = welcomePcLayout({ width, height, insetTop, fromIntro: false });
    assert.ok(layout.box.y >= revisit.box.y, 'first-time leaves room for the back button');
  }
}
// On a typical phone the PC screen is wide enough for the cast and the bottom copy never overlaps it.
{
  const { box, region } = welcomePcLayout({ width: 390, height: 500, insetTop: 24, fromIntro: true });
  assert.ok(box.y + box.h + 22 <= 484);
  assert.ok(region.x1 - region.x0 >= 200 && region.y1 - region.y0 >= 180);
}

// Ready: real count heading, heap region and ordered name reveal (reduced motion shows names immediately).
assert.equal(readyHeading(3), '3人のエージェントに接続しました');
assert.equal(readyHeading(0), '0人のエージェントに接続しました');
assert.equal(READY_LOCK_LABEL, 'アプリをロックする');
assert.equal(READY_LOCK_SUB, '開くときに、指紋か端末の PIN で確認します');
assert.equal(READY_START_LABEL, 'はじめる');
{
  const r = readyStageRegion({ width: 390, height: 520, insetTop: 24 });
  assert.equal(r.x0, 7); assert.equal(r.x1, 383); assert.equal(r.y1, 506);
  assert.ok(r.y0 >= 28 && r.y0 < r.y1);
  const compact = readyStageRegion({ width: 320, height: 160, insetTop: 40 });
  assert.ok(compact.y0 >= 0 && compact.y0 < compact.y1 && compact.x1 > compact.x0);
}
{
  const mate = { name: 'ルナ', away: false, members: undefined, x: 100, y: 200, ox: 2, oy: -1, vis: 80, R: { x: 80 } };
  assert.equal(readyNameLabel(mate, 0, 0.89), null, 'name waits for the drop to settle');
  const shown = readyNameLabel(mate, 0, 1.2)!;
  assert.equal(shown.name, 'ルナ'); assert.equal(shown.x, 102); assert.equal(shown.y, 239);
  assert.ok(Math.abs(shown.alpha - 0.9) < 1e-9); assert.equal(shown.size, 19); assert.equal(shown.maxWidth, 128);
  assert.equal(readyNameLabel(mate, 0, 0, true)!.alpha, 1, 'reduced motion names immediate');
  assert.equal(readyNameLabel({ ...mate, away: true }, 0, 2), null);
  assert.equal(readyNameLabel({ ...mate, R: { x: 20 } }, 0, 2), null);
  assert.equal(readyNameLabel({ ...mate, name: '  ' }, 0, 2), null);
  const small = readyNameLabel({ ...mate, vis: 30, members: ['a'] }, 0, 2)!;
  assert.equal(small.size, 13); assert.equal(small.y, 200 - 1 + 30 * 0.62);
}

// Paste parser: URL alone and PC AI output; strict origin-only boundary and no secret leakage.
assert.deepEqual(parseSignInPaste('https://my-pc.tailnet.ts.net'), {
  origin: 'https://my-pc.tailnet.ts.net', username: null, problem: null,
});
assert.deepEqual(parseSignInPaste('my-pc.tailnet.ts.net'), {
  origin: 'https://my-pc.tailnet.ts.net', username: null, problem: null,
});
assert.deepEqual(parseSignInPaste('http://localhost:9120'), {
  origin: 'http://localhost:9120', username: null, problem: null,
});
assert.deepEqual(parseSignInPaste('http://127.0.0.1:9120'), {
  origin: 'http://127.0.0.1:9120', username: null, problem: null,
});
assert.deepEqual(parseSignInPaste('  `https://my-pc.tailnet.ts.net/`  '), {
  origin: 'https://my-pc.tailnet.ts.net', username: null, problem: null,
});
for (const bad of [
  'https://my-pc.tailnet.ts.net/path', 'https://my-pc.tailnet.ts.net/?q=1', 'https://my-pc.tailnet.ts.net/#x',
  'https://user:pass@my-pc.tailnet.ts.net', 'https://@my-pc.tailnet.ts.net', 'ht!tp:/bad', 'ftp://my-pc.tailnet.ts.net',
]) {
  const r = parseSignInPaste(bad);
  assert.equal(r.origin, null, bad); assert.equal(r.username, null, bad); assert.equal(r.problem, 'path', bad);
}
{
  const http = parseSignInPaste('http://192.168.1.10:9120');
  assert.deepEqual(http, { origin: null, username: null, problem: 'http' });
  assert.deepEqual(parseSignInPaste('http://100.64.0.1:9120').problem, 'http');
  assert.deepEqual(parseSignInPaste('moonbase'), { origin: null, username: null, problem: null });
  assert.deepEqual(parseSignInPaste(''), { origin: null, username: null, problem: null });
}
{
  const line = '1. サーバー URL: https://my-pc.tailnet.ts.net\n2. ログイン方法とユーザー名: パスワード認証 / moonbase\n3. スマホ側の準備: Tailscale アプリをインストールし、同じ tailnet にサインイン';
  assert.deepEqual(parseSignInPaste(line), {
    origin: 'https://my-pc.tailnet.ts.net', username: 'moonbase', problem: null,
  });
  assert.deepEqual(parseSignInPaste('サーバー URL: my-pc.tailnet.ts.net\nログイン方法: パスワード認証\nユーザー名: moonbase'), {
    origin: 'https://my-pc.tailnet.ts.net', username: 'moonbase', problem: null,
  });
  assert.deepEqual(parseSignInPaste('https://my-pc.tailnet.ts.net\nユーザー名: 「moonbase」\nトークン: abc'), {
    origin: 'https://my-pc.tailnet.ts.net', username: 'moonbase', problem: null,
  });
  assert.equal(parseSignInPaste('Server URL: https://my-pc.tailnet.ts.net\nUsername: moonbase').username, 'moonbase');
  assert.equal(parseSignInPaste('https://my-pc.tailnet.ts.net\nuser: moonbase').username, 'moonbase');
  assert.equal(parseSignInPaste('https://my-pc.tailnet.ts.net\nログイン方法とユーザー名\nパスワード認証 / moonbase').username, 'moonbase');
  // A named server line with a bad URL never falls through to an unrelated docs link.
  assert.deepEqual(parseSignInPaste('サーバー URL: https://my-pc.tailnet.ts.net/api\nhttps://tailscale.com/download'), {
    origin: null, username: null, problem: 'path',
  });
  // Embedded version numbers/file names are not picked as a server.
  assert.deepEqual(parseSignInPaste('Hermes Agent 1.1.2\nログイン方法: パスワード\nユーザー名: moonbase'), {
    origin: null, username: null, problem: null,
  });
  // Usernames that are really method/password words are refused.
  assert.equal(parseSignInPaste('https://my-pc.tailnet.ts.net\nユーザー名: パスワード').username, null);
  assert.equal(parseSignInPaste('https://my-pc.tailnet.ts.net\nユーザー名: 未設定').username, null);
  assert.equal(parseSignInPaste('https://my-pc.tailnet.ts.net\nログイン方法とユーザー名: パスワード認証').username, null);
  // Passwords/tokens/URL userinfo never leak into the returned username.
  const secrets = [
    'サーバー URL: https://my-pc.tailnet.ts.net\nユーザー名: moonbase パスワード: hunter2',
    'https://my-pc.tailnet.ts.net\nパスワード: hunter2\nユーザー名: moonbase',
    'https://user:hunter2@my-pc.tailnet.ts.net\nユーザー名: moonbase',
    'https://my-pc.tailnet.ts.net\nログイン方法とユーザー名: パスワード / hunter2',
  ];
  for (const text of secrets) {
    const r = parseSignInPaste(text);
    assert.ok(!JSON.stringify(r).includes('hunter2'), text);
    if (r.origin) assert.equal(r.username, text.includes('moonbase') ? 'moonbase' : null, text);
  }
  // URL userinfo before a valid client URL is skipped; no username is leaked from it.
  assert.deepEqual(parseSignInPaste('https://user:hunter2@bad.host\nhttps://my-pc.tailnet.ts.net\nユーザー名: moonbase'), {
    origin: 'https://my-pc.tailnet.ts.net', username: 'moonbase', problem: null,
  });
  for (const value of ['host.net/path', 'host.net?q=1', 'ftp://host.net', 'alice@host.net', 'me:pw@host.net',
    'https://me(pw)@host.net', 'https://host.net?', 'https://host.net/#', 'https://host.net/..']) {
    assert.equal(parseSignInPaste(`サーバー URL: ${value}\n参考: https://example.com`).origin, null, value);
  }
  assert.equal(parseSignInPaste('Server: host.net/path 参考: https://example.com').origin, null);
  assert.equal(parseSignInPaste('Server: alice:secret@host.net See https://example.com').origin, null);
  assert.equal(parseSignInPaste('Server: host.net Docs: https://example.com').origin, 'https://host.net');
  assert.equal(parseSignInPaste('サーバー URL（オリジンのみ）\nhttps://host.net').origin, 'https://host.net');
  assert.equal(parseSignInPaste('Server:https://host.net').origin, 'https://host.net');
  assert.deepEqual(parseSignInPaste('**サーバー URL:** `https://host.net`\n**ユーザー名:** `alice`'), {
    origin: 'https://host.net', username: 'alice', problem: null,
  });
  assert.equal(parseSignInPaste('https://host.net\nログイン方法とユーザー名: basic認証 / alice').username, 'alice');
  assert.equal(parseSignInPaste(' '.repeat(31984) + 'https://host.net/invalid').origin, null);
  // Very long pasted text is bounded and still parses the URLs near the top.
  const long = `サーバー URL: https://my-pc.tailnet.ts.net\nユーザー名: moonbase\n${'x'.repeat(40_000)}`;
  assert.deepEqual(parseSignInPaste(long), { origin: 'https://my-pc.tailnet.ts.net', username: 'moonbase', problem: null });
}

console.log('gate logic: URL stages, face cue, setup guide, offline data, lock overlay and contrast passed');
