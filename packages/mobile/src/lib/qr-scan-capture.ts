// How a printed-code scan that opened the app reaches PostHog: once per landing,
// and only with consent. Shared by the board code (`board-qr-scan.ts`) and the
// gym poster (`gym-qr-scan.ts`), which differ only in the event they send.

import { isAnalyticsGranted } from '@boardsesh/consent';
import { AUTH_CONVERSION_WAIT_MS, createConsentBoundAnalyticsRunner } from './consent-bound-analytics';
import { getConsentSnapshot, isProductAnalyticsGranted } from './consent-state';

/**
 * The one consent-bound runner holding scans until the SDK is ready. Each runner
 * subscribes to consent for up to `AUTH_CONVERSION_WAIT_MS`, so scans made while
 * the SDK is not ready share one instead of opening a subscription each. A new
 * one replaces it once its time is up or the signed-in account changes.
 */
type HeldRunner = { run: (capture: () => void) => void; authEpoch: number; expiresAt: number };
let heldRunner: HeldRunner | null = null;

function captureWhenSdkReady(capture: () => void): void {
  const snapshot = getConsentSnapshot();
  // No consent: dropped, and a later Allow never replays it.
  if (!snapshot.loaded || snapshot.killed || !isAnalyticsGranted(snapshot.record)) {
    return;
  }
  const nowMs = Date.now();
  if (!heldRunner || nowMs >= heldRunner.expiresAt || heldRunner.authEpoch !== snapshot.authEpoch) {
    heldRunner = {
      run: createConsentBoundAnalyticsRunner(),
      authEpoch: snapshot.authEpoch,
      expiresAt: nowMs + AUTH_CONVERSION_WAIT_MS,
    };
  }
  heldRunner.run(capture);
}

/**
 * Send a scan's capture now, hold it until the SDK is ready, or drop it.
 *
 * A cold-start scan can open its screen before the analytics SDK is ready.
 * `isProductAnalyticsGranted` is true only once consent is given AND the SDK is
 * ready, so that case sends at once. Otherwise, with consent already given, one
 * shared consent-bound runner holds the capture until the SDK is ready (it gives
 * up after two minutes); with no consent it is dropped, and a later Allow never
 * replays it.
 */
export function captureQrScan(capture: () => void): void {
  if (isProductAnalyticsGranted()) {
    capture();
    return;
  }
  captureWhenSdkReady(capture);
}

/** Tests only: forget the held runner, as a new process would. */
export function resetQrScanCaptureForTests(): void {
  heldRunner = null;
}

/** Which landings were counted in the last `windowMs`. */
export type QrLandingWindow = {
  /** True the first time `key` is seen in the window (and remembers it), false after. */
  claim: (key: string, nowMs: number) => boolean;
  clear: () => void;
  size: () => number;
};

/**
 * A signed-out or not-yet-consented cold-start scan can reach its route twice,
 * once from the consent prompt's deferred destination and once from a replay,
 * and each mounts its own screen, so a screen's own guard cannot see the other.
 * The window is what makes one landing count once.
 */
export function createQrLandingWindow(windowMs: number): QrLandingWindow {
  const recentLandings = new Map<string, number>();
  return {
    claim(key, nowMs) {
      // Forget landings outside the window so the map holds only live ones.
      for (const [landing, countedAt] of recentLandings) {
        if (nowMs - countedAt >= windowMs || nowMs < countedAt) {
          recentLandings.delete(landing);
        }
      }
      if (recentLandings.has(key)) {
        return false;
      }
      recentLandings.set(key, nowMs);
      return true;
    },
    clear: () => recentLandings.clear(),
    size: () => recentLandings.size,
  };
}
