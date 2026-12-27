// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const state = vi.hoisted(() => ({
  isAuthenticated: true,
  browserUserId: null as string | null,
  profile: undefined as undefined | null | { displayName?: string; email?: string; avatarUrl?: string },
}));

vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.isAuthenticated }),
}));
vi.mock('../../../lib/user-storage-owner', () => ({
  getCurrentUserStorageOwner: () =>
    state.browserUserId ? { userId: state.browserUserId, authSessionId: 'session-1' } : null,
}));
// The other account-scoped caches, so the boundary test runs only this store's clear.
vi.mock('../../../offline/download-request-telemetry', () => ({ clearDownloadRequestAttribution: vi.fn() }));
vi.mock('../../../settings', () => ({ clearSprayWallArchives: vi.fn() }));
vi.mock('../../../lib/discover/playlist-search', () => ({ clearRecentPlaylistSearches: vi.fn() }));
vi.mock('../../../lib/gym-map/gym-search-recents', () => ({ clearGymSearchRecents: vi.fn() }));
vi.mock('../../../lib/profile-summary/cache', () => ({ clearProfileSummaryCache: vi.fn() }));
vi.mock('../../../lib/profile-summary/choice-store', () => ({ clearRememberedProfileSummary: vi.fn() }));
vi.mock('../../../lib/video-watches/video-watches', () => ({ videoWatches: { forget: vi.fn() } }));
vi.mock('../../../lib/graphql/hooks', () => ({ useProfile: () => ({ data: state.profile }) }));

import { clearAccountScopedCaches } from '../../../lib/account-scoped-caches';
import {
  readHeaderProfile,
  rememberHeaderProfile,
  resetHeaderProfileForTests,
} from '../../../lib/header-profile-store';
import { useHeaderProfile } from '../use-header-profile';

const PHOTO = 'https://ws.example.com/static/avatars/user-1.jpg?v=1';
let entries: Map<string, string>;

beforeEach(() => {
  entries = new Map();
  resetHeaderProfileForTests({
    getString: (key) => entries.get(key),
    set: (key, value) => void entries.set(key, value as string),
    remove: (key) => entries.delete(key),
  });
  state.isAuthenticated = true;
  state.browserUserId = null;
  state.profile = undefined;
});

const read = () => renderHook(() => useHeaderProfile()).result.current;

describe('useHeaderProfile', () => {
  it('has the kept name and photo on the first render', () => {
    rememberHeaderProfile('user-1', { displayName: 'Sam', avatarUrl: PHOTO });
    expect(read()).toEqual({ name: 'Sam', avatarUrl: PHOTO });
  });

  it('follows the profile once it answers, even when the photo was removed', () => {
    rememberHeaderProfile('user-1', { displayName: 'Sam', avatarUrl: PHOTO });
    state.profile = { displayName: 'Samuel' };
    expect(read()).toEqual({ name: 'Samuel', avatarUrl: null });
  });

  it('gives a signed-out reader nothing', () => {
    rememberHeaderProfile('user-1', { displayName: 'Sam', avatarUrl: PHOTO });
    state.isAuthenticated = false;
    expect(read()).toEqual({ name: null, avatarUrl: null });
  });

  it('in the browser, serves the kept copy only to the account it belongs to', () => {
    rememberHeaderProfile('user-1', { displayName: 'Sam', avatarUrl: PHOTO });
    state.browserUserId = 'user-1';
    expect(read()).toEqual({ name: 'Sam', avatarUrl: PHOTO });
    state.browserUserId = 'user-2';
    expect(read()).toEqual({ name: null, avatarUrl: null });
  });

  it('gives nothing after the account boundary cleared it', () => {
    rememberHeaderProfile('user-1', { displayName: 'Sam', avatarUrl: PHOTO });
    clearAccountScopedCaches();
    expect(read()).toEqual({ name: null, avatarUrl: null });
  });
});

describe('readHeaderProfile', () => {
  it('ignores a record it cannot read, and a missing native store', () => {
    entries.set('profile', '{not json');
    expect(readHeaderProfile()).toBeNull();
    entries.set('profile', '{"displayName":7}');
    expect(readHeaderProfile()).toEqual({ displayName: null, avatarUrl: null });
    resetHeaderProfileForTests(null);
    expect(readHeaderProfile()).toBeNull();
  });
});
