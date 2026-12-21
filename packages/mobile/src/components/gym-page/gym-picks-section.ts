// Whether the gym page shows "New here?" (epic #8915), and for whom. Pure, so
// every viewer-by-state combination is a row in the tests.

/**
 * - `climber`: the gym's picks meant for this viewer, with a ✕ that hides the
 *   shelf for this gym.
 * - `staff`: anyone who can edit the gym. They see every pick under a caption
 *   saying who else sees them; with `authoring`, also Edit and the + card.
 */
export type GymPicksSection = { mode: 'climber' } | { mode: 'staff'; authoring: boolean };

export type GymPicksSectionInput = {
  /** Picks the read returned (already filtered to what this viewer receives). */
  pickCount: number;
  /** Can edit the gym (`gym.canEdit`): the server's staff for picks. */
  isStaff: boolean;
  /** The `gym-picks` flag: the editor's options and save answer only while it is on. */
  canAuthor: boolean;
  /** Off while the `gym-picks-kill` switch is on. */
  enabled: boolean;
  /**
   * The read has answered. Until then, and after a first read that failed (an
   * older backend without `gymPicks`, no connection), the section stays off,
   * so staff never get a lone + card over picks that do exist.
   */
  loaded: boolean;
  /** This climber hid the shelf for this gym. Staff have no ✕, so it never applies to them. */
  dismissed: boolean;
};

export function gymPicksSectionFor({
  pickCount,
  isStaff,
  canAuthor,
  enabled,
  loaded,
  dismissed,
}: GymPicksSectionInput): GymPicksSection | null {
  if (!enabled || !loaded) {
    return null;
  }
  if (isStaff) {
    // With nothing picked, the shelf is only the + card, so it needs authoring.
    return pickCount > 0 || canAuthor ? { mode: 'staff', authoring: canAuthor } : null;
  }
  if (dismissed || pickCount === 0) {
    return null;
  }
  return { mode: 'climber' };
}

/**
 * Whether the gym page's ⋯ menu offers "Show New here? lists": this viewer hid
 * the shelf and it has a pick to bring back.
 *
 * Staff have no ✕ on the gym page, but Climbs gives them one, with the same
 * toast pointing here. Their own page shows every pick whatever they hid, so
 * for them the row brings the Climbs shelf back, and counts only the picks
 * they would get there as a climber.
 */
export function canRestoreGymPicks({
  enabled,
  dismissed,
  isStaff,
  pickCount,
  climberPickCount,
}: Pick<GymPicksSectionInput, 'enabled' | 'dismissed' | 'isStaff' | 'pickCount'> & {
  /** Picks this viewer would get as a climber (`climbsGymPicks`). */
  climberPickCount: number;
}): boolean {
  return enabled && dismissed && (isStaff ? climberPickCount : pickCount) > 0;
}
