// bun poc/test-skill-inheritance.ts — skill inheritance (SKILL.md copy, state reflection, disabled preservation,
// duplicates/bundled, failures) over fakes, createSkill wrapper, and the offline demo backend; no network.
import assert from 'node:assert/strict';
import {
  createSkill, fetchSkill, fetchSkillCatalog, fetchSkillWithPath, isSkillAlreadyExistsError, SkillUnavailable,
  type SkillClient,
} from '../src/hermes/bots/skill-content-api';
import {
  formatSkillInheritanceResult, inheritSkills, SkillInheritanceError,
  type SkillInheritanceClient, type SkillInheritanceResult,
} from '../src/hermes/bots/skill-inheritance';
import { enterDemoAccount } from '../src/storage/account-data';
import { DemoBackend } from '../src/hermes/demo/backend';
import { HermesClient, isTestHttpWrite, TEST_PROFILE } from '../src/hermes/transport/client';

const sampleA = '\ufeff---\r\nname: alpha\r\ndescription: アルファの手順。\r\n---\r\n\r\n# アルファ  \r\n\r\n手順A\n';
const sampleB = '---\nname: beta\ndescription: ベータの手順。\n---\n\n# ベータ\n\n手順B\n\n';
const sampleSharedSource = '---\nname: shared\ndescription: 継承元の共有スキル。\n---\n\n# 継承元\n';
const sampleSharedExisting = '---\nname: shared\ndescription: 既存の共有スキル。\n---\n\n# 既存\n';

// ---------------------------------------------------------------- fake gateway (HTTP + RPC)
type FakeSkill = {
  name: string;
  directory?: string;
  category: string | null;
  content: string;
  enabled: boolean;
};
type FakeOptions = {
  devAttach?: boolean;
  contentErrors?: Record<string, unknown>;
  createErrors?: Record<string, unknown>;
  describeErrors?: Record<string, unknown>;
  describeErrorOn?: (profile: string, attempt: number) => unknown;
  configureError?: unknown;
  onCreateAttempt?: (profile: string, body: { name: string; content: string; category?: string }) => void;
};

function makeGateway(input: Record<string, FakeSkill[]>, options: FakeOptions = {}) {
  const profiles = new Map<string, FakeSkill[]>();
  for (const [name, skills] of Object.entries(input)) {
    profiles.set(name, skills.map((skill) => ({ ...skill })));
  }
  const httpCalls: { path: string; init?: RequestInit }[] = [];
  const rpcCalls: { method: string; params: Record<string, unknown> }[] = [];
  const created: { profile: string; body: Record<string, unknown> }[] = [];
  const describeAttempts = new Map<string, number>();

  const dirOf = (skill: FakeSkill) => skill.directory ?? skill.name;
  const catalogOf = (profile: string) => {
    const skills = profiles.get(profile) ?? [];
    const counts = new Map<string, number>();
    for (const skill of skills) counts.set(skill.name, (counts.get(skill.name) ?? 0) + 1);
    return skills.map((skill) => {
      const duplicate = (counts.get(skill.name) ?? 0) > 1;
      const name = duplicate && skill.category ? `${skill.category}/${skill.name}` : skill.name;
      return { name, description: '説明', category: skill.category, enabled: skill.enabled };
    });
  };
  const resolve = (profile: string, requested: string) => {
    const skills = profiles.get(profile) ?? [];
    const catalog = catalogOf(profile);
    const index = catalog.findIndex((row) => row.name === requested);
    if (index >= 0) return { skill: skills[index]!, catalogName: catalog[index]!.name };
    const skill = skills.find((entry) =>
      entry.name === requested
      || dirOf(entry) === requested
      || (entry.category ? `${entry.category}/${dirOf(entry)}` : dirOf(entry)) === requested);
    if (!skill) return undefined;
    const found = skills.indexOf(skill);
    return { skill, catalogName: catalog[found]!.name };
  };

  const requestJson = async <T>(path: string, init?: RequestInit): Promise<T> => {
    httpCalls.push({ path, init });
    const method = (init?.method ?? 'GET').toUpperCase();
    const [route, query] = path.split('?');
    const params = new URLSearchParams(query ?? '');
    const profile = params.get('profile') ?? 'default';
    if (route === '/api/skills' && method === 'GET') {
      if (!profiles.has(profile)) {
        throw Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: `Profile '${profile}' does not exist.` });
      }
      return catalogOf(profile) as T;
    }
    if (route === '/api/skills/content' && method === 'GET') {
      const name = params.get('name') ?? '';
      if (options.contentErrors && name in options.contentErrors) throw options.contentErrors[name];
      const found = resolve(profile, name);
      if (!found) {
        throw Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: `Skill '${name}' not found.` });
      }
      const skill = found.skill;
      const base = profile === 'default'
        ? '/home/u/.hermes/skills'
        : `/home/u/.hermes/profiles/${profile}/skills`;
      const relative = skill.category ? `${skill.category}/${dirOf(skill)}` : dirOf(skill);
      return { name, content: skill.content, path: `${base}/${relative}/SKILL.md` } as T;
    }
    if (route === '/api/skills' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        name?: unknown; content?: unknown; category?: unknown;
      };
      const name = String(body.name ?? '');
      const record: { name: string; content: string; category?: string } = {
        name, content: String(body.content ?? ''),
        ...(typeof body.category === 'string' ? { category: body.category } : {}),
      };
      options.onCreateAttempt?.(profile, record);
      if (options.createErrors && name in options.createErrors) throw options.createErrors[name];
      if (!profiles.has(profile)) {
        throw Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: `Profile '${profile}' does not exist.` });
      }
      const skills = profiles.get(profile)!;
      if (skills.some((skill) => dirOf(skill) === name || skill.name === name)) {
        throw Object.assign(Error('Gateway HTTP 400'), { status: 400, detail: `Skill '${name}' already exists.` });
      }
      skills.push({ name, directory: name, category: record.category ?? null, content: record.content, enabled: true });
      created.push({ profile, body: body as Record<string, unknown> });
      return { success: true, message: `Skill '${name}' created.` } as T;
    }
    throw Object.assign(Error('Gateway HTTP 405'), { status: 405 });
  };

  const readRpc = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    rpcCalls.push({ method, params });
    if (method !== 'profiles.describe') throw Error(`unexpected readRpc ${method}`);
    const name = String(params.name ?? '');
    const attempt = (describeAttempts.get(name) ?? 0) + 1;
    describeAttempts.set(name, attempt);
    const dynamicError = options.describeErrorOn?.(name, attempt);
    if (dynamicError) throw dynamicError;
    if (options.describeErrors && name in options.describeErrors) throw options.describeErrors[name];
    if (!profiles.has(name)) {
      throw Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: `Profile '${name}' does not exist.` });
    }
    return {
      name,
      skills: (profiles.get(name) ?? []).map((skill) => ({ name: dirOf(skill), enabled: skill.enabled !== false })),
    } as T;
  };

  const writeRpc = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    rpcCalls.push({ method, params });
    if (method !== 'profiles.configure') throw Error(`unexpected writeRpc ${method}`);
    if (options.configureError) throw options.configureError;
    const name = String(params.name ?? '');
    const disabled = new Set(Array.isArray(params.disabled_skills)
      ? params.disabled_skills.filter((value): value is string => typeof value === 'string')
      : []);
    for (const skill of profiles.get(name) ?? []) skill.enabled = !disabled.has(dirOf(skill));
    return { ok: true, applied: { skills: true } } as T;
  };

  const client: SkillInheritanceClient = {
    getSnapshot: () => ({ devAttach: !!options.devAttach }),
    requestJson,
    readRpc,
    writeRpc,
  };
  return {
    client,
    profiles,
    httpCalls,
    rpcCalls,
    created,
    describeCalls: () => rpcCalls.filter((call) => call.method === 'profiles.describe'),
    configureCalls: () => rpcCalls.filter((call) => call.method === 'profiles.configure'),
    posts: () => httpCalls.filter((call) => (call.init?.method ?? 'GET').toUpperCase() === 'POST'),
  };
}

const skill = (name: string, content: string, options: Partial<FakeSkill> = {}): FakeSkill => ({
  name, category: null, content, enabled: true, ...options,
});

// ---------------------------------------------------------------- createSkill wrapper + guard
{
  const gateway = makeGateway({ dest: [] });
  await createSkill(gateway.client, 'dest', 'new-one', sampleA, '  cat-one  ');
  assert.equal(gateway.httpCalls.length, 1);
  assert.equal(gateway.httpCalls[0]!.path, '/api/skills?profile=dest');
  assert.equal(gateway.httpCalls[0]!.init?.method, 'POST');
  assert.equal(new Headers(gateway.httpCalls[0]!.init?.headers).get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(String(gateway.httpCalls[0]!.init?.body)), {
    name: 'new-one', content: sampleA, category: 'cat-one',
  });
  await createSkill(gateway.client, 'dest', 'new-two', sampleB);
  assert.deepEqual(Object.keys(JSON.parse(String(gateway.httpCalls[1]!.init?.body))).sort(), ['content', 'name']);
  assert.deepEqual(JSON.parse(String(gateway.httpCalls[1]!.init?.body)), { name: 'new-two', content: sampleB });
  assert.equal((await fetchSkill(gateway.client, 'dest', 'new-one')).content, sampleA);
  // duplicate refusal keeps status/detail and is recognized
  await assert.rejects(createSkill(gateway.client, 'dest', 'new-one', sampleA), (error: unknown) => {
    assert(isSkillAlreadyExistsError(error), String(error));
    assert.equal((error as { status?: number }).status, 400);
    assert.match((error as { detail?: string }).detail ?? '', /already exists/);
    return true;
  });
  assert.equal(isSkillAlreadyExistsError(Object.assign(Error('Gateway HTTP 500'), { status: 500, detail: 'already exists' })), false);
  assert.equal(isSkillAlreadyExistsError(Object.assign(Error('Gateway HTTP 400'), { status: 400, detail: 'bad content' })), false);

  // non-success JSON is an error (not "unsupported")
  const badResponse: SkillClient = {
    getSnapshot: () => ({ devAttach: false }),
    requestJson: async () => ({ success: false }) as never,
  };
  await assert.rejects(createSkill(badResponse, 'dest', 'x', sampleA),
    (error: unknown) => error instanceof Error && !(error instanceof SkillUnavailable));

  // dev-attach and old-gateway route-missing map to SkillUnavailable before/without writing
  let requests = 0;
  const devAttach: SkillClient = {
    getSnapshot: () => ({ devAttach: true }),
    requestJson: async () => { requests++; return {} as never; },
  };
  await assert.rejects(createSkill(devAttach, 'dest', 'x', sampleA), SkillUnavailable);
  assert.equal(requests, 0);
  const oldGateway: SkillClient = {
    getSnapshot: () => ({ devAttach: false }),
    requestJson: async () => { requests++; throw Object.assign(Error('Gateway HTTP 405'), { status: 405 }); },
  };
  await assert.rejects(createSkill(oldGateway, 'dest', 'x', sampleA), SkillUnavailable);
  assert.equal(requests, 1);

  // test mode never allows POST /api/skills creation (transport guard unchanged)
  assert.equal(isTestHttpWrite(
    `/api/skills?profile=${TEST_PROFILE}`, 'POST', JSON.stringify({ name: 'x', content: sampleA }),
  ), false);

  // fetchSkillWithPath exposes the resolved path, null when omitted
  const withPath = await fetchSkillWithPath(gateway.client, 'dest', 'new-one');
  assert.equal(withPath.content, sampleA);
  assert.match(withPath.path ?? '', /\/skills\/cat-one\/new-one\/SKILL\.md$/);
  const noPath: SkillClient = {
    getSnapshot: () => ({ devAttach: false }),
    requestJson: async () => ({ content: sampleA }) as never,
  };
  assert.deepEqual(await fetchSkillWithPath(noPath, 'dest', 'x'), { content: sampleA, path: null });
}

// ---------------------------------------------------------------- invalid profile arguments (no request)
{
  const gateway = makeGateway({ source: [skill('a', sampleA)], dest: [] });
  for (const [input, pattern] of [
    [['', 'dest'], /継承元の Agent を指定してください/],
    [['   ', 'dest'], /継承元の Agent を指定してください/],
    [['source', ''], /継承先の Agent を指定してください/],
    [['source', '  '], /継承先の Agent を指定してください/],
    [['current', 'dest'], /current/],
    [['source', 'Current'], /current/],
    [['source', ' source '], /同じ Agent/],
    [['Source', 'source'], /同じ Agent/],
  ] as const) {
    await assert.rejects(inheritSkills(gateway.client, input[0], input[1]),
      (error: unknown) => error instanceof SkillInheritanceError && pattern.test(error.message));
  }
  assert.equal(gateway.httpCalls.length + gateway.rpcCalls.length, 0);
}

// ---------------------------------------------------------------- copy SKILL.md verbatim (directory != declared name)
{
  const gateway = makeGateway({
    source: [
      skill('alpha', sampleA, { directory: 'alpha-dir', category: 'cat-one' }),
      skill('beta', sampleB, { category: null }),
    ],
    dest: [skill('unrelated', sampleB, { category: 'misc', enabled: false })],
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 2, copied: 2, existing: 0, ambiguous: 0, failed: 0,
    stateApplied: 0, stateMatched: 2, stateFailed: 0,
  });
  const bodies = gateway.posts().map((call) => JSON.parse(String(call.init?.body)) as Record<string, unknown>);
  assert.deepEqual(bodies, [
    { name: 'alpha-dir', content: sampleA, category: 'cat-one' },
    { name: 'beta', content: sampleB },
  ]);
  for (const call of gateway.posts()) assert.equal(call.path, '/api/skills?profile=dest');
  const dest = gateway.profiles.get('dest')!;
  assert.equal(dest.find((entry) => entry.name === 'alpha-dir')?.content, sampleA, 'BOM/CRLF/trailing spaces kept');
  assert.equal(dest.find((entry) => entry.name === 'alpha-dir')?.category, 'cat-one');
  assert.equal(dest.find((entry) => entry.name === 'beta')?.content, sampleB);
  assert.equal(gateway.configureCalls().length, 0, 'unrelated disabled state needs no rewrite');
  assert.equal(dest.find((entry) => entry.name === 'unrelated')?.enabled, false);
  assert.deepEqual(result.items.map((item) => [item.name, item.directory, item.enabled, item.outcome, item.state]), [
    ['alpha', 'alpha-dir', true, 'copied', 'matched'],
    ['beta', 'beta', true, 'copied', 'matched'],
  ]);
  const text = formatSkillInheritanceResult(result);
  assert.match(text, /「source」のスキルを「dest」へ継承しました。/);
  assert.match(text, /新規 2 件 \/ 既存 0 件（内容は変更していません） \/ 曖昧な重複 0 件 \/ 失敗 0 件/);
  assert.match(text, /有効・無効: 2 件を反映/);
  assert.doesNotMatch(text, /・失敗|・曖昧な重複|反映できず/);
}

// ---------------------------------------------------------------- bundled/existing content kept, state reflected, disabled merged
{
  const gateway = makeGateway({
    source: [
      skill('shared', sampleSharedSource, { enabled: false }),
      skill('added', sampleA, { category: 'cat' }),
    ],
    dest: [
      skill('shared', sampleSharedExisting, { enabled: true }),
      skill('unrelated-off', sampleB, { category: 'misc', enabled: false }),
      skill('unrelated-on', sampleB, { category: 'misc', enabled: true }),
    ],
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 2, copied: 1, existing: 1, ambiguous: 0, failed: 0,
    stateApplied: 1, stateMatched: 1, stateFailed: 0,
  });
  assert.deepEqual(gateway.posts().map((call) => JSON.parse(String(call.init?.body)).name), ['added']);
  const dest = gateway.profiles.get('dest')!;
  assert.equal(dest.find((entry) => entry.name === 'shared')?.content, sampleSharedExisting, 'content not overwritten');
  assert.equal(dest.find((entry) => entry.name === 'shared')?.enabled, false);
  assert.equal(dest.find((entry) => entry.name === 'added')?.enabled, true);
  assert.equal(dest.find((entry) => entry.name === 'unrelated-off')?.enabled, false);
  assert.equal(dest.find((entry) => entry.name === 'unrelated-on')?.enabled, true);
  assert.deepEqual(gateway.configureCalls(), [{
    method: 'profiles.configure',
    params: { name: 'dest', disabled_skills: ['shared', 'unrelated-off'] },
  }]);
  assert.deepEqual(result.items.map((item) => [item.name, item.outcome, item.state, item.enabled]), [
    ['shared', 'existing', 'applied', false],
    ['added', 'copied', 'matched', true],
  ]);
  const text = formatSkillInheritanceResult(result);
  assert.match(text, /新規 1 件 \/ 既存 1 件（内容は変更していません） \/ 曖昧な重複 0 件 \/ 失敗 0 件/);
  assert.match(text, /有効・無効: 2 件を反映（変更 1 件）/);
}
// enabled source re-enables an existing destination skill while preserving another disabled one
{
  const gateway = makeGateway({
    source: [skill('shared', sampleSharedSource, { enabled: true })],
    dest: [
      skill('shared', sampleSharedExisting, { enabled: false }),
      skill('keep-off', sampleB, { enabled: false }),
    ],
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 1, copied: 0, existing: 1, ambiguous: 0, failed: 0,
    stateApplied: 1, stateMatched: 0, stateFailed: 0,
  });
  assert.deepEqual(gateway.configureCalls()[0]!.params, { name: 'dest', disabled_skills: ['keep-off'] });
  const dest = gateway.profiles.get('dest')!;
  assert.equal(dest.find((entry) => entry.name === 'shared')?.enabled, true);
  assert.equal(dest.find((entry) => entry.name === 'keep-off')?.enabled, false);
  assert.equal(dest.find((entry) => entry.name === 'shared')?.content, sampleSharedExisting);
}

// ---------------------------------------------------------------- duplicates: source, destination, bundled race
{
  const gateway = makeGateway({
    source: [
      skill('dup', sampleA, { category: 'cat-a', enabled: true }),
      skill('dup', sampleB, { category: 'cat-b', enabled: false }),
    ],
    dest: [],
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 2, copied: 0, existing: 0, ambiguous: 2, failed: 0,
    stateApplied: 0, stateMatched: 0, stateFailed: 0,
  });
  assert.equal(gateway.posts().length, 0);
  assert.equal(gateway.configureCalls().length, 0);
  assert.deepEqual(result.items.map((item) => [item.name, item.directory, item.enabled, item.outcome, item.state]), [
    ['cat-a/dup', 'dup', null, 'ambiguous', 'skipped'],
    ['cat-b/dup', 'dup', null, 'ambiguous', 'skipped'],
  ]);
  const text = formatSkillInheritanceResult(result);
  assert.match(text, /継承できませんでした/);
  assert.match(text, /曖昧な重複 2 件/);
  assert.match(text, /・曖昧な重複: cat-a\/dup/);
  assert.match(text, /・曖昧な重複: cat-b\/dup/);
}
{
  const gateway = makeGateway({
    source: [skill('dup', sampleA, { category: 'source', enabled: true })],
    dest: [
      skill('dup', sampleSharedSource, { category: 'd1', enabled: true }),
      skill('dup', sampleSharedExisting, { category: 'd2', enabled: true }),
    ],
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 1, copied: 0, existing: 0, ambiguous: 1, failed: 0,
    stateApplied: 0, stateMatched: 0, stateFailed: 0,
  });
  assert.equal(gateway.posts().length, 0);
  assert.equal(gateway.configureCalls().length, 0);
  assert.equal(gateway.profiles.get('dest')![0]!.content, sampleSharedSource);
  assert.equal(gateway.profiles.get('dest')![1]!.content, sampleSharedExisting);
  assert.match(result.items[0]!.message ?? '', /継承先に同名のスキルが複数/);
}
// hidden/bundled same name surfaces as 400 already exists: refresh uniquely maps it and applies state
{
  let gateway!: ReturnType<typeof makeGateway>;
  gateway = makeGateway({
    source: [skill('bundled', sampleSharedSource, { enabled: true })],
    dest: [],
  }, {
    onCreateAttempt: (profile, body) => {
      if (profile === 'dest' && body.name === 'bundled') {
        gateway.profiles.get('dest')!.push(skill('bundled', sampleSharedExisting, { enabled: false }));
      }
    },
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 1, copied: 0, existing: 1, ambiguous: 0, failed: 0,
    stateApplied: 1, stateMatched: 0, stateFailed: 0,
  });
  assert.equal(gateway.describeCalls().filter((call) => call.params.name === 'dest').length, 2,
    'initial + refresh after already exists');
  assert.equal(gateway.configureCalls().length, 1);
  const dest = gateway.profiles.get('dest')!;
  assert.equal(dest.length, 1);
  assert.equal(dest[0]!.content, sampleSharedExisting, 'bundled content kept');
  assert.equal(dest[0]!.enabled, true, 'state reflected');
  assert.match(formatSkillInheritanceResult(result), /新規 0 件 \/ 既存 1 件/);
}

// ---------------------------------------------------------------- final re-read merges concurrent unrelated changes
{
  let gateway!: ReturnType<typeof makeGateway>;
  gateway = makeGateway({
    source: [skill('added', sampleA, { enabled: false })],
    dest: [
      skill('unrelated', sampleB, { enabled: true }),
      skill('keep-off', sampleB, { enabled: false }),
    ],
  }, {
    onCreateAttempt: (profile, body) => {
      if (profile === 'dest' && body.name === 'added') {
        gateway.profiles.get('dest')!.find((entry) => entry.name === 'unrelated')!.enabled = false;
      }
    },
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 1, copied: 1, existing: 0, ambiguous: 0, failed: 0,
    stateApplied: 1, stateMatched: 0, stateFailed: 0,
  });
  assert.equal(gateway.describeCalls().filter((call) => call.params.name === 'dest').length, 2,
    'initial + final re-read before configure');
  assert.deepEqual(gateway.configureCalls(), [{
    method: 'profiles.configure',
    params: { name: 'dest', disabled_skills: ['added', 'keep-off', 'unrelated'] },
  }]);
  const dest = gateway.profiles.get('dest')!;
  assert.equal(dest.find((entry) => entry.name === 'unrelated')?.enabled, false,
    'unrelated skill disabled during create is kept');
  assert.equal(dest.find((entry) => entry.name === 'keep-off')?.enabled, false);
  assert.equal(dest.find((entry) => entry.name === 'added')?.enabled, false);
  assert.equal(result.items[0]!.state, 'applied');
}

// Changing accounts during a copy must stop before the next document or state write.
{
  let restore: (() => void) | undefined;
  const gateway = makeGateway({ source: [skill('first', sampleA, { enabled: false }), skill('second', sampleB)], dest: [] }, {
    onCreateAttempt: () => { restore = enterDemoAccount(); },
  });
  try {
    await assert.rejects(inheritSkills(gateway.client, 'source', 'dest'), /接続先が変わった/);
    assert.equal(gateway.posts().length, 1);
    assert.equal(gateway.configureCalls().length, 0);
  } finally {
    restore?.();
  }
}

// ---------------------------------------------------------------- final re-read failure skips state without stale write
{
  const gateway = makeGateway({
    source: [skill('shared', sampleSharedSource, { enabled: false })],
    dest: [
      skill('shared', sampleSharedExisting, { enabled: true }),
      skill('keep-off', sampleB, { enabled: false }),
    ],
  }, {
    describeErrorOn: (profile, attempt) => (profile === 'dest' && attempt === 2
      ? Object.assign(Error('Gateway HTTP 500'), { status: 500, detail: 'describe locked' })
      : undefined),
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 1, copied: 0, existing: 1, ambiguous: 0, failed: 0,
    stateApplied: 0, stateMatched: 0, stateFailed: 0,
  });
  assert.equal(gateway.configureCalls().length, 0, 'never writes the stale disabled set');
  assert.equal(gateway.describeCalls().filter((call) => call.params.name === 'dest').length, 2,
    'initial + failed final re-read');
  const item = result.items[0]!;
  assert.equal(item.outcome, 'existing');
  assert.equal(item.state, 'skipped');
  assert.match(item.message ?? '', /再取得できませんでした/);
  assert.match(item.message ?? '', /describe locked/);
  const dest = gateway.profiles.get('dest')!;
  assert.equal(dest.find((entry) => entry.name === 'shared')?.enabled, true, 'destination untouched');
  assert.equal(dest.find((entry) => entry.name === 'keep-off')?.enabled, false);
  const text = formatSkillInheritanceResult(result);
  assert.match(text, /有効・無効: スキップ 1 件/);
  assert.match(text, /・有効・無効をスキップ: shared .*describe locked/);
}

// ---------------------------------------------------------------- new conflict/disappearance at final re-read is skipped
{
  let conflictGateway!: ReturnType<typeof makeGateway>;
  conflictGateway = makeGateway({
    source: [skill('shared', sampleSharedSource, { enabled: false }), skill('added', sampleA)],
    dest: [
      skill('shared', sampleSharedExisting, { enabled: true }),
      skill('keep-off', sampleB, { enabled: false }),
    ],
  }, {
    onCreateAttempt: (profile, body) => {
      if (profile === 'dest' && body.name === 'added') {
        conflictGateway.profiles.get('dest')!.push(skill('shared', sampleB, { category: 'dup', enabled: false }));
      }
    },
  });
  const conflict = await inheritSkills(conflictGateway.client, 'source', 'dest');
  assert.equal(conflictGateway.configureCalls().length, 0);
  const conflictShared = conflict.items.find((item) => item.directory === 'shared')!;
  assert.equal(conflictShared.outcome, 'existing');
  assert.equal(conflictShared.state, 'skipped');
  assert.match(conflictShared.message ?? '', /同名のスキルが複数/);
  assert.equal(conflict.items.find((item) => item.directory === 'added')?.state, 'matched');
  assert.match(formatSkillInheritanceResult(conflict), /・有効・無効をスキップ: shared/);

  let vanishedGateway!: ReturnType<typeof makeGateway>;
  vanishedGateway = makeGateway({
    source: [skill('shared', sampleSharedSource, { enabled: false }), skill('added', sampleA)],
    dest: [
      skill('shared', sampleSharedExisting, { enabled: true }),
      skill('keep-off', sampleB, { enabled: false }),
    ],
  }, {
    onCreateAttempt: (profile, body) => {
      if (profile === 'dest' && body.name === 'added') {
        const dest = vanishedGateway.profiles.get('dest')!;
        dest.splice(dest.findIndex((entry) => entry.name === 'shared'), 1);
      }
    },
  });
  const vanished = await inheritSkills(vanishedGateway.client, 'source', 'dest');
  assert.equal(vanishedGateway.configureCalls().length, 0);
  const vanishedShared = vanished.items.find((item) => item.directory === 'shared')!;
  assert.equal(vanishedShared.state, 'skipped');
  assert.match(vanishedShared.message ?? '', /見つからない/);
  assert.match(formatSkillInheritanceResult(vanished), /・有効・無効をスキップ: shared/);
}

// ---------------------------------------------------------------- empty source
{
  const gateway = makeGateway({ source: [], dest: [skill('existing', sampleA)] });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.equal(result.summary.total, 0);
  assert.equal(result.items.length, 0);
  assert.equal(gateway.configureCalls().length, 0);
  assert.equal(formatSkillInheritanceResult(result), '「source」から「dest」へ継承できるスキルはありませんでした。');
}

// ---------------------------------------------------------------- read/create/configure failures are counted
{
  const gateway = makeGateway({
    source: [skill('good', sampleA), skill('broken', sampleB)],
    dest: [],
  }, {
    contentErrors: {
      broken: Object.assign(Error('Gateway HTTP 404'), { status: 404, detail: "Skill 'broken' has no SKILL.md." }),
    },
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 2, copied: 1, existing: 0, ambiguous: 0, failed: 1,
    stateApplied: 0, stateMatched: 1, stateFailed: 0,
  });
  const broken = result.items.find((item) => item.name === 'broken')!;
  assert.equal(broken.outcome, 'failed');
  assert.equal(broken.state, 'skipped');
  assert.match(broken.message ?? '', /SKILL\.md がありません/);
  const text = formatSkillInheritanceResult(result);
  assert.match(text, /新規 1 件 \/ 既存 0 件（内容は変更していません） \/ 曖昧な重複 0 件 \/ 失敗 1 件/);
  assert.match(text, /・失敗: broken/);
  assert.doesNotMatch(text, /・失敗: good/);
}
{
  const gateway = makeGateway({
    source: [skill('one', sampleA), skill('two', sampleB)],
    dest: [],
  }, {
    createErrors: {
      two: Object.assign(Error('Gateway HTTP 500'), { status: 500, detail: 'disk full' }),
    },
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 2, copied: 1, existing: 0, ambiguous: 0, failed: 1,
    stateApplied: 0, stateMatched: 1, stateFailed: 0,
  });
  const two = result.items.find((item) => item.name === 'two')!;
  assert.equal(two.outcome, 'failed');
  assert.match(two.message ?? '', /disk full/);
  assert.equal(gateway.profiles.get('dest')!.some((entry) => entry.name === 'two'), false);
  assert.match(formatSkillInheritanceResult(result), /・失敗: two/);
}
{
  const gateway = makeGateway({
    source: [skill('off', sampleA, { enabled: false })],
    dest: [],
  }, {
    configureError: Object.assign(Error('Gateway HTTP 500'), { status: 500, detail: 'config locked' }),
  });
  const result = await inheritSkills(gateway.client, 'source', 'dest');
  assert.deepEqual(result.summary, {
    total: 1, copied: 1, existing: 0, ambiguous: 0, failed: 0,
    stateApplied: 0, stateMatched: 0, stateFailed: 1,
  });
  assert.equal(result.items[0]!.outcome, 'copied');
  assert.equal(result.items[0]!.state, 'failed');
  assert.match(result.items[0]!.message ?? '', /config locked/);
  assert.equal(gateway.profiles.get('dest')![0]!.enabled, true, 'state failure does not hide created content');
  const text = formatSkillInheritanceResult(result);
  assert.match(text, /有効・無効: 反映できず 1 件/);
  assert.match(text, /・有効・無効の反映に失敗: off/);
}

// ---------------------------------------------------------------- source/destination load errors reject in Japanese
{
  const dev = makeGateway({ source: [skill('a', sampleA)], dest: [] }, { devAttach: true });
  await assert.rejects(inheritSkills(dev.client, 'source', 'dest'),
    (error: unknown) => error instanceof SkillInheritanceError && /対応していません/.test(error.message));
  assert.equal(dev.httpCalls.length + dev.rpcCalls.length, 0);

  const missing = makeGateway({ dest: [] });
  await assert.rejects(inheritSkills(missing.client, 'missing', 'dest'), (error: unknown) => {
    assert(error instanceof SkillInheritanceError);
    assert.match(error.message, /継承元の Agent「missing」が見つかりません/);
    assert.match(error.message, /does not exist/);
    return true;
  });

  const describeFail = makeGateway({
    source: [skill('a', sampleA)], dest: [],
  }, {
    describeErrors: { dest: Object.assign(Error('Gateway HTTP 500'), { status: 500, detail: 'describe exploded' }) },
  });
  await assert.rejects(inheritSkills(describeFail.client, 'source', 'dest'), (error: unknown) => {
    assert(error instanceof SkillInheritanceError);
    assert.match(error.message, /継承先の Agent「dest」のスキル情報を読み込めませんでした/);
    assert.match(error.message, /describe exploded/);
    return true;
  });
  const badDescribe = makeGateway({ source: [skill('a', sampleA)], dest: [] });
  const badRpcClient: SkillInheritanceClient = {
    ...badDescribe.client,
    readRpc: async () => ({ skills: 'nope' }) as never,
  };
  await assert.rejects(inheritSkills(badRpcClient, 'source', 'dest'),
    (error: unknown) => error instanceof SkillInheritanceError && /Invalid profiles\.describe response/.test(error.message));
}

// ---------------------------------------------------------------- real demo backend: actually inherits skills
{
  const storage = { load: async () => null, save: async () => {}, clear: async () => {} };
  const backend = new DemoBackend();
  const client = new HermesClient({ storage });
  await client.startDemo(backend);

  // destination has an unrelated disabled skill; source disables one existing + one created skill
  await client.writeRpc('profiles.configure', { name: 'research-bot', disabled_skills: ['observation-log'] });
  await client.writeRpc('profiles.configure', { name: 'default', disabled_skills: ['demo-notes', 'reading-aloud'] });
  const beforeResearchNotes = (await fetchSkill(client, 'research-bot', 'demo-notes')).content;
  const beforeResearchLog = (await fetchSkill(client, 'research-bot', 'observation-log')).content;
  const beforeSourceNotes = (await fetchSkill(client, 'default', 'demo-notes')).content;
  const beforeLibrary = (await fetchSkill(client, 'default', 'library-guide')).content;
  const beforeReading = (await fetchSkill(client, 'default', 'reading-aloud')).content;
  const beforeClosed = (await fetchSkill(client, 'default', 'closed-stack-map')).content;

  await client.writeRpc('profiles.create', { name: 'new-agent', description: '案内役', soul: '丁寧に案内' });
  assert.equal((await inheritSkills(client, 'default', 'new-agent')).summary.copied, 4);
  const created = (await client.refreshProfiles()).find((row) => row.name === 'new-agent');
  assert.equal(created?.canonical_session?.id, 'bot-new-agent');
  assert.equal(created?.skill_count, 4);
  assert.equal((await fetchSkill(client, 'new-agent', 'library-guide')).content, beforeLibrary);
  assert.ok(!new DemoBackend().profiles.some((row) => row.name === 'new-agent'));

  const result = await inheritSkills(client, 'default', 'research-bot');
  assert.deepEqual(result.summary, {
    total: 4, copied: 3, existing: 1, ambiguous: 0, failed: 0,
    stateApplied: 2, stateMatched: 2, stateFailed: 0,
  });
  assert.deepEqual(result.items.map((item) => [item.name, item.outcome, item.state, item.enabled]), [
    ['demo-notes', 'existing', 'applied', false],
    ['library-guide', 'copied', 'matched', true],
    ['reading-aloud', 'copied', 'applied', false],
    ['closed-stack-map', 'copied', 'matched', true],
  ]);
  // existing destination content untouched; source content not modified by inheritance
  assert.equal((await fetchSkill(client, 'research-bot', 'demo-notes')).content, beforeResearchNotes);
  assert.notEqual(beforeResearchNotes, beforeSourceNotes);
  assert.equal((await fetchSkill(client, 'default', 'demo-notes')).content, beforeSourceNotes);
  assert.equal((await fetchSkill(client, 'research-bot', 'observation-log')).content, beforeResearchLog);
  // created skills received exact source SKILL.md
  assert.equal((await fetchSkill(client, 'research-bot', 'library-guide')).content, beforeLibrary);
  assert.equal((await fetchSkill(client, 'research-bot', 'reading-aloud')).content, beforeReading);
  assert.equal((await fetchSkill(client, 'research-bot', 'closed-stack-map')).content, beforeClosed);
  // catalog carries the categories used by create (source categories: events vs library)
  const catalog = await fetchSkillCatalog(client, 'research-bot');
  assert.deepEqual(catalog.find((row) => row.name === 'library-guide')?.category, 'library');
  assert.deepEqual(catalog.find((row) => row.name === 'reading-aloud')?.category, 'events');
  assert.deepEqual(catalog.find((row) => row.name === 'closed-stack-map')?.category, 'library');
  // enabled/disabled state reflected per profile and unrelated disabled skill preserved
  const described = await client.readRpc<{ skills?: { name: string; enabled?: boolean }[] }>(
    'profiles.describe', { name: 'research-bot' },
  );
  const enabledOf = (name: string) => described.skills?.find((row) => row.name === name)?.enabled;
  assert.equal(enabledOf('demo-notes'), false);
  assert.equal(enabledOf('library-guide'), true);
  assert.equal(enabledOf('reading-aloud'), false);
  assert.equal(enabledOf('closed-stack-map'), true);
  assert.equal(enabledOf('observation-log'), false);
  assert.equal(enabledOf('comet-tracker'), true);
  const sourceDescribed = await client.readRpc<{ skills?: { name: string; enabled?: boolean }[] }>(
    'profiles.describe', { name: 'default' },
  );
  assert.equal(sourceDescribed.skills?.find((row) => row.name === 'demo-notes')?.enabled, false);
  assert.equal(sourceDescribed.skills?.find((row) => row.name === 'library-guide')?.enabled, true);

  const text = formatSkillInheritanceResult(result);
  assert.match(text, /「default」のスキルを「research-bot」へ継承しました。/);
  assert.match(text, /新規 3 件 \/ 既存 1 件（内容は変更していません） \/ 曖昧な重複 0 件 \/ 失敗 0 件/);
  assert.match(text, /有効・無効: 4 件を反映（変更 2 件）/);

  // demo POST /api/skills directly via createSkill: creates, returns 400 already exists, validates content
  const extraContent = '---\nname: demo-extra\ndescription: デモ用の追加スキル。\n---\n\n# 追加\n\n手順。';
  await createSkill(client, 'research-bot', 'demo-extra', extraContent, 'extra');
  assert.equal((await fetchSkill(client, 'research-bot', 'demo-extra')).content, extraContent);
  assert.equal((await fetchSkillCatalog(client, 'research-bot')).find((row) => row.name === 'demo-extra')?.category, 'extra');
  await assert.rejects(createSkill(client, 'research-bot', 'demo-extra', extraContent), (error: unknown) => {
    assert(isSkillAlreadyExistsError(error));
    assert.equal((error as { status?: number }).status, 400);
    assert.match((error as { detail?: string }).detail ?? '', /already exists/);
    return true;
  });
  await assert.rejects(createSkill(client, 'research-bot', 'bad-extra', 'frontmatter なし'), (error: unknown) => {
    assert.equal((error as { status?: number }).status, 400);
    assert.match((error as { detail?: string }).detail ?? '', /YAML frontmatter/);
    return true;
  });
  client.stopDemo();
}

console.log('skill inheritance: copy, state/disabled merge, duplicates/bundled, errors and demo OK');
