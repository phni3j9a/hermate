// bun poc/test-loopback-auth-plugin.ts — exercise Kotlin emission and package registration twice.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import withLoopbackAuth from '../plugins/withLoopbackAuth';

const platformProjectRoot = await mkdtemp(join(tmpdir(), 'hermate-auth-'));
try {
  const modRequest = { platformProjectRoot };
  const { dangerous, mainApplication } = withLoopbackAuth({ android: { package: 'test.example' } }).mods.android;
  const apply = async (contents: string) => {
    await dangerous({ modRequest });
    const file = join(platformProjectRoot, 'app/src/main/java/test/example/auth/HermateLoopbackAuthModule.kt');
    const kotlin = await readFile(file, 'utf8');
    const { modResults } = await mainApplication({ modRequest, modResults: { contents } });
    return { kotlin, contents: modResults.contents };
  };
  const first = await apply('package test.example\n  PackageList(this).packages.apply {\n  }');
  assert.match(first.kotlin, /^package test\.example\.auth\n/);
  assert(!first.kotlin.includes('__APP_PACKAGE__'));
  assert.match(first.kotlin, /class HermateAuthPackage : ReactPackage/);
  assert.match(first.kotlin, /getName\(\) = "HermateLoopbackAuth"/);
  assert.match(first.kotlin, /try \{\s*peer\.getOutputStream\(\)\.write\(.*\)\s*\} catch \(_: IOException\)/);
  assert.match(first.contents, /import test\.example\.auth\.HermateAuthPackage/);
  assert.match(first.contents, /add\(HermateAuthPackage\(\)\)/);
  assert.deepEqual(await apply(first.contents), first);
} finally {
  await rm(platformProjectRoot, { recursive: true, force: true });
}
console.log('test-loopback-auth-plugin: all assertions passed');
