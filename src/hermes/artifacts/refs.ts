import { baseName, extOf } from '../../features/chat/logic/attachments';

export interface GatewayFileRef {
  kind: 'gateway-file'; path: string; name: string; mime: string; profile: string; sessionId: string;
}
export interface GroupAttachmentRef {
  kind: 'group-attachment'; roomId: string; eventId: string; attachmentId: string;
  name: string; mime: string; size: number; profile?: string;
}
export type ArtifactRef = GatewayFileRef | GroupAttachmentRef;

// Hermes Desktop chat-messages/parts.ts MEDIA_DELIVERY_EXTS (not the Artifacts page's path heuristics).
const mime: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  tiff: 'image/tiff', svg: 'image/svg+xml', mp4: 'video/mp4', mov: 'video/quicktime', avi: 'video/x-msvideo',
  mkv: 'video/x-matroska', webm: 'video/webm', '3gp': 'video/3gpp', mp3: 'audio/mpeg', m2a: 'audio/mpeg',
  wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/opus', m4a: 'audio/mp4', flac: 'audio/flac',
  pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword', odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf',
  txt: 'text/plain', md: 'text/markdown', epub: 'application/epub+zip',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
  ods: 'application/vnd.oasis.opendocument.spreadsheet', csv: 'text/csv', tsv: 'text/tab-separated-values',
  json: 'application/json', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml',
  kmz: 'application/vnd.google-earth.kmz', kml: 'application/vnd.google-earth.kml+xml', geojson: 'application/geo+json',
  gpx: 'application/gpx+xml', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint', odp: 'application/vnd.oasis.opendocument.presentation', key: 'application/vnd.apple.keynote',
  zip: 'application/zip', tar: 'application/x-tar', gz: 'application/gzip', tgz: 'application/gzip', bz2: 'application/x-bzip2',
  xz: 'application/x-xz', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
  apk: 'application/vnd.android.package-archive', ipa: 'application/octet-stream', html: 'text/html', htm: 'text/html',
};

export function safeName(value: string): string {
  const name = value.replace(/[\\/:*?"<>|\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ').trim().replace(/^[. ]+/, '') || 'file';
  if (name.length * 3 <= 200) return name; // At most three UTF-8 bytes per UTF-16 code unit.
  const suffix = /\.[^.]{1,16}$/.exec(name)?.[0] ?? '';
  let bytes = new TextEncoder().encode(suffix).length, end = 0;
  for (const char of name) {
    const cp = char.codePointAt(0)!;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (bytes > 200 || end + char.length > Math.min(name.length, 120) - suffix.length) break;
    end += char.length;
  }
  return name.slice(0, end) + suffix;
}

export const rasterImage = (name: string) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
export const rasterMime = (name: string) => rasterImage(name) ? mime[extOf(name)] : undefined;
export function saveOnly(file: { name: string; mime: string }) {
  return /\.(apk|apks|xapk|aab|ipa|exe|msi|com|bat|cmd|sh|ps1|jar|dll|dmg|pkg|deb|rpm|bin|js|vbs|scr|dex|so|appimage|py|pl|rb)$/i.test(file.name)
    || /android\.package-archive|executable|msdownload|java-archive|javascript|shellscript|x-sh\b|x-msdos-program/i.test(file.mime);
}

// Like Desktop, allow spaces in unquoted absolute paths, but never cross a newline or another MEDIA: tag.
const boundary = `[\\s\x60"',;:。、「」)\\]}]|[.!?](?:\\s|$)|$`;
// Backreference 1 is the opening wrapper (empty for bare MEDIA:), not arbitrary trailing * or _.
const anchored = `(?:~/|/|[A-Za-z]:[/\\\\])(?:(?!MEDIA:)[^\r\n\x60"])+?\\.(?:${Object.keys(mime).join('|')})(?=\\1?(?:${boundary})|MEDIA:)`;
const tag = new RegExp(`([\x60"']?\\b|\\b_{1,2}|\\*{1,2})MEDIA:[ \\t]*(?:\x60([^\x60]+)\x60|"([^"]+)"|'([^']+)'|(${anchored}|[^\\s\x60"]+))\\1`, 'gi');

export function parseMediaRefs(text: string, { complete }: { complete: boolean }) {
  const refs: Omit<GatewayFileRef, 'sessionId' | 'profile'>[] = [];
  if (!text.includes('MEDIA:')) return { text, refs };
  const seen = new Set<string>();
  const lines = text.split('\n');
  const cleaned = lines.flatMap((line, i) => {
    if (!complete && i === lines.length - 1) return [line];
    const rest = line.replace(tag, (match, wrapper, tick, double, single, bare, offset) => {
      if (wrapper.startsWith('*') && line[offset - 1] === '*') return match;
      const path: string = tick ?? double ?? single ?? bare.replace(/[.,;:!?。、「」)'\]}]+$/, '');
      const ext = extOf(path);
      if (!match.startsWith('MEDIA:', wrapper.length) || !Object.hasOwn(mime, ext) || !/[^/\\]+\.[a-z0-9]+$/i.test(path)
        || /^(?![a-z]:[\\/])[a-z][\w+.-]*:|^\/\/|[\x00-\x1f]/i.test(path)) return match;
      if (!seen.has(path)) refs.push({ kind: 'gateway-file', path, name: safeName(baseName(path)), mime: mime[ext] });
      seen.add(path);
      return '';
    });
    return rest === line || !/^[\s.,;:!?。、]*$/.test(rest) ? [rest] : [];
  });
  return { text: cleaned.join('\n'), refs };
}
