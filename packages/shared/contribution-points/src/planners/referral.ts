/**
 * Referral rows: `community_referral` for an inviter whose invited climber
 * starts helping. Vesting is `referral-contract.md` section 3. This is the one
 * planner that reads ledger rows: the invitees' live rows, so it runs last.
 *
 * Facts a scoped run needs: every `referrals` row of each candidate inviter,
 * the inviters' accounts, every live row of their invitees, and the climbs
 * those rows sit on (to tell the inviter's own climbs apart).
 */
import {
  ageGateEndsAt,
  isNotSelf,
  isOverridden,
  overrideSet,
  REFERRAL_MONTHLY_CAP,
  REFERRAL_SIGNUP_FLOOR,
  referralVestsAt,
  withinCaps,
  type CapCandidate,
} from '../guards';
import { climbSourceId } from '../kinds';
import { compareKeys, compareTimeThenKey, laterOf, utcMonth } from '../time';
import type { ContributionPriceVersion } from '../values';
import type { AccountFact, ClimbFact, ContributionOverride, DesiredRow, ReferralFact } from '../types';
import { buildRow, inScope, sortRows } from './facts';

/** The columns of an invitee's live ledger row the vesting rule reads. */
export type ReferralInviteeRow = Pick<
  DesiredRow,
  'userId' | 'kind' | 'category' | 'actorId' | 'boardType' | 'climbUuid' | 'earnedAt' | 'sourceId'
>;

export type ReferralFacts = {
  accounts: readonly AccountFact[];
  referrals: readonly ReferralFact[];
  inviteeRows: readonly ReferralInviteeRow[];
  climbs: readonly ClimbFact[];
  overrides?: readonly ContributionOverride[];
  priceVersions?: readonly ContributionPriceVersion[];
};

/**
 * A replan always covers whole inviters: the monthly cap and the signup floor
 * span every invitee, so one invitee's change can move a sibling's row.
 */
export type ReferralPlanScope = {
  inviterIds?: ReadonlySet<string>;
};

type ReferralCandidate = CapCandidate & { referral: ReferralFact };

/**
 * Work by the inviter never qualifies: a setting row whose sender is the
 * inviter, or a help row on a climb the inviter set.
 */
export function isOnInviterWork(
  row: ReferralInviteeRow,
  inviterId: string,
  climbsByKey: ReadonlyMap<string, ClimbFact>,
): boolean {
  if (row.category === 'setting') {
    return row.actorId === inviterId;
  }
  if (!row.boardType || !row.climbUuid) {
    return false;
  }
  return climbsByKey.get(climbSourceId(row.boardType, row.climbUuid))?.setterId === inviterId;
}

function candidatesForInviter(
  inviter: AccountFact,
  countedReferrals: readonly ReferralFact[],
  rowsByInvitee: ReadonlyMap<string, readonly ReferralInviteeRow[]>,
  climbsByKey: ReadonlyMap<string, ClimbFact>,
  vetoes: ReadonlySet<string>,
): ReferralCandidate[] {
  // The floor and inviter age defer a row instead of losing it.
  const floorReachedAt = countedReferrals[REFERRAL_SIGNUP_FLOOR - 1].signedUpAt;
  const deferUntil = laterOf(ageGateEndsAt(inviter), floorReachedAt);
  const candidates: ReferralCandidate[] = [];
  for (const referral of countedReferrals) {
    const referredUserId = referral.referredUserId;
    if (
      !isNotSelf(referredUserId, inviter.userId) ||
      isOverridden(vetoes, inviter.userId, 'community_referral', referredUserId)
    ) {
      continue;
    }
    const qualifyingRows = (rowsByInvitee.get(referredUserId) ?? [])
      .filter(
        (row) =>
          (row.category === 'help' || row.category === 'setting') && !isOnInviterWork(row, inviter.userId, climbsByKey),
      )
      .map((row) => ({ earnedAt: row.earnedAt, tieKey: `${row.kind}\u0000${row.sourceId}` }));
    const vestsAt = referralVestsAt(qualifyingRows);
    if (vestsAt) {
      candidates.push({ referral, earnedAt: laterOf(vestsAt, deferUntil), tieKey: referredUserId });
    }
  }
  return candidates;
}

export function planReferralRows(facts: ReferralFacts, scope: ReferralPlanScope = {}): DesiredRow[] {
  const accountsById = new Map(facts.accounts.map((account) => [account.userId, account]));
  const climbsByKey = new Map(facts.climbs.map((climb) => [climbSourceId(climb.boardType, climb.climbUuid), climb]));
  const vetoes = overrideSet(facts.overrides);
  const rowsByInvitee = new Map<string, ReferralInviteeRow[]>();
  for (const row of facts.inviteeRows) {
    rowsByInvitee.set(row.userId, [...(rowsByInvitee.get(row.userId) ?? []), row]);
  }
  const countedByInviter = new Map<string, ReferralFact[]>();
  for (const referral of facts.referrals) {
    if (!referral.excluded) {
      countedByInviter.set(referral.referrerId, [...(countedByInviter.get(referral.referrerId) ?? []), referral]);
    }
  }

  const rows: DesiredRow[] = [];
  for (const inviterId of [...countedByInviter.keys()].sort(compareKeys)) {
    if (!inScope([[scope.inviterIds, inviterId]])) {
      continue;
    }
    const inviter = accountsById.get(inviterId);
    const countedReferrals = (countedByInviter.get(inviterId) ?? []).sort((left, right) =>
      compareTimeThenKey(left.signedUpAt, left.referredUserId, right.signedUpAt, right.referredUserId),
    );
    if (!inviter || countedReferrals.length < REFERRAL_SIGNUP_FLOOR) {
      continue;
    }
    const candidates = candidatesForInviter(inviter, countedReferrals, rowsByInvitee, climbsByKey, vetoes);
    for (const { referral, earnedAt } of withinCaps(candidates, utcMonth, REFERRAL_MONTHLY_CAP)) {
      const input = {
        userId: inviterId,
        actorId: referral.referredUserId,
        sourceId: referral.referredUserId,
        earnedAt,
        boardType: null,
        layoutId: null,
        boardId: null,
        gymId: null,
        climbUuid: null,
        tickUuid: null,
      };
      rows.push(buildRow('community_referral', input, facts.priceVersions));
    }
  }
  return sortRows(rows);
}
