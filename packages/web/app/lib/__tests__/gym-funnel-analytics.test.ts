import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { gymClaimResult, gymOpenInAppClicked, gymQrScanned, GYM_FUNNEL_EVENTS } from '@boardsesh/analytics';

const trackMock = vi.hoisted(() => vi.fn());
const trackBeforeNavigationMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/app/lib/analytics-capture', () => ({ track: trackMock, trackBeforeNavigation: trackBeforeNavigationMock }));

const { trackGymFunnelEvent, trackGymFunnelEventBeforeNavigation, viewerStateFrom } =
  await import('../gym-funnel-analytics');

beforeEach(() => {
  trackMock.mockReset();
  trackBeforeNavigationMock.mockClear();
});

describe('trackGymFunnelEventBeforeNavigation', () => {
  it('hands the payload to the navigation-safe capture as name + properties', async () => {
    await trackGymFunnelEventBeforeNavigation(
      gymOpenInAppClicked({ gymSlug: 'boulderwelt', qrMedium: null, boardTypes: ['tension', 'kilter'] }),
    );

    expect(trackMock).not.toHaveBeenCalled();
    expect(trackBeforeNavigationMock).toHaveBeenCalledWith(GYM_FUNNEL_EVENTS.OpenInAppClicked, {
      gymSlug: 'boulderwelt',
      qrMedium: null,
      boardTypes: 'kilter,tension',
    });
  });
});

describe('trackGymFunnelEvent', () => {
  it('forwards a contract payload to track() as name + properties', () => {
    trackGymFunnelEvent(gymQrScanned({ medium: 'poster', gymSlug: 'boulderwelt' }));

    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith(GYM_FUNNEL_EVENTS.QrScanned, {
      medium: 'poster',
      gymSlug: 'boulderwelt',
    });
  });

  it('does not rename, reorder or drop properties on the way through', () => {
    trackGymFunnelEvent(gymClaimResult({ status: 'admin_review', gymUuid: 'gym-1' }));

    const [name, properties] = trackMock.mock.calls[0];
    expect(name).toBe('Gym Claim Result');
    expect(Object.keys(properties as Record<string, unknown>).sort()).toEqual(['gymUuid', 'status']);
  });
});

describe('viewerStateFrom', () => {
  it('maps a settled authenticated answer to signed-in', () => {
    expect(viewerStateFrom(true)).toBe('signed-in');
  });

  it('maps a settled anonymous answer to signed-out', () => {
    expect(viewerStateFrom(false)).toBe('signed-out');
  });

  it('takes a boolean, so a pre-hydration session status cannot reach it', () => {
    // The signature is the guard. Callers must resolve `loading` before they get
    // here — a helper that accepted next-auth's status would silently bucket
    // every not-yet-settled click as signed-out.
    const acceptsBooleanOnly: (isAuthenticated: boolean) => string = viewerStateFrom;
    expect(acceptsBooleanOnly(true)).toBe('signed-in');
  });
});
