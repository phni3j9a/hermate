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
  assert.match(first.kotlin, /fun start\(.*expectedState: String\?/);
  assert.match(first.kotlin, /ThreadPoolExecutor\(4, 4, .*SynchronousQueue/);
  assert.match(first.kotlin, /workers\.execute[\s\S]*RejectedExecutionException/);
  assert.match(first.kotlin, /output\.write\(.*\)\s*output\.flush\(\)\s*runCatching \{ peer\.shutdownOutput\(\) \}/);
  assert.match(first.kotlin, /query\["state"\] != expectedState\) \{\s*return respond\(peer, "400 Bad Request"/);
  assert.match(first.kotlin, /if \(session\.done\) return[\s\S]*lingering\.add\(session\)\s*session\.timer\.schedule\(5000L\) \{ close\(session\) \}/);
  assert.match(first.kotlin, /workers\.shutdownNow\(\)/);
  assert.match(first.contents, /import test\.example\.auth\.HermateAuthPackage/);
  assert.match(first.contents, /add\(HermateAuthPackage\(\)\)/);
  assert.deepEqual(await apply(first.contents), first);
} finally {
  await rm(platformProjectRoot, { recursive: true, force: true });
}
console.log('test-loopback-auth-plugin: all assertions passed');
