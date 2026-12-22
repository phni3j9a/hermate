// Durable Object storage for one install: SQLite rows only, addressed by install_id.
// The install key itself never reaches this class (the DO name is its SHA-256 hash).
import { DEDUPE_TTL_MS, DEFAULT_PREFS, prefsAllow, type DeviceInput, type DevicePrefs } from './protocol.ts';

export interface DeviceRecord {
  device_id: string;
  fcm_token: string;
  platform: 'android';
  label?: string;
  prefs: DevicePrefs;
  registered_at: string;
  updated_at: string;
}

export const MINUTE_LIMIT = 30;
export const DAILY_LIMIT = 500;
export const MAX_DEVICES = 10;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
// FCM's own staleness limit; the app re-registers on every launch.
const REGISTRATION_TTL_MS = 270 * DAY_MS;

type DeviceRow = {
  device_id: string;
  fcm_token: string;
  platform: string;
  label: string | null;
  prefs_reply: number;
  prefs_approval: number;
  prefs_routine: number;
  registered_at: string;
  updated_at: string;
};
type RateRow = { minute_start: number; minute_count: number; day_start: number; day_count: number };
type CountRow = { n: number };
type MinRow = { next: number | null };

export type RegisterOutcome = { ok: true; record: DeviceRecord } | { ok: false; error: 'too_many_devices' };
export type NotifyOutcome =
  | { status: 'suppressed'; reason: 'no_devices' | 'duplicate' | 'filtered' }
  | { status: 'rate_limited'; retryAfter: number }
  | { status: 'config_error' }
  | { status: 'targets'; devices: DeviceRecord[] };
export type TestOutcome =
  | { status: 'not_found' }
  | { status: 'rate_limited'; retryAfter: number }
  | { status: 'config_error' }
  | { status: 'target'; device: DeviceRecord };
export type PruneTarget = { device_id: string; fcm_token: string };

const toRecord = (row: DeviceRow): DeviceRecord => ({
  device_id: row.device_id,
  fcm_token: row.fcm_token,
  platform: 'android',
  ...(row.label !== null ? { label: row.label } : {}),
  prefs: { reply: !!row.prefs_reply, approval: !!row.prefs_approval, routine: !!row.prefs_routine },
  registered_at: row.registered_at,
  updated_at: row.updated_at,
});

const replyJson = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

export class InstallStore {
  private readonly ctx: DurableObjectState;
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
  }

  async fetch(request: Request): Promise<Response> {
    const op = `${request.method} ${new URL(request.url).pathname}`;
    const body = await request.json() as Record<string, unknown>;
    const now = Date.now();
    const canSend = body.canSend !== false;
    if (op === 'POST /register') {
      const outcome = this.register(body as unknown as DeviceInput, now);
      if (outcome.ok) await this.ensureAlarm(now + REGISTRATION_TTL_MS);
      return replyJson(200, outcome);
    }
    if (op === 'POST /notify') {
      return replyJson(200, await this.notify(String(body.kind ?? ''), typeof body.eventId === 'string' && body.eventId ? body.eventId : undefined, canSend, now));
    }
    if (op === 'POST /test') {
      return replyJson(200, await this.test(String(body.device_id ?? ''), canSend, now));
    }
    if (op === 'POST /delete') {
      return replyJson(200, await this.remove(String(body.device_id ?? ''), now));
    }
    if (op === 'POST /prune') {
      return replyJson(200, this.prune((body.targets ?? []) as PruneTarget[]));
    }
    return replyJson(404, { error: 'not_found' });
  }

  async alarm(): Promise<void> {
    if (!this.hasSchema()) return;
    const now = Date.now();
    const step = this.ctx.storage.transactionSync(() => this.cleanupSync(now));
    if (step.wipe) await this.wipe();
    else if (step.next !== undefined) await this.ctx.storage.setAlarm(step.next);
  }

  private hasSchema(): boolean {
    return this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'devices'").toArray().length > 0;
  }

  private createSchema(): void {
    this.sql.exec(`CREATE TABLE devices (
      device_id TEXT PRIMARY KEY,
      fcm_token TEXT NOT NULL,
      platform TEXT NOT NULL,
      label TEXT,
      prefs_reply INTEGER NOT NULL,
      prefs_approval INTEGER NOT NULL,
      prefs_routine INTEGER NOT NULL,
      registered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE events (
      event_id TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE rate (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      minute_start INTEGER NOT NULL,
      minute_count INTEGER NOT NULL,
      day_start INTEGER NOT NULL,
      day_count INTEGER NOT NULL
    )`);
  }

  private register(input: DeviceInput, now: number): RegisterOutcome {
    return this.ctx.storage.transactionSync(() => {
      if (!this.hasSchema()) this.createSchema();
      // The same token under a new device_id (local data was wiped) must neither count nor notify twice.
      this.sql.exec('DELETE FROM devices WHERE fcm_token = ? AND device_id <> ?', input.fcm_token, input.device_id);
      const existingRow = this.sql.exec<DeviceRow>('SELECT * FROM devices WHERE device_id = ?', input.device_id).toArray()[0];
      if (!existingRow) {
        const count = this.sql.exec<CountRow>('SELECT COUNT(*) AS n FROM devices').one().n;
        if (count >= MAX_DEVICES) return { ok: false as const, error: 'too_many_devices' as const };
      }
      const iso = new Date(now).toISOString();
      const existing = existingRow ? toRecord(existingRow) : undefined;
      const label = input.label ?? existing?.label;
      const record: DeviceRecord = {
        device_id: input.device_id,
        fcm_token: input.fcm_token,
        platform: 'android',
        ...(label !== undefined ? { label } : {}),
        prefs: { ...DEFAULT_PREFS, ...existing?.prefs, ...input.prefs },
        registered_at: existing?.registered_at ?? iso,
        updated_at: iso,
      };
      this.sql.exec(
        `INSERT INTO devices (device_id, fcm_token, platform, label, prefs_reply, prefs_approval, prefs_routine, registered_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(device_id) DO UPDATE SET
           fcm_token = excluded.fcm_token, platform = excluded.platform, label = excluded.label,
           prefs_reply = excluded.prefs_reply, prefs_approval = excluded.prefs_approval, prefs_routine = excluded.prefs_routine,
           updated_at = excluded.updated_at`,
        record.device_id, record.fcm_token, record.platform, record.label ?? null,
        record.prefs.reply ? 1 : 0, record.prefs.approval ? 1 : 0, record.prefs.routine ? 1 : 0,
        record.registered_at, record.updated_at,
      );
      return { ok: true as const, record };
    });
  }

  private takeRate(now: number): { allowed: true } | { allowed: false; retryAfter: number } {
    const minuteStart = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
    const row = this.sql.exec<RateRow>('SELECT minute_start, minute_count, day_start, day_count FROM rate WHERE id = 1').toArray()[0];
    let minuteCount = row && row.minute_start === minuteStart ? row.minute_count : 0;
    let dayCount = row && row.day_start === dayStart ? row.day_count : 0;
    if (dayCount >= DAILY_LIMIT) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((dayStart + DAY_MS - now) / 1000)) };
    }
    if (minuteCount >= MINUTE_LIMIT) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((minuteStart + MINUTE_MS - now) / 1000)) };
    }
    minuteCount += 1;
    dayCount += 1;
    this.sql.exec(
      `INSERT INTO rate (id, minute_start, minute_count, day_start, day_count) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET minute_start = excluded.minute_start, minute_count = excluded.minute_count,
         day_start = excluded.day_start, day_count = excluded.day_count`,
      minuteStart, minuteCount, dayStart, dayCount,
    );
    return { allowed: true };
  }

  private nextExpiry(now: number): number | undefined {
    let next: number | undefined;
    const consider = (t: number) => {
      if (t > now && (next === undefined || t < next)) next = t;
    };
    const minEvent = this.sql.exec<MinRow>('SELECT MIN(expires_at) AS next FROM events').one().next;
    if (typeof minEvent === 'number') consider(minEvent);
    const rate = this.sql.exec<RateRow>('SELECT minute_start, minute_count, day_start, day_count FROM rate WHERE id = 1').toArray()[0];
    if (rate) {
      if (rate.minute_count > 0) consider(rate.minute_start + MINUTE_MS);
      if (rate.day_count > 0) consider(rate.day_start + DAY_MS);
    }
    return next;
  }

  private async ensureAlarm(at: number): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || at < current) await this.ctx.storage.setAlarm(at);
  }

  private async notify(kind: string, eventId: string | undefined, canSend: boolean, now: number): Promise<NotifyOutcome> {
    if (!this.hasSchema()) return { status: 'suppressed', reason: 'no_devices' };
    const step = this.ctx.storage.transactionSync((): { outcome: NotifyOutcome; schedule?: number } => {
      const devices = this.sql.exec<DeviceRow>('SELECT * FROM devices').toArray().map(toRecord);
      if (!devices.length) return { outcome: { status: 'suppressed', reason: 'no_devices' } };
      if (eventId) {
        const seen = this.sql.exec<{ expires_at: number }>('SELECT expires_at FROM events WHERE event_id = ?', eventId).toArray()[0];
        if (seen && seen.expires_at > now) return { outcome: { status: 'suppressed', reason: 'duplicate' } };
      }
      const targets = devices.filter((d) => prefsAllow(kind, d.prefs));
      if (!targets.length) return { outcome: { status: 'suppressed', reason: 'filtered' } };
      if (!canSend) return { outcome: { status: 'config_error' } };
      const rate = this.takeRate(now);
      if (!rate.allowed) return { outcome: { status: 'rate_limited', retryAfter: rate.retryAfter } };
      if (eventId) {
        this.sql.exec(
          'INSERT INTO events (event_id, expires_at) VALUES (?, ?) ON CONFLICT(event_id) DO UPDATE SET expires_at = excluded.expires_at',
          eventId, now + DEDUPE_TTL_MS,
        );
      }
      return { outcome: { status: 'targets', devices: targets }, schedule: this.nextExpiry(now) };
    });
    if (step.schedule !== undefined) await this.ensureAlarm(step.schedule);
    return step.outcome;
  }

  private async test(deviceId: string, canSend: boolean, now: number): Promise<TestOutcome> {
    if (!this.hasSchema()) return { status: 'not_found' };
    const step = this.ctx.storage.transactionSync((): { outcome: TestOutcome; schedule?: number } => {
      const row = this.sql.exec<DeviceRow>('SELECT * FROM devices WHERE device_id = ?', deviceId).toArray()[0];
      if (!row) return { outcome: { status: 'not_found' } };
      if (!canSend) return { outcome: { status: 'config_error' } };
      const rate = this.takeRate(now);
      if (!rate.allowed) return { outcome: { status: 'rate_limited', retryAfter: rate.retryAfter } };
      return { outcome: { status: 'target', device: toRecord(row) }, schedule: this.nextExpiry(now) };
    });
    if (step.schedule !== undefined) await this.ensureAlarm(step.schedule);
    return step.outcome;
  }

  private async remove(deviceId: string, now: number): Promise<{ removed: boolean }> {
    if (!this.hasSchema()) return { removed: false };
    const step = this.ctx.storage.transactionSync((): { removed: boolean; next?: number; wipe: boolean } => {
      const row = this.sql.exec<{ device_id: string }>('SELECT device_id FROM devices WHERE device_id = ?', deviceId).toArray()[0];
      if (!row) return { removed: false, wipe: false };
      this.sql.exec('DELETE FROM devices WHERE device_id = ?', deviceId);
      return { removed: true, ...this.cleanupSync(now) };
    });
    if (step.wipe) await this.wipe();
    else if (step.next !== undefined) await this.ensureAlarm(step.next);
    return { removed: step.removed };
  }

  private prune(targets: PruneTarget[]): { removed: number } {
    if (!this.hasSchema()) return { removed: 0 };
    return this.ctx.storage.transactionSync(() => {
      let removed = 0;
      for (const target of targets) {
        const row = this.sql.exec<{ fcm_token: string }>('SELECT fcm_token FROM devices WHERE device_id = ?', target.device_id).toArray()[0];
        if (row?.fcm_token !== target.fcm_token) continue;
        this.sql.exec('DELETE FROM devices WHERE device_id = ?', target.device_id);
        removed += 1;
      }
      return { removed };
    });
  }

  /** Purges expired events/counters/devices and reports the next expiry (or that the install can be wiped). */
  private cleanupSync(now: number): { next?: number; wipe: boolean } {
    this.sql.exec('DELETE FROM events WHERE expires_at <= ?', now);
    this.sql.exec('DELETE FROM devices WHERE updated_at <= ?', new Date(now - REGISTRATION_TTL_MS).toISOString());
    const minuteStart = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
    const rate = this.sql.exec<RateRow>('SELECT minute_start, minute_count, day_start, day_count FROM rate WHERE id = 1').toArray()[0];
    let minuteCount = 0;
    let dayCount = 0;
    if (rate) {
      minuteCount = rate.minute_start === minuteStart ? rate.minute_count : 0;
      dayCount = rate.day_start === dayStart ? rate.day_count : 0;
      if (minuteCount === 0 && dayCount === 0) {
        this.sql.exec('DELETE FROM rate WHERE id = 1');
      } else if (
        minuteCount !== rate.minute_count || dayCount !== rate.day_count ||
        rate.minute_start !== minuteStart || rate.day_start !== dayStart
      ) {
        this.sql.exec(
          'UPDATE rate SET minute_start = ?, minute_count = ?, day_start = ?, day_count = ? WHERE id = 1',
          minuteStart, minuteCount, dayStart, dayCount,
        );
      }
    }
    const devices = this.sql.exec<CountRow>('SELECT COUNT(*) AS n FROM devices').one().n;
    let next: number | undefined;
    const consider = (t: number) => {
      if (t > now && (next === undefined || t < next)) next = t;
    };
    const minEvent = this.sql.exec<MinRow>('SELECT MIN(expires_at) AS next FROM events').one().next;
    if (typeof minEvent === 'number') consider(minEvent);
    if (minuteCount > 0) consider(minuteStart + MINUTE_MS);
    if (dayCount > 0) consider(dayStart + DAY_MS);
    if (devices > 0) {
      const oldest = this.sql.exec<{ next: string | null }>('SELECT MIN(updated_at) AS next FROM devices').one().next;
      if (oldest) consider(Date.parse(oldest) + REGISTRATION_TTL_MS);
    }
    const wipe = devices === 0 && minuteCount === 0 && dayCount === 0 && minEvent === null;
    return { ...(next !== undefined ? { next } : {}), wipe };
  }

  private async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
