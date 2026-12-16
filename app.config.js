const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = ({ config }) => {
  const playRelease = process.env.HERMATE_PLAY_RELEASE === '1';
  const android = { ...config.android };
  delete android.googleServicesFile;
  let plugins = [...config.plugins, './plugins/withRecentsProtection', './plugins/withInAppBrowser'];
  if (playRelease) {
    const missing = ['HERMATE_UPLOAD_STORE_FILE', 'HERMATE_UPLOAD_STORE_PASSWORD', 'HERMATE_UPLOAD_KEY_ALIAS', 'HERMATE_UPLOAD_KEY_PASSWORD']
      .filter(name => !process.env[name]?.trim());
    if (missing.length) throw new Error(`Missing Play signing variables: ${missing.join(', ')}`);
    let store;
    try { store = fs.statSync(process.env.HERMATE_UPLOAD_STORE_FILE); } catch {}
    if (!store?.isFile()) {
      throw new Error('HERMATE_UPLOAD_STORE_FILE must point to an existing keystore');
    }
    plugins = plugins.filter(p => !['expo-notifications', './plugins/withHermatePush'].includes(Array.isArray(p) ? p[0] : p));
    plugins.push('./plugins/withoutPush', './plugins/withReleaseSigning');
  } else {
    const file = process.env.HERMATE_GOOGLE_SERVICES_FILE || path.join(os.homedir(), '.config/hermate/google-services.json');
    if (fs.existsSync(file)) android.googleServicesFile = file;
  }
  return { ...config, android, plugins, extra: { ...config.extra, playRelease, pushEnabled: !playRelease } };
};
