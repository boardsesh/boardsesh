/**
 * The fact closure each bucket group needs (`science-alignment.md` 6.1): for
 * one earner's bucket, every fact that any candidate of that bucket reads, so
 * the scoped planner picks, caps and prices it exactly as a rebuild would.
 *
 * Facts outside the closure may still be loaded (another climber's ticks at a
 * climb-angle, a climb the earner also sent in another week); the planner's
 * `earnerBuckets` scope drops every row they would produce, so a partial
 * history never writes a row.
 *
 * - `climber_week`: the climber's ticks logged that week (participation),
 *   their whole history on each climb they sent that week (which send is
 *   first, imported blockers included), and the current grades there.
 * - `rater_week`: the rater's ticks that week, their whole history on each
 *   climb they sent that week (the opportunity and the fields), and every
 *   rated tick at those climb-angles (scarcity).
 * - `setter_week`: every tick and blocker on each of the setter's climbs with
 *   a tick logged that week, so every sender's rank is exact.
 * - `poster_week`: every beta row on each canonical climb the poster has a
 *   row dated that week, and the ticks there ("wanted" counts senders).
 */
import {
  isSend,
  type BetaPlanFacts,
  type ContributionFacts,
  type ContributionPlanScope,
  type TickFact,
} from '@boardsesh/contribution-points';
import type { BetaReader } from './beta-reader';
import {
  canonicalRefOf,
  climbAngleKeyOf,
  climberClimbKeyOf,
  climbKeyOf,
  type ClimbAngleRef,
  type ClimberClimbRef,
  type ClimbRef,
  type FactReader,
  type UserWeekRef,
} from './fact-reader';
import type { GradeReader } from './grade-reader';

export function uniqueTicks(...tickLists: readonly TickFact[][]): TickFact[] {
  const byUuid = new Map<string, TickFact>();
  for (const tick of tickLists.flat()) {
    byUuid.set(tick.tickUuid, tick);
  }
  return [...byUuid.values()];
}

export function uniqueRefs<Ref>(refs: Iterable<Ref>, keyOf: (ref: Ref) => string): Ref[] {
  const byKey = new Map<string, Ref>();
  for (const ref of refs) {
    byKey.set(keyOf(ref), ref);
  }
  return [...byKey.values()];
}

/** The climber-climb of each send among the ticks. */
function sentClimbs(ticks: readonly TickFact[]): ClimberClimbRef[] {
  return uniqueRefs(
    ticks.filter(isSend).map((tick) => ({ ...canonicalRefOf(tick), userId: tick.userId })),
    climberClimbKeyOf,
  );
}

function sendClimbAngles(ticks: readonly TickFact[]): ClimbAngleRef[] {
  return uniqueRefs(
    ticks.filter(isSend).map((tick) => ({ ...canonicalRefOf(tick), angle: tick.angle })),
    climbAngleKeyOf,
  );
}

async function withClimbs(reader: FactReader, ticks: TickFact[], climbRefs: readonly ClimbRef[] = []) {
  const climbsByKey = await reader.climbs([...ticks.map(canonicalRefOf), ...climbRefs]);
  return { climbs: [...climbsByKey.values()], ticks, overrides: await reader.overrides() };
}

export async function loadClimbingClosure(
  reader: FactReader,
  grades: GradeReader,
  buckets: readonly UserWeekRef[],
): Promise<ContributionFacts> {
  const weekTicks = await reader.ticksInUserWeeks(buckets);
  const climbs = sentClimbs(weekTicks);
  const history = await reader.ticksOfClimbers(climbs);
  const blockers = await reader.blockersOfClimbers(climbs);
  const facts = await withClimbs(reader, uniqueTicks(weekTicks, history, blockers));
  // Strength reads the grade at the first send's angle, which is one of the climber's native sends there.
  return { ...facts, grades: await grades.gradesAt(sendClimbAngles(history)) };
}

export async function loadRatingClosure(
  reader: FactReader,
  buckets: readonly UserWeekRef[],
): Promise<ContributionFacts> {
  const weekTicks = await reader.ticksInUserWeeks(buckets);
  const history = await reader.ticksOfClimbers(sentClimbs(weekTicks));
  const scarcity = await reader.ratedTicksAtClimbAngles(sendClimbAngles(weekTicks));
  return withClimbs(reader, uniqueTicks(weekTicks, history, scarcity));
}

export async function loadSettingClosure(
  reader: FactReader,
  buckets: readonly UserWeekRef[],
): Promise<ContributionFacts> {
  const authoredClimbs = await reader.authoredClimbsInWeeks(buckets);
  const ticks = uniqueTicks(await reader.ticksOnClimbs(authoredClimbs), await reader.blockersOnClimbs(authoredClimbs));
  // Only the authored climbs: the planner walks every climb it is given.
  const climbsByKey = await reader.climbs(authoredClimbs);
  return { climbs: [...climbsByKey.values()], ticks, overrides: await reader.overrides() };
}

export async function loadBetaClosure(
  reader: FactReader,
  betaReader: BetaReader,
  buckets: readonly UserWeekRef[],
): Promise<BetaPlanFacts> {
  const posterClimbs = uniqueRefs(await betaReader.betaClimbsOfPosterWeeks(buckets), climbKeyOf);
  const betas = await betaReader.betasOnClimbs(posterClimbs);
  const facts = await withClimbs(reader, await reader.ticksOnClimbs(posterClimbs), posterClimbs);
  return { ...facts, betas };
}

/** The planner scope of a set of buckets. */
export function planScopeOf(buckets: ReadonlyMap<string, UserWeekRef>): ContributionPlanScope {
  return { earnerBuckets: new Set(buckets.keys()) };
}
