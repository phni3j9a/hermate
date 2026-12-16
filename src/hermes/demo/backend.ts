// One disposable gateway per visit. No native modules, storage or transport fallback.
import type { GatewayEvent } from '../vendor/json-rpc-gateway';
import type { CanonicalSnapshot } from '../vendor/gateway-contract.generated';
import { bots, conversation, fixtures, jobName, model, now, provider, runtime, type Conversation } from './data';

export const DEMO_UNAVAILABLE = 'デモモードでは利用できません';
const unavailable = (): never => { throw Error(DEMO_UNAVAILABLE); };
const summary = (c: Conversation) => ({
  id: c.id, resolved_id: c.id, session_id: c.id, title: c.title, model: c.model, source: c.id === 'demo-run' ? 'cron' : 'gui',
  last_active: c.messages.at(-1)?.timestamp ?? c.started_at, started_at: c.started_at, message_count: c.messages.length,
  preview: c.messages.at(-1)?.text ?? '', pinned: c.pinned, archived: c.archived, running: !!(c.prompt || c.admission),
  runtime_revision: c.revision, runtime_generation: c.generation,
});

function demoLimits() {
  const at = Date.now(), reset = (minutes: number) => new Date(at + minutes * 60000).toISOString();
  const session = { label: 'Session', used_percent: 61, resets_at: reset(130) };
  const weekly = { label: 'Weekly', used_percent: 43, resets_at: reset(4740) };
  return [
    { name: 'Moon Demo', slug: provider, authenticated: true, is_current: true, models: [model, 'Luna Plus'],
      usage: { windows: [session, weekly] } },
    { name: 'Anthropic Demo', slug: 'anthropic-demo', authenticated: true, models: ['Opus', 'Sonnet'],
      usage: { windows: [weekly, { label: 'Opus week', scope: 'model', used_percent: 100, resets_at: reset(960) }] },
      limit: { scope: 'models', models: { Opus: reset(960) } } },
    { name: 'Codex Demo', slug: 'codex-demo', authenticated: true, usage: { accounts: [
      { id: 'demo-a', label: '個人', state: 'ready', windows: [{ ...session, used_percent: 84 }, weekly] },
      { id: 'demo-b', label: '仕事', state: 'limited', windows: [{ ...session, used_percent: 100 }], resets_at: reset(130) },
      { id: 'demo-c', state: 'unknown' }, { id: 'demo-d', state: 'unavailable' },
    ] } },
    { name: 'Nous Demo', slug: 'nous-demo', authenticated: true, plan_usage: { kind: 'usage_window', plan: 'Pro', credits_pay: true,
      gauges: [{ label: 'week', style: 'bar', left_fraction: 0.09, resets_at_ms: at + 86400000 },
        { label: 'month', style: 'bar', left_fraction: 0.58, resets_at_ms: at + 12 * 86400000 }] } },
  ];
}
function demoStats() {
  const captured_at = Date.now();
  return { provider, rate_limit: { provider, captured_at,
    requests_min: { limit: 60, remaining: 53, reset_seconds: 45 }, requests_hour: { limit: 600, remaining: 512, reset_seconds: 2100 },
    tokens_min: { limit: 30000, remaining: 23800, reset_seconds: 45 }, tokens_hour: { limit: 300000, remaining: 197000, reset_seconds: 2100 } },
    plan_gauge: { id: 'week', label: 'Weekly', used_bp: 4300, resets_at_ms: captured_at + 4740 * 60000 } };
}

export class DemoBackend {
  readonly runtime = runtime;
  private chats = fixtures();
  private serial = 0;
  private timers = new Map<string, ReturnType<typeof setInterval>>();
  private unread = true;
  private run = summary(this.chat('demo-run'));
  private job = { id: 'demo-morning', profile: 'daily-helper', name: jobName, enabled: true, state: 'scheduled',
    schedule: { kind: 'cron', expr: '0 8 * * *' }, prompt: '予定をまとめて。', last_status: 'ok',
    last_run_at: this.run.last_active, next_run_at: this.run.last_active + 86400 };
  dispatch: (event: GatewayEvent) => void = () => {};

  get profiles() {
    return bots.map(([name, display_name, description]) => ({ name, display_name, description, path: `demo/profiles/${name}`,
      model, provider, is_default: name === 'default', skill_count: 1, canonical_session: summary(this.chat('bot-' + name)) }));
  }
  dispose() {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
    this.dispatch = () => {};
  }
  private chat(id: unknown) {
    return this.chats.get(String(id)) ?? unavailable();
  }
  private list(profile: string) {
    return [...this.chats.values()].filter(c => c.profile === profile);
  }
  private snapshot(c: Conversation): CanonicalSnapshot {
    return { session_id: c.id, stored_session_id: c.id, subscription_id: 'sub-' + c.id, messages: [...c.messages],
      message_count: c.messages.length, running: !!(c.prompt || c.admission), authority_epoch: 1, replay_epoch: 'demo',
      last_sequence: c.seq, revision: c.revision, execution_generation: c.generation, pending: [], prompts: c.prompt ? [c.prompt] : [],
      info: { desktop_protocol: 'hermes-gateway-v1', title: c.title, model: c.model, provider, context_length: 8192 } };
  }
  private emit(c: Conversation, event: GatewayEvent) {
    this.dispatch({ session_id: c.id, profile: c.profile, seq: ++c.seq, execution_generation: c.generation,
      admission_id: c.admission || undefined, ...event });
  }
  private finish(c: Conversation, text: string, status: 'complete' | 'interrupted' = 'complete') {
    clearInterval(this.timers.get(c.id));
    this.timers.delete(c.id);
    c.append('assistant', text);
    const admission_id = c.admission || undefined;
    c.admission = '';
    this.emit(c, { type: 'session.usage', payload: { ...demoStats(), context_tokens: 128, context_length: 8192 } });
    this.emit(c, { type: 'message.complete', admission_id, payload: { text, status } });
    this.emit(c, { type: 'sessions.changed' });
  }
  private submit(c: Conversation, text: string, submission: string) {
    if (c.prompt || c.admission) throw Error('進行中の操作が終わってから送信してください');
    c.generation++;
    c.admission = 'turn-' + ++this.serial;
    c.append('user', text, submission);
    if (!c.title) c.title = text.slice(0, 32);
    const parts = ['メッセージを', '受け取りました。', '\n\nこれは', 'オフラインの', 'デモ返信です。', '会話は', 'デモを終了すると', '消えます。'];
    // Let the admission receipt reach both chat reducers before the first event.
    let i = 0;
    this.timers.set(c.id, setInterval(() => {
      if (!i) {
        this.emit(c, { type: 'session.title', payload: { session_id: c.id, title: c.title } });
        this.emit(c, { type: 'message.start', payload: {} });
      }
      if (i < parts.length) this.emit(c, { type: 'message.delta', payload: { text: parts[i++] } });
      else this.finish(c, parts.join(''));
    }, 120));
    return { status: 'started', admission_id: c.admission, execution_generation: c.generation };
  }
  rpc(method: string, p: Record<string, unknown> = {}): unknown {
    const profile = String(p.profile ?? 'default');
    const chat = () => this.chat(p.session_id);
    switch (method) {
      case 'runtime.describe': return runtime;
      case 'profiles.list': return { profiles: this.profiles };
      case 'profiles.describe': return { name: p.name, description: this.profiles.find(b => b.name === p.name)?.description,
        model: { default: model, provider }, skills: [{ name: 'demo-notes', enabled: true }],
        toolsets: [{ name: 'demo-calendar', label: '架空のカレンダー', enabled: true, tool_count: 1 }], mcp_servers: [] };
      case 'profiles.get_asset': return { data: null };
      case 'session.list': return { sessions: this.list(profile).filter(c => p.include_hidden || !c.hidden).map(summary) };
      case 'session.create': {
        const c = conversation('demo-new-' + ++this.serial, String(p.title ?? ''), [], profile, !!p.hidden);
        if (typeof p.model === 'string') c.model = p.model;
        this.chats.set(c.id, c);
        return this.snapshot(c);
      }
      case 'session.resume': return this.snapshot(chat());
      case 'session.detach': return { ok: true };
      case 'session.transcript': return { session_id: p.session_id, rows: [...chat().messages], next_cursor: null, reset: false };
      case 'session.mutate': {
        const c = chat(), data = p.payload as Record<string, unknown>;
        switch (p.operation) {
          case 'rename':
            c.title = String(data.title);
            this.emit(c, { type: 'session.title', payload: { session_id: c.id, title: c.title } });
            break;
          case 'archive': c.archived = !!data.archived; break;
          case 'sidebar': c.pinned = !!data.pinned; break;
          case 'model': c.model = String(data.model); break;
          case 'delete':
            if (c.hidden || c.admission || c.prompt) return unavailable();
            this.chats.delete(c.id);
            break;
          default: return unavailable();
        }
        c.revision++;
        this.emit(c, { type: 'sessions.changed' });
        return { ...summary(c), revision: c.revision };
      }
      case 'prompt.submit': return this.submit(chat(), String(p.text), String(p.submission_id));
      case 'session.interrupt': {
        const c = chat();
        if (!c.admission || c.generation !== p.execution_generation) return unavailable();
        this.finish(c, '返信を停止しました。', 'interrupted');
        return { ok: true };
      }
      case 'session.active_list': return { sessions: this.list(profile).filter(c => c.prompt || c.admission)
        .map(c => ({ ...summary(c), status: c.prompt ? 'waiting' : 'streaming' })) };
      case 'approval.pending': {
        const prompt = chat().prompt;
        return { approvals: prompt ? [{ ...prompt, request_id: prompt.prompt_id }] : [] };
      }
      case 'approval.respond': {
        const c = chat(), prompt = c.prompt;
        if (!prompt || p.prompt_id !== prompt.prompt_id || p.execution_generation !== c.generation)
          return { status: 'already_resolved', prompt_id: p.prompt_id };
        if (p.choice !== 'once' && p.choice !== 'deny') return unavailable();
        c.prompt = null;
        this.emit(c, { type: 'approval.settled', payload: { prompt_id: prompt.prompt_id } });
        this.finish(c, p.choice === 'deny' ? '予定の追加を取りやめました。' : '架空のカレンダーに星見会を追加しました。');
        return { status: 'resolved', prompt_id: p.prompt_id };
      }
      case 'inbox.list': return { items: profile === this.job.profile ? [{ session_id: this.run.id, job_id: this.job.id,
        job_name: jobName, delivered_at: this.run.last_active, preview: this.run.preview, unread: this.unread, running: false }] : [],
        unread_count: Number(profile === this.job.profile && this.unread) };
      case 'inbox.read': this.unread = !p.read; return { session_id: p.session_id, read: !this.unread };
      case 'projects.list': return { projects: [] };
      case 'projects.for_cwd': return { project: null };
      case 'commands.catalog': return { pairs: [], commands: {} };
      case 'complete.slash': return { items: [] };
      case 'config.get': return { value: 'medium' };
      case 'model.options': return { model: p.session_id ? chat().model : model, provider, providers: demoLimits() };
      case 'session.stats': return { model: chat().model, ...demoStats() };
      case 'session.context_breakdown': return { categories: [], context_max: 8192, context_used: 128, estimated_total: 128,
        context_estimated: true, context_percent: 1.56, context_source: 'demo', model: chat().model };
      case 'groups.list': return { rooms: [], next_offset: null };
      case 'groups.capabilities': return { seatable_profiles: bots.map(([name]) => name) };
      case 'vault.list': return { items: [{ id: 'demo-login', label: '月面図書館', kind: 'login', identifier: 'demo', backend: 'local' },
        { id: 'demo-address', label: '月面基地', kind: 'address', backend: 'local' }] };
      case 'vault.sources': return { sources: [{ name: 'local', display_name: 'デモ', enabled: true, installed: true, needs_unlock: false, unlocked: true }] };
      case 'connectors.list': return { available: true, connectors: [] };
      case 'connectors.catalog': return { connectors: [{ slug: 'demo-calendar', name: '月面カレンダー', description: '架空の予定表', category: 'Demo' }] };
      case 'connectors.accounts': return { accounts: [] };
      case 'connectors.tools': return { connector: p.slug, tools: [], source: 'cache', stale: false, fetched_at: now() };
      case 'connectors.policy.get': return { layers: [], effective: { version: 1, revision: 'demo', mode: 'unrestricted', issued_at_ms: Date.now() } };
      case 'mcp.servers.list': case 'mcp.servers.status': return { servers: [], checked_at: now() };
      case 'display.thumbnail': return { data_url: null };
      case 'display.status': return { profile, profile_key: profile, supported: false, installed: false, running: false,
        missing: [], geometry: '', blocker: DEMO_UNAVAILABLE, lease: { holder: 'agent', epoch: 1, since: 0 } };
      default: return unavailable();
    }
  }

  http(path: string, init?: RequestInit): Response {
    if ((init?.method ?? 'GET').toUpperCase() !== 'GET') return unavailable();
    const [route, query] = path.split('?'), params = new URLSearchParams(query);
    const profile = params.get('profile') ?? 'default';
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } });
    switch (route) {
      case '/api/sessions': {
        const offset = Number(params.get('offset')), limit = Number(params.get('limit') ?? 50);
        const rows = this.list(profile).filter(c => !c.hidden && c.archived === (params.get('archived') === 'only'))
          .map(summary).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.last_active - a.last_active);
        return json({ sessions: rows.slice(offset, offset + limit), total: rows.length });
      }
      case '/api/sessions/search': {
        const q = (params.get('q') ?? '').toLowerCase();
        const matches = (s: string) => s.toLowerCase().includes(q);
        return json({ results: this.list(profile).flatMap(c => {
          const snippet = c.messages.find(m => matches(m.text))?.text;
          return snippet || matches(c.title) ? [{ ...summary(c), snippet }] : [];
        }).slice(0, Number(params.get('limit') ?? 100)) });
      }
      case '/api/fs/default-cwd': return json({ cwd: '/demo' });
      case '/api/fs/list': return json({ entries: [] });
      case '/api/cron/jobs': return json(['all', this.job.profile].includes(profile) ? [this.job] : []);
      case '/api/cron/jobs/demo-morning': return json(this.job);
      case '/api/cron/jobs/demo-morning/runs': return json([{ ...this.run, ended_at: this.run.last_active }]);
      case '/api/cron/delivery-targets': return json({ targets: [] });
      case '/api/config': return json({ agent: { reasoning_effort: 'medium' } });
      case '/api/env': return json({});
      case '/api/providers/oauth': return json({ providers: [] });
    }
    const match = /^\/api\/sessions\/([^/]+)\/(.+)$/.exec(route);
    if (match) {
      const c = this.chat(match[1]);
      switch (match[2]) {
        case 'mutation-snapshot': return json(summary(c));
        case 'messages/around': return json({ messages: c.messages.map(m => ({ ...m, id: m.row_id })) });
        case 'timeline': return json({ entries: c.messages.filter(m => m.role === 'user').map(m => ({ ...m, preview: m.text })),
          pagination: { has_more: false, next_cursor: null } });
      }
    }
    return unavailable();
  }
}
