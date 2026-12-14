const { withSettingsGradle } = require('expo/config-plugins');

function excludeNotifications(text) {
  const anchor = /^expoAutolinking\.useExpoModules\(\)$/m;
  const exclude = "expoAutolinking.exclude = ['expo-notifications']";
  if (!anchor.test(text)) throw new Error('withoutPush: missing useExpoModules anchor');
  if (text.includes(exclude)) return text;
  return text.replace(anchor, `${exclude}\n$&`);
}

module.exports = config => withSettingsGradle(config, mod => {
  mod.modResults.contents = excludeNotifications(mod.modResults.contents);
  return mod;
});
module.exports.excludeNotifications = excludeNotifications;
