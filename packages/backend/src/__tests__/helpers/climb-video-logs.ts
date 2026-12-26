import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../db/client';
import type { ClimbVideoWorld } from './climb-video-world';

type On = { boardName: string; climbUuid: string };
type Log = Partial<typeof schema.boardseshTicks.$inferInsert>;
export type LogAudience = typeof schema.contentPrivacy.$inferSelect.audience;

/** Logs for the climber with the videos, and who may read them. */
export function climbVideoLogs({ people }: Pick<ClimbVideoWorld, 'people'>) {
  /** A send of theirs on this climb at 40°, unless `change` says something else. */
  async function addLog({ boardName: boardType, climbUuid }: On, change: Log = {}) {
    const uuid = randomUUID();
    const log = { userId: people.owner, angle: 40, isMirror: false, status: 'send' as const };
    const climbedAt = new Date().toISOString();
    const row = { uuid, boardType, climbUuid, climbedAt, ...log, ...change };
    await db.insert(schema.boardseshTicks).values(row);
    return row.uuid;
  }

  const setAudience = (
    entityId: string,
    audience: LogAudience,
    entityType: 'tick' | 'beta' = 'tick',
    ownerId: string = people.owner,
    publicConsentRevision: number | null = null,
  ) => {
    const change = { ownerId, audience, publicConsentRevision };
    return db
      .insert(schema.contentPrivacy)
      .values({ entityType, entityId, ...change })
      .onConflictDoUpdate({ target: [schema.contentPrivacy.entityType, schema.contentPrivacy.entityId], set: change });
  };

  /** The log that the row names, whether there is one or not. */
  const storedLog = async (id: string) =>
    (await db.select().from(schema.hostedBetaVideos).where(eq(schema.hostedBetaVideos.id, id)))[0]?.tickUuid;

  /** What the video itself says about who it is for. Undefined when it says nothing. */
  async function ownAudience(id: string) {
    const rows = await db.select().from(schema.contentPrivacy).where(eq(schema.contentPrivacy.entityId, id));
    return rows.find(({ entityType }) => entityType === 'beta')?.audience;
  }

  return { addLog, setAudience, storedLog, ownAudience };
}

export type ClimbVideoLogs = ReturnType<typeof climbVideoLogs>;
