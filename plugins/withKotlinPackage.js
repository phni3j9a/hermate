const fs = require('node:fs/promises');
const path = require('node:path');
const { withDangerousMod, withMainApplication } = require('expo/config-plugins');

function addPackage(text, namespace, name) {
  const imp = `import ${namespace}.${name}`;
  if (!text.includes(imp)) text = text.replace(/^package [\w.]+$/m, `$&\n\n${imp}`);
  if (text.includes(`add(${name}())`)) return text;
  const apply = /^( *)([^\n]*PackageList\(this\)\.packages\.apply *\{)/m;
  const variable = /^( *)val packages = PackageList\(this\)\.packages *$/m;
  if (apply.test(text)) return text.replace(apply, `$&\n$1  add(${name}())`);
  if (variable.test(text)) return text.replace(variable, `$&\n$1packages.add(${name}())`);
  throw new Error(`${name}: missing MainApplication.kt PackageList anchor`);
}

module.exports = function withKotlinPackage(config, folder, name) {
  const pkg = config.android?.package;
  if (!pkg) throw new Error(`${name} requires android.package`);
  withMainApplication(config, mod => {
    mod.modResults.contents = addPackage(mod.modResults.contents, `${pkg}.${folder}`, name);
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const src = path.join(__dirname, `hermate-${folder}/kotlin`);
    const dest = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/java', ...pkg.split('.'), folder);
    await fs.mkdir(dest, { recursive: true });
    for (const file of (await fs.readdir(src)).filter(f => f.endsWith('.kt'))) {
      const template = await fs.readFile(path.join(src, file), 'utf8');
      await fs.writeFile(path.join(dest, file), template.replace('__APP_PACKAGE__', pkg));
    }
    return mod;
  }]);
};
