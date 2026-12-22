const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = ({ config }) => {
  const playRelease = process.env.HERMATE_PLAY_RELEASE === '1';
  const android = { ...config.android };
  delete android.googleServicesFile;
  const plugins = [...config.plugins, './plugins/withRecentsProtection', './plugins/withInAppBrowser'];
  if (playRelease) {
    if (process.env.EXPO_PUBLIC_HERMATE_RELAY_URL?.trim()) {
      throw new Error('EXPO_PUBLIC_HERMATE_RELAY_URL cannot be set in Play builds: Play builds always use the published relay');
    }
    const missing = ['HERMATE_UPLOAD_STORE_FILE', 'HERMATE_UPLOAD_STORE_PASSWORD', 'HERMATE_UPLOAD_KEY_ALIAS', 'HERMATE_UPLOAD_KEY_PASSWORD']
      .filter(name => !process.env[name]?.trim());
    if (missing.length) throw new Error(`Missing Play signing variables: ${missing.join(', ')}`);
    let store;
    try { store = fs.statSync(process.env.HERMATE_UPLOAD_STORE_FILE); } catch {}
    if (!store?.isFile()) {
      throw new Error('HERMATE_UPLOAD_STORE_FILE must point to an existing keystore');
    }
    plugins.push('./plugins/withReleaseSigning');
  }
  const home = process.env.HOME || os.homedir();
  const file = process.env.HERMATE_GOOGLE_SERVICES_FILE || path.join(home, '.config/hermate/google-services.json');
  let services;
  try { services = fs.statSync(file); } catch {}
  if (services?.isFile()) android.googleServicesFile = file;
  else if (playRelease) throw new Error('HERMATE_GOOGLE_SERVICES_FILE must point to an existing google-services.json (or place it at ~/.config/hermate/google-services.json)');
  return { ...config, android, plugins, extra: { ...config.extra, playRelease, pushEnabled: true } };
};
