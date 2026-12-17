// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GET_SESSION_DETAIL,
  GET_SESSION_DETAIL_WITH_ARTWORK,
  GET_USER_ASCENTS_FEED_WITH_SESSIONS,
  GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS,
} from '@boardsesh/graphql/operations';
import { useSessionArtworkRequest } from '../use-session-artwork-request';

const mocks = vi.hoisted(() => ({ request: vi.fn(), native: true }));
vi.mock('../../client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../../hooks/use-highlight-share', () => ({ useHighlightShare: () => (mocks.native ? vi.fn() : null) }));

beforeEach(() => {
  mocks.request.mockReset().mockResolvedValue({ ok: true });
  mocks.native = true;
});

describe('session artwork compatibility', () => {
  it('keeps the website and pre-upgrade app on the original session selection', async () => {
    expect(GET_SESSION_DETAIL).not.toContain('artworkScope');
    mocks.native = false;
    const { result } = renderHook(() => useSessionArtworkRequest());
    await result.current(GET_SESSION_DETAIL_WITH_ARTWORK, {}, GET_SESSION_DETAIL);
    expect(mocks.request.mock.calls[0][0]).toBe(GET_SESSION_DETAIL);
    expect(mocks.request.mock.calls[0][0]).not.toContain('artworkScope');
  });

  it.each([
    [GET_SESSION_DETAIL_WITH_ARTWORK, 'artworkScope'],
    [GET_USER_ASCENTS_FEED_WITH_SESSIONS, 'viewerCanShareArtwork'],
    [GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS, 'viewerCanShareArtwork'],
  ])('falls back on unknown sharing field %#', async (document, field) => {
    const { result } = renderHook(() => useSessionArtworkRequest());
    mocks.request.mockRejectedValueOnce(new Error('Cannot query field "' + field + '"'));
    await expect(result.current(document, {})).resolves.toEqual({ ok: true });
    expect(mocks.request.mock.calls[0][0]).toContain(field);
    expect(mocks.request.mock.calls[1][0]).not.toContain(field);
  });

  it('never retries an authorization or connectivity failure', async () => {
    const { result } = renderHook(() => useSessionArtworkRequest());
    mocks.request.mockRejectedValueOnce(new Error('Access denied'));
    await expect(result.current(GET_SESSION_DETAIL_WITH_ARTWORK, {})).rejects.toThrow('Access denied');
    expect(mocks.request).toHaveBeenCalledOnce();
  });
});
