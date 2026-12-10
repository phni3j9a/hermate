// The device side of D-ChatRich's 追加メニュー: photos, the camera and files become Attachments in the app's
// cache. Photos are re-encoded to JPEG no longer than MAX_SIDE (HEIC and 12 MP originals are neither sendable
// nor worth the upload); everything else is sent as picked.
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { uuid } from '../logic/api';
import { guessMime, type AttachIO, type Attachment } from '../logic/attachments';

export type PickSource = 'library' | 'camera' | 'file';
const MAX_SIDE = 2048;

/** Bytes for staging (attachments.ts AttachIO). */
export const deviceIO: AttachIO = { base64: (uri) => new File(uri).base64() };

const sizeOf = (uri: string) => {
  try {
    return new File(uri).size;
  } catch {
    return null;
  }
};

async function toJpeg(uri: string, width: number, height: number, name: string): Promise<Attachment> {
  const long = Math.max(width, height);
  let context = ImageManipulator.manipulate(uri);
  if (long > MAX_SIDE) context = context.resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  const ref = await context.renderAsync();
  try {
    const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    return {
      id: uuid(),
      kind: 'image',
      uri: out.uri,
      name: name.replace(/\.[^.]*$/, '') + '.jpg',
      mime: 'image/jpeg',
      size: sizeOf(out.uri),
    };
  } finally {
    ref.release();
    context.release();
  }
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');

/** Opens the picker; [] when the person backs out. Throws a Japanese sentence on a refused permission. */
export async function pickAttachments(source: PickSource, room: number): Promise<Attachment[]> {
  if (room <= 0) return [];
  if (source === 'file') {
    const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
    if (res.canceled) return [];
    return Promise.all(
      res.assets.slice(0, room).map((a) => {
        const mime = a.mimeType || guessMime(a.name);
        // a picture picked as a file still goes to the model as a picture
        if (/^image\/(png|jpeg|gif|webp|heic|heif)$/.test(mime)) return toJpeg(a.uri, 0, 0, a.name);
        return Promise.resolve<Attachment>({ id: uuid(), kind: 'file', uri: a.uri, name: a.name, mime, size: a.size ?? sizeOf(a.uri) });
      }),
    );
  }
  const camera = source === 'camera';
  const perm = camera
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw Error(camera ? 'カメラを使う許可がありません' : '写真を使う許可がありません');
  const options: ImagePicker.ImagePickerOptions = camera
    ? { mediaTypes: ['images'], quality: 1 }
    : { mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: room };
  const res = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (res.canceled) return [];
  return Promise.all(
    res.assets.slice(0, room).map((a, i) => toJpeg(a.uri, a.width, a.height, a.fileName || `photo-${stamp()}-${i + 1}`)),
  );
}

/** Removes a cache copy once it is sent or dropped (best-effort). */
export function discard(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    /* already gone, or not ours */
  }
}
