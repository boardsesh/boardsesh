// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';

type Account = { user: { id: string }; authSessionId: string };
const store = vi.hoisted(() => ({
  snapshot: {
    session: { status: 'loading', data: null } as { status: string; data: Account | null },
    token: null as string | null,
    tokenFailed: false,
  },
  refreshes: 0,
  finishRefresh: () => {},
}));
vi.mock('@/app/components/marketing/marketing-session-store', () => ({
  useMarketingSession: () => store.snapshot,
}));
vi.mock('@/app/lib/auth/browser-access-token', () => ({
  refreshAccessToken: () => {
    store.refreshes += 1;
    return new Promise<void>((resolve) => {
      store.finishRefresh = resolve;
    });
  },
}));

import { sessionViewerKey, signedInViewer } from '@/app/lib/auth/session-guard';
import { useVideoViewer } from '../use-video-viewer';

const account = (id: string): Account => ({ user: { id }, authSessionId: `${id}-login` });
const signedIn = (id: string, token: string | null, tokenFailed = false) => {
  store.snapshot = { session: { status: 'authenticated', data: account(id) }, token, tokenFailed };
};
const keyOf = (id: string) => sessionViewerKey(signedInViewer(id, `${id}-login`));

beforeEach(() => {
  store.snapshot = { session: { status: 'loading', data: null }, token: null, tokenFailed: false };
  store.refreshes = 0;
});

describe('useVideoViewer', () => {
  it('waits while the session is not known yet', () => {
    const { result } = renderHook(useVideoViewer);
    expect(result.current).toEqual({ ready: false });
  });

  it('asks as nobody for a visitor who is signed out', () => {
    store.snapshot = { session: { status: 'unauthenticated', data: null }, token: null, tokenFailed: false };
    const { result } = renderHook(useVideoViewer);
    expect(result.current).toEqual({ ready: true, token: null, key: sessionViewerKey(null) });
  });

  it('asks as the signed-in visitor once their token is here', () => {
    signedIn('climber-a', 'token-a');
    const { result } = renderHook(useVideoViewer);
    expect(result.current).toEqual({ ready: true, token: 'token-a', key: keyOf('climber-a') });
  });

  it('waits, and never asks as nobody, while a signed-in visitor’s token is on its way', () => {
    signedIn('climber-a', null);
    const { result } = renderHook(useVideoViewer);
    expect(result.current).toEqual({ ready: false });
  });

  it('fails with a way to ask for the token again when it did not come, still never as nobody', async () => {
    signedIn('climber-a', null, true);
    const { result, rerender } = renderHook(useVideoViewer);
    expect(result.current).toMatchObject({ ready: false, failed: true });
    const viewer = result.current;
    act(() => {
      if (!viewer.ready && viewer.failed) {
        viewer.retry();
      }
    });
    expect(store.refreshes).toBe(1);
    // While the token is asked for again, it waits rather than showing the failure.
    expect(result.current).toEqual({ ready: false });
    await act(async () => store.finishRefresh());
    expect(result.current).toMatchObject({ ready: false, failed: true });

    signedIn('climber-a', 'token-a');
    rerender();
    expect(result.current).toEqual({ ready: true, token: 'token-a', key: keyOf('climber-a') });
  });

  it('names another account when another climber signs in', () => {
    signedIn('climber-a', 'token-a');
    const { result, rerender } = renderHook(useVideoViewer);
    const first = result.current;
    signedIn('climber-b', 'token-b');
    rerender();
    expect(result.current).toEqual({ ready: true, token: 'token-b', key: keyOf('climber-b') });
    expect(first.ready && result.current.ready && first.key !== result.current.key).toBe(true);
  });
});
