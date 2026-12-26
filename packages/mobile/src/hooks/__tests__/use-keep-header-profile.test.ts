// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const store = vi.hoisted(() => ({ rememberHeaderProfile: vi.fn(), clearHeaderProfile: vi.fn() }));
vi.mock('../../lib/header-profile-store', () => store);

import { useKeepHeaderProfile } from '../use-keep-header-profile';

type Options = Parameters<typeof useKeepHeaderProfile>[0];

beforeEach(() => {
  store.rememberHeaderProfile.mockClear();
  store.clearHeaderProfile.mockClear();
});

describe('useKeepHeaderProfile', () => {
  it('leaves the kept copy alone until auth and the profile have answered', () => {
    const { rerender } = renderHook((options: Options) => useKeepHeaderProfile(options), {
      initialProps: { isAuthLoading: true, isAuthenticated: false, profile: undefined } as Options,
    });
    rerender({ isAuthLoading: false, isAuthenticated: true, profile: undefined });
    expect(store.clearHeaderProfile).not.toHaveBeenCalled();
    expect(store.rememberHeaderProfile).not.toHaveBeenCalled();
  });

  it('keeps the name and photo only, and once per change', () => {
    const profile = { id: 'user-1', displayName: 'Sam', email: 'sam@example.com' };
    const { rerender } = renderHook((options: Options) => useKeepHeaderProfile(options), {
      initialProps: { isAuthLoading: false, isAuthenticated: true, profile } as Options,
    });
    rerender({ isAuthLoading: false, isAuthenticated: true, profile: { ...profile } });
    expect(store.rememberHeaderProfile).toHaveBeenCalledExactlyOnceWith('user-1', {
      displayName: 'Sam',
      avatarUrl: null,
    });
  });

  it('forgets it once signed out, even while the old profile is still held', () => {
    const profile = { id: 'user-1', displayName: 'Sam' };
    const { rerender } = renderHook((options: Options) => useKeepHeaderProfile(options), {
      initialProps: { isAuthLoading: false, isAuthenticated: true, profile } as Options,
    });
    rerender({ isAuthLoading: false, isAuthenticated: false, profile });
    expect(store.clearHeaderProfile).toHaveBeenCalledOnce();
    expect(store.rememberHeaderProfile).toHaveBeenCalledOnce();
  });
});
