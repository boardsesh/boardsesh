// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

const capability = vi.hoisted(() => ({ apiVersion: 6 }));
const phone = vi.hoisted(() => ({
  OS: 'android',
  Version: 35,
  constants: { Manufacturer: 'Google', Model: 'Pixel 5' },
}));
vi.mock('react-native', () => ({ Platform: phone }));
// Metro selects the Android implementation on a phone. Vitest resolves the default.
vi.mock('../../lib/board-render/gpu-driver', () => import('../../lib/board-render/gpu-driver.android'));
vi.mock('../../lib/board-render/gpu-native-capability', () => ({
  get climbOverlayGpuApiVersion() {
    return capability.apiVersion;
  },
}));

import {
  FeatureFlagsProvider,
  useGpuAccelerationSettingOffered,
  useGpuClimbOverlayEnabled,
} from '../feature-flags-provider';
import { DEFAULT_SETTINGS, getSetting, setSetting } from '../../settings';

function withFlag(flag: boolean | undefined) {
  return ({ children }: { children: ReactNode }) => (
    <FeatureFlagsProvider flags={flag === undefined ? {} : { 'aura-gpu-enabled': flag }}>
      {children}
    </FeatureFlagsProvider>
  );
}

afterEach(() => {
  setSetting('gpuAcceleration', DEFAULT_SETTINGS.gpuAcceleration);
  capability.apiVersion = 6;
  phone.Version = 35;
  phone.constants.Model = 'Pixel 5';
  phone.constants.Manufacturer = 'Google';
});

describe('Android GPU driver safety', () => {
  it.each([undefined, true])('uses PNG before the first draw with a rollout flag of %s', (flag) => {
    phone.Version = 34;
    const { result } = renderHook(
      () => ({
        homewall: useGpuClimbOverlayEnabled('kilter', 8),
        quantum: useGpuClimbOverlayEnabled('quantum', 1),
        setting: useGpuAccelerationSettingOffered(),
      }),
      { wrapper: withFlag(flag) },
    );
    expect(result.current).toEqual({ homewall: false, quantum: false, setting: false });
    expect(getSetting('gpuAcceleration')).toBe(true);
  });

  it.each([
    ['Google', 'Pixel 5a', 34],
    ['Google', 'Pixel 5', 33],
    ['Google', 'Pixel 5', 35],
    ['Another manufacturer', 'Pixel 5', 34],
  ])('keeps acceleration available for %s %s on SDK %s', (manufacturer, model, sdk) => {
    phone.constants.Manufacturer = manufacturer;
    phone.constants.Model = model;
    phone.Version = sdk;
    const { result } = renderHook(() => [useGpuClimbOverlayEnabled('kilter', 8), useGpuAccelerationSettingOffered()], {
      wrapper: withFlag(true),
    });
    expect(result.current).toEqual([true, true]);
  });
});

describe('GPU acceleration setting', () => {
  it('is on by default', () => {
    expect(DEFAULT_SETTINGS.gpuAcceleration).toBe(true);
    expect(getSetting('gpuAcceleration')).toBe(true);
  });

  it('reads the stored choice on the first render and reaches a mounted consumer in both directions', () => {
    setSetting('gpuAcceleration', false);
    const { result } = renderHook(() => useGpuClimbOverlayEnabled('kilter', 8), { wrapper: withFlag(undefined) });
    expect(result.current).toBe(false);
    act(() => setSetting('gpuAcceleration', true));
    expect(result.current).toBe(true);
    act(() => setSetting('gpuAcceleration', false));
    expect(result.current).toBe(false);
  });

  it('cannot force the GPU on past the remote kill switch', () => {
    const { result } = renderHook(() => useGpuClimbOverlayEnabled('kilter', 8), { wrapper: withFlag(false) });
    expect(result.current).toBe(false);
  });
});

describe('useGpuAccelerationSettingOffered', () => {
  it('is offered with the native module and no kill switch', () => {
    expect(renderHook(() => useGpuAccelerationSettingOffered(), { wrapper: withFlag(undefined) }).result.current).toBe(
      true,
    );
    expect(renderHook(() => useGpuAccelerationSettingOffered(), { wrapper: withFlag(true) }).result.current).toBe(true);
  });

  it('is hidden without the native module', () => {
    capability.apiVersion = 0;
    expect(renderHook(() => useGpuAccelerationSettingOffered(), { wrapper: withFlag(true) }).result.current).toBe(
      false,
    );
  });

  it('is hidden while the remote kill switch is off', () => {
    expect(renderHook(() => useGpuAccelerationSettingOffered(), { wrapper: withFlag(false) }).result.current).toBe(
      false,
    );
  });
});
