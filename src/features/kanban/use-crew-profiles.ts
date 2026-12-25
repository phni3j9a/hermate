import { useProfiles } from '../../hermes/client-context';
import type { ProfileRow } from '../../hermes/transport/client';

// Keep the board’s allowed names and order, even when a profile has no local avatar.
export function useCrewProfiles(names: readonly string[]): ProfileRow[] {
  const profiles = useProfiles();
  const byName = new Map(profiles.map(row => [row.name, row]));
  return names.map(name => byName.get(name) ?? { name, path: '' });
}
