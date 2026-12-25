// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: { flag: undefined as boolean | undefined, resolved: false, signedIn: false, loading: true, capable: true },
}));
vi.mock('../../../lib/video-compare/can-compare', () => ({
  get canCompareVideos() {
    return phone.capable;
  },
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.signedIn, isLoading: phone.loading }),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (name: string) => (name === 'compare-tries' ? phone.flag : undefined),
  useFeatureFlagsResolved: () => phone.resolved,
}));

import { useCompareTriesOn } from '../use-compare-tries-on';

const READY = { flag: true, resolved: true, signedIn: true, loading: false, capable: true };
const answer = (changes: Partial<typeof phone>) => {
  Object.assign(phone, READY, changes);
  return renderHook(() => useCompareTriesOn()).result.current;
};

beforeEach(() => {
  Object.assign(phone, READY);
});

describe('useCompareTriesOn', () => {
  it.each([
    ['everything is there', {}, true],
    ['the flag is on from the last visit', { resolved: false }, true],
    ['the flag is off', { flag: false }, false],
    ['the flag never came', { flag: undefined }, false],
    ['nobody is signed in', { signedIn: false }, false],
    ['this app has no video player', { capable: false }, false],
    // A page that turns people away on "no" has to wait for these.
    ['the flag is on its way', { flag: undefined, resolved: false }, undefined],
    ['the session is still being read', { signedIn: false, loading: true }, undefined],
  ])('when %s', (_when, changes, expected) => {
    expect(answer(changes)).toBe(expected);
  });
});
