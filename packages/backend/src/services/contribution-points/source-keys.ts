/**
 * Turns the outbox's source keys (`tick:`, `climb-state:`, `beta:`; see
 * `@boardsesh/db/queries` contribution-dirty.ts) into what the group DAG
 * reads (`science-alignment.md` 6.2). A writer names only what it changed, on
 * the climb it touched; here each climb is resolved to its canonical climb
 * and the context a writer never has to know is read:
 *
 * - `tick:<uuid>`: the tick's audience changed. Facts carry no audience (the
 *   planners read it), so the fact is unchanged and becomes a tick change with
 *   the same before and after: every bucket the tick can earn or block in is
 *   replanned. A beta row attached to the tick is a beta change on its climb,
 *   because the attached tick's audience is one leg of beta visibility, even
 *   for an attempt. A tick with no fact (an import) earns nothing either way
 *   and blocks whatever its audience.
 * - `beta:<board>:<climb>`: a beta change on the canonical climb.
 * - `climb-state:<board>:<climb>`: the `climb_state:` group key of the
 *   canonical climb, returned for the outbox. It names every climber week on
 *   the climb, so the tail walks it in pages (outbox-pages.ts) rather than
 *   expanding it here.
 *
 * Any other key passes through unchanged.
 */
import { inArray } from 'drizzle-orm';
import { boardBetaLinks, contributionTickFacts } from '@boardsesh/db/schema';
import { parseContributionSourceKey } from '@boardsesh/db/queries';
import { climbStateGroupKey, type ContributionFactChange } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { canonicalClimbsOf } from './canonical-climb';
import { climbKeyOf, unique, type ClimbRef } from './fact-reader';
import { describeFactChanges } from './tick-facts';

export type SourceKeyExpansion = {
  changes: ContributionFactChange[];
  /** Keys that are not source keys: group keys, or keys for another version. */
  groupKeys: string[];
  /** `climb_state:` keys for the outbox, walked in pages by later pages. */
  climbStateKeys: string[];
};

function uniqueClimbs(climbs: Iterable<ClimbRef>): ClimbRef[] {
  return [...new Map([...climbs].map((climb) => [climbKeyOf(climb), climb])).values()];
}

/** The tick changes of the ticks' facts, unchanged, and the climbs of beta rows attached to them. */
async function expandTicks(transaction: FeedTransaction, tickUuids: readonly string[]) {
  if (tickUuids.length === 0) {
    return { changes: [], betaClimbs: [] };
  }
  const facts = await transaction
    .select()
    .from(contributionTickFacts)
    .where(inArray(contributionTickFacts.tickUuid, [...tickUuids]));
  const betaClimbs = await transaction
    .selectDistinct({ boardType: boardBetaLinks.boardType, climbUuid: boardBetaLinks.climbUuid })
    .from(boardBetaLinks)
    .where(inArray(boardBetaLinks.tickUuid, [...tickUuids]));
  const changes = await describeFactChanges(
    transaction,
    facts.map((fact) => ({ before: fact, after: fact })),
  );
  return { changes, betaClimbs };
}

/** Split the page's keys into tick uuids, climbs per source type, and everything else. */
function sortSourceKeys(outboxKeys: readonly string[]) {
  const sorted = { tickUuids: [] as string[], stateClimbs: [] as ClimbRef[], betaClimbs: [] as ClimbRef[] };
  const groupKeys: string[] = [];
  for (const outboxKey of outboxKeys) {
    const source = parseContributionSourceKey(outboxKey);
    if (source?.type === 'tick') {
      sorted.tickUuids.push(source.tickUuid);
    } else if (source) {
      const climb = { boardType: source.boardType, climbUuid: source.climbUuid };
      (source.type === 'beta' ? sorted.betaClimbs : sorted.stateClimbs).push(climb);
    } else {
      groupKeys.push(outboxKey);
    }
  }
  return { ...sorted, groupKeys };
}

export async function expandSourceKeys(
  transaction: FeedTransaction,
  outboxKeys: readonly string[],
): Promise<SourceKeyExpansion> {
  const { tickUuids, stateClimbs, betaClimbs, groupKeys } = sortSourceKeys(outboxKeys);
  const ticks = await expandTicks(transaction, tickUuids);
  const states = uniqueClimbs(stateClimbs);
  const betas = uniqueClimbs([...betaClimbs, ...ticks.betaClimbs]);
  const canonical = await canonicalClimbsOf(transaction, uniqueClimbs([...states, ...betas]));
  const canonicalOf = (climb: ClimbRef) => canonical.get(climbKeyOf(climb)) ?? climb.climbUuid;
  const betaChanges = uniqueClimbs(betas.map((climb) => ({ ...climb, climbUuid: canonicalOf(climb) }))).map(
    (climb): ContributionFactChange => ({
      type: 'beta',
      boardType: climb.boardType,
      canonicalClimbUuid: climb.climbUuid,
    }),
  );
  return {
    changes: [...ticks.changes, ...betaChanges],
    groupKeys,
    climbStateKeys: unique(states.map((climb) => climbStateGroupKey(climb.boardType, canonicalOf(climb)))),
  };
}
