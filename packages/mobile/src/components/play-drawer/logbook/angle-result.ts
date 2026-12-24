import type { TFunction } from 'i18next';
import type { LedgerAngleSection } from '@boardsesh/profile-stats';

/**
 * How one angle went: "Flashed", "Sent" or "No send yet". Never which day it
 * went on: the full logbook numbers days over every angle, and a day counted at
 * this angle alone would clash with it.
 */
export function formatAngleResult(t: TFunction<'session'>, section: LedgerAngleSection<unknown>): string {
  if (!section.firstSend) {
    return t('mobile.logbook.angleNoSend');
  }
  return section.firstSend.flash ? t('mobile.logbook.angleFlashed') : t('workout.outcomeSent');
}
