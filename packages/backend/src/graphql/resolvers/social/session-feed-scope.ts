import { sql, type SQL } from 'drizzle-orm';

export type SessionFeedFilterOptions = {
  boardIdFilter: number | null;
  snapshotAt?: string;
  // Single-climber scope ("your sessions" surfaces): aggregates count only this
  // climber's ticks. null on social/following feeds (whole-session). participants[]
  // stays whole-session regardless; it is the leaderboard, not the viewer's stats.
  userIdFilter: string | null;
};

/** A daily card: one climber's logs of one day, outside the sessions the viewer can open. */
export type DailyHighlightKey = {
  sessionId: string;
  userId: string;
  day: string;
};

export type DailySessionId = {
  userId: string;
  day: string;
  boardId?: number;
};

export function parseDailySessionId(sessionId: string): DailySessionId | null {
  const match = /^daily:([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(sessionId);
  if (!match) {
    return null;
  }
  return { userId: match[1], day: match[2] };
}

export function tickSnapshotFilter(snapshotAt?: string): SQL {
  return snapshotAt ? sql`AND t.climbed_at <= ${snapshotAt}::timestamptz AT TIME ZONE 'UTC'` : sql``;
}

/** For a query that calls `boardsesh_ticks` `t`. It starts with AND, or is empty. */
export function tickScopeFilter(boardIdFilter: number | null, snapshotAt?: string): SQL {
  return sql`${boardIdFilter !== null ? sql`AND t.board_id = ${boardIdFilter}` : sql``} ${tickSnapshotFilter(snapshotAt)}`;
}
