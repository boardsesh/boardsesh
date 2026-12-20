// Whether the climber has somewhere else to be by the time the launch gate is
// ready to open the first run (#5654). The gate runs this after each wait (the
// offer read and the counter write), so a slow answer never covers a screen
// the climber chose meanwhile.

import { DEEP_LINK_SEGMENTS } from '../deep-link-segments';
import { wasOpenedFromNotification } from './launch-notification';
import type { OnboardingGateEvaluation } from './onboarding-gate-analytics';

export type FirstRunInterruption = Extract<
  OnboardingGateEvaluation['reason'],
  'segment_after_reads' | 'launched_by_notification' | 'has_board'
>;

/**
 * The reason to stand down, or null when the launch screen is still where the
 * climber is. Any move off the launch route counts, not just a new top segment:
 * a settings screen or an in-app notification stays under `(tabs)`, and a
 * shared climb lands on `b` or `[board_name]`, which are not deep-link
 * segments. A tapped push counts even before it has navigated, and a board
 * bound meanwhile ("Find my board") means setup is already done.
 */
export function firstRunInterruption(input: {
  launchRoute: string;
  route: string;
  topSegment: string | undefined;
  hasBoard: boolean;
}): FirstRunInterruption | null {
  if (input.route !== input.launchRoute || DEEP_LINK_SEGMENTS.has(input.topSegment ?? '')) {
    return 'segment_after_reads';
  }
  if (wasOpenedFromNotification()) {
    return 'launched_by_notification';
  }
  return input.hasBoard ? 'has_board' : null;
}
