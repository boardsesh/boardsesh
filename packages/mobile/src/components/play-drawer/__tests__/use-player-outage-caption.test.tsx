// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import commonCatalog from '@boardsesh/i18n/locales/en-US/common.json';

const ctrl = vi.hoisted(() => ({
  snapshot: { effectiveOffline: true, reason: 'device_offline' as string | null },
  bannerEnabled: true,
  flagsResolved: true,
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], commonCatalog),
  }),
}));
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivityField: (select: (snapshot: unknown) => unknown) => select(ctrl.snapshot),
}));
vi.mock('../../../providers/feature-flags-provider', () => ({
  useConnectivityBannerEnabled: () => ctrl.bannerEnabled,
  useFeatureFlagsResolved: () => ctrl.flagsResolved,
}));

const { usePlayerOutageCaption } = await import('../use-player-outage-caption');
const caption = (enabled = true) => renderHook(() => usePlayerOutageCaption(enabled)).result.current;

beforeEach(() => {
  ctrl.snapshot = { effectiveOffline: true, reason: 'device_offline' };
  ctrl.bannerEnabled = true;
  ctrl.flagsResolved = true;
});

describe('usePlayerOutageCaption', () => {
  it.each([
    ['device_offline', 'No signal'],
    ['backend_unreachable', 'Server down'],
    ['offline_mode', 'Offline mode'],
  ])('names %s', (reason, words) => {
    ctrl.snapshot = { effectiveOffline: true, reason };
    expect(caption()).toBe(words);
  });

  it('says nothing online, in the pane, before the flags land, or with the banner killed', () => {
    expect(caption(false)).toBeNull();
    ctrl.flagsResolved = false;
    expect(caption()).toBeNull();
    ctrl.flagsResolved = true;
    ctrl.bannerEnabled = false;
    expect(caption()).toBeNull();
    ctrl.bannerEnabled = true;
    ctrl.snapshot = { effectiveOffline: false, reason: null };
    expect(caption()).toBeNull();
  });
});
