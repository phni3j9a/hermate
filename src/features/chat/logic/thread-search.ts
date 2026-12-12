import type { Row } from '../thread/rows';

const fold = (text: string) => text.normalize('NFKC').toLowerCase();
export function matchesQuery(query: string) {
  const q = fold(query.trim());
  return (text: string) => !!q && fold(text).includes(q);
}

// Same order as the inverted list's data (latest first). A whole turn counts only once.
export function threadHits(data: Row[], query: string) {
  if (!query.trim()) return [];
  const matches = matchesQuery(query);
  return data.flatMap((row) => {
    const text = row.kind === 'user' ? row.item.text : row.kind === 'turn' ? row.copyText : '';
    return matches(text) ? [row.key] : [];
  });
}

export function moveHit(hits: string[], current: string | undefined, step: 1 | -1) {
  const index = current ? hits.indexOf(current) : -1;
  return hits[index < 0 ? 0 : (index + hits.length + step) % hits.length];
}
