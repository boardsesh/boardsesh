/**
 * Replan dirtied groups (plan 5.4 step 4): turn group keys into planner
 * scopes, load each planner's fact closure, run the pure planners, read the
 * ledger rows for the same scope and diff them.
 *
 * Each group maps to the scope of the planners whose candidate rows read it:
 * - `climb`: every sender's setting rows on the climb, and its first beta;
 * - `sender`: the sender's setting rows on every climb;
 * - `climb-angle`: every rater's rating rows there;
 * - `rater`: the rater's rating rows everywhere, a superset of the day's
 *   window that keeps the scope a plain set of ids;
 * - `poster`: the poster's first-beta rows everywhere, for the same reason;
 * - `referral`: deferred until the referral planner ships (#8934); the key
 *   stays in the outbox.
 */
import {
  diffRows,
  parseGroupKey,
  planFirstBetaRows,
  planRatingRows,
  planSettingRows,
  type DesiredRow,
  type ExistingRow,
  type RowDiffPlan,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { readLedgerRows, RATING_KINDS } from './apply';
import { loadFirstBetaClosure, loadRatingClosure, loadSettingClosure } from './closures';
import {
  climbAngleKeyOf,
  climbKeyOf,
  createFactReader,
  type ClimbAngleRef,
  type ClimbRef,
  type FactReader,
} from './fact-reader';
import { revokeReasonFor } from './revoke-reason';

export type ReplanScopes = {
  settingClimbs: Map<string, ClimbRef>;
  senderIds: Set<string>;
  ratingClimbAngles: Map<string, ClimbAngleRef>;
  raterIds: Set<string>;
  firstBetaClimbs: Map<string, ClimbRef>;
  posterIds: Set<string>;
};

export type GroupScopes = {
  scopes: ReplanScopes;
  /** Keys this version cannot replan yet; they stay in the outbox. */
  deferredKeys: string[];
  /** Keys no version of the package wrote; dropped with a warning. */
  unknownKeys: string[];
};

export function scopesForGroups(groupKeys: Iterable<string>): GroupScopes {
  const scopes: ReplanScopes = {
    settingClimbs: new Map(),
    senderIds: new Set(),
    ratingClimbAngles: new Map(),
    raterIds: new Set(),
    firstBetaClimbs: new Map(),
    posterIds: new Set(),
  };
  const deferredKeys: string[] = [];
  const unknownKeys: string[] = [];
  for (const groupKey of groupKeys) {
    const group = parseGroupKey(groupKey);
    switch (group?.type) {
      case 'climb': {
        const ref = { boardType: group.boardType, climbUuid: group.climbUuid };
        scopes.settingClimbs.set(climbKeyOf(ref), ref);
        scopes.firstBetaClimbs.set(climbKeyOf(ref), ref);
        break;
      }
      case 'sender':
        scopes.senderIds.add(group.userId);
        break;
      case 'climb_angle': {
        const ref = { boardType: group.boardType, climbUuid: group.climbUuid, angle: group.angle };
        scopes.ratingClimbAngles.set(climbAngleKeyOf(ref), ref);
        break;
      }
      case 'rater_day':
        scopes.raterIds.add(group.userId);
        break;
      case 'poster_day':
        scopes.posterIds.add(group.userId);
        break;
      case 'referral':
        deferredKeys.push(groupKey);
        break;
      default:
        unknownKeys.push(groupKey);
    }
  }
  return { scopes, deferredKeys, unknownKeys };
}

/** Exactly the rows the planners were scoped to, so a live row outside them is never revoked. */
function inLedgerScope(row: ExistingRow, scopes: ReplanScopes): boolean {
  if (row.kind === 'setting_send' || row.kind === 'setting_early' || row.kind === 'setting_star') {
    const onScopedClimb =
      row.boardType !== null &&
      row.climbUuid !== null &&
      scopes.settingClimbs.has(climbKeyOf({ boardType: row.boardType, climbUuid: row.climbUuid }));
    return onScopedClimb || (row.actorId !== null && scopes.senderIds.has(row.actorId));
  }
  if (RATING_KINDS.some((kind) => kind === row.kind)) {
    return scopes.ratingClimbAngles.has(row.sourceId) || scopes.raterIds.has(row.userId);
  }
  if (row.kind === 'help_first_beta') {
    return scopes.firstBetaClimbs.has(row.sourceId) || scopes.posterIds.has(row.userId);
  }
  return false;
}

export type ReplanResult = { plan: RowDiffPlan; desiredRows: number };

async function planDesiredRows(reader: FactReader, scopes: ReplanScopes) {
  const desired: DesiredRow[] = [];
  const settingClimbs = [...scopes.settingClimbs.values()];
  if (settingClimbs.length > 0 || scopes.senderIds.size > 0) {
    const facts = await loadSettingClosure(reader, { climbs: settingClimbs, senderIds: scopes.senderIds });
    desired.push(
      ...planSettingRows(facts, { climbKeys: new Set(scopes.settingClimbs.keys()), senderIds: scopes.senderIds }),
    );
  }
  const climbAngles = [...scopes.ratingClimbAngles.values()];
  if (climbAngles.length > 0 || scopes.raterIds.size > 0) {
    const facts = await loadRatingClosure(reader, { climbAngles, raterIds: scopes.raterIds });
    desired.push(
      ...planRatingRows(facts, {
        climbAngleKeys: new Set(scopes.ratingClimbAngles.keys()),
        raterIds: scopes.raterIds,
      }),
    );
  }
  const firstBetaClimbs = [...scopes.firstBetaClimbs.values()];
  const firstBetaFacts =
    firstBetaClimbs.length > 0 || scopes.posterIds.size > 0
      ? await loadFirstBetaClosure(reader, { climbs: firstBetaClimbs, posterIds: scopes.posterIds })
      : null;
  if (firstBetaFacts) {
    desired.push(
      ...planFirstBetaRows(firstBetaFacts, {
        climbKeys: new Set(scopes.firstBetaClimbs.keys()),
        posterIds: scopes.posterIds,
      }),
    );
  }
  return { desired, betas: firstBetaFacts?.betas ?? [] };
}

/** Plan the diff for every scoped group in one pass, inside the page's transaction. */
export async function replanScopes(transaction: FeedTransaction, scopes: ReplanScopes): Promise<ReplanResult> {
  const reader = createFactReader(transaction);
  const { desired, betas } = await planDesiredRows(reader, scopes);
  const existing = (
    await readLedgerRows(transaction, {
      settingClimbs: [...scopes.settingClimbs.values()],
      settingActorIds: [...scopes.senderIds],
      ratingSourceIds: [...scopes.ratingClimbAngles.keys()],
      raterIds: [...scopes.raterIds],
      firstBetaSourceIds: [...scopes.firstBetaClimbs.keys()],
      posterIds: [...scopes.posterIds],
    })
  ).filter((row) => inLedgerScope(row, scopes));
  const live = existing.filter((row) => row.revokedAt === null);
  // The reason a live row goes reads its own climb, actor and send, which may sit
  // outside every closure: its only send on the climb is the one that went.
  const rowClimbs = live.flatMap((row) =>
    row.boardType !== null && row.climbUuid !== null ? [{ boardType: row.boardType, climbUuid: row.climbUuid }] : [],
  );
  const climbsByKey = await reader.climbs(rowClimbs);
  const actorIds = live.flatMap((row) => (row.actorId ? [row.actorId] : []));
  const liveAccounts = await reader.accounts(actorIds);
  const liveTicks = await reader.ticksByUuid(live.flatMap((row) => (row.tickUuid ? [row.tickUuid] : [])));
  const context = {
    climbsByKey,
    ticksByUuid: new Map(liveTicks.map((tick) => [tick.tickUuid, tick])),
    accountIds: new Set(liveAccounts.map((account) => account.userId)),
    betas,
  };
  const plan = diffRows(
    desired,
    live,
    existing.filter((row) => row.revokedAt !== null),
    (row) => revokeReasonFor(row, context),
  );
  return { plan, desiredRows: desired.length };
}
