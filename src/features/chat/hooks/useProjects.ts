import { useCallback, useEffect, useState } from 'react';
import { useAuthState, useHermesClient } from '../../../hermes/client-context';
import type { ProjectInfo } from '../../../hermes/vendor/gateway-contract.generated';
import { currentAccount, onAccountChange } from '../../../storage/account-data';
import * as api from '../logic/api';
import { normalizePath, type ProjectChoice } from '../logic/projects';

// The last list per account, so a screen opens on it while the fresh one loads (Home, the drawer and a chat share it).
let last: { key: string; projects: ProjectInfo[] } | null = null;
onAccountChange(() => { last = null; });

/** The server's projects (archived included: callers filter with `liveProjects`) and the open-a-folder flow. */
export function useProjects() {
  const client = useHermesClient(),
    auth = useAuthState();
  const key = `${auth.origin}|${auth.username}`;
  const [projects, setProjects] = useState<ProjectInfo[]>(() => (last?.key === key ? last.projects : []));
  const refresh = useCallback(async () => {
    const owner = currentAccount();
    const list = await api.listProjects(client);
    if (owner !== currentAccount()) return [];
    last = { key, projects: list };
    setProjects(list);
    return list;
  }, [client, key]);
  useEffect(() => {
    setProjects(last?.key === key ? last.projects : []);
    if (auth.state === 'connected') void refresh().catch(() => {});
  }, [auth.state, key, refresh]);
  /** The project for a folder picked on the server: an existing one, else a new one (projects.create). A failed
   *  create still starts the chat in the folder, without a project. */
  const openFolder = useCallback(async (dir: string): Promise<{ choice: ProjectChoice; error?: string }> => {
    const cwd = normalizePath(dir);
    try {
      const { project, created } = await api.projectForFolder(client, cwd, projects);
      if (created) await refresh().catch(() => {});
      return { choice: { cwd, name: project.name, projectId: project.id } };
    } catch (e) {
      return { choice: { cwd, name: cwd.split('/').pop() || cwd }, error: String(e) };
    }
  }, [client, projects, refresh]);
  return { projects, refresh, openFolder };
}
