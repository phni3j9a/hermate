export type MdInline =
  | { type: 'text' | 'code'; text: string }
  | { type: 'strong' | 'em' | 'strike'; children: MdInline[] }
  | { type: 'link'; url: string; children: MdInline[] }
  | { type: 'break' };
export type MdBlock =
  | { type: 'heading'; level: number; children: MdInline[] }
  | { type: 'paragraph'; children: MdInline[] }
  | { type: 'code'; lang: string; text: string; open: boolean }
  | { type: 'list'; ordered: boolean; start: number; items: MdBlock[][] }
  | { type: 'blockquote'; children: MdBlock[] }
  | { type: 'table'; header: MdInline[][]; align: ('left' | 'right' | 'center' | null)[]; rows: MdInline[][][] }
  | { type: 'hr' };
export function parseInline(text: string): MdInline[] {
  return inline(text, 0);
}
function inline(text: string, depth: number): MdInline[] {
  const root: MdInline[] = [];
  let out = root;
  const stack: { token: string; parent: MdInline[]; body: MdInline[] }[] = [];
  const literal = (s: string) => {
    const last = out[out.length - 1];
    if (last?.type === 'text') last.text += s;
    else if (s) out.push({ type: 'text', text: s });
  };
  const ticks = new Map<number, number>();
  const next = new Map<number, number>();
  for (const m of text.matchAll(/`+/g)) {
    const prev = ticks.get(m[0].length);
    if (prev !== undefined) next.set(prev, m.index);
    ticks.set(m[0].length, m.index);
  }
  const tokens = /`+|\[[^\[\]\n]*\]\([^\s)]+\)|https?:\/\/[^\s<>]+|\*{1,3}|_{1,3}|~~| {2,}\n?|\\\n|\n/g;
  let cursor = 0,
    m: RegExpExecArray | null;
  while ((m = tokens.exec(text))) {
    const t = m[0],
      i = m.index;
    literal(text.slice(cursor, i));
    cursor = tokens.lastIndex;
    if (t[0] === '`') {
      const end = next.get(i);
      if (end === undefined) literal(t);
      else {
        out.push({ type: 'code', text: text.slice(cursor, end) });
        cursor = tokens.lastIndex = end + t.length;
      }
    } else if (t[0] === '[') {
      const j = t.indexOf('](');
      out.push({
        type: 'link',
        url: t.slice(j + 2, -1),
        children: depth < 2 ? inline(t.slice(1, j), depth + 1) : [{ type: 'text', text: t.slice(1, j) }],
      });
    } else if (t.startsWith('http')) {
      let end = t.length;
      while (end && '.,!?;:)'.includes(t[end - 1])) end--;
      const url = t.slice(0, end);
      out.push({ type: 'link', url, children: [{ type: 'text', text: url }] });
      literal(t.slice(url.length));
    } else if (t[0] === ' ' && !t.endsWith('\n')) literal(t);
    else if (t.endsWith('\n')) {
      if (t.length > 1) out.push({ type: 'break' });
      else literal(' ');
    } else if (
      t[0] === '_' &&
      /[\p{L}\p{N}]/u.test(text[i - 1] || ' ') &&
      /[\p{L}\p{N}]/u.test(text[cursor] || ' ')
    )
      literal(t);
    else if (stack.at(-1)?.token === t && !/\s/.test(text[i - 1] || ' ')) {
      const f = stack.pop()!;
      out = f.parent;
      const children: MdInline[] = t.length === 3 ? [{ type: 'em', children: f.body }] : f.body;
      out.push({ type: t === '~~' ? 'strike' : t.length > 1 ? 'strong' : 'em', children });
    } else if (stack.length < 32 && !/\s/.test(text[cursor] || ' ')) {
      const body: MdInline[] = [];
      stack.push({ token: t, parent: out, body });
      out = body;
    } else literal(t);
  }
  literal(text.slice(cursor));
  while (stack.length) {
    const f = stack.pop()!;
    out = f.parent;
    literal(f.token);
    for (const n of f.body) out.push(n);
  }
  return root;
}
const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/;
const list = /^( *)([-+*]|\d+\.)\s+(.*)$/;
const hr = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;
const cells = (s: string) =>
  s
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());
const divider = (s: string) => s.includes('|') && cells(s).every((c) => /^:?-{3,}:?$/.test(c));
export function parseMarkdown(src: string): MdBlock[] {
  return blocks(src.replace(/\r\n?/g, '\n').split('\n'), 0);
}
function blocks(lines: string[], depth: number): MdBlock[] {
  if (depth >= 32) return [{ type: 'paragraph', children: parseInline(lines.join('\n')) }];
  const result: MdBlock[] = [];
  let i = 0;
  const special = (s: string) =>
    !s.trim() || fence.test(s) || /^\s*>|^#{1,6}\s/.test(s) || hr.test(s) || list.test(s);
  while (i < lines.length) {
    const s = lines[i++];
    if (!s.trim()) continue;
    const f = s.match(fence),
      h = s.match(/^(#{1,6})\s+(.*)$/),
      l = s.match(list);
    if (f) {
      const content: string[] = [];
      const close = new RegExp(`^ {0,3}${f[1][0]}{${f[1].length},}\\s*$`);
      while (i < lines.length && !close.test(lines[i])) content.push(lines[i++]);
      const open = i === lines.length;
      if (!open) i++;
      result.push({ type: 'code', lang: f[2].trim().split(/\s/)[0], text: content.join('\n'), open });
    } else if (h) result.push({ type: 'heading', level: h[1].length, children: parseInline(h[2]) });
    else if (hr.test(s)) result.push({ type: 'hr' });
    else if (/^\s*>/.test(s)) {
      const body = [s];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++]);
      result.push({
        type: 'blockquote',
        children: blocks(
          body.map((v) => v.replace(/^\s*> ?/, '')),
          depth + 1,
        ),
      });
    } else if (l) {
      const ordered = /\d/.test(l[2]),
        items: MdBlock[][] = [];
      let current = l;
      for (;;) {
        const body = [current[3]];
        while (i < lines.length) {
          const indent = lines[i].match(/^ */)![0].length;
          if (indent <= l[1].length) break;
          body.push(lines[i++].slice(Math.min(current[1].length + current[2].length + 1, indent)));
        }
        items.push(blocks(body, depth + 1));
        const n = lines[i]?.match(list);
        if (!n || n[1] !== l[1] || /\d/.test(n[2]) !== ordered) break;
        current = n;
        i++;
      }
      result.push({ type: 'list', ordered, start: ordered ? parseInt(l[2], 10) : 1, items });
    } else if (s.includes('|') && divider(lines[i] || '')) {
      const header = cells(s).map(parseInline),
        align = cells(lines[i++]).map((c) =>
          c.startsWith(':')
            ? c.endsWith(':')
              ? ('center' as const)
              : ('left' as const)
            : c.endsWith(':')
              ? ('right' as const)
              : null,
        );
      const rows: MdInline[][][] = [];
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]).map(parseInline));
      result.push({ type: 'table', header, align, rows });
    } else {
      const body = [s];
      while (i < lines.length && !special(lines[i]) && !(lines[i].includes('|') && divider(lines[i + 1] || '')))
        body.push(lines[i++]);
      result.push({ type: 'paragraph', children: parseInline(body.join('\n')) });
    }
  }
  return result;
}
