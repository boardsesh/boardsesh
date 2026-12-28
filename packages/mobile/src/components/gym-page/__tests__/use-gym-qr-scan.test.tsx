// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { GYM_FUNNEL_EVENTS } from '@boardsesh/analytics';
import { grantAnalyticsForTest, grantedConsent } from '../../../../test/consent-fixture';
import { updateConsentState } from '../../../lib/consent-state';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));

const { useGymQrScanCount } = await import('../use-gym-qr-scan');
const { resetGymQrScansForTests } = await import('../../../lib/gym-qr-scan');

type Gym = { uuid: string; slug?: string | null } | null;
type Props = { gym: Gym; params: { src?: string | string[]; medium?: string | string[] } };

const TOOLBOX = { uuid: '0f8fad5b-d9cb-469f-a165-70867728950e', slug: 'toolbox' };
const POSTER = { src: 'qr', medium: 'poster' };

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
    renderCount({ gym: TOOLBOX, params: { src: 'qr', medium: ['poster', 'kiosk'] } });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('counts nothing without analytics consent', () => {
    updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } });
    renderCount({ gym: TOOLBOX, params: POSTER });
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('falls back to the uuid for a gym with no slug', () => {
    renderCount({ gym: { uuid: TOOLBOX.uuid, slug: null }, params: { src: 'qr', medium: 'kiosk' } });
    expect(analytics.track).toHaveBeenCalledWith(GYM_FUNNEL_EVENTS.QrScanned, {
      medium: 'kiosk',
      gymSlug: TOOLBOX.uuid,
    });
  });
});
