// Thin wrappers around the offline-nudge events so the surfaces stay free of
// property-key bookkeeping. Every surface emits the same shape, separated by
// `surface`, so the funnel (shown → accepted → Offline Board Download Completed)
// can be split by where the suggestion appeared.

import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../analytics';
import type { NudgeSurface } from './nudge-policy';

export type NudgeEventContext = {
  surface: NudgeSurface;
  nudgeExposureId?: string;
  primaryAction: Exclude<NudgeAcceptAction, 'all_boards'>;
  offersAllBoards: boolean;
  boardType: string;
  layoutId: number;
  scopeKey: string;
  /** How many scopes this device already holds — 0 means a first download. */
  downloadedBoardCount: number;
};

// The full scope identifies a private spray wall. Only the local exposure
// cache needs it. Analytics can join the offer on its random ID.
function nudgeProperties({ scopeKey, layoutId, ...properties }: NudgeEventContext) {
  return properties.boardType === 'spray' ? properties : { ...properties, scopeKey, layoutId };
}

export function trackNudgeShown(context: NudgeEventContext): void {
  track(SHARED_EVENTS.OfflineNudgeShown, nudgeProperties(context));
}

/**
 * What the accept actually DID, as reported by the surface that ran it. Never
 * derived from a connectivity probe: `useIsOffline()` reads ONLINE on
 * captive-portal wifi, which is the exact case the arm-only CTA was written
 * for, so a probe would file an arm as a started download.
 */
export type NudgeAcceptAction =
  /** The scope was marked only; the scheduler pulls it on the next reconnect. */
  | 'armed'
  /** A size dialog was confirmed. The request can still be cached or deferred. */
  | 'single_board'
  | 'all_boards'
  /** The user was handed off to the screen where the download lives. */
  | 'handoff';

/**
 * `armedOnly` is load-bearing, not decoration: an armed accept produces no
 * download until the device reconnects, so without it the funnel reads as
 * accepts that never downloaded. A handoff is NOT armed — a download can follow
 * straight away — so the drop-off it leaves behind is real and worth counting.
 */
export function trackNudgeAccepted(context: NudgeEventContext, action: NudgeAcceptAction): void {
  track(SHARED_EVENTS.OfflineNudgeAccepted, { ...nudgeProperties(context), action, armedOnly: action === 'armed' });
}

export function trackNudgeDismissed(context: NudgeEventContext, dismissKind: 'once' | 'forever'): void {
  track(SHARED_EVENTS.OfflineNudgeDismissed, { ...nudgeProperties(context), dismissKind });
}
