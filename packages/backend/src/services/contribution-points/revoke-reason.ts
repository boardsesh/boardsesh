/**
 * Why a live ledger row stopped qualifying, read from the same facts the
 * planners just used. The stored reason is specific; the history model
 * (`historyReasonFor`) collapses another climber's choice to "Send removed"
 * before anyone sees it, so being specific here leaks nothing.
 *
 * The first cause that applies wins: the climb's state, then the account,
 * then the causing send, then (for beta) the video. Anything else, such as a
 * cap, a rank or a first send that moved, is `corrected`. An invite row is
 * always `invite_removed`, whatever took it (an exclusion, a veto, a deleted
 * invitee or a moved invite): the earner sees "Invite no longer counts", and
 * the reason must not say which (`referral-integration.md` 8.3).
 */
import {
  isBetaVisible,
  isCompetingBeta,
  isVisibleAudience,
  kindFamilyOf,
  type BetaFact,
  type ClimbFact,
  type ContributionRevokeReason,
  type ExistingRow,
  type TickFact,
} from '@boardsesh/contribution-points';
import { climbKeyOf } from './fact-reader';

export type RevokeContext = {
  climbsByKey: ReadonlyMap<string, ClimbFact>;
  ticksByUuid: ReadonlyMap<string, TickFact>;
  /** Accounts that still exist. */
  accountIds: ReadonlySet<string>;
  betas: readonly BetaFact[];
};

function climbReason(climb: ClimbFact | undefined): ContributionRevokeReason | null {
  if (!climb || climb.isHidden === true) {
    return 'climb_hidden';
  }
  return climb.isDraft === true || climb.isListed !== true ? 'climb_draft' : null;
}

export function revokeReasonFor(row: ExistingRow, context: RevokeContext): ContributionRevokeReason {
  if (kindFamilyOf(row.kind) === 'referral') {
    return 'invite_removed';
  }
  if (row.boardType !== null && row.climbUuid !== null) {
    const reason = climbReason(
      context.climbsByKey.get(climbKeyOf({ boardType: row.boardType, climbUuid: row.climbUuid })),
    );
    if (reason) {
      return reason;
    }
  }
  if (row.actorId !== null && !context.accountIds.has(row.actorId)) {
    return 'send_removed';
  }
  const tick = row.tickUuid === null ? undefined : context.ticksByUuid.get(row.tickUuid);
  if (row.tickUuid !== null && !tick) {
    return 'send_deleted';
  }
  if (tick && !isVisibleAudience(tick.audience)) {
    return 'send_private';
  }
  if (kindFamilyOf(row.kind) === 'beta') {
    // `row.climbUuid` is the canonical climb; the video may sit on any member of it.
    const stillPosted = context.betas.some(
      (beta) =>
        beta.createdByUserId === row.userId &&
        beta.boardType === row.boardType &&
        beta.canonicalClimbUuid === row.climbUuid &&
        isCompetingBeta(beta) &&
        isBetaVisible(beta) &&
        beta.verified,
    );
    if (!stillPosted) {
      return 'video_removed';
    }
  }
  return 'corrected';
}
