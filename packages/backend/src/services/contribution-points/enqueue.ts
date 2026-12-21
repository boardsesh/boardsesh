/**
 * Where writers other than ticks tell the contribution points worker what to
 * replan (#8409, plan 5.5). Each hook writes one `contribution_dirty` key in
 * the writer's own transaction, so the key commits or rolls back with the
 * change it describes. Key shapes: `@boardsesh/db/queries` (contribution-dirty.ts).
 *
 * After a key is written, a nudge asks the job queue for a worker run a few
 * seconds later, so points land in seconds instead of at the next minute's
 * cron. The nudge needs no commit hook: a run that starts before the writer
 * commits replans nothing new, and the key it leaves is picked up by the next
 * run. The queue's `exclusive` policy turns extra nudges into no-ops.
 */
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { boardBetaLinks, boardClimbs, boardseshTicks, contributionTickFacts } from '@boardsesh/db/schema';
import {
  contributionBetaKey,
  contributionBetaKeySql,
  contributionClimbStateKey,
  contributionTickKey,
  enqueueContributionDirty,
  enqueueContributionDirtyKeys,
  type ContributionDirtyExecutor,
} from '@boardsesh/db/queries';
import { CONTRIBUTION_POINTS_QUEUE } from '@boardsesh/db/job-queue-schema';
import { senderGroupKey } from '@boardsesh/contribution-points';
import type { db } from '../../db/client';
import { logger } from '../../utils/logger';

/** A worker run this long after the latest key: long enough for the writer to commit. */
export const CONTRIBUTION_NUDGE_DELAY_MS = 2_000;

let nudgeTimer: ReturnType<typeof setTimeout> | null = null;

/** Ask for one worker run soon. Without a running job queue (tests, scripts) the cron covers it. */
export function nudgeContributionPoints(): void {
  if (nudgeTimer) {
    return;
  }
  nudgeTimer = setTimeout(() => {
    nudgeTimer = null;
    // Loaded on first use: a static import would pull pg-boss into every resolver that enqueues.
    import('../job-queue')
      .then(({ getJobQueue }) => getJobQueue()?.send(CONTRIBUTION_POINTS_QUEUE, {}))
      .catch((error: unknown) => {
        logger.warn('[ContributionPoints] Could not nudge the worker; the cron runs it within a minute', { error });
      });
  }, CONTRIBUTION_NUDGE_DELAY_MS);
  nudgeTimer.unref();
}

/** Write outbox keys in the caller's transaction, then nudge the worker. */
export async function enqueueContributionReplan(
  executor: ContributionDirtyExecutor,
  groupKeys: string | readonly string[],
  reason: string,
): Promise<void> {
  const keys = typeof groupKeys === 'string' ? [groupKeys] : groupKeys;
  if (keys.length === 0) {
    return;
  }
  await enqueueContributionDirty(executor, keys, reason);
  nudgeContributionPoints();
}

/**
 * Hook 1: a tick's or a beta row's audience changed (`setContentPrivacy`). Every
 * other entity type earns nothing and is ignored. A beta privacy id is
 * `board:climb:link`; the link itself may hold colons.
 *
 * A tick created in the same transaction (`tickIsNew`) needs no key: it has no
 * fact yet, the tail replans it from its `logbook_changes` row, and a video
 * saved with it writes its own beta key. Skipping it keeps `saveTick`, the
 * hottest write path, free of an outbox row and a worker nudge per send.
 */
export async function enqueueContentPrivacyReplan(
  executor: ContributionDirtyExecutor,
  entityType: string,
  entityId: string,
  tickIsNew = false,
): Promise<void> {
  if (entityType === 'tick') {
    if (!tickIsNew) {
      await enqueueContributionReplan(executor, contributionTickKey(entityId), 'tick_audience');
    }
    return;
  }
  const [boardType, climbUuid] = entityId.split(':', 2);
  if (entityType === 'beta' && boardType && climbUuid) {
    await enqueueContributionReplan(executor, contributionBetaKey(boardType, climbUuid), 'beta_audience');
  }
}

/** Hooks 2 and 3: the climb was hidden or unhidden, put back in drafts or republished. */
export async function enqueueClimbStateReplan(
  executor: ContributionDirtyExecutor,
  boardType: string,
  climbUuid: string,
): Promise<void> {
  await enqueueContributionReplan(executor, contributionClimbStateKey(boardType, climbUuid), 'climb_state');
}

/** Hook 4: beta rows on these climbs were added, removed or changed. */
export async function enqueueBetaReplan(
  executor: ContributionDirtyExecutor,
  climbs: readonly { boardType: string; climbUuid: string }[],
): Promise<void> {
  const keys = climbs.map((climb) => contributionBetaKey(climb.boardType, climb.climbUuid));
  await enqueueContributionReplan(executor, keys, 'beta');
}

type DeletionExecutor = ContributionDirtyExecutor & Pick<typeof db, 'select' | 'selectDistinct'>;

/**
 * Hook 5, in the account deletion's transaction, before the author foreign keys
 * are cleared (`withdrawDeletedAccountContent`):
 * - every sender of the setter's climbs loses that setter from their sender
 *   diversity, which can move their rows on other setters' climbs;
 * - every climb where the account posted beta, or holds beta on its sends,
 *   replans first beta: those rows are withdrawn to `only_me`, which can hand
 *   first beta to the next poster.
 */
export async function enqueueDeletedAccountReplans(executor: DeletionExecutor, userId: string): Promise<void> {
  const senders = executor
    .selectDistinct({ groupKey: sql<string>`${senderGroupKey('')} || ${contributionTickFacts.userId}`.as('group_key') })
    .from(contributionTickFacts)
    .innerJoin(
      boardClimbs,
      and(
        eq(boardClimbs.boardType, contributionTickFacts.boardType),
        eq(boardClimbs.uuid, contributionTickFacts.climbUuid),
      ),
    )
    .where(eq(boardClimbs.userId, userId))
    .as('contribution_setter_senders');
  await enqueueContributionDirtyKeys(executor, senders, 'setter_deleted');
  const userTicks = executor
    .select({ uuid: boardseshTicks.uuid })
    .from(boardseshTicks)
    .where(eq(boardseshTicks.userId, userId));
  const betaClimbs = executor
    .selectDistinct({
      groupKey: contributionBetaKeySql(boardBetaLinks.boardType, boardBetaLinks.climbUuid).as('group_key'),
    })
    .from(boardBetaLinks)
    .where(
      or(
        eq(boardBetaLinks.createdByUserId, userId),
        and(isNotNull(boardBetaLinks.tickUuid), inArray(boardBetaLinks.tickUuid, userTicks)),
      ),
    )
    .as('contribution_withdrawn_beta');
  await enqueueContributionDirtyKeys(executor, betaClimbs, 'beta_withdrawn');
  nudgeContributionPoints();
}
