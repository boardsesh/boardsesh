import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionContext } from '@boardsesh/shared-schema';

vi.mock('../graphql/resolvers/shared/helpers', () => ({ applyRateLimit: vi.fn() }));

import { applyRateLimit } from '../graphql/resolvers/shared/helpers';
import { InstagramBetaValidationError } from '../utils/instagram-beta-validation';
import {
  canonicalizeBetaVideoUrl,
  canonicalizeTickVideoUrl,
  resolveInstagramShareUrl,
} from '../graphql/resolvers/beta-videos/instagram-share-link';

const SHARE = 'https://www.instagram.com/share/BAc2efKhvK';
const REEL = 'https://www.instagram.com/reel/Dg6Z-7hRH7c/';
const ctx = { userId: 'user-1', isAuthenticated: true } as unknown as ConnectionContext;

const fetchMock = vi.fn();

function redirect(location: string | null, status = 302) {
  return new Response(null, { status, headers: location ? { location } : {} });
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(applyRateLimit).mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('resolveInstagramShareUrl', () => {
  it('returns the reel permalink with the tracking query stripped', async () => {
    fetchMock.mockResolvedValue(redirect(`${REEL}?jplx=MTcxYXVhOXl4M3Y3dg%3D%3D`));
    await expect(resolveInstagramShareUrl(SHARE)).resolves.toBe(REEL);
  });

  it('does not follow redirects itself and only requests the share URL', async () => {
    fetchMock.mockResolvedValue(redirect(REEL));
    await resolveInstagramShareUrl(SHARE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(SHARE);
    // Without a browser User-Agent, Instagram bounces to facebook.com/unsupportedbrowser.
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      redirect: 'manual',
      headers: { 'User-Agent': expect.stringContaining('Safari') },
    });
  });

  it('resolves a relative Location against the share URL', async () => {
    fetchMock.mockResolvedValue(redirect('/reel/Dg6Z-7hRH7c/?jplx=x'));
    await expect(resolveInstagramShareUrl(SHARE)).resolves.toBe(REEL);
  });

  it.each([
    ['a redirect off Instagram', redirect('https://evil.example/reel/abc/')],
    ['a login wall', redirect('https://www.instagram.com/accounts/login/?next=%2Freel%2Fabc%2F')],
    ['the unsupported-browser bounce', redirect('https://www.facebook.com/unsupportedbrowser')],
    ['a redirect to another share link', redirect('https://www.instagram.com/share/other')],
    ['a 200 with no redirect', new Response('ok', { status: 200 })],
    ['a redirect with no Location', redirect(null)],
    ['a 404', new Response(null, { status: 404 })],
  ])('returns null for %s', async (_label, response) => {
    fetchMock.mockResolvedValue(response);
    await expect(resolveInstagramShareUrl(SHARE)).resolves.toBeNull();
  });

  it('returns null when the request throws or times out', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    await expect(resolveInstagramShareUrl(SHARE)).resolves.toBeNull();
  });

  it('never fetches a URL that is not an Instagram share link', async () => {
    await expect(resolveInstagramShareUrl('https://evil.example/share/abc')).resolves.toBeNull();
    await expect(resolveInstagramShareUrl(REEL)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('canonicalizeBetaVideoUrl', () => {
  it('resolves a share link after applying its own rate limit', async () => {
    fetchMock.mockResolvedValue(redirect(`${REEL}?jplx=x`));
    await expect(canonicalizeBetaVideoUrl(ctx, SHARE)).resolves.toBe(REEL);
    expect(applyRateLimit).toHaveBeenCalledWith(ctx, 30, 'beta-link-share-resolve');
  });

  it('does not fetch or rate-limit for permalinks, only strips tracking params', async () => {
    await expect(canonicalizeBetaVideoUrl(ctx, `${REEL}?igsh=abc`)).resolves.toBe(REEL);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(applyRateLimit).not.toHaveBeenCalled();
  });

  it('leaves TikTok URLs untouched', async () => {
    const tiktok = 'https://www.tiktok.com/@some.user/video/7359000000000000000?utm=share';
    await expect(canonicalizeBetaVideoUrl(ctx, tiktok)).resolves.toBe(tiktok);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws a user-facing validation error when the share link cannot be resolved', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(canonicalizeBetaVideoUrl(ctx, SHARE)).rejects.toBeInstanceOf(InstagramBetaValidationError);
  });

  it('does not fetch when the rate limit rejects', async () => {
    vi.mocked(applyRateLimit).mockRejectedValue(new Error('rate limited'));
    await expect(canonicalizeBetaVideoUrl(ctx, SHARE)).rejects.toThrow('rate limited');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('canonicalizeTickVideoUrl', () => {
  it('resolves a share link like the attach path', async () => {
    fetchMock.mockResolvedValue(redirect(REEL));
    await expect(canonicalizeTickVideoUrl(ctx, SHARE)).resolves.toBe(REEL);
  });

  it('returns null instead of throwing when the share link cannot be resolved', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }));
    await expect(canonicalizeTickVideoUrl(ctx, SHARE)).resolves.toBeNull();
  });

  it('returns null instead of throwing when the rate limit rejects', async () => {
    vi.mocked(applyRateLimit).mockRejectedValue(new Error('rate limited'));
    await expect(canonicalizeTickVideoUrl(ctx, SHARE)).resolves.toBeNull();
  });
});
