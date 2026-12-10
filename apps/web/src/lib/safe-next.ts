/**
 * Returns `next` only when it is a same-origin relative path (STACK.md §8 → Route protection),
 * otherwise `fallback`. This stops open redirects such as `?next=https://evil.example`,
 * `?next=//evil.example` or `?next=/\evil.example` (browsers treat `\` like `/`).
 */
export function safeNextPath(next: string | null | undefined, fallback = '/'): string {
  if (!next?.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  // Control characters (tabs, newlines) are stripped by URL parsers and can hide a `//`.
  for (const char of next) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return fallback;
  }
  const base = 'https://forgestack.invalid';
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
