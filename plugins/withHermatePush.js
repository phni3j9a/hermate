const withKotlinPackage = require('./withKotlinPackage');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withHermatePush(config) {
  const pkg = config.android?.package;
  if (!pkg) throw new Error('withHermatePush requires android.package');
  withAndroidManifest(config, mod => {
    const manifest = mod.modResults.manifest;
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const ours = `${pkg}.push.HermateFirebaseMessagingService`;
    const expo = 'expo.modules.notifications.service.ExpoFirebaseMessagingService';
    app.service = (app.service || []).filter(s => ![ours, expo].includes(s.$['android:name']));
    app.service.push({ $: { 'android:name': ours, 'android:exported': 'false' }, 'intent-filter': [{
      $: { 'android:priority': '100' }, action: [{ $: { 'android:name': 'com.google.firebase.MESSAGING_EVENT' } }],
    }] }, { $: { 'android:name': expo, 'tools:node': 'remove' } });
    // Push is opt-in: without this, Firebase contacts Google for a token at first launch. getToken() still works.
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, 'firebase_messaging_auto_init_enabled', 'false');
    return mod;
  });
  withAppBuildGradle(config, mod => {
    // Expo supplies messaging at runtime, but its implementation dependency is not on our compile classpath.
    // Compile against the version expo-notifications ships so the two never drift apart.
    const gradle = require('node:fs').readFileSync(
      path.join(path.dirname(require.resolve('expo-notifications/package.json', { paths: [mod.modRequest.projectRoot] })), 'android/build.gradle'), 'utf8');
    const version = /com\.google\.firebase:firebase-messaging:([\w.-]+)/.exec(gradle)?.[1];
    if (!version) throw new Error('withHermatePush: firebase-messaging version not found in expo-notifications');
    const dep = `compileOnly("com.google.firebase:firebase-messaging:${version}")`;
    const contents = mod.modResults.contents.replace(/\ndependencies \{ compileOnly\("com\.google\.firebase:firebase-messaging:[^"]*"\) \}\n/, '');
    mod.modResults.contents = `${contents}\ndependencies { ${dep} }\n`;
    return mod;
  });
  return withKotlinPackage(config, 'push', 'HermatePushPackage');
};
