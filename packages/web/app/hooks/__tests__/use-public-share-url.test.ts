// @vitest-environment-options {"url":"https://www.boardsesh.com/"}
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { renderHook, waitFor } from '@testing-library/react';
import { usePublicShareUrl } from '../use-public-share-url';

const flag = vi.hoisted(() => vi.fn<() => boolean | undefined>());
vi.mock('@/app/components/providers/feature-flags-provider', () => ({ useFeatureFlag: flag }));

afterEach(() => {
  flag.mockReset();
  vi.unstubAllGlobals();
});

describe('website share links', () => {
  it('uses a ready code during the click and reverts immediately when the flag changes', async () => {
    const request = vi.fn(async () => Response.json({ url: 'https://bse.sh/p/7Kp3mQ2x' }));
    vi.stubGlobal('fetch', request);
    flag.mockReturnValue(true);
    const { result, rerender } = renderHook((path: string) => usePublicShareUrl(path), {
      initialProps: '/playlists/abc',
    });
    expect(result.current()).toBe('https://www.boardsesh.com/playlists/abc');
    await vi.dynamicImportSettled();
    expect(request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current()).toBe('https://bse.sh/p/7Kp3mQ2x'));
    expect(request).toHaveBeenCalledWith(
      'https://ws.boardsesh.com/share-links',
      expect.objectContaining({ body: JSON.stringify({ path: '/playlists/abc' }) }),
    );
    flag.mockReturnValue(false);
    rerender('/playlists/abc');
    expect(result.current()).toBe('https://www.boardsesh.com/playlists/abc');
    rerender('/playlists/other');
    expect(result.current()).toBe('https://www.boardsesh.com/playlists/other');
  });

  it('retries after a failed lookup without delaying the click', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ url: 'https://bse.sh/u/7Kp3mQ2x' }));
    vi.stubGlobal('fetch', request);
    flag.mockReturnValue(true);
    const { result } = renderHook(() => usePublicShareUrl('/profile/abc'));
    await vi.dynamicImportSettled();
    expect(result.current()).toBe('https://www.boardsesh.com/profile/abc');
    expect(request).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(result.current()).toBe('https://bse.sh/u/7Kp3mQ2x'));
  });

  it('skips private and unresolved shares', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const { result, rerender } = renderHook(
      (available: boolean) => usePublicShareUrl('/playlists/private', available),
      { initialProps: true },
    );
    expect(result.current()).toBe('https://www.boardsesh.com/playlists/private');
    flag.mockReturnValue(true);
    rerender(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(request).not.toHaveBeenCalled();
  });
});
