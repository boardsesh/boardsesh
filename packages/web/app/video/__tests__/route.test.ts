import { describe, expect, it } from 'vite-plus/test';
import { NextRequest } from 'next/server';
import { GET } from '../route';

const APP = 'https://app.boardsesh.com';
const VIDEO_ID = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

function redirectFor(url: string) {
  return GET(new Request(url));
}

describe('GET /video', () => {
  it('sends a valid id to the browser app', () => {
    const response = redirectFor(`https://www.boardsesh.com/video?id=${VIDEO_ID}`);
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${APP}/video?id=${VIDEO_ID}`);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  });

  it('sends an upper-case id to the app root', () => {
    const response = redirectFor(`https://www.boardsesh.com/video?id=${VIDEO_ID.toUpperCase()}`);
    expect(response.headers.get('location')).toBe(`${APP}/`);
  });

  it.each(['not-a-uuid', `${VIDEO_ID}/../x`, `${VIDEO_ID}&x=1`, `//evil.example`, ''])(
    'sends garbage id %j to the app root',
    (garbage) => {
      const response = redirectFor(`https://www.boardsesh.com/video?id=${encodeURIComponent(garbage)}`);
      expect(response.headers.get('location')).toBe(`${APP}/`);
    },
  );

  it('forwards nothing but the id', () => {
    const response = redirectFor(`https://www.boardsesh.com/video?utm_source=x&id=${VIDEO_ID}&next=//evil.example`);
    expect(response.headers.get('location')).toBe(`${APP}/video?id=${VIDEO_ID}`);
  });

  it('sends a missing id to the app root', () => {
    const response = redirectFor('https://www.boardsesh.com/video');
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${APP}/`);
  });

  it('is reached by locale-prefixed forms through the middleware rewrite', async () => {
    const { middleware } = await import('@/middleware');
    const response = await middleware(new NextRequest(`https://www.boardsesh.com/es/video?id=${VIDEO_ID}`));
    const rewrite = new URL(response.headers.get('x-middleware-rewrite') ?? '');
    expect(rewrite.pathname).toBe('/video');
    expect(rewrite.searchParams.get('id')).toBe(VIDEO_ID);
  });
});
