import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GYM_FUNNEL_EVENTS } from '@boardsesh/analytics';
import { grantAnalyticsForTest, grantedConsent } from '../../../test/consent-fixture';
import { updateConsentState } from '../consent-state';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../analytics', () => ({ track: analytics.track }));
const gate = vi.hoisted(() => ({ relaxesAnonymousRoutes: false }));
vi.mock('../routing/anonymous-auth-gate', () => ({
  get RELAXES_ANONYMOUS_ROUTES() {
    return gate.relaxesAnonymousRoutes;
  },
}));

const { GYM_QR_SCAN_DEDUPE_MS, gymQrScanMedium, resetGymQrScansForTests, trackGymQrScan } =
  await import('../gym-qr-scan');

const GYM_UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('gymQrScanMedium', () => {
  it.each(['poster', 'kiosk', 'board'] as const)('reads a %s scan', (medium) => {
    expect(gymQrScanMedium({ src: 'qr', medium })).toBe(medium);
  });

  // The strict www parser: every ambiguity is "not a scan".
  it.each([
    ['no params', {}],
    ['src alone', { src: 'qr' }],
    ['medium alone', { medium: 'poster' }],
    ['another src', { src: 'email', medium: 'poster' }],
    ['an upper-case src', { src: 'QR', medium: 'poster' }],
    ['an unknown medium', { src: 'qr', medium: 'flyer' }],
    // A climb page's laptop code never names a gym.
    ['the desktop medium', { src: 'qr', medium: 'desktop' }],
    ['a repeated medium', { src: 'qr', medium: ['poster', 'kiosk'] }],
    ['a repeated src', { src: ['qr', 'qr'], medium: 'poster' }],
  ])('is not a scan with %s', (_label, params) => {
    expect(gymQrScanMedium(params)).toBeNull();
  });
});

describe('trackGymQrScan', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    gate.relaxesAnonymousRoutes = false;
    analytics.track.mockClear();
    resetGymQrScansForTests();
    grantAnalyticsForTest();
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it("sends www's event with the same two properties", () => {
    trackGymQrScan('poster', 'toolbox', GYM_UUID);

    expect(analytics.track).toHaveBeenCalledTimes(1);
    expect(analytics.track).toHaveBeenCalledWith(GYM_FUNNEL_EVENTS.QrScanned, { medium: 'poster', gymSlug: 'toolbox' });
  });

  it('counts the same gym and medium once inside the window', () => {
    trackGymQrScan('poster', 'toolbox', GYM_UUID, 1_000);
    trackGymQrScan('poster', 'toolbox', GYM_UUID, 1_000 + GYM_QR_SCAN_DEDUPE_MS - 1);

    expect(analytics.track).toHaveBeenCalledTimes(1);
  });

  it('counts a second scan once the window has passed', () => {
    trackGymQrScan('poster', 'toolbox', GYM_UUID, 1_000);
    trackGymQrScan('poster', 'toolbox', GYM_UUID, 1_000 + GYM_QR_SCAN_DEDUPE_MS);

    expect(analytics.track).toHaveBeenCalledTimes(2);
  });

  it('counts another medium or another gym straight away', () => {
    trackGymQrScan('poster', 'toolbox', GYM_UUID, 1_000);
    trackGymQrScan('kiosk', 'toolbox', GYM_UUID, 1_001);
    trackGymQrScan('poster', 'bloclab', 'another-gym', 1_002);

    expect(analytics.track).toHaveBeenCalledTimes(3);
  });

  it('waits for the SDK when consent is already given', () => {
    updateConsentState({ sdkReady: false });

    trackGymQrScan('poster', 'toolbox', GYM_UUID);
    expect(analytics.track).not.toHaveBeenCalled();

    updateConsentState({ sdkReady: true });
    expect(analytics.track).toHaveBeenCalledTimes(1);
  });

  // A later Allow must never replay a scan made before consent.
  it('drops the scan without consent, and a later Allow does not bring it back', () => {
    updateConsentState({ record: { ...grantedConsent, analytics: 'denied' }, sdkReady: false });

    trackGymQrScan('poster', 'toolbox', GYM_UUID);
    grantAnalyticsForTest();

    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('sends nothing while consent is denied, even with the SDK ready', () => {
    updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } });

    trackGymQrScan('poster', 'toolbox', GYM_UUID);

    expect(analytics.track).not.toHaveBeenCalled();
  });

  // A printed code never points at the browser app, and its events would read as www's.
  it('sends nothing from the browser app', () => {
    gate.relaxesAnonymousRoutes = true;

    trackGymQrScan('poster', 'toolbox', GYM_UUID);

    expect(analytics.track).not.toHaveBeenCalled();
  });
});
