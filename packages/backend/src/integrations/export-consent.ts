import { and, eq, gte } from 'drizzle-orm';
import type { DbInstance } from '@boardsesh/db/client';
import { boardSessions } from '@boardsesh/db/schema';

/** Turning automatic sharing on never backfills sessions that already ended. */
export async function canAutomaticallyExportSession(
  database: Pick<DbInstance, 'select'>,
  credential: { autoSyncEnabled: boolean; autoSyncEnabledAt: Date | null },
  sessionId: string,
): Promise<boolean> {
  if (!credential.autoSyncEnabled || !credential.autoSyncEnabledAt) {
    return false;
  }
  const [session] = await database
    .select({ id: boardSessions.id })
    .from(boardSessions)
    .where(
      and(
        eq(boardSessions.id, sessionId),
        eq(boardSessions.origin, 'explicit'),
        eq(boardSessions.status, 'ended'),
        gte(boardSessions.endedAt, credential.autoSyncEnabledAt),
      ),
    )
    .limit(1);
  return !!session;
}
