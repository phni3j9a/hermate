const fs = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withAppBuildGradle, withDangerousMod, withMainApplication } = require('expo/config-plugins');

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
    return mod;
  });
  withMainApplication(config, mod => {
    let text = mod.modResults.contents;
    const imp = `import ${pkg}.push.HermatePushPackage`;
    if (!text.includes(imp)) text = text.replace(/^package [\w.]+$/m, `$&\n\n${imp}`);
    if (!/^\s*(?:packages\.)?add\(HermatePushPackage\(\)\)/m.test(text)) {
      const apply = /^( *)([^\n]*PackageList\(this\)\.packages\.apply *\{)/m;
      const variable = /^( *)val packages = PackageList\(this\)\.packages *$/m;
      if (apply.test(text)) text = text.replace(apply, '$&\n$1  add(HermatePushPackage())');
      else if (variable.test(text)) text = text.replace(variable, '$&\n$1packages.add(HermatePushPackage())');
      else throw new Error('withHermatePush: missing MainApplication.kt PackageList anchor');
    }
    mod.modResults.contents = text;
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
  return withDangerousMod(config, ['android', async mod => {
    const src = path.join(__dirname, 'hermate-push/android');
    const dest = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java', ...pkg.split('.'), 'push');
    await fs.mkdir(dest, { recursive: true });
    for (const file of (await fs.readdir(src)).filter(f => f.endsWith('.kt'))) {
      const template = await fs.readFile(path.join(src, file), 'utf8');
      await fs.writeFile(path.join(dest, file), template.replace('__APP_PACKAGE__', pkg));
    }
    return mod;
  }]);
};
