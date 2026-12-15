import { NativeModules, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import type { LoopbackCallback, NativeAuthPlatform } from './transport/native-auth';

interface LoopbackModule {
  start(path: string, timeoutMs: number, completeUrl: string, expectedState: string): Promise<{ id: string; port: number }>;
  awaitCallback(id: string): Promise<{ [K in keyof LoopbackCallback]: string | null }>;
  cancel(id: string): Promise<null>;
}
let inFlight: ReturnType<typeof WebBrowser.openAuthSessionAsync> | undefined;
function loopbackError(e: { code?: string }): never {
  throw Error(e?.code === 'E_TIMEOUT' ? 'timeout' : e?.code === 'E_CANCELLED' ? 'cancelled' : 'unreachable');
}
const native = Platform.OS === 'android' && NativeModules.HermateLoopbackAuth as LoopbackModule | undefined;
export const nativeAuth: NativeAuthPlatform | undefined = !native ? undefined : {
  crypto: {
    // Unlike getRandomBytes, getRandomValues never falls back to Math.random in debug builds.
    randomBytes: length => Crypto.getRandomValues(new Uint8Array(length)),
    sha256: async data => new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, data.slice())),
  },
  browser: {
    async open(url, returnUrl) {
      const previous = inFlight;
      if (previous) {
        // Android may only settle on foreground or redirect; dismissal isn't always available.
        try { WebBrowser.dismissAuthSession(); } catch {}
        await Promise.race([previous.catch(() => {}), new Promise(resolve => setTimeout(resolve, 1000))]);
        if (inFlight && inFlight !== previous) throw Error('browser');
      }
      let session: typeof inFlight;
      try {
        session = inFlight = WebBrowser.openAuthSessionAsync(url, returnUrl, { createTask: false, showInRecents: false });
        return (await session).type === 'success' ? 'returned' : 'closed';
      } catch { throw Error('browser'); }
      finally { if (inFlight === session) inFlight = undefined; }
    },
  },
  loopback: {
    async listen({ path, timeoutMs, completeUrl, expectedState }) {
      const { id, port } = await native.start(path, timeoutMs, completeUrl, expectedState).catch(loopbackError);
      const callback = native.awaitCallback(id).then(({ code, state, error, errorDescription }) => ({
        code: code ?? undefined, state: state ?? undefined, error: error ?? undefined, errorDescription: errorDescription ?? undefined,
      }), loopbackError);
      return { callback, redirectUri: `http://127.0.0.1:${port}${path}`, close: async () => { await native.cancel(id); } };
    },
  },
};
