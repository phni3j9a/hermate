import type { ToolItem } from '../../hermes/bots/canonical-chat';

export function summarizeBotTools(tools: ToolItem[]) {
  if (tools.length < 2) return null;
  let latest: ToolItem | undefined, running = 0, failed = 0;
  for (const tool of tools) {
    if (!tool.done) { latest = tool; running++; }
    if (tool.failed) failed++;
  }
  const total = tools.length;
  const label = latest?.label ?? `${total} 件の操作`;
  const progress = [running ? `${total - running}/${total} 件完了` : '', failed ? `${failed} 件失敗` : ''].filter(Boolean).join(' · ');
  return { label, progress, running, failed, total };
}

export function toggleToolKeys(expanded: ReadonlySet<string>, keys: string[]) {
  const collapse = keys.some((key) => expanded.has(key));
  const next = new Set(expanded);
  for (const key of keys) {
    if (collapse) next.delete(key);
    else next.add(key);
  }
  return next;
}
