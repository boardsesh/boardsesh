import { eq } from 'drizzle-orm';
import { activityPushTokens, boardSessions } from '@boardsesh/db/schema';
import { users } from '@boardsesh/db/schema/auth';
import { db } from '../../db/client';
import type { LiveActivityContentState } from '../../services/apns';

export async function insertSession(sessionId: string): Promise<void> {
  await db.insert(boardSessions).values({
    id: sessionId,
    boardPath: 'kilter',
    status: 'active',
  });
}

export async function insertTokens(sessionId: string, tokens: string[]): Promise<void> {
  if (tokens.length === 0) {
    return;
  }
  await db.insert(activityPushTokens).values(
    tokens.map((token) => ({
      token,
      sessionId,
    })),
  );
}

export async function insertUser(userId: string): Promise<void> {
  await db
    .insert(users)
    .values({ id: userId, email: `${userId}@apns-test.local`, name: userId })
    .onConflictDoNothing();
}

export async function insertTokenForUser(sessionId: string, token: string, userId: string | null): Promise<void> {
  await db.insert(activityPushTokens).values({ token, sessionId, userId });
}

/** content-state of the first send whose token set includes `token`. */
export function contentStateForToken(
  calls: [Record<string, unknown>, string[]][],
  token: string,
): (LiveActivityContentState & Record<string, unknown>) | undefined {
  for (const [notification, tokens] of calls) {
    if (!tokens.includes(token)) {
      continue;
    }
    const aps = notification.aps as { 'content-state'?: LiveActivityContentState & Record<string, unknown> };
    return aps['content-state'];
  }
  return undefined;
}

export async function tokensForSession(sessionId: string): Promise<string[]> {
  const rows = await db
    .select({ token: activityPushTokens.token })
    .from(activityPushTokens)
    .where(eq(activityPushTokens.sessionId, sessionId));
  return rows.map((r) => r.token).sort();
}
