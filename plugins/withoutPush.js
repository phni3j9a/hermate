const { createRunOncePlugin, withSettingsGradle } = require('expo/config-plugins');

// Prebuild auto-applies an installed expo-notifications' config plugin unless a plugin with its name already ran.
const skipNotificationsPlugin = createRunOncePlugin(config => config, 'expo-notifications');

function excludeNotifications(text) {
  const anchor = /^expoAutolinking\.useExpoModules\(\)$/m;
  const exclude = "expoAutolinking.exclude = ['expo-notifications']";
  if (!anchor.test(text)) throw new Error('withoutPush: missing useExpoModules anchor');
  if (text.includes(exclude)) return text;
  return text.replace(anchor, `${exclude}\n$&`);
}

module.exports = config => withSettingsGradle(skipNotificationsPlugin(config), mod => {
  mod.modResults.contents = excludeNotifications(mod.modResults.contents);
  return mod;
});
module.exports.excludeNotifications = excludeNotifications;
