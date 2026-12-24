// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const state = vi.hoisted(() => ({
  isAuthenticated: true,
  profile: undefined as undefined | null | { displayName?: string; email?: string; avatarUrl?: string },
}));

vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.isAuthenticated }),
}));
vi.mock('../../../lib/graphql/hooks', () => ({ useProfile: () => ({ data: state.profile }) }));

import {
  clearHeaderProfile,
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
  state.profile = undefined;
});

const read = () => renderHook(() => useHeaderProfile()).result.current;

describe('useHeaderProfile', () => {
  it('has the kept name and photo on the first render', () => {
    rememberHeaderProfile({ displayName: 'Sam', avatarUrl: PHOTO });
    expect(read()).toEqual({ name: 'Sam', avatarUrl: PHOTO });
  });

  it('follows the profile once it answers, even when the photo was removed', () => {
    rememberHeaderProfile({ displayName: 'Sam', avatarUrl: PHOTO });
    state.profile = { displayName: 'Samuel' };
    expect(read()).toEqual({ name: 'Samuel', avatarUrl: null });
  });

  it('gives a signed-out reader nothing', () => {
    rememberHeaderProfile({ displayName: 'Sam', avatarUrl: PHOTO });
    state.isAuthenticated = false;
    expect(read()).toEqual({ name: null, avatarUrl: null });
  });

  it('gives nothing after the account boundary cleared it', () => {
    rememberHeaderProfile({ displayName: 'Sam', avatarUrl: PHOTO });
    clearHeaderProfile();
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
