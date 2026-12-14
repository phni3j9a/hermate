import { NativeModules, Platform } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import type { LoopbackCallback, NativeAuthPlatform } from './transport/native-auth';

interface LoopbackModule {
  start(path: string, timeoutMs: number, completeUrl: string): Promise<{ id: string; port: number }>;
  awaitCallback(id: string): Promise<{ [K in keyof LoopbackCallback]: string | null }>;
  cancel(id: string): Promise<null>;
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
      return (await WebBrowser.openAuthSessionAsync(url, returnUrl)).type === 'success' ? 'returned' : 'closed';
    },
  },
  loopback: {
    async listen({ path, timeoutMs, completeUrl }) {
      const { id, port } = await native.start(path, timeoutMs, completeUrl);
      const callback = native.awaitCallback(id).then(({ code, state, error, errorDescription }) => ({
        code: code ?? undefined, state: state ?? undefined, error: error ?? undefined, errorDescription: errorDescription ?? undefined,
      }), e => { throw Error(['E_CANCELLED', 'E_TIMEOUT'].includes(e?.code) ? 'cancelled' : 'unreachable'); });
      return { callback, redirectUri: `http://127.0.0.1:${port}${path}`, close: async () => { await native.cancel(id); } };
    },
  },
};
