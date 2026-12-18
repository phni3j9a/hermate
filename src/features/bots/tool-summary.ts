import type { ToolPart } from '../chat/logic/thread';
import type { DetailTool } from './live-turn';
import type { ToolItem } from '../../hermes/bots/canonical-chat';

export interface ToolSummary {
  total: number;
  done: number;
  failed: number;
  running: number;
  latest: ToolItem | null;
  /** Latest tool's label, or `N 件の操作` when none is running/present. */
  label: string;
  /** `x/y 件完了 · n 件失敗` style counts (empty when everything succeeded silently). */
  progress: string;
  /** Short one-line summary such as `ツールを 3 件使用`. */
  summary: string;
}

/** Summary row content for 2+ tools; a single tool is rendered directly by the UI. */
export function summarizeBotTools(tools: readonly ToolItem[] | undefined): ToolSummary | null {
  if (!tools || tools.length < 2) return null;
  let running = 0, failed = 0;
  for (const tool of tools) {
    if (!tool.done) running++;
    if (tool.failed) failed++;
  }
  const total = tools.length, done = total - running;
  const latest = tools.findLast((tool) => !tool.done) ?? tools.at(-1) ?? null;
  const label = latest?.label ?? `${total} 件の操作`;
  const progress = [running ? `${done}/${total} 件完了` : '', failed ? `${failed} 件失敗` : ''].filter(Boolean).join(' · ');
  return { total, done, failed, running, latest, label, progress, summary: `ツールを ${total} 件使用` };
}

export function toggleToolKeys(expanded: ReadonlySet<string>, keys: readonly string[]): Set<string> {
  const collapse = keys.some((key) => expanded.has(key));
  const next = new Set(expanded);
  for (const key of keys) {
    if (collapse) next.delete(key);
    else next.add(key);
  }
  return next;
}

export interface OpenToolRef { itemKey: string; id: string }
type OpenToolRow = { key: string; kind: string; tools?: readonly DetailTool[] };
/** Resolve the open detail sheet's tool. `rows` is newest first (live tail before history): keep the selected
 *  row while it still holds the tool, otherwise take the newest match for a reused id. Single pass per render. */
export function findOpenTool(rows: readonly OpenToolRow[], ref: OpenToolRef): DetailTool | null {
  let newest: DetailTool | null = null;
  for (const row of rows) {
    if (row.kind !== 'bot' || !row.tools?.length) continue;
    const tool = row.tools.find((t) => t.key === ref.id);
    if (!tool) continue;
    if (row.key === ref.itemKey) return tool;
    newest ??= tool;
  }
  return newest;
}

/** A bot tool item (history ToolItem or live DetailTool) as the ToolDetailSheet / normal chat ToolPart. */
export function toToolPart(tool: DetailTool): ToolPart {
  return {
    type: 'tool',
    toolId: tool.key,
    name: tool.name,
    args: tool.args,
    preview: tool.label,
    progress: tool.progress ?? '',
    output: tool.output ?? '',
    exitCode: tool.exitCode,
    startedAt: tool.startedAt ?? null,
    endedAt: tool.endedAt ?? null,
    status: !tool.done ? 'running' : tool.failed ? 'error' : 'done',
  };
}
