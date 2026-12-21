import { afterEach, describe, expect, it, vi } from 'vitest';
import { createShortLinkClient } from '../short-link-client';

const BACKEND = 'https://ws.boardsesh.com';
const SITE = 'https://www.boardsesh.com';
const original = `${SITE}/playlists/a-b-c`;
const short = 'https://bse.sh/p/7Kp3mQ2x';

afterEach(() => vi.useRealTimers());

describe('public share link client', () => {
  it('sends only the path, coalesces concurrent requests and expires cached codes', async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => Response.json({ url: short }));
    const links = createShortLinkClient(BACKEND, request);
    const first = links.prepare(original);
    const second = links.prepare(original);
    expect(links.read(original)).toBe(original);
    expect(await Promise.all([first, second])).toEqual([short, short]);
    expect(request).toHaveBeenCalledWith(
      `${BACKEND}/share-links`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        body: JSON.stringify({ path: '/playlists/a-b-c' }),
      }),
    );
    expect(links.read(original)).toBe(short);
    expect(await links.prepare(original)).toBe(short);
    expect(request).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120_001);
    expect(links.read(original)).toBe(original);
    expect(await links.prepare(original)).toBe(short);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    `${SITE}/join/a-b-c`,
    `${SITE}/auth/reset-password`,
    `${SITE}/session/daily%3A123`,
    `${SITE}/b/garage?invite=secret`,
    `${SITE}/b/garage/40/list?wall=secret`,
    `${SITE}/profile/alex/recap/2026-05?sig=secret`,
    `${original}#secret`,
    `${SITE}.example.com/playlists/a-b-c`,
    'https://staging.boardsesh.com/playlists/a-b-c',
    short,
  ])('avoids all requests for %s', async (url) => {
    const request = vi.fn();
    const links = createShortLinkClient(BACKEND, request);
    expect(await links.prepare(url)).toBe(url);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([null, {}, { url: 1 }, { url: 'https://example.com/p/7Kp3mQ2x' }, { url: 'https://bse.sh/b/7Kp3mQ2x' }])(
    'ignores malformed, offsite or wrong-kind responses (%j)',
    async (body) => {
      const links = createShortLinkClient(BACKEND, async () => Response.json(body));
      expect(await links.prepare(original)).toBe(original);
      expect(links.read(original)).toBe(original);
    },
  );

  it('falls back without caching a refusal, a network failure or a timeout', async () => {
    vi.useFakeTimers();
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ url: short }, { status: 404 }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(Response.json({ url: short }));
    const links = createShortLinkClient(BACKEND, request);
    expect(await links.prepare(original)).toBe(original);
    expect(await links.prepare(original)).toBe(original);
    const stalled = links.prepare(original);
    await vi.advanceTimersByTimeAsync(1200);
    expect(await stalled).toBe(original);
    expect(request.mock.calls[2][1]?.signal?.aborted).toBe(true);
    expect(await links.prepare(original)).toBe(short);
  });
});
