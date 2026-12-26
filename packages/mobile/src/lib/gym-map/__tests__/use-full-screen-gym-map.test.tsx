// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const env = vi.hoisted(() => ({ platform: 'ios' }));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return env.platform;
    },
  },
}));

import { fullScreenGymMapAvailable, useOpenGymFinder } from '../use-full-screen-gym-map';

function pushFrom(platform: string): string | undefined {
  env.platform = platform;
  const router = { push: vi.fn() };
  const { result } = renderHook(() => useOpenGymFinder(router));
  result.current();
  return router.push.mock.calls[0]?.[0];
}

describe('gym finder entry points', () => {
  it('opens the full-screen map directly on iOS', () => {
    expect(pushFrom('ios')).toBe('/gym-map');
    expect(fullScreenGymMapAvailable('ios')).toBe(true);
  });

  it('keeps Android and the web on the old finder: their pins take no colour yet', () => {
    expect(pushFrom('android')).toBe('/gyms');
    expect(pushFrom('web')).toBe('/gyms');
    expect(fullScreenGymMapAvailable('android')).toBe(false);
  });
});
