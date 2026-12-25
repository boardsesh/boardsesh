/**
 * Expansion keys into bucket keys (`science-alignment.md` 6.1-6.2). A fact
 * change dirties expansion keys; the buckets a key names are those whose
 * candidates the change can move, before and after the change.
 *
 * - **After** comes from the facts as they stand now (the page synced them
 *   first), through the package's pure expansions.
 * - **Before** comes from the ledger: every live row the key covers sits in
 *   the bucket it was planned in. A candidate that had no row (capped out,
 *   vetoed, rank past 50) can leave a bucket without changing what the bucket
 *   pays, because every cap keeps a prefix of a fixed order, so the live rows
 *   name every bucket a leaving candidate can change.
 *
 * Reads are batched per key type, so a page of 1,000 tick changes reads each
 * table a handful of times. A catalog climb's sender ranks are never read:
 * only Boardsesh-authored climbs earn setting points. `climb_state` and
 * `canon` keys are expanded in pages elsewhere (outbox-pages.ts). A
 * `referral:<referred id>` key names its current cohort and every cohort
 * with a ledger row for that invitee (referral-facts.ts).
 */
import { and, inArray, isNull } from 'drizzle-orm';
import { contributionPoints } from '@boardsesh/db/schema';
import {
  BUCKET_GROUP_FAMILIES,
  bucketGroupKey,
  climbAngleExpansion,
  climbAngleGroupKey,
  climbAngleSourceId,
  climberClimbExpansion,
  compareKeys,
  gradeExpansion,
  isContributionKind,
  kindFamilyOf,
  parseGroupKey,
  posterClimbExpansion,
  raterClimbAngleExpansion,
  setterClimbExpansion,
  type BucketGroupType,
  type ContributionKindFamily,
  type ParsedGroupKey,
  type TickFact,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import type { BetaReader } from './beta-reader';
import { uniqueRefs, uniqueTicks } from './closures';
import {
  canonicalRefOf,
  climbKeyOf,
  climberClimbKeyOf,
  unique,
  type ClimberClimbRef,
  type ClimbRef,
  type FactReader,
} from './fact-reader';
import { expandReferralKeys } from './referral-facts';

/** The parsed key of one type. `Extract` alone misses members whose `type` is a union (`climb_angle | grade`). */
type KeyOf<Type extends ParsedGroupKey['type']> = ParsedGroupKey extends infer Key
  ? Key extends { type: infer Types }
    ? Type extends Types
      ? Key & { type: Type }
      : never
    : never
  : never;

const GROUP_OF_FAMILY = Object.fromEntries(
  Object.entries(BUCKET_GROUP_FAMILIES).map(([group, family]) => [family, group]),
) as Record<ContributionKindFamily, BucketGroupType>;

type LiveRow = { userId: string; family: ContributionKindFamily; sourceId: string; bucket: string; climbKey: string };

/** Live rows on the climbs: where each candidate was counted before the change. */
async function liveRowsOnClimbs(transaction: FeedTransaction, refs: readonly ClimbRef[]): Promise<LiveRow[]> {
  if (refs.length === 0) {
    return [];
  }
  const wanted = new Set(refs.map(climbKeyOf));
  const rows = await transaction
    .select({
      userId: contributionPoints.userId,
      kind: contributionPoints.kind,
      sourceId: contributionPoints.sourceId,
      bucket: contributionPoints.bucket,
      boardType: contributionPoints.boardType,
      climbUuid: contributionPoints.climbUuid,
    })
    .from(contributionPoints)
    .where(
      and(
        isNull(contributionPoints.revokedAt),
        inArray(contributionPoints.boardType, unique(refs.map((ref) => ref.boardType))),
        inArray(contributionPoints.climbUuid, unique(refs.map((ref) => ref.climbUuid))),
      ),
    );
  return rows.flatMap((row) => {
    const family = isContributionKind(row.kind) ? kindFamilyOf(row.kind) : null;
    if (family === null || row.boardType === null || row.climbUuid === null) {
      return [];
    }
    const climbKey = climbKeyOf({ boardType: row.boardType, climbUuid: row.climbUuid });
    return wanted.has(climbKey) ? [{ ...row, family, climbKey }] : [];
  });
}

function bucketKeysOf(rows: readonly LiveRow[]): string[] {
  return rows.map((row) => bucketGroupKey(GROUP_OF_FAMILY[row.family], row.userId, row.bucket));
}

function ticksByClimber(ticks: readonly TickFact[]): Map<string, TickFact[]> {
  const grouped = new Map<string, TickFact[]>();
  for (const tick of ticks) {
    const key = climberClimbKeyOf({ ...canonicalRefOf(tick), userId: tick.userId });
    grouped.set(key, [...(grouped.get(key) ?? []), tick]);
  }
  return grouped;
}

function ticksByClimb(ticks: readonly TickFact[]): Map<string, TickFact[]> {
  const grouped = new Map<string, TickFact[]>();
  for (const tick of ticks) {
    const key = climbKeyOf(canonicalRefOf(tick));
    grouped.set(key, [...(grouped.get(key) ?? []), tick]);
  }
  return grouped;
}

/**
 * `climb_angle` first: the raters whose scarce flag can flip, as
 * `rater_climb_angle` keys. The facts are read after the page synced them, so
 * the cutoff widens by the page's changes at each climb-angle to reach the
 * raters at positions 1-11 before them (`scarcityRaterIds`).
 */
async function expandClimbAngles(
  reader: FactReader,
  keys: readonly KeyOf<'climb_angle'>[],
  changesPerKey: ReadonlyMap<string, number>,
) {
  const ticks = await reader.ratedTicksAtClimbAngles(keys);
  const climbs = await reader.climbs(keys);
  return keys.flatMap((key) => {
    const atClimbAngle = ticks.filter(
      (tick) =>
        tick.boardType === key.boardType && tick.canonicalClimbUuid === key.climbUuid && tick.angle === key.angle,
    );
    const setterId = climbs.get(climbKeyOf(key))?.setterId ?? null;
    const changes = changesPerKey.get(climbAngleGroupKey(key.boardType, key.climbUuid, key.angle)) ?? 0;
    const raterKeys = climbAngleExpansion(key.boardType, key.climbUuid, key.angle, atClimbAngle, setterId, changes);
    return raterKeys.flatMap((groupKey) => {
      const parsed = parseGroupKey(groupKey);
      return parsed?.type === 'rater_climb_angle' ? [parsed] : [];
    });
  });
}

export type ExpansionReaders = { transaction: FeedTransaction; reader: FactReader; betaReader: BetaReader };

/**
 * Every bucket key the expansion keys name, sorted and unique. Bucket keys
 * pass through. `changesPerKey` counts, per `climb_angle` key, the changes in
 * the page that named it; a key missing from it widens nothing.
 */
export async function expandToBucketKeys(
  { transaction, reader, betaReader }: ExpansionReaders,
  parsedKeys: readonly ParsedGroupKey[],
  changesPerKey: ReadonlyMap<string, number> = new Map(),
): Promise<string[]> {
  const ofType = <Type extends ParsedGroupKey['type']>(type: Type) =>
    parsedKeys.filter((key): key is KeyOf<Type> => key.type === type);
  const raterKeys = [
    ...ofType('rater_climb_angle'),
    ...(await expandClimbAngles(reader, ofType('climb_angle'), changesPerKey)),
  ];
  const climberKeys = ofType('climber_climb');
  const setterKeys = ofType('setter_climb');
  const posterKeys = ofType('poster_climb');
  const gradeKeys = ofType('grade');

  const climberRefs = uniqueRefs<ClimberClimbRef>([...climberKeys, ...raterKeys], climberClimbKeyOf);
  const climberTicks = ticksByClimber(await reader.ticksOfClimbers(climberRefs));
  const setterClimbs = await reader.climbs(setterKeys);
  const authoredClimbs = setterKeys.filter((key) => setterClimbs.get(climbKeyOf(key))?.setterId);
  // Ranks and first sends read every native tick and imported blocker on the climb.
  const rankedClimbs = uniqueRefs<ClimbRef>([...authoredClimbs, ...gradeKeys], climbKeyOf);
  const climbTicks = ticksByClimb(
    uniqueTicks(await reader.ticksOnClimbs(rankedClimbs), await reader.blockersOnClimbs(rankedClimbs)),
  );
  const betas = await betaReader.betasOnClimbs(uniqueRefs<ClimbRef>(posterKeys, climbKeyOf));
  const liveRows = await liveRowsOnClimbs(transaction, [...climberRefs, ...setterKeys, ...posterKeys]);

  const bucketKeys = parsedKeys.flatMap((key) =>
    'bucket' in key ? [bucketGroupKey(key.type, key.userId, key.bucket)] : [],
  );
  for (const key of climberKeys) {
    const ticks = climberTicks.get(climberClimbKeyOf(key)) ?? [];
    bucketKeys.push(...climberClimbExpansion(key.userId, ticks));
    bucketKeys.push(
      ...bucketKeysOf(
        liveRows.filter(
          (row) => row.family === 'climbing' && row.userId === key.userId && row.climbKey === climbKeyOf(key),
        ),
      ),
    );
  }
  for (const key of raterKeys) {
    const ticks = (climberTicks.get(climberClimbKeyOf(key)) ?? []).filter((tick) => tick.angle === key.angle);
    const sourceId = climbAngleSourceId(key.boardType, key.climbUuid, key.angle);
    bucketKeys.push(...raterClimbAngleExpansion(key.userId, ticks));
    bucketKeys.push(
      ...bucketKeysOf(
        liveRows.filter((row) => row.family === 'rating' && row.userId === key.userId && row.sourceId === sourceId),
      ),
    );
  }
  for (const key of setterKeys) {
    const climb = setterClimbs.get(climbKeyOf(key));
    if (climb?.setterId) {
      bucketKeys.push(...setterClimbExpansion(climb, climbTicks.get(climbKeyOf(key)) ?? []));
    }
    bucketKeys.push(
      ...bucketKeysOf(liveRows.filter((row) => row.family === 'setting' && row.climbKey === climbKeyOf(key))),
    );
  }
  for (const key of posterKeys) {
    const posterId = key.userId ?? undefined;
    const climbBetas = betas.filter(
      (beta) => beta.boardType === key.boardType && beta.canonicalClimbUuid === key.climbUuid,
    );
    bucketKeys.push(...posterClimbExpansion(climbBetas, posterId));
    bucketKeys.push(
      ...bucketKeysOf(
        liveRows.filter(
          (row) =>
            row.family === 'beta' &&
            row.climbKey === climbKeyOf(key) &&
            (posterId === undefined || row.userId === posterId),
        ),
      ),
    );
  }
  for (const key of gradeKeys) {
    bucketKeys.push(...gradeExpansion(key.angle, climbTicks.get(climbKeyOf(key)) ?? []));
  }
  const referredIds = ofType('referral').map((key) => key.userId);
  bucketKeys.push(...(await expandReferralKeys(transaction, referredIds)));
  return unique(bucketKeys).sort(compareKeys);
}
