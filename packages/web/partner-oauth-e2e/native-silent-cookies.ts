import type { BrowserContext } from '@playwright/test';
import { Headers, getSetCookies } from 'undici';

export type NativeCookieUpdate = Parameters<BrowserContext['addCookies']>[0][number];

const maxExpires = 253402300799;

function domainMatches(hostname: string, domain: string) {
  return hostname === domain || (domain.startsWith('.') && `.${hostname}`.endsWith(domain));
}

/** Retain the installed browser SDK's raw-attribute normalization quirks. */
export function sourceScopedCookies(responseURL: string, lines: readonly string[]): NativeCookieUpdate[] {
  const target = new URL(responseURL);
  const defaultPath = `/${target.pathname.slice(1).split('/').slice(0, -1).join('/')}`;
  const cookies: NativeCookieUpdate[] = [];
  for (const line of lines) {
    const headers = new Headers();
    headers.append('set-cookie', line);
    const parsed = getSetCookies(headers)[0];
    const pieces = line
      .split(';')
      .filter((piece) => piece.trim().length > 0)
      .map((piece): [string, string] => {
        const separator = piece.indexOf('=');
        if (separator === -1) {
          return [piece.trim(), ''];
        }
        return [piece.slice(0, separator).trim(), piece.slice(separator + 1).trim()];
      });
    if (!pieces.length) {
      continue;
    }
    const cookie = {
      name: parsed?.name ?? pieces[0][0],
      value: parsed?.value ?? pieces[0][1],
      domain: '',
      path: '',
      expires: -1,
      httpOnly: false,
      secure: false,
      sameSite: 'Lax' as 'None' | 'Lax' | 'Strict',
    };
    cookie.name = pieces[0][0];
    cookie.value = pieces[0][1];
    for (const [attribute, attributeValue] of pieces.slice(1)) {
      switch (attribute.toLowerCase()) {
        case 'expires': {
          const expires = +new Date(attributeValue);
          if (Number.isFinite(expires)) {
            if (expires <= 0) {
              cookie.expires = 0;
            } else {
              cookie.expires = Math.min(expires / 1000, maxExpires);
            }
          }
          break;
        }
        case 'max-age': {
          const seconds = Number.parseInt(attributeValue, 10);
          if (Number.isFinite(seconds)) {
            if (seconds <= 0) {
              cookie.expires = 0;
            } else {
              cookie.expires = Math.min(Date.now() / 1000 + seconds, maxExpires);
            }
          }
          break;
        }
        case 'domain': {
          cookie.domain = attributeValue.toLocaleLowerCase() || '';
          if (cookie.domain && !cookie.domain.startsWith('.') && cookie.domain.includes('.')) {
            cookie.domain = `.${cookie.domain}`;
          }
          break;
        }
        case 'path': {
          cookie.path = attributeValue || '';
          break;
        }
        case 'secure': {
          cookie.secure = true;
          break;
        }
        case 'httponly': {
          cookie.httpOnly = true;
          break;
        }
        case 'samesite': {
          const sameSite = (['None', 'Lax', 'Strict'] as const).find(
            (entry) => entry.toLowerCase() === attributeValue.toLowerCase(),
          );
          if (sameSite) {
            cookie.sameSite = sameSite;
          }
          break;
        }
      }
    }
    if (!cookie.domain) {
      cookie.domain = target.hostname;
    }
    if (!domainMatches(target.hostname, cookie.domain)) {
      continue;
    }
    if (!cookie.path || !cookie.path.startsWith('/')) {
      cookie.path = defaultPath;
    }
    cookies.push(cookie);
  }
  return cookies;
}
