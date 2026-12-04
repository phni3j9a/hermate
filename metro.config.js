const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');
const config = getDefaultConfig(__dirname);
const vendor = path.join(__dirname, 'src/hermes/vendor');
config.resolver.resolveRequest = (context, name, platform) => {
  if (path.dirname(context.originModulePath) === vendor && /^\.\/[^/]+\.js$/.test(name)) {
    name = name.slice(0, -3) + '.ts';
  }
  return context.resolveRequest(context, name, platform);
};
module.exports = config;
