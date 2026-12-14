import { GYM_REPORT_REASONS, type GymReportReason } from './reasons';

/**
 * Taking a gym off the map, as the gym's owner sees it
 * (docs/product/gym-board-governance.md, "Deleting a gym").
 *
 * The server decides with `Gym.canDelete` / `Gym.deleteBlocker`; both apps turn
 * that answer into the same offer here, so the app and the website can't drift.
 */

/** Why the owner can't delete the gym themselves: the `GymDeleteBlocker` enum. */
export const GYM_DELETE_BLOCKERS = ['CLAIMED', 'OTHER_BOARDS'] as const;
export type GymDeleteBlockerValue = (typeof GYM_DELETE_BLOCKERS)[number];

/** The server's answer for the viewer. Null while it loads, or when the backend doesn't know the fields yet. */
export type GymDeleteState = {
  canDelete: boolean;
  deleteBlocker: GymDeleteBlockerValue | null;
};

/**
 * What the owner is offered:
 * - `delete`: Delete gym, nobody else is affected.
 * - `ask`: Ask us to remove it, a report to our team, with the reason they can't.
 * - null: nothing. The viewer doesn't own the gym, or the answer isn't in.
 */
export type GymRemovalOffer = { kind: 'delete' } | { kind: 'ask'; blocker: GymDeleteBlockerValue } | null;

export function gymRemovalOffer(state: GymDeleteState | null | undefined): GymRemovalOffer {
  if (!state) {
    return null;
  }
  if (state.canDelete) {
    return { kind: 'delete' };
  }
  if (state.deleteBlocker && (GYM_DELETE_BLOCKERS as readonly string[]).includes(state.deleteBlocker)) {
    return { kind: 'ask', blocker: state.deleteBlocker };
  }
  return null;
}

/**
 * The gym reasons a reporter picks from. Someone who can edit the gym (its
 * owner asking us to remove it) fixes its address and details themselves, so
 * "Wrong address or details" is left out for them.
 */
export function gymReportReasonsFor({ viewerCanEdit }: { viewerCanEdit: boolean }): readonly GymReportReason[] {
  return viewerCanEdit ? GYM_REPORT_REASONS.filter((reason) => reason !== 'wrong_details') : GYM_REPORT_REASONS;
}

/** The help page section that explains deleting a gym, for `buildDocsUrl`. */
export const GYM_DELETE_HELP_PATH = 'help/fix-boards-and-gyms#delete-gym';
