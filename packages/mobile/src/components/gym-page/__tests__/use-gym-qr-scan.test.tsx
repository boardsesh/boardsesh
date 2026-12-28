// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { GYM_FUNNEL_EVENTS } from '@boardsesh/analytics';
import { grantAnalyticsForTest, grantedConsent } from '../../../../test/consent-fixture';
import { updateConsentState } from '../../../lib/consent-state';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));

const { useGymQrScanCount } = await import('../use-gym-qr-scan');
const { GYM_QR_SCAN_DEDUPE_MS, resetGymQrScansForTests } = await import('../../../lib/gym-qr-scan');

type Gym = { uuid: string; slug?: string | null } | null;
type Props = {
  gym: Gym;
  params: { scannedFrom?: string | string[]; src?: string | string[]; medium?: string | string[] };
};

const TOOLBOX = { uuid: '0f8fad5b-d9cb-469f-a165-70867728950e', slug: 'toolbox' };
const POSTER = { scannedFrom: 'poster' };

function renderCount(initial: Props) {
  return renderHook((props: Props) => useGymQrScanCount(props.gym, props.params), { initialProps: initial });
}

beforeEach(() => {
  analytics.track.mockClear();
  resetGymQrScansForTests();
  grantAnalyticsForTest();
});

describe('useGymQrScanCount', () => {
  it("counts a poster scan once the gym loads, with the gym's own slug", () => {
    const { rerender } = renderCount({ gym: null, params: POSTER });
    expect(analytics.track).not.toHaveBeenCalled();

    // A merged listing's old slug opened the page; the event names the survivor.
    rerender({ gym: TOOLBOX, params: POSTER });
    expect(analytics.track).toHaveBeenCalledTimes(1);
    expect(analytics.track).toHaveBeenCalledWith(GYM_FUNNEL_EVENTS.QrScanned, { medium: 'poster', gymSlug: 'toolbox' });
  });

  it('counts once across re-renders', () => {
    const { rerender } = renderCount({ gym: TOOLBOX, params: POSTER });
    rerender({ gym: TOOLBOX, params: { ...POSTER } });
    rerender({ gym: { ...TOOLBOX }, params: POSTER });

    expect(analytics.track).toHaveBeenCalledTimes(1);
  });

  // The page swaps its slug read for the uuid read once the slug resolves.
  it('counts once when the gym blinks to null and back', () => {
    const { rerender } = renderCount({ gym: TOOLBOX, params: POSTER });
    rerender({ gym: null, params: POSTER });
    rerender({ gym: TOOLBOX, params: POSTER });

    expect(analytics.track).toHaveBeenCalledTimes(1);
  });

  // The consent prompt's deferred destination can mount the page a second time.
  it('counts once across two mounts of the same landing', () => {
    renderCount({ gym: TOOLBOX, params: POSTER }).unmount();
    renderCount({ gym: TOOLBOX, params: POSTER });

    expect(analytics.track).toHaveBeenCalledTimes(1);
  });

  it('counts nothing for a gym that never loads', () => {
    renderCount({ gym: null, params: POSTER });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('counts nothing on an ordinary open', () => {
    renderCount({ gym: TOOLBOX, params: {} });
    renderCount({ gym: TOOLBOX, params: { scannedFrom: ['poster', 'kiosk'] } });
    renderCount({ gym: TOOLBOX, params: { scannedFrom: 'flyer' } });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  // www's "Open in Boardsesh" hands over `?src=qr&medium=…` after www counted the scan.
  it("counts nothing for www's Open in Boardsesh hand-off", () => {
    renderCount({ gym: TOOLBOX, params: { src: 'qr', medium: 'poster' } });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('counts a scan once when the hand-off pair rides along', () => {
    renderCount({ gym: TOOLBOX, params: { scannedFrom: 'kiosk', src: 'qr', medium: 'poster' } });
    expect(analytics.track).toHaveBeenCalledTimes(1);
    expect(analytics.track).toHaveBeenCalledWith(GYM_FUNNEL_EVENTS.QrScanned, { medium: 'kiosk', gymSlug: 'toolbox' });
  });

  it('counts nothing without analytics consent', () => {
    updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } });
    renderCount({ gym: TOOLBOX, params: POSTER });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  // The event's `gymSlug` is required; no printed code names a slugless gym.
  it('sends nothing for a gym with no slug', () => {
    renderCount({ gym: { uuid: TOOLBOX.uuid, slug: null }, params: { scannedFrom: 'kiosk' } });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  // The uuid read can take longer than the 60 s window that covers a second mount.
  it('counts once when the uuid read outlasts the dedupe window', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(1_000_000);
      const { rerender } = renderCount({ gym: TOOLBOX, params: POSTER });
      rerender({ gym: null, params: POSTER });
      vi.setSystemTime(1_000_000 + GYM_QR_SCAN_DEDUPE_MS + 5_000);
      rerender({ gym: TOOLBOX, params: POSTER });
    } finally {
      vi.useRealTimers();
    }
    expect(analytics.track).toHaveBeenCalledTimes(1);
  });
});
