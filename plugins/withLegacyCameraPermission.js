const { withAndroidManifest } = require('expo/config-plugins');

// expo-image-picker requires WRITE_EXTERNAL_STORAGE to launch the camera only before Android 10.
module.exports = config => withAndroidManifest(config, mod => {
  const manifest = mod.modResults.manifest;
  const permissions = manifest['uses-permission'] ??= [];
  const name = 'android.permission.WRITE_EXTERNAL_STORAGE';
  const write = permissions.find(p => p.$['android:name'] === name) ?? { $: { 'android:name': name } };
  if (!permissions.includes(write)) permissions.push(write);
  manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
  write.$['android:maxSdkVersion'] = '28';
  write.$['tools:replace'] = 'android:maxSdkVersion';
  return mod;
});
