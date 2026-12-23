// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const env = vi.hoisted(() => ({ platform: 'ios', flag: undefined as unknown }));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return env.platform;
    },
  },
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useFeatureFlag: () => env.flag,
}));

import { gymFinderV2Available, useOpenGymFinder } from '../use-gym-finder-v2';

function pushFrom(platform: string, flag: unknown): string | undefined {
  env.platform = platform;
  env.flag = flag;
  const router = { push: vi.fn() };
  const { result } = renderHook(() => useOpenGymFinder(router));
  result.current();
  return router.push.mock.calls[0]?.[0];
}

describe('gym-finder-v2 entry points', () => {
  it('opens the full-screen map directly on iOS with the flag on', () => {
    expect(pushFrom('ios', true)).toBe('/gym-map');
  });

  it('opens the old finder with the flag off or unresolved', () => {
    expect(pushFrom('ios', false)).toBe('/gyms');
    expect(pushFrom('ios', undefined)).toBe('/gyms');
  });

  it('keeps Android and the web on the old finder: their pins take no colour yet', () => {
    expect(pushFrom('android', true)).toBe('/gyms');
    expect(pushFrom('web', true)).toBe('/gyms');
    expect(gymFinderV2Available('android', true)).toBe(false);
  });
});
