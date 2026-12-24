// @vitest-environment jsdom
// The join screen's dormant-session fallback (#6004).
//
// `session` returns null for any empty roster, so an invite opened while the
// host's phone was asleep read as "Session not found" for a session that was
// still running. With `inviteFallback` a null answer is followed by
// `sessionInvitePreview`, which reads the durable row.
//
// Imports the hook file directly, not the `hooks` barrel (the barrel reaches
// react-native's Flow source). Mocks only the GraphQL client.
import { createElement, type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionInvitePreview } from '@boardsesh/shared-schema';
import { GET_SESSION_INVITE_PREVIEW } from '@boardsesh/graphql/operations';

const requestMock = vi.fn();
vi.mock('../../client', () => ({
  getHttpClient: () => ({ request: requestMock }),
}));

import { fetchSessionPreview, sessionPreviewFromInvite, useSessionPreview } from '../use-session-detail';
import { GET_SESSION, SESSION_STATUS } from '../../operations';
import { invalidateCredentialSnapshots } from '../../../privacy/privacy-cache';

const SESSION_ID = 'session-42';

function invite(overrides: Partial<SessionInvitePreview> = {}): SessionInvitePreview {
  return {
    sessionId: SESSION_ID,
    state: 'dormant',
    hostName: 'Alex',
    boardName: 'Hangar Kilter',
    boardPath: 'kilter/1/10/1,20/40',
    gymName: null,
    isPermanent: false,
    ...overrides,
  };
}

const liveSession = {
  id: SESSION_ID,
  name: null,
  boardPath: 'kilter/1/10/1,20/40',
  color: null,
  goal: null,
  isPublic: true,
  isPermanent: false,
  startedAt: null,
  endedAt: null,
  users: [{ id: 'u1', username: 'Alex', isLeader: true }],
};

beforeEach(() => {
  requestMock.mockReset();
});

describe('sessionPreviewFromInvite', () => {
  it('turns a dormant invite into a joinable preview with an empty roster', () => {
    expect(sessionPreviewFromInvite(invite())).toEqual({
      id: SESSION_ID,
      name: null,
      boardPath: 'kilter/1/10/1,20/40',
      color: null,
      goal: null,
      isPublic: false,
      isPermanent: false,
      startedAt: null,
      endedAt: null,
      users: [],
      invite: { state: 'dormant', hostName: 'Alex' },
    });
  });

  it('preserves the gym privacy rule for a dormant permanent session', () => {
    expect(sessionPreviewFromInvite(invite({ isPermanent: true }))?.isPermanent).toBe(true);
  });

  it('marks an ended invite as ended, with no board path to join on', () => {
    const preview = sessionPreviewFromInvite(invite({ state: 'ended', hostName: null, boardPath: null }));

    expect(preview?.invite).toEqual({ state: 'ended', hostName: null });
    expect(preview?.boardPath).toBe('');
  });

  it('is null for a missing session', () => {
    expect(sessionPreviewFromInvite(invite({ state: 'not_found', boardPath: null }))).toBeNull();
  });

  // Reached only when `session` said nothing twice while the invite said
  // live. Null here would render "Session not found" for a running session.
  it('keeps a live invite joinable, with the roster unknown', () => {
    const preview = sessionPreviewFromInvite(invite({ state: 'live' }));

    expect(preview?.invite).toEqual({ state: 'live', hostName: 'Alex' });
    expect(preview?.boardPath).toBe('kilter/1/10/1,20/40');
    expect(preview?.users).toEqual([]);
  });

  it('is host_away for a live invite whose board path is withheld', () => {
    expect(sessionPreviewFromInvite(invite({ state: 'live', boardPath: null }))?.invite?.state).toBe('host_away');
  });

  // A private spray wall: the backend says the session is running and keeps
  // the path. Null here would render "Session not found" for a good invite.
  it('is host_away, never null, for a dormant session whose board path is withheld', () => {
    const preview = sessionPreviewFromInvite(invite({ boardPath: null }));

    expect(preview?.invite).toEqual({ state: 'host_away', hostName: 'Alex' });
    expect(preview?.boardPath).toBe('');
    expect(preview?.endedAt).toBeNull();
  });
});

describe('fetchSessionPreview', () => {
  it('returns the live session and never asks for the invite preview', async () => {
    requestMock.mockResolvedValueOnce({ session: liveSession });

    expect(await fetchSessionPreview(SESSION_ID, true)).toEqual(liveSession);
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith(GET_SESSION, { sessionId: SESSION_ID });
  });

  it('shows a dormant session as joinable instead of not found', async () => {
    requestMock.mockResolvedValueOnce({ session: null }).mockResolvedValueOnce({ sessionInvitePreview: invite() });

    const preview = await fetchSessionPreview(SESSION_ID, true);

    expect(preview?.id).toBe(SESSION_ID);
    expect(preview?.boardPath).toBe('kilter/1/10/1,20/40');
    expect(preview?.invite).toEqual({ state: 'dormant', hostName: 'Alex' });
    expect(requestMock).toHaveBeenNthCalledWith(2, GET_SESSION_INVITE_PREVIEW, { sessionId: SESSION_ID });
  });

  // The host's phone woke between the two reads: `session` was null, then the
  // invite said live. This used to render "Session not found".
  it('asks `session` again when the host reconnects between the two reads', async () => {
    requestMock
      .mockResolvedValueOnce({ session: null })
      .mockResolvedValueOnce({ sessionInvitePreview: invite({ state: 'live' }) })
      .mockResolvedValueOnce({ session: liveSession });

    expect(await fetchSessionPreview(SESSION_ID, true)).toEqual(liveSession);
    expect(requestMock).toHaveBeenCalledTimes(3);
    expect(requestMock).toHaveBeenNthCalledWith(3, GET_SESSION, { sessionId: SESSION_ID });
  });

  it('joins on the invite preview when `session` is still empty on the second ask', async () => {
    requestMock
      .mockResolvedValueOnce({ session: null })
      .mockResolvedValueOnce({ sessionInvitePreview: invite({ state: 'live' }) })
      .mockResolvedValueOnce({ session: null });

    const preview = await fetchSessionPreview(SESSION_ID, true);

    expect(preview?.invite).toEqual({ state: 'live', hostName: 'Alex' });
    expect(preview?.boardPath).toBe('kilter/1/10/1,20/40');
  });

  it('joins on the invite preview when the second ask fails', async () => {
    requestMock
      .mockResolvedValueOnce({ session: null })
      .mockResolvedValueOnce({ sessionInvitePreview: invite({ state: 'live' }) })
      .mockRejectedValueOnce(new Error('Network request failed'));

    expect((await fetchSessionPreview(SESSION_ID, true))?.invite?.state).toBe('live');
  });

  it('reports a running session on a withheld wall as host_away instead of not found', async () => {
    requestMock
      .mockResolvedValueOnce({ session: null })
      .mockResolvedValueOnce({ sessionInvitePreview: invite({ boardPath: null, boardName: null }) })
      .mockResolvedValueOnce({ sessionStatus: 'active', sessionRestoreBoardPath: null });

    const preview = await fetchSessionPreview(SESSION_ID, true);

    expect(preview?.invite?.state).toBe('host_away');
  });

  it('reports an ended session as ended instead of not found', async () => {
    requestMock
      .mockResolvedValueOnce({ session: null })
      .mockResolvedValueOnce({ sessionInvitePreview: invite({ state: 'ended', hostName: null, boardPath: null }) });

    expect((await fetchSessionPreview(SESSION_ID, true))?.invite?.state).toBe('ended');
  });

  it('stays null for a session that does not exist', async () => {
    requestMock
      .mockResolvedValueOnce({ session: null })
      .mockResolvedValueOnce({ sessionInvitePreview: invite({ state: 'not_found', boardPath: null }) })
      .mockResolvedValueOnce({ sessionStatus: null, sessionRestoreBoardPath: null });

    expect(await fetchSessionPreview(SESSION_ID, true)).toBeNull();
  });

  it('stays null, as before, when the backend does not know the invite query yet', async () => {
    requestMock
      .mockResolvedValueOnce({ session: null })
      .mockRejectedValueOnce(new Error('Cannot query field "sessionInvitePreview" on type "Query".'));

    expect(await fetchSessionPreview(SESSION_ID, true)).toBeNull();
  });

  it.each([
    new Error('Network request failed'),
    new Error('GraphQL request timed out'),
    Object.assign(new Error('Too many requests'), { response: { status: 429 } }),
    Object.assign(new Error('Internal server error'), { response: { status: 500 } }),
    new Error('Cannot query field "hostName" on type "SessionInvitePreview".'),
  ])('propagates invite failures instead of reporting a missing session: %s', async (error) => {
    requestMock.mockResolvedValueOnce({ session: null }).mockRejectedValueOnce(error);

    await expect(fetchSessionPreview(SESSION_ID, true)).rejects.toBe(error);
  });

  it('still throws when the session query itself fails, so the screen can offer a retry', async () => {
    requestMock.mockRejectedValueOnce(new Error('Network request failed'));

    await expect(fetchSessionPreview(SESSION_ID, true)).rejects.toThrow('Network request failed');
  });

  it('does not fall back for the in-session readers of the hook', async () => {
    requestMock.mockResolvedValueOnce({ session: null });

    expect(await fetchSessionPreview(SESSION_ID, false)).toBeNull();
    expect(requestMock).toHaveBeenCalledTimes(1);
  });
});

describe('viewer-only dormant sessions', () => {
  const privatePath = 'spray/9101/1/1/40';

  function emptyPublicPreview(state: 'not_found' | 'dormant') {
    return requestMock.mockResolvedValueOnce({ session: null }).mockResolvedValueOnce({
      sessionInvitePreview: invite({ state, boardPath: null, boardName: null, hostName: null }),
    });
  }

  it.each(['not_found', 'dormant'] as const)('recovers approved access after a %s preview', async (state) => {
    emptyPublicPreview(state).mockResolvedValueOnce({
      sessionStatus: 'active',
      sessionRestoreBoardPath: privatePath,
    });

    const preview = await fetchSessionPreview(SESSION_ID, true);

    expect(requestMock).toHaveBeenNthCalledWith(3, SESSION_STATUS, { sessionId: SESSION_ID });
    expect(preview?.boardPath).toBe(privatePath);
    expect(preview?.invite).toMatchObject({ state: 'dormant', hostName: null });
    expect(preview?.invite?.permanenceUnknown).toBe(state === 'not_found' ? true : undefined);
  });

  it.each(['active', 'ended'])('keeps denied sessions hidden when the public status is %s', async (status) => {
    emptyPublicPreview('not_found').mockResolvedValueOnce({
      sessionStatus: status,
      sessionRestoreBoardPath: null,
    });

    expect(await fetchSessionPreview(SESSION_ID, true)).toBeNull();
  });

  it('does not let the viewer join a session that ended before restore', async () => {
    emptyPublicPreview('not_found').mockResolvedValueOnce({
      sessionStatus: 'ended',
      sessionRestoreBoardPath: privatePath,
    });

    const preview = await fetchSessionPreview(SESSION_ID, true);

    expect(preview?.invite?.state).toBe('ended');
    expect(preview?.boardPath).toBe('');
  });

  it.each([
    { sessionStatus: null, sessionRestoreBoardPath: privatePath },
    { sessionStatus: 'active', sessionRestoreBoardPath: 'spray/9101/1/1' },
    { sessionStatus: 'active', sessionRestoreBoardPath: '/b/hidden-wall' },
  ])('requires active status and valid geometry for %j', async (response) => {
    emptyPublicPreview('not_found').mockResolvedValueOnce(response);

    expect(await fetchSessionPreview(SESSION_ID, true)).toBeNull();
  });

  it('offers retry when an authenticated restore read fails', async () => {
    emptyPublicPreview('not_found').mockRejectedValueOnce(new Error('Network request failed'));

    await expect(fetchSessionPreview(SESSION_ID, true)).rejects.toThrow('Network request failed');
  });

  it('does not reuse the first viewer’s cached private geometry after an account switch', async () => {
    emptyPublicPreview('not_found').mockResolvedValueOnce({
      sessionStatus: 'active',
      sessionRestoreBoardPath: privatePath,
    });
    emptyPublicPreview('not_found').mockResolvedValueOnce({
      sessionStatus: 'active',
      sessionRestoreBoardPath: null,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, unmount } = renderHook(() => useSessionPreview(SESSION_ID, { inviteFallback: true }), {
      wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
    });
    try {
      await waitFor(() => expect(result.current.data?.boardPath).toBe(privatePath));
      act(() => invalidateCredentialSnapshots());
      expect(result.current.data?.boardPath).toBeUndefined();
      await waitFor(() => expect(result.current.data).toBeNull());
      expect(requestMock).toHaveBeenCalledTimes(6);
    } finally {
      unmount();
      client.clear();
    }
  });

  it('drops the private board if credentials changed during restore', async () => {
    emptyPublicPreview('not_found').mockImplementationOnce(async () => {
      invalidateCredentialSnapshots();
      return { sessionStatus: 'active', sessionRestoreBoardPath: privatePath };
    });

    await expect(fetchSessionPreview(SESSION_ID, true)).rejects.toThrow('Account changed');
  });

  it('does not request restore if credentials changed during preview', async () => {
    requestMock.mockResolvedValueOnce({ session: null }).mockImplementationOnce(async () => {
      invalidateCredentialSnapshots();
      return { sessionInvitePreview: invite({ state: 'not_found', boardPath: null }) };
    });

    await expect(fetchSessionPreview(SESSION_ID, true)).rejects.toThrow('Account changed');
    expect(requestMock).toHaveBeenCalledTimes(2);
  });
});
