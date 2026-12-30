// "Start here" on the gym page: which steps staff still have, and when the
// group leaves. Pure, so every hours-by-picks combination is a row in the tests.

import type { Gym } from '@boardsesh/shared-schema';
import { isShareableGym } from '../../lib/gym-shareable';
import { present } from './gym-page-links';

/**
 * The steps, in the order staff take them: boards, hours, the "New here?" lists,
 * the QR poster, then a TV. A step the app can see is done leaves the group.
 */
export type GymStartRow = 'boards' | 'hours' | 'picks' | 'poster' | 'tv';

export type GymStartHereInput = {
  gym: Pick<Gym, 'hours' | 'canEdit' | 'isPublic' | 'slug'>;
  /** The gym's own staff. A community leader who can edit the gym gets no Start here. */
  isStaff: boolean;
  /** The picks editor opens on this phone (`useGymPicksEditorOpen`). */
  canEditPicks: boolean;
  /** How many picks the gym has; null until the read answers, and after one that failed. */
  pickCount: number | null;
};

/**
 * The app can see two steps being done: the opening hours and the first pick.
 * The group stays while either is still to do, and leaves once both are in.
 * Checking the boards, printing the poster and the TV have no done state the app
 * can read, so they show with the group and never keep it on the page.
 *
 * Picks load after the page. Until their count is known it decides nothing: no
 * picks step, and no group on a gym that already has its hours.
 */
export function startHereFor({ gym, isStaff, canEditPicks, pickCount }: GymStartHereInput): readonly GymStartRow[] {
  if (!isStaff) {
    return [];
  }
  const needsHours = !present(gym.hours);
  const needsPicks = gym.canEdit && canEditPicks && pickCount === 0;
  if (!needsHours && !needsPicks) {
    return [];
  }
  return [
    'boards',
    ...(needsHours && gym.canEdit ? (['hours'] as const) : []),
    ...(needsPicks ? (['picks'] as const) : []),
    ...(gym.canEdit && isShareableGym(gym) ? (['poster'] as const) : []),
    'tv',
  ];
}
