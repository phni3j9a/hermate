// Pure Set-Cookie / Cookie jar helpers for RN (credentials: 'omit') and Node/Bun.
// Keeping cookies out of Android's unencrypted WebView CookieManager lets the app
// persist session cookies solely in OS secure storage (expo-secure-store).

export function splitSetCookieHeader(raw: string): string[] {
  const result: string[] = [];
  let start = 0;
  let inExpires = false;
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;

    if (ch === ';') {
      inExpires = false;
      let j = i + 1;
      while (j < raw.length && raw[j] === ' ') j++;
      if (raw.slice(j, j + 8).toLowerCase() === 'expires=') {
        inExpires = true;
      }
      continue;
    }

    if (ch === ',' && !inExpires) {
      const part = raw.slice(start, i).trim();
      if (part) result.push(part);
      start = i + 1;
    }
  }

  const tail = raw.slice(start).trim();
  if (tail) result.push(tail);
  return result;
}

export function extractSetCookieHeaders(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === 'function') {
    const list = withGetSetCookie.getSetCookie();
    if (list.length > 0) return list.flatMap(splitSetCookieHeader);
  }
  const combined = headers.get('set-cookie');
  return combined ? splitSetCookieHeader(combined) : [];
}

function isDeletion(value: string, attrs: string[]): boolean {
  if (value === '') return true;
  for (const attr of attrs) {
    const eq = attr.indexOf('=');
    if (eq === -1) continue;
    const key = attr.slice(0, eq).trim().toLowerCase();
    if (key === 'max-age') {
      const n = Number(attr.slice(eq + 1).trim());
      if (Number.isFinite(n) && n <= 0) return true;
    }
  }
  return false;
}

export class CookieJar {
  private readonly cookies = new Map<string, string>();

  constructor(initial?: Record<string, string>) {
    if (initial) this.restore(initial);
  }

  get size(): number {
    return this.cookies.size;
  }

  apply(headers: Headers): boolean {
    const setCookies = extractSetCookieHeaders(headers);
    if (setCookies.length === 0) return false;
    let changed = false;

    for (const raw of setCookies) {
      const segments = raw.split(';');
      const pair = segments[0]?.trim() ?? '';
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (!name) continue;

      if (isDeletion(value, segments.slice(1))) {
        if (this.cookies.delete(name)) changed = true;
      } else if (this.cookies.get(name) !== value) {
        this.cookies.set(name, value);
        changed = true;
      }
    }

    return changed;
  }

  header(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return Array.from(this.cookies.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  snapshot(): Record<string, string> {
    return Object.fromEntries(this.cookies.entries());
  }

  restore(entries: Record<string, string>): void {
    this.cookies.clear();
    for (const [name, value] of Object.entries(entries)) {
      if (name && value) this.cookies.set(name, value);
    }
  }

  clear(): void {
    this.cookies.clear();
  }
}
