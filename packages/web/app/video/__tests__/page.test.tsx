import React from 'react';
import { renderToString } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vite-plus/test';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import { resolveServerTree } from '@/app/lib/__tests__/helpers/resolve-server-tree';

// The page of `/video?id=<uuid>` lives in the `(public-entity)` root; its tests stay at the URL's
// own folder, like `/video-rules`.

vi.mock('server-only', () => ({}));
// The page must not read the request: anything it read could put one visitor's link or account into HTML that is
// the same for all. The real locale read sits behind getServerTranslation, mocked below; these trip on a direct one.
const requestRead = vi.hoisted(() => ({ count: 0 }));
vi.mock('next/headers', () => ({
  headers: () => {
    requestRead.count += 1;
    throw new Error('the /video page read the request headers');
  },
  cookies: () => {
    requestRead.count += 1;
    throw new Error('the /video page read the cookies');
  },
}));
vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: async (namespace: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    locale: 'en-US',
  }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/lib/store-button-labels.server', () => ({
  getStoreButtonLabels: async () => ({ ios: 'Download on the App Store', android: 'Get it on Google Play' }),
}));
vi.mock('@/app/components/providers/i18n-provider', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@/app/components/climb-front-door/front-door-install', () => ({
  default: ({ placement, helperText }: { placement: string; helperText: string }) => (
    <aside data-placement={placement}>{helperText}</aside>
  ),
}));

const { default: ClimbVideoPage, generateMetadata } = await import('@/app/(public-entity)/video/page');

const VIDEO_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

async function pageHtml(): Promise<string> {
  return renderToString((await resolveServerTree(await ClimbVideoPage())) as React.ReactElement);
}

describe('/video', () => {
  it('renders one heading, the waiting box and the store badges, and nothing of any video', async () => {
    const html = await pageHtml();
    expect(html).toMatch(/<h1[^>]*>Climb video<\/h1>/);
    expect(html).toContain('Getting the video…');
    expect(html).toContain('data-placement="video-watch"');
    expect(html).toContain('Post your own beta and log every send in the free app.');
    expect(html).not.toContain('<video');
    expect(html).not.toContain('<img');
    expect(html).not.toMatch(/sig=|Signature|\.mp4|\.m3u8|poster/i);
  });

  it('takes no search params and reads no headers or cookies, so it cannot vary by link or visitor', async () => {
    // Next hands a page its query only through its props; a page declared with none never sees `?id=`.
    expect(ClimbVideoPage.length).toBe(0);
    requestRead.count = 0;
    await pageHtml();
    await generateMetadata();
    expect(requestRead.count).toBe(0);
  });

  it('stays out of search results with a plain title and no canonical', async () => {
    const metadata = await generateMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(JSON.stringify(metadata.title)).toContain('Climb video');
    expect(metadata.alternates?.canonical).toBeUndefined();
  });

  it.each([`/video?id=${VIDEO_ID}`, `/es/video?id=${VIDEO_ID}`, '/video'])(
    'is kept out of every shared cache: %s',
    async (path) => {
      const { middleware } = await import('@/middleware');
      const response = middleware(new NextRequest(`https://www.boardsesh.com${path}`));
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('cdn-cache-control')).toBe('no-store');
      expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    },
  );

  it('reaches the page from locale-prefixed links through the middleware rewrite', async () => {
    const { middleware } = await import('@/middleware');
    const response = middleware(new NextRequest(`https://www.boardsesh.com/fr/video?id=${VIDEO_ID}`));
    const rewrite = new URL(response.headers.get('x-middleware-rewrite') ?? '');
    expect(rewrite.pathname).toBe('/video');
    expect(rewrite.searchParams.get('id')).toBe(VIDEO_ID);
  });
});
