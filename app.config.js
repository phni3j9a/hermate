// Adds the Firebase client config only when it exists on this machine. It is never committed (.gitignore):
// HERMATE_GOOGLE_SERVICES_FILE, else ~/.config/hermate/google-services.json. Without it the app still builds,
// but FCM (push notifications) is unavailable.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

module.exports = ({ config }) => {
  const file = process.env.HERMATE_GOOGLE_SERVICES_FILE || path.join(os.homedir(), '.config/hermate/google-services.json');
  if (!fs.existsSync(file)) return config;
  return { ...config, android: { ...config.android, googleServicesFile: file } };
};
