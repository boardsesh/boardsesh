import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vite-plus/test';
import { DEFAULT_LOCALE, LOCALE_COOKIE, LOCALE_HEADER } from '@/app/lib/i18n/config';
import { config, middleware } from '@/middleware';

describe.each(['verify-email', 'confirm-email', 'confirm-first-password'])('browser-only email landing %s', (page) => {
  const path = `/api/links/auth/${page}`;
  it.each([
    ['fr', 'fr'],
    ['unsupported', DEFAULT_LOCALE],
  ])('uses the saved language %s without redirecting', (saved, expected) => {
    expect(config.matcher).toContain(path);
    const request = new NextRequest(`https://www.boardsesh.com${path}`, {
      headers: { Cookie: `${LOCALE_COOKIE}=${saved}`, [LOCALE_HEADER]: 'de' },
    });
    const response = middleware(request);
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get(`x-middleware-request-${LOCALE_HEADER}`)).toBe(expected);
  });
});
