// bun poc/test-loopback-config.ts — run both Expo mods against a temporary Android project.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { XML } from 'expo/config-plugins';
import app from '../app.json';
import withLoopbackHttp from '../plugins/withLoopbackHttp';

assert(app.expo.plugins.includes('./plugins/withLoopbackHttp'));
const platformProjectRoot = await mkdtemp(join(tmpdir(), 'hermate-android-'));
try {
  const { manifest, dangerous } = withLoopbackHttp({}).mods.android;
  const modRequest = { platformProjectRoot };
  const application = [{ $: { 'android:name': '.MainApplication' } }];
  const result = await manifest({ modRequest, modResults: { manifest: { application } } });
  assert.deepEqual(result.modResults.manifest.application, [{ $: {
    'android:name': '.MainApplication', 'android:networkSecurityConfig': '@xml/network_security_config',
  } }]);
  await dangerous({ modRequest });
  const path = join(platformProjectRoot, 'app/src/main/res/xml/network_security_config.xml');
  assert.deepEqual(await XML.readXMLAsync({ path }), {
    'network-security-config': {
      'base-config': [{ $: { cleartextTrafficPermitted: 'false' } }],
      'domain-config': [{
        $: { cleartextTrafficPermitted: 'true' },
        domain: ['127.0.0.1', 'localhost'].map(host => ({ _: host, $: { includeSubdomains: 'false' } })),
      }],
    },
  });
} finally {
  await rm(platformProjectRoot, { recursive: true, force: true });
}
console.log('test-loopback-config: all assertions passed');
