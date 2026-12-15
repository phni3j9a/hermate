import { buildChatItems, type ToolItem } from '../../hermes/bots/canonical-chat';
import type { TranscriptMessage } from '../../hermes/vendor/gateway-contract.generated';

export function summarizeBotTools(tools: ToolItem[]) {
  if (tools.length < 2) return null;
  let latest: ToolItem | undefined, running = 0, failed = 0;
  for (const tool of tools) {
    if (!tool.done) { latest = tool; running++; }
    if (tool.failed) failed++;
  }
  const total = tools.length;
  const label = latest?.label ?? `${total} 件の操作`;
  const progress = failed ? `${failed} 件失敗${running ? ` · ${running} 件実行中` : ''}`
    : running > 1 ? `他 ${running - 1} 件実行中` : running ? `${total - running} 件完了` : '';
  return { label, progress, running, failed, total };
}

/** A reload can settle several turns together. Pair newest first, never with an older turn already on screen. */
export function carryToolExpansion(expanded: Set<string>, liveKeys: string[], previous: TranscriptMessage[], page: TranscriptMessage[]) {
  if (!liveKeys.some((key) => expanded.has(key))) return expanded;
  const seen = new Set(previous.map((r) => String(r.row_id)));
  const stored = buildChatItems(page, new Date()).filter((item) => item.kind === 'bot' && item.tools.length > 1 && !seen.has(item.key));
  const next = new Set(expanded);
  for (let i = liveKeys.length - 1; i >= 0; i--) {
    const item = stored.pop();
    if (next.delete(liveKeys[i]) && item) next.add(item.key);
  }
  return next;
}
