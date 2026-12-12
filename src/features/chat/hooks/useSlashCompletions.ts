import { useEffect, useRef, useState } from 'react';
import { useHermesClient } from '../../../hermes/client-context';
import type { CommandsCatalogResult, CompletionItem } from '../../../hermes/vendor/gateway-contract.generated';
import { commandsCatalog, completeSlash } from '../logic/api';
import { applyCompletion, catalogCompletions, completionQuery } from '../logic/slash';

const DEBOUNCE_MS = 120;
const fits = (f: { query: string; replaceFrom?: number | null }, q: string) => {
  const from = f.replaceFrom ?? 1;
  return from > 1
    ? q.slice(0, from) === f.query.slice(0, from) && !/\s/.test(q.slice(from))
    : !/\s/.test(q) && !/\s/.test(f.query);
};

/** The `/` popover's rows for the input `text`: `complete.slash` (the session's own skills when `sessionId` is
 *  known), else the `commands.catalog` names. Only the answer for the text as it is now is shown; a failure shows
 *  nothing. `accept` is the input after picking a row. */
export function useSlashCompletions(text: string, sessionId?: string | null, profile?: string) {
  const client = useHermesClient();
  const query = completionQuery(text);
  const key = JSON.stringify([profile, sessionId]);
  const [found, setFound] = useState<{ key: string; query: string; items: CompletionItem[]; replaceFrom?: number | null } | null>(null);
  const catalog = useRef<{ key: string; value: Promise<CommandsCatalogResult> } | null>(null);
  useEffect(() => {
    if (!query) return setFound(null);
    let gone = false;
    const timer = setTimeout(async () => {
      let next: { items: CompletionItem[]; replaceFrom?: number | null };
      try {
        const r = await completeSlash(client, query, sessionId, profile);
        next = { items: Array.isArray(r?.items) ? r.items.filter((i) => typeof i?.text === 'string' && i.text) : [], replaceFrom: r?.replace_from };
      } catch {
        if (gone) return;
        if (catalog.current?.key !== key) catalog.current = { key, value: commandsCatalog(client, sessionId, profile) };
        const c = catalog.current;
        next = { items: await c.value.then((v) => catalogCompletions(v, query), () => {
          if (catalog.current === c) catalog.current = null; // ask again next time
          return [];
        }) };
      }
      if (!gone) setFound({ key, query, ...next });
    }, DEBOUNCE_MS);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [client, query, sessionId, profile, key]);
  // the last answer stays up while the next one is on its way (no blink per keystroke), while it still fits: the same
  // command name stage, or the same argument being typed (its `replace_from` still points at it)
  const live = found?.key === key && query && fits(found, query) ? found : null;
  // a row that would leave the input as it is (the command typed in full) is not offered
  const items = live && query ? live.items.filter((i) => applyCompletion(query, i, live.replaceFrom).trim() !== query.trim()) : [];
  return {
    items,
    replaceFrom: live?.replaceFrom,
    accept: (item: CompletionItem) => (live && query ? applyCompletion(query, item, live.replaceFrom) : text),
  };
}
