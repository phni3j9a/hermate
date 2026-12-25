// Entering the demo from the gate: the first-time trial marks onboarding seen on the real account and
// turns on only the team hint inside demoPrefs. Later demos and existing users change nothing.
import { DemoBackend } from '../../hermes/demo/backend';
import type { HermesClient } from '../../hermes/transport/client';
import { enableDemoFirstRunTip, getPrefs, markOnboardingSeen } from '../../storage/prefs-store';

export async function startDemoFromGate(client: Pick<HermesClient, 'startDemo'>): Promise<void> {
  const firstRun = !getPrefs().onboardingSeen;
  if (firstRun) await markOnboardingSeen().catch(() => {});
  try {
    await client.startDemo(new DemoBackend());
  } catch {
    return;
  }
  if (firstRun) await enableDemoFirstRunTip().catch(() => {});
}
