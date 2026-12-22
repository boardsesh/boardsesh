import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, renderHook, waitFor } from '@testing-library/react';
import { GYM_FINDER_RECENTS_KEY, type GymFinderRecent } from '@/app/lib/gym-finder-recents-db';
import { recordSearchRecent, resetSearchRecentsForTests, useSearchRecents } from '../use-search-recents';

const mocks = vi.hoisted(() => ({
  viewer: 'user-1:session-1' as string | undefined,
  store: new Map<string, unknown>(),
}));
vi.mock('@/app/lib/auth/session-guard', () => ({
  browserSessionGuard: () => ({ whenViewerKnown: async () => mocks.viewer }),
}));
vi.mock('@/app/lib/user-preferences-db', () => ({
  getPreference: async (key: string) => mocks.store.get(key) ?? null,
  setPreference: async (key: string, value: unknown) => {
    mocks.store.set(key, value);
  },
  removePreference: async (key: string) => {
    mocks.store.delete(key);
  },
}));

const gym = (slug: string): GymFinderRecent => ({ kind: 'gym', slug, name: slug });

beforeEach(() => {
  mocks.viewer = 'user-1:session-1';
  mocks.store.clear();
  resetSearchRecentsForTests();
});

afterEach(() => {
  resetSearchRecentsForTests();
});

describe('useSearchRecents', () => {
  it('shows what this login picked, newest first', async () => {
    const { result } = renderHook(() => useSearchRecents());
    await act(async () => {
      await recordSearchRecent(gym('a'));
      await recordSearchRecent(gym('b'));
    });
    expect(result.current).toEqual([gym('b'), gym('a')]);
  });

  it('never shows one login’s picks to the next one in the same page', async () => {
    const { result } = renderHook(() => useSearchRecents());
    await act(async () => {
      await recordSearchRecent(gym('my-garage'));
    });

    mocks.viewer = 'user-2:session-2';
    await act(async () => {
      await recordSearchRecent(gym('their-gym'));
    });

    expect(result.current).toEqual([gym('their-gym')]);
    expect(mocks.store.get(GYM_FINDER_RECENTS_KEY)).toEqual({ owner: 'user-2:session-2', recents: [gym('their-gym')] });
  });

  it('reads nothing on a new page for another login, and drops the old list', async () => {
    mocks.store.set(GYM_FINDER_RECENTS_KEY, { owner: 'user-1:session-1', recents: [gym('my-garage')] });
    mocks.viewer = 'anonymous';

    const { result } = renderHook(() => useSearchRecents());

    await waitFor(() => expect(mocks.store.has(GYM_FINDER_RECENTS_KEY)).toBe(false));
    expect(result.current).toEqual([]);
  });

  it('keeps nothing while the session read cannot say who is signed in', async () => {
    mocks.viewer = undefined;
    const { result } = renderHook(() => useSearchRecents());
    await act(async () => {
      await recordSearchRecent(gym('a'));
    });
    expect(result.current).toEqual([]);
    expect(mocks.store.size).toBe(0);
  });
});
