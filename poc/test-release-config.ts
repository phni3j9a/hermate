// bun poc/test-release-config.ts — exercise Expo config, Android mods and Push-disabled startup.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'bun:test';
import { AndroidConfig } from 'expo/config-plugins';
import app from '../app.json';
import configure from '../app.config';
import withRecentsProtection from '../plugins/withRecentsProtection';
import withLegacyCameraPermission from '../plugins/withLegacyCameraPermission';
import { applyReleaseSigning } from '../plugins/withReleaseSigning';
import withoutPush, { excludeNotifications } from '../plugins/withoutPush';

const platformProjectRoot = await mkdtemp(join(tmpdir(), 'hermate-release-'));
const modRequest = { platformProjectRoot };
const vars = ['HERMATE_UPLOAD_STORE_FILE', 'HERMATE_UPLOAD_STORE_PASSWORD', 'HERMATE_UPLOAD_KEY_ALIAS', 'HERMATE_UPLOAD_KEY_PASSWORD'];
const build = () => configure({ config: app.expo });
const names = (config: ReturnType<typeof build>) => config.plugins.map((p: string | unknown[]) => Array.isArray(p) ? p[0] : p);
try {
  delete process.env.HERMATE_PLAY_RELEASE;
  for (const key of vars) delete process.env[key];
  const file = join(platformProjectRoot, 'dummy');
  process.env.HERMATE_GOOGLE_SERVICES_FILE = file;
  assert.equal(build().android.googleServicesFile, undefined);
  await writeFile(file, '{}');
  const normal = build();
  assert.deepEqual(normal.extra, { playRelease: false, pushEnabled: true });
  assert.equal(normal.android.googleServicesFile, file);
  process.env.HERMATE_PLAY_RELEASE = '1';
  assert.throws(build, (error: Error) => vars.every(key => error.message.includes(key)));
  for (const key of vars) process.env[key] = 'dummy-secret';
  assert.throws(build, /HERMATE_UPLOAD_STORE_FILE/);
  process.env.HERMATE_UPLOAD_STORE_FILE = file;
  const play = build();
  assert.deepEqual(play.extra, { playRelease: true, pushEnabled: false });
  assert.equal(play.android.googleServicesFile, undefined);
  for (const plugin of ['expo-notifications', './plugins/withHermatePush']) {
    assert(names(normal).includes(plugin) && !names(play).includes(plugin));
  }
  for (const plugin of ['./plugins/withReleaseSigning', './plugins/withoutPush']) {
    assert(!names(normal).includes(plugin) && names(play).includes(plugin));
  }
  for (const config of [normal, play]) {
    assert(names(config).includes('./plugins/withRecentsProtection'));
    assert(names(config).includes('./plugins/withLoopbackHttp'));
    assert(names(config).includes('./plugins/withLoopbackAuth'));
    assert(names(config).includes('./plugins/withLegacyCameraPermission'));
  }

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
  const settings = excludeNotifications('expoAutolinking.useExpoModules()\n');
  assert.equal(settings, "expoAutolinking.exclude = ['expo-notifications']\nexpoAutolinking.useExpoModules()\n");
  assert.equal(excludeNotifications(settings), settings);
  assert.throws(() => excludeNotifications(''), /anchor/);
  // Blocks prebuild's auto-applied expo-notifications config plugin (it only runs when no same-named plugin ran).
  assert.equal(withoutPush({ _internal: {} })._internal.pluginHistory['expo-notifications'].version, 'UNVERSIONED');

  const modResults = { manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication' } }] } };
  AndroidConfig.AllowBackup.setAllowBackup(play, modResults);
  AndroidConfig.Permissions.addBlockedPermissions(modResults, play.android.blockedPermissions);
  const { manifest } = withLegacyCameraPermission({}).mods.android;
  const result = (await manifest({ modRequest, modResults })).modResults.manifest;
  assert.equal(result.application[0].$['android:allowBackup'], 'false');
  const permission = (name: string) => result['uses-permission'].find((p: any) => p.$['android:name'] === `android.permission.${name}`).$;
  for (const name of ['SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE']) assert.equal(permission(name)['tools:node'], 'remove');
  assert.equal(permission('WRITE_EXTERNAL_STORAGE')['android:maxSdkVersion'], '28');
  const { mainApplication } = withRecentsProtection(play).mods.android;
  const register = async (contents: string) => (await mainApplication({ modRequest, modResults: { contents } })).modResults.contents;
  const kotlin = await register('package app.hermate\n  PackageList(this).packages.apply {\n  }');
  assert.match(kotlin, /import app.hermate.recents.HermateRecentsPackage/);
  assert.match(kotlin, /add\(HermateRecentsPackage\(\)\)/);
  assert.equal(await register(kotlin), kotlin);
} finally {
  await rm(platformProjectRoot, { recursive: true, force: true });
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
