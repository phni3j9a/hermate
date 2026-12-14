const { withAppBuildGradle } = require('expo/config-plugins');

const release = `        release {
            if (System.getenv('HERMATE_PLAY_RELEASE') != '1') throw new GradleException("Play prebuild requires HERMATE_PLAY_RELEASE=1")
            def requiredEnv = { name ->
                def value = System.getenv(name)
                if (!value?.trim()) throw new GradleException("Missing Play signing variable: " + name)
                return value
            }
            storeFile rootDir.parentFile.toPath().resolve(requiredEnv('HERMATE_UPLOAD_STORE_FILE')).toFile()
            if (!storeFile.isFile()) throw new GradleException("HERMATE_UPLOAD_STORE_FILE must point to an existing keystore")
            storePassword requiredEnv('HERMATE_UPLOAD_STORE_PASSWORD')
            keyAlias requiredEnv('HERMATE_UPLOAD_KEY_ALIAS')
            keyPassword requiredEnv('HERMATE_UPLOAD_KEY_PASSWORD')
        }`;

function applyReleaseSigning(text) {
  const configs = /^    signingConfigs \{$/m;
  const signing = /(^    buildTypes \{[\s\S]*?^        release \{\s*(?:\/\/[^\n]*\s*)*signingConfig signingConfigs\.)(debug|release)$/m;
  if (!configs.test(text) || !signing.test(text)) throw new Error('withReleaseSigning: missing signingConfigs or release signingConfig anchor');
  if (!text.includes(release)) text = text.replace(configs, `$&\n${release}`);
  return text.replace(signing, '$1release');
}

module.exports = config => withAppBuildGradle(config, mod => {
  mod.modResults.contents = applyReleaseSigning(mod.modResults.contents);
  return mod;
});
module.exports.applyReleaseSigning = applyReleaseSigning;
