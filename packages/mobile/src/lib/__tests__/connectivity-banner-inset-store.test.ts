// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  __resetConnectivityBannerHeightForTests,
  publishConnectivityBannerHeight,
  useConnectivityBannerHeight,
} from '../connectivity-banner-inset-store';

describe('connectivity banner inset', () => {
  beforeEach(__resetConnectivityBannerHeightForTests);
  it('follows the banner and returns to zero when it leaves', () => {
    const { result } = renderHook(useConnectivityBannerHeight);
    act(() => publishConnectivityBannerHeight(50));
    expect(result.current).toBe(50);
    act(() => publishConnectivityBannerHeight(0));
    expect(result.current).toBe(0);
  });
  it('ignores layout jitter', () => {
    const { result } = renderHook(useConnectivityBannerHeight);
    act(() => publishConnectivityBannerHeight(50));
    act(() => publishConnectivityBannerHeight(50.4));
    expect(result.current).toBe(50);
  });
});
