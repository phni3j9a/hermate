// Loads one agent avatar URI into a Skia image and releases the previous native image
// when the URI changes or the binding unmounts (keeps only current images alive).
// Saved avatars arrive as data URLs (profiles.get_asset); data URLs are decoded through
// Skia.Data.fromBase64 because Skia's Android fromURI/URLConnection does not handle them.
import { useEffect, useState } from 'react';
import { Skia, type SkData, type SkImage } from '@shopify/react-native-skia';

function loadData(uri: string): Promise<SkData> {
  if (uri.startsWith('data:')) {
    const comma = uri.indexOf(',');
    if (comma > 5) {
      const header = uri.slice(5, comma);
      const payload = uri.slice(comma + 1);
      if (/;base64/i.test(header)) {
        return Promise.resolve().then(() => Skia.Data.fromBase64(payload.replace(/\s+/g, '')));
      }
      const text = decodeURIComponent(payload);
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
      return Promise.resolve(Skia.Data.fromBytes(bytes));
    }
  }
  // The asset contract allows bare base64 too; URIs with a scheme go through Skia's loader.
  if (!/^[a-z][a-z0-9+.-]*:/i.test(uri) && /^[A-Za-z0-9+/=\s]+$/.test(uri) && uri.length > 64) {
    return Promise.resolve().then(() => Skia.Data.fromBase64(uri.replace(/\s+/g, '')));
  }
  return Skia.Data.fromURI(uri);
}

export function useSkiaPhoto(uri: string | undefined): SkImage | null {
  const [image, setImage] = useState<SkImage | null>(null);
  useEffect(() => {
    if (!uri) {
      setImage(null);
      return;
    }
    let cancelled = false;
    let loaded: SkImage | null = null;
    setImage(null);
    void loadData(uri).then((data) => {
      let next: SkImage | null = null;
      try {
        next = Skia.Image.MakeImageFromEncoded(data);
      } finally {
        try { data.dispose(); } catch { /* already released */ }
      }
      if (cancelled) {
        try { next?.dispose(); } catch { /* already released */ }
        return;
      }
      loaded = next;
      setImage(next);
    }).catch(() => {
      if (!cancelled) setImage(null);
    });
    return () => {
      cancelled = true;
      const old = loaded;
      if (!old) return;
      // Give the next recorded picture a moment to drop its reference before releasing the image.
      setTimeout(() => {
        try { old.dispose(); } catch { /* already released */ }
      }, 120);
    };
  }, [uri]);
  return image;
}
