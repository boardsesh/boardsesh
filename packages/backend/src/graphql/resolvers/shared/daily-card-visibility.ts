import { sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import * as dbSchema from '@boardsesh/db/schema';
import { listedSessionCondition, tickPrivacyCondition } from './activity-privacy';
/**
 * Whether the viewer may open the session that tick `tickAlias` was logged in
 * as a session card: the session's own policy without the unlisted link, plus
 * its host and anyone who joined it (`listedSessionCondition`). A feed is a
 * listing, so an unlisted session's link alone never puts it there.
 */
export function openableSessionSql(tickAlias: string, viewerUserId: string | null | undefined): SQL {
  const sessionId = sql`${sql.identifier(tickAlias)}.session_id`;
  return sql`(${sessionId} IS NOT NULL AND ${listedSessionCondition(sessionId, viewerUserId)})`;
}

/**
 * A tick that belongs on its climber's daily card: the viewer may read it (its
 * author decides), and no session card the viewer can open holds it. A tick in
 * a session the viewer cannot open still shows, without that session.
 */
export function dailyCardTickSql(tickAlias: string, viewerUserId: string | null | undefined): SQL {
  return sql`(NOT ${openableSessionSql(tickAlias, viewerUserId)}
    AND ${tickPrivacyCondition(viewerUserId, alias(dbSchema.boardseshTicks, tickAlias))})`;
}
