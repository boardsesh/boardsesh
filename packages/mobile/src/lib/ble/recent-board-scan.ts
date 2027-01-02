// The last scans nobody asked for: the board picker's In range slot, and the
// one on app open (lib/gym-arrival). Both read this, so they share one 30 s
// cooldown and stay well under Android's limit of 5 scan starts per 30 s.
//
// The app-open scan waits out either scan. The picker waits out only its own:
// after an app-open scan it shows what that one heard (`reusableAppOpenScan`),
// and when that heard nothing worth showing it scans as on any other open. It
// must never open on an empty slot because of a scan the climber never saw.
//
// What the app-open scan heard is for the sign-in it listened under: the next
// account never reads it. The cooldown counts for every account, it is the radio's.

import { getCredentialGeneration } from '../privacy/privacy-cache';
import type { QuickstartScanDevice } from './quickstart-scan-device';

/** How long after a scan nobody asked for the next one waits. */
export const BOARD_SCAN_COOLDOWN_MS = 30_000;

/**
 * How long a scan must have listened before what it did NOT hear means
 * anything: a second box in the same gym may simply not have been heard yet.
 */
export const MIN_TRUSTED_LISTEN_MS = 5_000;

/** What one finished scan heard, and when it listened. */
export type HeardBoardScan = {
  devices: readonly QuickstartScanDevice[];
  startedAtMs: number;
  endedAtMs: number;
};

// Module state: the picker is a modal route, so every open is a new mount.
let pickerScanEndedAt: number | null = null;
let appOpenScanEndedAt: number | null = null;
let appOpenScan: { heard: HeardBoardScan; credential: number } | null = null;

/** Whether a scan that ended at `endedAtMs` is under BOARD_SCAN_COOLDOWN_MS old. */
export function isWithinBoardScanCooldown(endedAtMs: number | null, nowMs: number): boolean {
  return endedAtMs !== null && nowMs - endedAtMs < BOARD_SCAN_COOLDOWN_MS;
}

export function notePickerScanEnded(endedAtMs: number): void {
  pickerScanEndedAt = endedAtMs;
}

export function lastPickerScanEndedAt(): number | null {
  return pickerScanEndedAt;
}

/**
 * `credential`: `getCredentialGeneration()` as the scan started. A sign-out can
 * overtake a running scan, whose end then still counts for the cooldown, but what
 * it heard is dropped.
 */
export function noteAppOpenScanEnded(heard: HeardBoardScan, credential: number): void {
  appOpenScanEndedAt = heard.endedAtMs;
  if (credential === getCredentialGeneration()) {
    appOpenScan = { heard, credential };
  }
}

/** When the last of either scan ended. */
export function lastBoardScanEndedAt(): number | null {
  if (pickerScanEndedAt === null || appOpenScanEndedAt === null) {
    return pickerScanEndedAt ?? appOpenScanEndedAt;
  }
  return Math.max(pickerScanEndedAt, appOpenScanEndedAt);
}

/**
 * The app-open scan, when the picker can show it instead of scanning again:
 * under 30 s old and from this sign-in, it heard a board, and it listened long enough that a board it
 * didn't hear is probably not there. It often ends early (the climber's own
 * board heard, a tap on the bulb), and those the picker scans again for.
 */
export function reusableAppOpenScan(nowMs: number): HeardBoardScan | null {
  const heard = lastAppOpenScan();
  if (heard === null) {
    return null;
  }
  const isReusable =
    isWithinBoardScanCooldown(heard.endedAtMs, nowMs) &&
    heard.devices.length > 0 &&
    heard.endedAtMs - heard.startedAtMs >= MIN_TRUSTED_LISTEN_MS;
  return isReusable ? heard : null;
}

/** This sign-in's last app-open scan whatever its age, for a caller that says how old it may be. */
export function lastAppOpenScan(): HeardBoardScan | null {
  return appOpenScan?.credential === getCredentialGeneration() ? appOpenScan.heard : null;
}

/** For tests. */
export function resetRecentBoardScansForTests(): void {
  pickerScanEndedAt = null;
  appOpenScanEndedAt = null;
  appOpenScan = null;
}
