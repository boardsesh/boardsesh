import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../download-keep-awake-store', () => ({
  takeDownloadTelemetry: () => ({ keepAwake: true, suspendedMs: 1200 }),
}));

import { backgroundHoldProps, downloadKeepAwakeProps } from '../download-event-props';

describe('download event props', () => {
  it('sends the hold flags the engine reported', () => {
    expect(backgroundHoldProps({ backgroundHeld: true, holdExpired: true })).toEqual({
      backgroundHeld: true,
      holdExpired: true,
    });
    expect(backgroundHoldProps({ backgroundHeld: true, deferredToForeground: true })).toEqual({
      backgroundHeld: true,
      deferredToForeground: true,
    });
  });

  it('adds no key at all for a download without a hold', () => {
    expect(Object.keys(backgroundHoldProps({}))).toEqual([]);
  });

  it('sends the suspended time on iOS', () => {
    expect(downloadKeepAwakeProps('kilter:1:10')).toEqual({ keepAwake: true, suspendedMs: 1200 });
  });
});
