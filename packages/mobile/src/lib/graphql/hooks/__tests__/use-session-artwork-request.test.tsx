// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GET_SESSION_DETAIL,
  GET_SESSION_DETAIL_WITH_ARTWORK,
  GET_USER_ASCENTS_FEED,
  GET_USER_ASCENTS_FEED_WITH_SESSIONS,
  GET_USER_GROUPED_ASCENTS_FEED_WITH_SESSIONS,
} from '@boardsesh/graphql/operations';
import { groupedLogbookQuery } from '../../profile-activity-operations';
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

  it.each([
    GET_USER_ASCENTS_FEED,
    GET_USER_ASCENTS_FEED_WITH_SESSIONS,
    groupedLogbookQuery(false),
    groupedLogbookQuery(true),
  ])('omits the website-only sign-in prompt on mobile %#', async (document) => {
    const { result } = renderHook(() => useSessionArtworkRequest());
    await result.current(document, {});
    expect(mocks.request.mock.calls[0][0]).not.toContain('requiresSignIn');
  });

  it.each([true, false])('accepts a rolled-back grouped logbook with artwork support %s', async (native) => {
    mocks.native = native;
    const { result } = renderHook(() => useSessionArtworkRequest());
    mocks.request.mockRejectedValueOnce(new Error('Cannot query field "nextGroupPage"'));
    const variables = { userId: 'climber', input: { offset: 20, limit: 20, groupItemOffset: 0 } };
    await expect(result.current(groupedLogbookQuery(true), variables)).resolves.toEqual({
      ok: true,
    });
    const [document, input] = mocks.request.mock.calls[1];
    expect(document).not.toMatch(/viewerCanShareArtwork|nextGroupPage|groupItemOffset/);
    expect(document).toContain('groups {');
    expect(input).toEqual({ userId: 'climber', input: { offset: 20, limit: 20 } });
    expect(variables.input.groupItemOffset).toBe(0);
  });

  it('does not restart a partial group on a rolled-back server', async () => {
    const { result } = renderHook(() => useSessionArtworkRequest());
    mocks.request.mockRejectedValueOnce(new Error('Cannot query field "nextGroupPage"'));
    const variables = { input: { offset: 1, groupItemOffset: 45 } };
    await expect(result.current(groupedLogbookQuery(false), variables)).rejects.toThrow('nextGroupPage');
    expect(mocks.request.mock.calls[0][1]).toEqual(variables);
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it('never retries an authorization or connectivity failure', async () => {
    const { result } = renderHook(() => useSessionArtworkRequest());
    mocks.request.mockRejectedValueOnce(new Error('Access denied'));
    await expect(result.current(GET_SESSION_DETAIL_WITH_ARTWORK, {})).rejects.toThrow('Access denied');
    expect(mocks.request).toHaveBeenCalledOnce();
  });
});
