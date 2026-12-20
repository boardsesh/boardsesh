// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ modelId: 'iPhone19,4' as string | null }));
vi.mock('expo-device', () => device);
vi.mock('react-native', () => ({ Platform: { Version: '27.2.1' } }));
vi.mock('../use-bottom-accessory', () => ({ useTabChrome: () => ({ liquidGlassTabBar: true }) }));
vi.mock('../use-device-layout', () => ({ useDeviceLayout: () => ({ isPad: false }) }));
vi.mock('../../settings', () => ({ getSetting: () => true }));

import { useClimbsTabBarSearch, useClimbsTabBarSearchAvailable } from '../use-climbs-tab-bar-search';
import { useClimbsTabBarSearchField } from '../climbs/use-climbs-tab-bar-search-field';

describe('Duo search-tab compatibility', () => {
  beforeEach(() => {
    device.modelId = 'iPhone19,4';
  });

  it('hides the incompatible setting and ignores an enabled preference on Duo', () => {
    const { result } = renderHook(() => ({
      available: useClimbsTabBarSearchAvailable(),
      enabled: useClimbsTabBarSearch(),
    }));
    expect(result.current).toEqual({ available: false, enabled: false });
  });

  it('never supplies the native search controller that crashes Duo at launch', () => {
    const { result } = renderHook(() =>
      useClimbsTabBarSearchField({
        enabled: useClimbsTabBarSearch(),
        fieldRef: { current: null },
        placeholder: 'Search climbs',
        name: '',
        searchReady: true,
        readPendingName: () => '',
        onChangeText: vi.fn(),
        onSubmit: vi.fn(),
        onClear: vi.fn(),
      }),
    );
    expect(result.current).toBeUndefined();
  });

  it.each(['iPhone17,1', null])('preserves search on other iPhones (%s)', (modelId) => {
    device.modelId = modelId;
    const { result } = renderHook(() => useClimbsTabBarSearch());
    expect(result.current).toBe(true);
  });
});
