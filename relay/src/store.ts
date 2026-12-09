// Device registrations, keyed by install_id (sha256 of the install key; the key itself is never stored).
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DEFAULT_PREFS, isObject, type DeviceInput, type DevicePrefs } from './protocol.ts';

export interface DeviceRecord {
  device_id: string;
  fcm_token: string;
  platform: 'android';
  label?: string;
  prefs: DevicePrefs;
  registered_at: string;
  updated_at: string;
}

interface StateFile {
  version: 1;
  installs: Record<string, { devices: Record<string, DeviceRecord> }>;
}

// Null-prototype dictionaries: ids such as "__proto__" or "constructor" stay plain own keys.
const dict = <T>(): Record<string, T> => Object.create(null);

/** Checks a parsed state file and rebuilds it with null-prototype dictionaries; throws when malformed. */
function toState(parsed: unknown, path: string): StateFile {
  const bad = () => new Error(`Unrecognized relay state file format: ${path}`);
  if (!isObject(parsed) || parsed.version !== 1 || !isObject(parsed.installs)) throw bad();
  const installs = dict<{ devices: Record<string, DeviceRecord> }>();
  for (const [installId, install] of Object.entries(parsed.installs)) {
    if (!isObject(install) || !isObject(install.devices)) throw bad();
    const devices = dict<DeviceRecord>();
    for (const [deviceId, d] of Object.entries(install.devices)) {
      if (!isObject(d) || d.device_id !== deviceId || typeof d.fcm_token !== 'string' || !isObject(d.prefs) ||
          typeof d.registered_at !== 'string') throw bad();
      devices[deviceId] = { ...d, prefs: { ...DEFAULT_PREFS, ...d.prefs } } as DeviceRecord;
    }
    installs[installId] = { devices };
  }
  return { version: 1, installs };
}

export class DeviceStore {
  private readonly path: string;
  private state: StateFile;

  /** Loads `path` (missing file = empty). A corrupt file throws rather than being overwritten. */
  constructor(path: string) {
    this.path = path;
    let raw: string | undefined;
    try {
      raw = readFileSync(path, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (raw === undefined) {
      this.state = { version: 1, installs: dict() };
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Not the parser's message: it quotes file content, which holds FCM tokens.
      throw new Error(`Relay state file is not valid JSON: ${path}`);
    }
    this.state = toState(parsed, path);
  }

  list(installId: string): DeviceRecord[] {
    return Object.values(this.state.installs[installId]?.devices ?? {});
  }

  get(installId: string, deviceId: string): DeviceRecord | undefined {
    return this.state.installs[installId]?.devices[deviceId];
  }

  upsert(installId: string, input: DeviceInput, now = new Date()): DeviceRecord {
    return this.commit((state) => {
      const install = (state.installs[installId] ??= { devices: dict() });
      const existing = install.devices[input.device_id];
      const iso = now.toISOString();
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
      install.devices[input.device_id] = record;
      return record;
    });
  }

  /** Removes devices; persists only when something changed. */
  remove(installId: string, deviceIds: string[]): boolean {
    if (!deviceIds.some((id) => this.get(installId, id))) return false;
    this.commit((state) => {
      const install = state.installs[installId];
      for (const id of deviceIds) delete install.devices[id];
      if (Object.keys(install.devices).length === 0) delete state.installs[installId];
    });
    return true;
  }

  /** Applies `mutate` to a copy, persists it, and only then makes it current (a failed write changes nothing). */
  private commit<T>(mutate: (state: StateFile) => T): T {
    const next = toState(JSON.parse(JSON.stringify(this.state)), this.path);
    const result = mutate(next);
    this.write(next);
    this.state = next;
    return result;
  }

  /** Atomic 0600 write: temp file in the same directory, fsync, rename. */
  private write(state: StateFile): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      const fd = openSync(tmp, 'wx', 0o600);
      try {
        writeFileSync(fd, JSON.stringify(state, null, 2) + '\n'); // loops until every byte is written
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(tmp, this.path);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }
}
