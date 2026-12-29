import { gcm } from '@noble/ciphers/aes.js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { fromBase64, toBase64, utf8Decode, utf8Encode } from '../hermes/push/crypto';
import { currentAccount } from './account-data';
import { scopeOf } from './account-scope';
import { prune, TTL, type Draft } from './drafts-logic';

const BLOB = 'hermate.drafts.v1';
const KEY = 'hermate.drafts.key.v1';

/** The account scope embedded in a draft key, or null for a malformed/legacy key. */
export function draftScope(id: string): string | null {
  try {
    const parts: unknown = JSON.parse(id);
    if (!Array.isArray(parts)) return null;
    if (parts.length === 3) {
      const [origin, username] = parts;
      return typeof origin === 'string' && typeof username === 'string'
        ? scopeOf({ origin, username }) : null;
    }
    if (parts.length === 4) {
      const [origin, subject, , issuer] = parts;
      return typeof origin === 'string' && typeof subject === 'string' && typeof issuer === 'string'
        ? scopeOf({ origin, username: subject, subject, issuer }) : null;
    }
  } catch { /* malformed legacy entry */ }
  return null;
}

export function createDraftStore() {
  let entries = new Map<string, Draft>();
  let key: Uint8Array | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loaded: Promise<void> | undefined;
  let writes = Promise.resolve();
  let generation = 0;
  let memoryOnly = false;
  let dirty = false;
  // Targeted removals invalidate open handles for that scope only; other open drafts stay valid.
  const scopeVersions = new Map<string, number>();

  async function load() {
    const current = generation;
    try {
      const blob = await AsyncStorage.getItem(BLOB);
      if (currentAccount().demo) return;
      const secret = blob && await SecureStore.getItemAsync(KEY);
      if (current !== generation || currentAccount().demo) return;
      if (!blob) return;
      try {
        const wire = fromBase64(blob);
        const bytes = fromBase64(secret ?? '');
        if (bytes.length !== 32) throw Error('Invalid draft key');
        const plain = gcm(bytes, wire.subarray(0, 12)).decrypt(wire.subarray(12));
        const saved = new Map<string, Draft>(JSON.parse(utf8Decode(plain)));
        const size = saved.size;
        prune(saved, Date.now());
        entries = saved;
        key = bytes;
        if (size !== saved.size) schedule();
      } catch {
        await AsyncStorage.removeItem(BLOB);
      }
    } catch {
      // A transient native read failure must not overwrite previously saved drafts.
      if (current === generation) memoryOnly = true;
    }
  }

  async function persist(current: number) {
    if (current !== generation) return;
    if (memoryOnly) return;
    if (currentAccount().demo) { dirty = true; return; }
    prune(entries, Date.now());
    if (!entries.size) {
      await AsyncStorage.removeItem(BLOB);
      key = undefined;
      try { await SecureStore.deleteItemAsync(KEY); } catch {}
      return;
    }
    if (!key) {
      const bytes = await getRandomBytesAsync(32);
      if (current !== generation) return;
      if (currentAccount().demo) { dirty = true; return; }
      await SecureStore.setItemAsync(KEY, toBase64(bytes));
      key = bytes;
    }
    const nonce = await getRandomBytesAsync(12);
    if (current !== generation) return;
    if (currentAccount().demo) { dirty = true; return; }
    const sealed = gcm(key, nonce).encrypt(utf8Encode(JSON.stringify([...entries])));
    const wire = new Uint8Array(12 + sealed.length);
    wire.set(nonce);
    wire.set(sealed, 12);
    await AsyncStorage.setItem(BLOB, toBase64(wire));
  }

  function flush() {
    if (currentAccount().demo) return writes;
    clearTimeout(timer);
    timer = undefined;
    if (dirty) {
      dirty = false;
      const current = generation;
      // A failed write stays due, so the next flush (leaving a screen, going to background) tries again.
      writes = writes.then(() => persist(current)).catch(() => { if (current === generation) dirty = true; });
    }
    return writes;
  }
  function schedule() {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  }
  const ensureLoaded = () => (loaded ??= load());

  async function removeScope(scope: string | null) {
    if (!scope || currentAccount().demo) return writes;
    scopeVersions.set(scope, (scopeVersions.get(scope) ?? 0) + 1);
    await ensureLoaded();
    if (currentAccount().demo) return writes;
    let changed = false;
    for (const id of entries.keys()) {
      if (draftScope(id) === scope) {
        entries.delete(id);
        changed = true;
      }
    }
    if (changed) {
      dirty = true;
      return flush();
    }
    return writes;
  }

  function clear() {
    if (currentAccount().demo) return writes;
    generation++;
    entries.clear();
    clearTimeout(timer);
    timer = undefined;
    memoryOnly = false;
    dirty = false;
    // Serialize deletion after any in-flight write, and try both erasures independently.
    writes = writes.then(async () => {
      key = undefined;
      try { await SecureStore.deleteItemAsync(KEY); } catch {}
      try { await AsyncStorage.removeItem(BLOB); } catch {}
    });
    return writes;
  }

  return {
    load: () => currentAccount().demo ? Promise.resolve() : ensureLoaded(),
    flush,
    // A late send failure or scroll callback from an older screen/account cannot repopulate the store.
    open(id: string | null) {
      const owner = currentAccount();
      const scope = id ? draftScope(id) : null;
      const version = scope ? scopeVersions.get(scope) ?? 0 : 0;
      const current = generation;
      if (owner.demo) id = null;
      const valid = () => {
        const now = currentAccount();
        return current === generation && owner === now && !now.demo &&
          (scope === null || (scopeVersions.get(scope) ?? 0) === version);
      };
      function read() {
        if (!id || !valid()) return undefined;
        const entry = entries.get(id);
        return entry && Date.now() - entry.updatedAt < TTL ? entry : undefined;
      }
      function update(patch: Partial<Pick<Draft, 'text' | 'reading'>>) {
        if (!id || !valid()) return;
        const old = read();
        const entry = { ...old, ...patch, updatedAt: Date.now() };
        if (entry.text === old?.text && entry.reading === old?.reading) return;
        entries.delete(id);
        if (entry.text || entry.reading) entries.set(id, entry);
        prune(entries, entry.updatedAt);
        schedule();
      }
      return { read, update };
    },
    clear,
    removeScope,
  };
}

export const drafts = createDraftStore();
