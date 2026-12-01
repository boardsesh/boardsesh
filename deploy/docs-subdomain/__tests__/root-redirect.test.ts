import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { negotiateDocsLanguage, onRequest } from '../functions/index';

function rootRequest(headers: HeadersInit = {}): Request {
  return new Request('https://docs.boardsesh.com/?from=www', { headers });
}

describe('docs root locale negotiation', () => {
  it.each([
    ['de-DE,de;q=0.9,en;q=0.8', 'de'],
    ['en;q=0.2,fr-CA;q=0.9', 'fr'],
    ['zh-Hans-CN,zh;q=0.9', 'zh-CN'],
    ['pt-BR, it;q=0.6', 'it'],
    ['en;q=0, *;q=0.8', 'es'],
    ['de;q=0,fr;q=0.5', 'fr'],
    ['de-CH;q=0,de;q=0.9,en;q=0.8', 'de'],
    ['en ;q=0,*;q=0.8', 'es'],
    ['en;q=0,* ;q=0.8', 'es'],
    ['zh;q=0,en;q=0,es;q=0,fr;q=0,de;q=0,it;q=0,*;q=0.8', 'en'],
    ['de;q=invalid,es;q=0.8', 'es'],
    ['', 'en'],
    ['pt-BR', 'en'],
  ])('negotiates %s into %s', (acceptLanguage, expectedLanguage) => {
    expect(negotiateDocsLanguage(rootRequest({ 'accept-language': acceptLanguage }))).toBe(expectedLanguage);
  });

  it.each(['NEXT_LOCALE=es', 'boardsesh-locale=es', 'NEXT_LOCALE=%E0%A4%A'])(
    'uses the browser language rather than an unwritten or host-only cookie (%s)',
    (cookie) => {
      expect(negotiateDocsLanguage(rootRequest({ cookie, 'accept-language': 'de' }))).toBe('de');
    },
  );

  it('redirects temporarily without caching or dropping query parameters', async () => {
    const response = await onRequest({
      request: rootRequest({ 'accept-language': 'de' }),
      next: async () => new Response(),
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://docs.boardsesh.com/de?from=www');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Accept-Language');
  });

  it('leaves documents and unknown paths to static routing', async () => {
    const staticResponse = new Response('Not found', { status: 404 });
    const response = await onRequest({
      request: new Request('https://docs.boardsesh.com/de/missing'),
      next: async () => staticResponse,
    });
    expect(response).toBe(staticResponse);
  });

  it('invokes the Function only for the exact root', () => {
    const routes = JSON.parse(readFileSync(resolve(import.meta.dirname, '../_routes.json'), 'utf8')) as {
      version: number;
      include: string[];
      exclude: string[];
    };
    expect(routes).toEqual({ version: 1, include: ['/'], exclude: [] });
    const redirects = readFileSync(resolve(import.meta.dirname, '../_redirects'), 'utf8');
    expect(redirects.split('\n').filter((line) => line.trim() && !line.startsWith('#'))).toEqual([]);
  });
});
