// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { phone } = vi.hoisted(() => ({
  phone: { signedIn: false, loading: true, capable: true },
}));
vi.mock('../../../lib/video-compare/can-compare', () => ({
  get canCompareVideos() {
    return phone.capable;
  },
}));
vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: phone.signedIn, isLoading: phone.loading }),
}));

import { useCompareTriesOn } from '../use-compare-tries-on';

const READY = { signedIn: true, loading: false, capable: true };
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
    ['nobody is signed in', { signedIn: false }, false],
    ['this app has no video player', { capable: false }, false],
    // A page that turns people away on "no" has to wait for this.
    ['the session is still being read', { signedIn: false, loading: true }, undefined],
  ])('when %s', (_when, changes, expected) => {
    expect(answer(changes)).toBe(expected);
  });
});
