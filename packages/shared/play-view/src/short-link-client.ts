import { parseShortLink } from './short-link-url';
import { parseSharePath, sharePrefix } from './short-links';

const SITE_ORIGIN = 'https://www.boardsesh.com';
const LOOKUP_TIMEOUT_MS = 1200;
const CACHE_TTL_MS = 120_000;
const MAX_SAVED = 64;
const MAX_PENDING = 6;

/**
 * Call only for public targets. In particular, an unlisted board can look
 * exactly like a public board. The server independently verifies visibility.
 * Keep the cache local to the running app or browser tab.
 */
export function createShortLinkClient(backendOrigin: string, request: typeof fetch = (...args) => fetch(...args)) {
  const saved = new Map<string, { url: string; expires: number }>();
  const pending = new Map<string, Promise<string>>();

  // Browser share and clipboard APIs need the tap, so this must be synchronous.
  function read(url: string): string {
    const cached = saved.get(url);
    return cached && cached.expires > Date.now() ? cached.url : url;
  }

  async function issue(path: string, prefix: string, signal: AbortSignal): Promise<string | null> {
    const response = await request(`${backendOrigin}/share-links`, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path }),
      signal,
    });
    if (!response.ok) {
      return null;
    }
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('url' in body) || typeof body.url !== 'string') {
      return null;
    }
    return parseShortLink(body.url)?.startsWith(`/${prefix}/`) ? body.url : null;
  }

  async function lookup(url: string, path: string, prefix: string): Promise<string> {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    // Also bound the wait in a transport that ignores abort during a body read.
    const deadline = new Promise<null>((resolve) => {
      timeout = setTimeout(() => {
        resolve(null);
        controller.abort();
      }, LOOKUP_TIMEOUT_MS);
    });
    try {
      const shortUrl = await Promise.race([issue(path, prefix, controller.signal), deadline]);
      if (!shortUrl) {
        return url;
      }
      saved.delete(url);
      if (saved.size >= MAX_SAVED) {
        const oldest = saved.keys().next();
        if (!oldest.done) {
          saved.delete(oldest.value);
        }
      }
      saved.set(url, { url: shortUrl, expires: Date.now() + CACHE_TTL_MS });
      return shortUrl;
    } catch {
      return url;
    } finally {
      clearTimeout(timeout);
      pending.delete(url);
    }
  }

  function prepare(url: string): Promise<string> {
    if (!url.startsWith(`${SITE_ORIGIN}/`) || /[?#]/.test(url)) {
      return Promise.resolve(url);
    }
    const cached = read(url);
    if (cached !== url) {
      return Promise.resolve(cached);
    }
    const existing = pending.get(url);
    if (existing) {
      return existing;
    }
    if (pending.size >= MAX_PENDING) {
      return Promise.resolve(url);
    }
    const path = url.slice(SITE_ORIGIN.length);
    const target = parseSharePath(path);
    if (!target) {
      return Promise.resolve(url);
    }
    const result = lookup(url, path, sharePrefix(target));
    pending.set(url, result);
    return result;
  }

  return { read, prepare };
}
