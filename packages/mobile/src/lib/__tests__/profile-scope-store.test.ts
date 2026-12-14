import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PROFILE_SCOPE,
  getProfileScope,
  isDefaultProfileScope,
  normaliseProfileScope,
  PROFILE_SCOPE_ENTRY_LIMIT,
  profileScopeKey,
  resetProfileScopes,
  setProfileScope,
  subscribeProfileScopes,
} from '../profile-scope-store';

const SELF = profileScopeKey('self', 'climber-1');
const VISITED = profileScopeKey('other', 'climber-2');

beforeEach(() => {
  resetProfileScopes();
});

describe('profile scope store', () => {
  it('opens every profile on this month, every board', () => {
    expect(getProfileScope(SELF)).toBe(DEFAULT_PROFILE_SCOPE);
    expect(getProfileScope(VISITED)).toBe(DEFAULT_PROFILE_SCOPE);
    expect(isDefaultProfileScope(DEFAULT_PROFILE_SCOPE)).toBe(true);
  });

  it('keeps your own scope apart from each visited profile and from another account', () => {
    setProfileScope(SELF, { ...DEFAULT_PROFILE_SCOPE, period: 'year', year: 2025 });
    setProfileScope(VISITED, { ...DEFAULT_PROFILE_SCOPE, period: 'allTime', boardType: 'kilter' });
    expect(getProfileScope(SELF)).toMatchObject({ period: 'year', year: 2025, boardType: null });
    expect(getProfileScope(VISITED)).toMatchObject({ period: 'allTime', boardType: 'kilter' });
    expect(getProfileScope(profileScopeKey('self', 'climber-3'))).toBe(DEFAULT_PROFILE_SCOPE);
    expect(getProfileScope(profileScopeKey('other', 'climber-1'))).toBe(DEFAULT_PROFILE_SCOPE);
  });

  it('starts over on reset, as a fresh launch does', () => {
    setProfileScope(SELF, { ...DEFAULT_PROFILE_SCOPE, period: 'allTime' });
    resetProfileScopes();
    expect(getProfileScope(SELF)).toBe(DEFAULT_PROFILE_SCOPE);
  });

  it('drops fields the period does not read, so one scope has one identity', () => {
    expect(
      normaliseProfileScope({ period: 'allTime', month: '2026-01', year: 2026, boardType: null, layoutId: 4 }),
    ).toEqual({ period: 'allTime', month: null, year: null, boardType: null, layoutId: null });
    expect(normaliseProfileScope({ ...DEFAULT_PROFILE_SCOPE, year: 2020 })).toBe(DEFAULT_PROFILE_SCOPE);
  });

  it('tells listeners only about real changes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeProfileScopes(listener);
    setProfileScope(SELF, DEFAULT_PROFILE_SCOPE);
    expect(listener).not.toHaveBeenCalled();
    setProfileScope(SELF, { ...DEFAULT_PROFILE_SCOPE, period: 'allTime' });
    setProfileScope(SELF, { ...DEFAULT_PROFILE_SCOPE, period: 'allTime' });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('forgets the profile left longest ago past the limit', () => {
    for (let index = 0; index <= PROFILE_SCOPE_ENTRY_LIMIT; index += 1) {
      setProfileScope(profileScopeKey('other', `visited-${index}`), { ...DEFAULT_PROFILE_SCOPE, period: 'allTime' });
    }
    expect(getProfileScope(profileScopeKey('other', 'visited-0'))).toBe(DEFAULT_PROFILE_SCOPE);
    expect(getProfileScope(profileScopeKey('other', `visited-${PROFILE_SCOPE_ENTRY_LIMIT}`)).period).toBe('allTime');
  });
});
