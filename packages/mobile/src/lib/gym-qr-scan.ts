// A printed gym code that opened the app.
//
// The gym poster, the kiosk and the board card encode
// `/gym/{slug}?src=qr&medium=…`. Once the phone hands gym pages to the app
// (Android's intent filter, the iOS association file), it opens the app on that
// URL instead of the www page, so www's `GymQrLandingTracker` never sees the scan. The app's gym page
// sends the same `Gym QR Scanned` once it has loaded the gym, exactly as www
// sends it only from a gym page that rendered. The payload is the shared one,
// `{ medium, gymSlug }`; PostHog's `$lib` tells the app's scans from www's
// (docs/analytics/gym-funnel-analytics.md).

import { gymQrScanned, parseGymQrLanding, type GymPageQrMedium } from '@boardsesh/analytics';
import { track } from './analytics';
import { captureQrScan, createQrLandingWindow, resetQrScanCaptureForTests } from './qr-scan-capture';
import { RELAXES_ANONYMOUS_ROUTES } from './routing/anonymous-auth-gate';

/**
 * How long one landing counts once. The gym page re-reads the gym under its uuid
 * after a slug link resolves, and a cold-start scan can mount the page twice
 * (the consent prompt's deferred destination), so the screen alone cannot tell
 * a second open from the same one.
 */
export const GYM_QR_SCAN_DEDUPE_MS = 60_000;
const recentLandings = createQrLandingWindow(GYM_QR_SCAN_DEDUPE_MS);

/** Tests only: forget recent landings and the held runner, as a new process would. */
export function resetGymQrScansForTests(): void {
  recentLandings.clear();
  resetQrScanCaptureForTests();
}

/** The route params a QR landing reads. A repeated param arrives as an array. */
export type GymQrRouteParams = {
  src?: string | string[];
  medium?: string | string[];
};

/**
 * The medium a gym URL says it was scanned from, or `null` when it was not a
 * scan of a gym code. The strict shared parser (`parseGymQrLanding`): `src`
 * must be exactly `qr`, `medium` one a gym page's codes print (`poster`,
 * `kiosk`, `board`), and a repeated param of either is not a scan.
 */
export function gymQrScanMedium(params: GymQrRouteParams): GymPageQrMedium | null {
  return parseGymQrLanding({ src: params.src, medium: params.medium })?.medium ?? null;
}

/**
 * Send one `Gym QR Scanned` for a scan whose gym the app has opened.
 *
 * `gymSlug` is the gym's own slug, as www sends it after following a merged
 * listing's old slug to the surviving one. `landingKey` names the gym (never
 * sent): the same gym and medium within {@link GYM_QR_SCAN_DEDUPE_MS} count once.
 * Consent is handled by `captureQrScan`: sent, held for the SDK, or dropped.
 *
 * The browser app sends nothing: a printed code never points at it, and its
 * events would read as www's.
 */
export function trackGymQrScan(
  medium: GymPageQrMedium,
  gymSlug: string,
  landingKey: string,
  nowMs: number = Date.now(),
): void {
  if (RELAXES_ANONYMOUS_ROUTES) {
    return;
  }
  if (!recentLandings.claim(`${landingKey}#${medium}`, nowMs)) {
    return;
  }

  const event = gymQrScanned({ medium, gymSlug });
  captureQrScan(() => track(event.name, event.properties));
}
