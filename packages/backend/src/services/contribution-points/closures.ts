/**
 * The fact closure each planner needs for a scoped run (the "Facts a scoped
 * run needs" note at the top of each planner in `@boardsesh/contribution-points`).
 *
 * A planner evaluates every candidate row whole, so for each row in scope it
 * must see every fact that row's predicate reads: all of the sender's or
 * rater's facts for the caps, and all of the climb's facts for the rank or the
 * scarcity count. Facts outside that closure may still be loaded (another
 * climber's ticks on a scoped climb); the planner's scope drops the rows they
 * would produce, so a partial history never writes a row.
 */
import type { BetaFact, ContributionFacts, FirstBetaFacts, TickFact } from '@boardsesh/contribution-points';
import { climbAngleKeyOf, climbKeyOf, type ClimbAngleRef, type ClimbRef, type FactReader } from './fact-reader';

export type SettingClosureScope = { climbs: readonly ClimbRef[]; senderIds: ReadonlySet<string> };
export type RatingClosureScope = { climbAngles: readonly ClimbAngleRef[]; raterIds: ReadonlySet<string> };
export type FirstBetaClosureScope = { climbs: readonly ClimbRef[]; posterIds: ReadonlySet<string> };

function uniqueTicks(...tickLists: readonly TickFact[][]): TickFact[] {
  const byUuid = new Map<string, TickFact>();
  for (const tick of tickLists.flat()) {
    byUuid.set(tick.tickUuid, tick);
  }
  return [...byUuid.values()];
}

function uniqueRefs<Ref extends ClimbRef>(refs: Iterable<Ref>, keyOf: (ref: Ref) => string): Ref[] {
  const byKey = new Map<string, Ref>();
  for (const ref of refs) {
    byKey.set(keyOf(ref), ref);
  }
  return [...byKey.values()];
}

async function assemble(
  reader: FactReader,
  ticks: TickFact[],
  extraClimbs: readonly ClimbRef[],
  accountIds: Iterable<string>,
): Promise<ContributionFacts> {
  const climbsByKey = await reader.climbs([...ticks, ...extraClimbs]);
  const setterIds = [...climbsByKey.values()].flatMap((climb) => (climb.setterId ? [climb.setterId] : []));
  return {
    accounts: await reader.accounts([...accountIds, ...setterIds]),
    climbs: [...climbsByKey.values()],
    ticks,
    overrides: await reader.overrides(),
  };
}

/**
 * Setting rows on the scoped climbs and of the scoped senders. Only climbs with
 * a Boardsesh author can earn setting points, so an Aurora- or Kilter-set
 * climb's ticks are never read here: that keeps a send on a popular catalog
 * climb from loading its whole history.
 */
export async function loadSettingClosure(reader: FactReader, scope: SettingClosureScope): Promise<ContributionFacts> {
  const scopedClimbs = await reader.climbs(scope.climbs);
  const authoredClimbs = scope.climbs.filter((ref) => scopedClimbs.get(climbKeyOf(ref))?.setterId);
  const climbTicks = await reader.ticksOnClimbs(authoredClimbs);
  // Every candidate sender's whole history: catch-up batches, diversity and the pair caps.
  const senderIds = new Set([...scope.senderIds, ...climbTicks.map((tick) => tick.userId)]);
  const senderTicks = await reader.ticksOfUsers([...senderIds]);
  // The early rank of a scoped sender's row reads every send on that climb.
  const scopedSenderClimbs = uniqueRefs(
    senderTicks.filter((tick) => scope.senderIds.has(tick.userId)),
    climbKeyOf,
  );
  const senderClimbs = await reader.climbs(senderTicks);
  const loadedClimbKeys = new Set(authoredClimbs.map(climbKeyOf));
  const rankClimbs = scopedSenderClimbs.filter(
    (ref) => !loadedClimbKeys.has(climbKeyOf(ref)) && senderClimbs.get(climbKeyOf(ref))?.setterId,
  );
  const rankTicks = await reader.ticksOnClimbs(rankClimbs);
  const ticks = uniqueTicks(climbTicks, senderTicks, rankTicks);
  return assemble(
    reader,
    ticks,
    scope.climbs,
    ticks.map((tick) => tick.userId),
  );
}

/** Rating rows at the scoped climb-angles and of the scoped raters. The planner reads only rated sends. */
export async function loadRatingClosure(reader: FactReader, scope: RatingClosureScope): Promise<ContributionFacts> {
  const scopedTicks = await reader.ratedTicksAtClimbAngles(scope.climbAngles);
  // Every candidate rater's rated history: the daily cap and the same-value streak.
  const raterIds = new Set([...scope.raterIds, ...scopedTicks.map((tick) => tick.userId)]);
  const raterTicks = await reader.ticksOfUsers([...raterIds], true);
  // The scarcity count of a scoped rater's row reads every rated send at its climb-angle.
  const loadedKeys = new Set(scope.climbAngles.map(climbAngleKeyOf));
  const scarcityClimbAngles = uniqueRefs(
    raterTicks.filter((tick) => scope.raterIds.has(tick.userId) && !loadedKeys.has(climbAngleKeyOf(tick))),
    climbAngleKeyOf,
  );
  const scarcityTicks = await reader.ratedTicksAtClimbAngles(scarcityClimbAngles);
  return assemble(reader, uniqueTicks(scopedTicks, raterTicks, scarcityTicks), [], raterIds);
}

/** First beta on the scoped climbs and of the scoped posters. */
export async function loadFirstBetaClosure(reader: FactReader, scope: FirstBetaClosureScope): Promise<FirstBetaFacts> {
  const scopedBetas = await reader.betasOnClimbs(scope.climbs);
  const posterIds = new Set([
    ...scope.posterIds,
    ...scopedBetas.flatMap((beta) => (beta.createdByUserId ? [beta.createdByUserId] : [])),
  ]);
  // Every climb a candidate poster posted on: who is first there, and the daily cap across them.
  const loadedKeys = new Set(scope.climbs.map(climbKeyOf));
  const posterClimbs = (await reader.betaClimbsOfPosters([...posterIds])).filter(
    (ref) => !loadedKeys.has(climbKeyOf(ref)),
  );
  const betas: BetaFact[] = [...scopedBetas, ...(await reader.betasOnClimbs(posterClimbs))];
  const ticks = await reader.ticksByUuid(betas.flatMap((beta) => (beta.tickUuid ? [beta.tickUuid] : [])));
  const facts = await assemble(reader, ticks, [...scope.climbs, ...posterClimbs], posterIds);
  return { ...facts, betas };
}
