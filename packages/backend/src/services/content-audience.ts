import { and, eq, inArray } from 'drizzle-orm';
import type { PrivacyAudience } from '@boardsesh/shared-schema/generated';
import { contentPrivacy } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { getPrivacySettings } from './privacy';

type Chosen = Pick<typeof contentPrivacy.$inferSelect, 'audience' | 'publicConsentRevision'>;
type Account = Pick<Awaited<ReturnType<typeof getPrivacySettings>>, 'isPrivate' | 'privacyRevision'>;

/**
 * The audience that really applies, in words what `contentVisibilityCondition` decides. A
 * private account opens one thing to everybody only since it last went private.
 */
export function audienceInForce(chosen: Chosen | undefined, { isPrivate, privacyRevision }: Account): PrivacyAudience {
  if (chosen && chosen.audience !== 'public') {
    return chosen.audience;
  }
  const isOpened = chosen !== undefined && chosen.publicConsentRevision === privacyRevision;
  return isPrivate && !isOpened ? 'followers' : 'public';
}

/** Who may read each of these logs. Two queries, or none. The caller checked that they are all this climber's. */
export async function audiencesOfOwnLogs(
  logUuids: string[],
  ownerId: string | null,
): Promise<Map<string, PrivacyAudience>> {
  if (ownerId === null || logUuids.length === 0) {
    return new Map();
  }
  const [account, rows] = await Promise.all([
    getPrivacySettings(ownerId),
    db
      .select()
      .from(contentPrivacy)
      .where(
        and(
          eq(contentPrivacy.entityType, 'tick'),
          inArray(contentPrivacy.entityId, logUuids),
          eq(contentPrivacy.ownerId, ownerId),
        ),
      ),
  ]);
  const chosen = new Map(rows.map((row) => [row.entityId, row]));
  return new Map(logUuids.map((uuid) => [uuid, audienceInForce(chosen.get(uuid), account)]));
}
