// D-ChatDictate without React Native: a finished recording → `POST /api/audio/transcribe?profile=` (Hermes
// v0.23.6 hermes_cli/web_routers/audio.py) → words for the input box. Speech-to-text only; no voice chat.
import { AUDIO_TRANSCRIBE_PATH, type HermesClient } from '../../../hermes/transport/client';

export type DictateTransport = Pick<HermesClient, 'requestHttp'> & Partial<Pick<HermesClient, 'writeRpc'>>;
/** expo-audio records AAC in an MPEG-4 container (.m4a); audio.py maps audio/mp4 to a .mp4 temp file. */
export const AUDIO_MIME = 'audio/mp4';
/** audio.py _MAX_TRANSCRIPTION_UPLOAD_BYTES. */
export const AUDIO_MAX_BYTES = 25 * 1024 * 1024;
const TIMEOUT_MS = 90_000;

export const NEED_SIGN_IN = '音声入力にはサインインが必要です';
export const STT_UNAVAILABLE = '音声入力はまだ使えません';
export const NOTHING_HEARD = '聞き取れませんでした';

export const audioDataUrl = (base64: string, mime = AUDIO_MIME) => `data:${mime};base64,${base64}`;

/** voice.toggle's status action is a read-only profile probe. Do not test overall availability:
 * server-side audio capture isn't used to transcribe a phone recording. Older gateways may lack it. */
export async function sttAvailable(t: DictateTransport, profile: string): Promise<boolean | undefined> {
  try {
    const status = await t.writeRpc?.<{ stt_available?: boolean }>('voice.toggle', { profile, action: 'status' });
    return status?.stt_available;
  } catch { return undefined; }
}

/** The transcript of one recording, trimmed; throws a Japanese sentence the screen can show as is. */
export async function transcribe(
  t: DictateTransport,
  profile: string,
  base64: string,
  { mime = AUDIO_MIME, signal }: { mime?: string; signal?: AbortSignal } = {},
): Promise<string> {
  if (!base64) throw Error(NOTHING_HEARD);
  if ((base64.length * 3) / 4 > AUDIO_MAX_BYTES) throw Error('録音が長すぎます。短く区切ってください');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  let v: { ok?: boolean; transcript?: unknown };
  try {
    const res = await t.requestHttp(`${AUDIO_TRANSCRIBE_PATH}?profile=${encodeURIComponent(profile)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_url: audioDataUrl(base64, mime), mime_type: mime }),
      signal: controller.signal,
    });
    v = await res.json();
  } catch (e) {
    // The transport discards HTTP error bodies; distinguish an unconfigured profile from invalid audio.
    const checkSTT = (e as { status?: number })?.status === 400 && !controller.signal.aborted;
    throw Error(dictationError(e, checkSTT ? await sttAvailable(t, profile) : undefined));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
  const text = typeof v?.transcript === 'string' ? v.transcript.trim() : '';
  if (!text) throw Error(NOTHING_HEARD);
  return text;
}

export function dictationError(e: unknown, sttReady?: boolean): string {
  const msg = String((e as Error)?.message ?? e);
  const status = (e as { status?: number })?.status;
  if (msg.includes('No HTTP session')) return NEED_SIGN_IN;
  if (/test authority required/i.test(msg)) return 'テスト用のプロファイル以外では使えません';
  if (status === 413) return '録音が長すぎます。短く区切ってください';
  // audio.py answers 400 for a refused recording and for a profile with no speech-to-text set up
  if (status === 400 && sttReady === false) return STT_UNAVAILABLE;
  if (status === 400) return '文字にできませんでした。サーバーの音声認識の設定を確かめてください';
  if (status === 401 || status === 403) return 'サインインし直してください';
  if (/abort|timed? ?out/i.test(msg)) return '文字にするのに時間がかかりすぎました';
  return '文字にできませんでした。もう一度試してください';
}

/** The input box after a transcript arrives: appended after what was already typed. */
export function insertTranscript(current: string, transcript: string): string {
  const words = transcript.trim();
  if (!words) return current;
  if (!current.trim()) return words;
  return /\s$/.test(current) ? current + words : current + ' ' + words;
}

/** "0:04" for the recording bar. */
export function elapsedLabel(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** expo-audio metering (dBFS, about -160…0) → 0…1 for the level bars; a quiet room stays near the floor. */
export function levelOf(db: number | undefined): number {
  if (db == null || !Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 50) / 45));
}
