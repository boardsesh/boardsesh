import { enqueueContentPrivacyReplan } from './contribution-points/enqueue';
import { refreshClimbPagesForAudience, type AudienceExecutor } from './hosted-beta/climb-pages';

type Executor = Parameters<typeof enqueueContentPrivacyReplan>[0] & AudienceExecutor;

/**
 * What follows a stored content audience, still inside the writer's transaction: contribution
 * points plan again, and a climb's page refreshes when the audience is that of a climb video or
 * of a log with one (`refreshClimbPagesForAudience` looks on this transaction and waits for its
 * commit in the background).
 *
 * A log created in the same transaction (`tickIsNew`) skips both. It has no video on it yet, and
 * `saveTick` is the hottest write path.
 */
export async function afterContentPrivacySet(
  executor: Executor,
  ownerId: string,
  entityType: string,
  entityId: string,
  tickIsNew: boolean,
): Promise<void> {
  await enqueueContentPrivacyReplan(executor, entityType, entityId, tickIsNew);
  if (!tickIsNew) {
    await refreshClimbPagesForAudience(executor, ownerId, entityType, entityId);
  }
}
