// Android's URI loader cannot open the data URLs returned by profiles.get_asset.
import { useEffect } from 'react';
import { Skia, type SkData, type SkImage } from '@shopify/react-native-skia';

async function loadData(uri: string): Promise<SkData> {
  if (uri.startsWith('data:')) {
    const comma = uri.indexOf(',');
    if (comma < 0 || !/;base64$/i.test(uri.slice(0, comma))) throw Error('Invalid avatar data URL');
    return Skia.Data.fromBase64(uri.slice(comma + 1).replace(/\s+/g, ''));
  }
  if (uri.length > 64 && /^[A-Za-z0-9+/=\s]+$/.test(uri)) {
    return Skia.Data.fromBase64(uri.replace(/\s+/g, ''));
  }
  return Skia.Data.fromURI(uri);
}

export function useSkiaPhoto(id: string, uri: string | undefined, bind: (id: string, image: SkImage | null) => void) {
  useEffect(() => {
    if (!uri) return;
    let cancelled = false;
    let image: SkImage | null = null;
    void loadData(uri).then(data => {
      try {
        if (cancelled) return;
        image = Skia.Image.MakeImageFromEncoded(data);
        bind(id, image);
      } finally {
        if (typeof data?.dispose === 'function') data.dispose();
      }
    }).catch(() => { /* Missing or invalid avatars fall back to the drawn face. */ });
    return () => {
      cancelled = true;
      // Unbind before disposing: no later frame can record a released native image.
      bind(id, null);
      if (typeof image?.dispose === 'function') image.dispose();
    };
  }, [id, uri, bind]);
}
