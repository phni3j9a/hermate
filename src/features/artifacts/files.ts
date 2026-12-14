import { Directory, File, Paths } from 'expo-file-system';
import { CryptoDigestAlgorithm, digest, randomUUID } from 'expo-crypto';
import { Platform, Share } from 'react-native';
import { currentAccount } from '../../storage/account-data';
import type { Download } from '../../hermes/artifacts/download';

export async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const hash = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

function requireFiles() {
  if (currentAccount().demo) throw Error('デモモードでは利用できません');
}

export function sweepCache() {
  requireFiles();
  const dir = new Directory(Paths.cache, 'hermate-artifacts');
  dir.create({ idempotent: true });
  for (const entry of dir.list()) entry.delete();
  return dir;
}

export function removeTemp(dir: Directory) {
  if (currentAccount().demo) return;
  try { if (dir.exists) dir.delete(); } catch { /* next download sweeps leftovers */ }
}

export async function cacheDownload(cache: Directory, data: Download) {
  requireFiles();
  const dir = cache.createDirectory(randomUUID());
  try {
    const file = dir.createFile(data.name, data.mime);
    await file.write(data.bytes);
    return { dir, file, uri: file.uri, name: data.name, mime: data.mime, saveOnly: data.saveOnly };
  } catch (err) {
    removeTemp(dir);
    throw err;
  }
}
export type LocalFile = Awaited<ReturnType<typeof cacheDownload>>;

/** Also accepts the local or data: URI of a sent image. Never pass a gateway URL. */
export async function saveLocal({ uri, name, mime }: Pick<LocalFile, 'uri' | 'name' | 'mime'>, signal?: AbortSignal) {
  requireFiles();
  if (!/^(file|content|data):/i.test(uri)) throw Error('Expected local file');
  if (Platform.OS !== 'android') { await Share.share({ url: uri }); return; }
  const dir = await Directory.pickDirectoryAsync();
  if (signal?.aborted) return;
  const data = uri.startsWith('data:') ? uri.slice(uri.indexOf(',') + 1) : await new File(uri).bytes();
  if (signal?.aborted) return;
  const file = dir.createFile(name.replace(/[\\/]/g, '_'), /^data:([^;,]+)/.exec(uri)?.[1] ?? mime);
  if (typeof data === 'string') await file.write(data, { encoding: 'base64' });
  else await file.write(data);
}

export async function openExternal({ file, mime }: LocalFile, signal: AbortSignal) {
  requireFiles();
  if (Platform.OS !== 'android') { await Share.share({ url: file.uri }); return; }
  const options = { mimeType: mime };
  if (!await file.canPreview(options)) throw Error('No viewer');
  if (!signal.aborted) await file.preview(options);
}
