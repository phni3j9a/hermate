// bun poc/test-release-config.ts — exercise Expo config, Android mods and Push-disabled startup.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { mock } from 'bun:test';
import { AndroidConfig } from 'expo/config-plugins';
import app from '../app.json';
import configure from '../app.config';
import withRecentsProtection from '../plugins/withRecentsProtection';
import withLegacyCameraPermission from '../plugins/withLegacyCameraPermission';
import withHermatePush from '../plugins/withHermatePush';
import { applyReleaseSigning } from '../plugins/withReleaseSigning';

const root = await mkdtemp(join(tmpdir(), 'hermate-release-'));
const platformProjectRoot = join(root, 'project');
await mkdir(platformProjectRoot);
const modRequest = { platformProjectRoot };
const vars = ['HERMATE_UPLOAD_STORE_FILE', 'HERMATE_UPLOAD_STORE_PASSWORD', 'HERMATE_UPLOAD_KEY_ALIAS', 'HERMATE_UPLOAD_KEY_PASSWORD'];
const envKeys = ['HOME', 'HERMATE_PLAY_RELEASE', 'HERMATE_GOOGLE_SERVICES_FILE', 'EXPO_PUBLIC_HERMATE_RELAY_URL', ...vars];
const original = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
const restoreEnv = () => {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};
const build = () => configure({ config: app.expo });
const names = (config: ReturnType<typeof build>) => config.plugins.map((p: string | unknown[]) => Array.isArray(p) ? p[0] : p);
try {
  // Point HOME at the temp dir so a developer's ~/.config/hermate/google-services.json cannot leak in.
  const fakeHome = join(root, 'home');
  await mkdir(fakeHome, { recursive: true });
  process.env.HOME = fakeHome;
  delete process.env.HERMATE_PLAY_RELEASE;
  for (const key of ['HERMATE_GOOGLE_SERVICES_FILE', 'EXPO_PUBLIC_HERMATE_RELAY_URL', ...vars]) delete process.env[key];

  // Normal mode: missing file is silently omitted; the default path is used when it exists.
  assert.equal(build().android.googleServicesFile, undefined);
  const defaultFile = join(fakeHome, '.config/hermate/google-services.json');
  await mkdir(dirname(defaultFile), { recursive: true });
  await writeFile(defaultFile, '{}');
  const normal = build();
  assert.deepEqual(normal.extra, { playRelease: false, pushEnabled: true });
  assert.equal(normal.android.googleServicesFile, defaultFile);
  // Ordinary builds may point at a self-hosted relay.
  process.env.EXPO_PUBLIC_HERMATE_RELAY_URL = 'https://relay.example.test';
  assert.equal(build().android.googleServicesFile, defaultFile);
  delete process.env.EXPO_PUBLIC_HERMATE_RELAY_URL;
  const envFile = join(root, 'env-google-services.json');
  await writeFile(envFile, '{}');
  process.env.HERMATE_GOOGLE_SERVICES_FILE = envFile;
  assert.equal(build().android.googleServicesFile, envFile);
  process.env.HERMATE_GOOGLE_SERVICES_FILE = join(root, 'missing.json');
  assert.equal(build().android.googleServicesFile, undefined);

  // Play mode: signing vars, an existing keystore and google-services.json are all required.
  process.env.HERMATE_GOOGLE_SERVICES_FILE = envFile;
  process.env.HERMATE_PLAY_RELEASE = '1';
  assert.throws(build, (error: Error) => vars.every(key => error.message.includes(key)));
  for (const key of vars) process.env[key] = 'dummy-secret';
  assert.throws(build, /HERMATE_UPLOAD_STORE_FILE/);
  const file = join(root, 'dummy');
  await writeFile(file, '{}');
  process.env.HERMATE_UPLOAD_STORE_FILE = file;
  process.env.HERMATE_GOOGLE_SERVICES_FILE = join(root, 'no-google-services.json');
  assert.throws(build, /HERMATE_GOOGLE_SERVICES_FILE/);
  delete process.env.HERMATE_GOOGLE_SERVICES_FILE;
  const emptyHome = join(root, 'empty-home');
  await mkdir(emptyHome);
  process.env.HOME = emptyHome;
  assert.throws(build, /HERMATE_GOOGLE_SERVICES_FILE/);
  process.env.HOME = fakeHome;
  // Play builds always use the published relay and reject a build-time override.
  process.env.EXPO_PUBLIC_HERMATE_RELAY_URL = 'https://relay.example.test';
  assert.throws(build, (error: Error) => error.message.includes('EXPO_PUBLIC_HERMATE_RELAY_URL') &&
    error.message.includes('Play builds always use the published relay'));
  delete process.env.EXPO_PUBLIC_HERMATE_RELAY_URL;
  const play = build(); // falls back to the default ~/.config path
  assert.deepEqual(play.extra, { playRelease: true, pushEnabled: true });
  assert.equal(play.android.googleServicesFile, defaultFile);
  process.env.HERMATE_GOOGLE_SERVICES_FILE = envFile;
  assert.equal(build().android.googleServicesFile, envFile);

  for (const config of [normal, play]) {
    for (const plugin of ['expo-notifications', './plugins/withHermatePush', './plugins/withRecentsProtection',
      './plugins/withLoopbackHttp', './plugins/withLoopbackAuth', './plugins/withLegacyCameraPermission']) {
      assert(names(config).includes(plugin), plugin);
    }
    assert(!names(config).includes('./plugins/withoutPush'));
  }
  assert(!names(normal).includes('./plugins/withReleaseSigning'));
  assert(names(play).includes('./plugins/withReleaseSigning'));

  const template = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            // see https://reactnative.dev/docs/signed-apk-android.
            signingConfig signingConfigs.debug
        }
    }
}`;
  const signed = applyReleaseSigning(template);
  assert.equal(applyReleaseSigning(signed), signed);
  assert.match(signed, /debug \{\s+signingConfig signingConfigs.debug/);
  assert.match(signed, /buildTypes[^]*release \{[^]*signingConfig signingConfigs.release/);
  assert.match(signed, /System.getenv\(name\)/);
  assert.match(signed, /throw new GradleException/);
  for (const key of vars) assert(signed.includes(key));
  assert(!signed.includes('dummy-secret') && !signed.includes(file));
  assert.throws(() => applyReleaseSigning(template.replace('signingConfigs {', 'other {')), /anchor/);
  assert.throws(() => applyReleaseSigning(template.replace('release {', 'other {')), /anchor/);

  const modResults = { manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication' } }] } };
  AndroidConfig.AllowBackup.setAllowBackup(play, modResults);
  AndroidConfig.Permissions.addBlockedPermissions(modResults, play.android.blockedPermissions);
  const { manifest } = withLegacyCameraPermission({}).mods.android;
  const result = (await manifest({ modRequest, modResults })).modResults.manifest;
  assert.equal(result.application[0].$['android:allowBackup'], 'false');
  const permission = (name: string) => result['uses-permission'].find((p: any) => p.$['android:name'] === `android.permission.${name}`).$;
  for (const name of ['SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE']) assert.equal(permission(name)['tools:node'], 'remove');
  assert.equal(permission('WRITE_EXTERNAL_STORAGE')['android:maxSdkVersion'], '28');
  const push = withHermatePush({ android: { package: 'app.hermate' } }).mods.android.manifest;
  const pushApp = (await push({ modRequest, modResults })).modResults.manifest.application[0];
  assert.deepEqual(pushApp['meta-data'].map((m: any) => m.$),
    [{ 'android:name': 'firebase_messaging_auto_init_enabled', 'android:value': 'false' }]); // opt-in: no token at first launch
  const { mainApplication } = withRecentsProtection(play).mods.android;
  const register = async (contents: string) => (await mainApplication({ modRequest, modResults: { contents } })).modResults.contents;
  const kotlin = await register('package app.hermate\n  PackageList(this).packages.apply {\n  }');
  assert.match(kotlin, /import app.hermate.recents.HermateRecentsPackage/);
  assert.match(kotlin, /add\(HermateRecentsPackage\(\)\)/);
  assert.equal(await register(kotlin), kotlin);
} finally {
  restoreEnv();
  await rm(root, { recursive: true, force: true });
}

let loaded = false;
mock.module('expo-constants', () => ({ default: { expoConfig: { extra: { playRelease: true, pushEnabled: false } } } }));
mock.module('expo-notifications', () => { loaded = true; return {}; });
mock.module('expo-crypto', () => ({}));
mock.module('expo-device', () => ({}));
mock.module('react-native', () => ({ AppState: {}, Linking: {} }));
mock.module('../src/hermes/client-context', () => ({ useAuthState: null, useHermesClient: null }));
mock.module('../src/hermes/push/store', () => { loaded = true; return {}; });
mock.module('../src/hermes/push/service', () => { loaded = true; return {}; });
mock.module('../src/storage/prefs-store', () => ({ getPrefs: null, updatePrefs: null, usePrefs: null }));
mock.module('../src/features/bots/bots-store', () => ({ loadBotsLocal: null }));
const { pushEnabled, playRelease } = await import('../src/config/release');
assert(playRelease && !pushEnabled);
const { usePushLinks, syncPushPrefs, syncBotMutes, refreshPushSummary } = await import('../src/features/notifications/use-push');
usePushLinks({} as never, true);
syncPushPrefs({} as never);
syncBotMutes({} as never);
refreshPushSummary();
assert.equal(loaded, false);
console.log('test-release-config: all assertions passed');
