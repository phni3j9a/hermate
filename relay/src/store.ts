// Device registrations, keyed by install_id (sha256 of the install key; the key itself is never stored).
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DEFAULT_PREFS, type DeviceInput, type DevicePrefs } from './protocol.ts';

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
      this.state = { version: 1, installs: {} };
      return;
    }
    let parsed: StateFile;
    try {
      parsed = JSON.parse(raw) as StateFile;
    } catch {
      // Not the parser's message: it quotes file content, which holds FCM tokens.
      throw new Error(`Relay state file is not valid JSON: ${path}`);
    }
    if (parsed?.version !== 1 || typeof parsed.installs !== 'object' || parsed.installs === null) {
      throw new Error(`Unrecognized relay state file format: ${path}`);
    }
    this.state = parsed;
  }

  list(installId: string): DeviceRecord[] {
    return Object.values(this.state.installs[installId]?.devices ?? {});
  }

  get(installId: string, deviceId: string): DeviceRecord | undefined {
    return this.state.installs[installId]?.devices[deviceId];
  }

  upsert(installId: string, input: DeviceInput, now = new Date()): DeviceRecord {
    const install = (this.state.installs[installId] ??= { devices: {} });
    const existing = install.devices[input.device_id];
    const iso = now.toISOString();
    const record: DeviceRecord = {
      device_id: input.device_id,
      fcm_token: input.fcm_token,
      platform: 'android',
      ...(input.label !== undefined ? { label: input.label } : existing?.label !== undefined ? { label: existing.label } : {}),
      prefs: { ...DEFAULT_PREFS, ...existing?.prefs, ...input.prefs },
      registered_at: existing?.registered_at ?? iso,
      updated_at: iso,
    };
    install.devices[input.device_id] = record;
    this.save();
    return record;
  }

  /** Removes devices; persists only when something changed. */
  remove(installId: string, deviceIds: string[]): boolean {
    const install = this.state.installs[installId];
    if (!install) return false;
    let changed = false;
    for (const id of deviceIds) {
      if (install.devices[id]) {
        delete install.devices[id];
        changed = true;
      }
    }
    if (Object.keys(install.devices).length === 0) delete this.state.installs[installId];
    if (changed) this.save();
    return changed;
  }

  /** Atomic 0600 write: temp file in the same directory, fsync, rename. */
  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    const fd = openSync(tmp, 'wx', 0o600);
    try {
      writeSync(fd, JSON.stringify(this.state, null, 2) + '\n');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      renameSync(tmp, this.path);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw err;
    }
  }
}
