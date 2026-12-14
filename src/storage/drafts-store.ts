import { gcm } from '@noble/ciphers/aes.js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { fromBase64, toBase64, utf8Decode, utf8Encode } from '../hermes/push/crypto';
import { scopeOf } from './account-scope';
import { prune, TTL, type Draft } from './drafts-logic';

const BLOB = 'hermate.drafts.v1';
const KEY = 'hermate.drafts.key.v1';

export function createDraftStore() {
  let entries = new Map<string, Draft>();
  let key: Uint8Array | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let loaded: Promise<void> | undefined;
  let writes = Promise.resolve();
  let generation = 0;
  let memoryOnly = false;
  let dirty = false;

  async function load() {
    const current = generation;
    try {
      const blob = await AsyncStorage.getItem(BLOB);
      const secret = blob && await SecureStore.getItemAsync(KEY);
      if (current !== generation) return;
      memoryOnly = false;
      if (!blob) return;
      try {
        const wire = fromBase64(blob);
        const bytes = fromBase64(secret ?? '');
        if (bytes.length !== 32) throw Error('Invalid draft key');
        const plain = gcm(bytes, wire.subarray(0, 12)).decrypt(wire.subarray(12));
        const saved = new Map<string, Draft>(JSON.parse(utf8Decode(plain)));
        const size = saved.size;
        prune(saved, Date.now());
        // Edits made while storage was unavailable take precedence on retry.
        for (const [id, entry] of entries) saved.set(id, entry);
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
    prune(entries, Date.now());
    if (!entries.size) return AsyncStorage.removeItem(BLOB);
    if (!key) {
      const bytes = await getRandomBytesAsync(32);
      if (current !== generation) return;
      await SecureStore.setItemAsync(KEY, toBase64(bytes));
      key = bytes;
    }
    const nonce = await getRandomBytesAsync(12);
    if (current !== generation) return;
    const sealed = gcm(key, nonce).encrypt(utf8Encode(JSON.stringify([...entries])));
    const wire = new Uint8Array(12 + sealed.length);
    wire.set(nonce);
    wire.set(sealed, 12);
    await AsyncStorage.setItem(BLOB, toBase64(wire));
  }

  function flush() {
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

  return {
    load: () => loaded ??= load(),
    flush,
    // A late send failure or scroll callback from a signed-out screen cannot repopulate the store.
    open(id: string | null) {
      const current = generation;
      function read() {
        const entry = id && current === generation ? entries.get(id) : undefined;
        return entry && Date.now() - entry.updatedAt < TTL ? entry : undefined;
      }
      function update(patch: Partial<Pick<Draft, 'text' | 'reading'>>) {
        if (!id || current !== generation) return;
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
    clear: () => retain(null),
    retain,
  };

  async function retain(scope: string | null, previous: string | null = null) {
    const current = ++generation;
    if (scope) {
      if (memoryOnly) {
        await load();
        if (current !== generation) return;
        if (entries.size) dirty = true;
      }
      for (const id of entries.keys()) {
        try {
          const [origin, username] = JSON.parse(id);
          if (scopeOf({ origin, username }) === scope) continue;
        } catch { /* malformed legacy entry */ }
        entries.delete(id);
        dirty = true;
      }
      if (memoryOnly) {
        if (!previous || previous === scope) return flush();
      } else if (entries.size) return flush();
    } else entries.clear();
    memoryOnly = false;
    dirty = entries.size > 0;
    // Serialize deletion after any in-flight write, and try both erasures independently.
    writes = writes.then(async () => {
      key = undefined;
      try { await SecureStore.deleteItemAsync(KEY); } catch {}
      try { await AsyncStorage.removeItem(BLOB); } catch {}
    });
    return flush();
  }
}

export const drafts = createDraftStore();
