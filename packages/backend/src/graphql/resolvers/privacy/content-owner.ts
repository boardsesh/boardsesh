import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { PrivacyContentType } from '@boardsesh/privacy';
import * as schema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { ClimbVideoIdSchema } from '../climb-videos/input';
import { refusal } from '../climb-videos/access';
import { setContentPrivacy } from '../../../services/privacy';
import { holdTwinLogs, type TickMutationTransaction } from '../ticks/tick-mutation-group';
import { notFound } from './errors';

type Executor = Pick<typeof db, 'select'>;
type Holder = { entityType: PrivacyContentType; entityId: string };

const { boardseshTicks: ticks, hostedBetaVideos: videos } = schema;
// An imported or linked beta video goes by its board, climb and link.
const isVideoId = (entityId: string) => ClimbVideoIdSchema.safeParse(entityId).success;
const isPosted = (videoId: string) => and(eq(videos.id, videoId), isNotNull(videos.postedAt));

/**
 * Older native players interpret canEdit=false as a missing log and poll every
 * ten seconds. For their own hosted posts it means the audience is known.
 * setContentAudience independently rejects edits before resolving any log.
 */
export async function fixedAudience(
  { entityType, entityId }: { entityType: string; entityId: string },
  viewerId?: string | null,
) {
  const fixed = { audience: 'public', isExplicit: false, canEdit: false };
  if (entityType !== 'beta' || !viewerId || !isVideoId(entityId)) {
    return fixed;
  }
  const [own] = await db
    .select({ id: videos.id })
    .from(videos)
    .where(and(isPosted(entityId), eq(videos.userId, viewerId)));
  return { ...fixed, canEdit: !!own };
}

/**
 * What holds the audience of this. It is the thing itself, except for a climb video on a
 * log: the two have one audience, and it is that of the log. Null while the video names a
 * log that isn't here, because then nobody can say yet who it is for.
 *
 * Only for the climber of the video, whom others can ask about by watching it. The log
 * comes first, then the account, then the video, as everywhere else.
 */
export async function findAudienceHolder(
  entityType: PrivacyContentType,
  entityId: string,
  userId: string,
  executor: Executor = db,
): Promise<Holder | null> {
  if (entityType !== 'beta' || !isVideoId(entityId)) {
    return { entityType, entityId };
  }
  const isOwn = and(isPosted(entityId), eq(videos.userId, userId));
  const [video] = await executor.select({ tickUuid: videos.tickUuid }).from(videos).where(isOwn);
  if (!video) {
    return notFound();
  }
  const { tickUuid } = video;
  if (tickUuid) {
    const isLog = and(eq(ticks.uuid, tickUuid), eq(ticks.userId, userId));
    const [log] = await executor.select({ uuid: ticks.uuid }).from(ticks).where(isLog).for('update');
    if (!log) {
      return null;
    }
  }
  await executor
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .for('no key update');
  const [held] = await executor.select({ tickUuid: videos.tickUuid }).from(videos).where(isOwn).for('update');
  // Another phone, or the sweep, put it on another log a moment ago.
  if (held?.tickUuid !== tickUuid) {
    throw refusal('CLIMB_VIDEO_BUSY');
  }
  return tickUuid ? { entityType: 'tick', entityId: tickUuid } : { entityType, entityId };
}

/**
 * Every log that changes its audience with this one: the two of one send, see
 * `holdTwinLogs`. For a climb video, those of the log it is on. First in the transaction.
 */
export async function holdLogsOfAudience(
  tx: TickMutationTransaction,
  { entityType, entityId }: Holder,
  userId: string,
): Promise<string[]> {
  if (entityType === 'tick') {
    return holdTwinLogs(tx, entityId, userId);
  }
  if (entityType !== 'beta' || !isVideoId(entityId)) {
    return [];
  }
  const isOwn = and(isPosted(entityId), eq(videos.userId, userId));
  const [video] = await tx.select({ tickUuid: videos.tickUuid }).from(videos).where(isOwn);
  return video?.tickUuid ? holdTwinLogs(tx, video.tickUuid, userId) : [];
}

type Choice = { audience: typeof schema.contentPrivacy.$inferSelect.audience; privacyRevision: number };

/** `twins` are from `holdLogsOfAudience`. The video can have gone on another log since. */
export async function setAudienceOf(
  tx: TickMutationTransaction,
  userId: string,
  { entityType, entityId }: Holder,
  twins: string[],
  { audience, privacyRevision }: Choice,
) {
  for (const id of twins.includes(entityId) ? twins : [entityId]) {
    await setContentPrivacy(tx, userId, entityType, id, audience, privacyRevision);
  }
}

/** Who may change the audience of this. For a climb video, ask `findAudienceHolder` first. */
export async function contentOwner(
  entityType: PrivacyContentType,
  entityId: string,
  requestingUserId?: string,
  executor: Pick<typeof db, 'select'> = db,
): Promise<string> {
  if (entityType === 'tick') {
    const [row] = await executor
      .select({ ownerId: schema.boardseshTicks.userId })
      .from(schema.boardseshTicks)
      .where(eq(schema.boardseshTicks.uuid, entityId))
      .limit(1)
      .for('update');
    return row?.ownerId ?? notFound();
  }
  if (entityType === 'session') {
    const [row] = await executor
      .select({ ownerId: schema.boardSessions.createdByUserId })
      .from(schema.boardSessions)
      .where(eq(schema.boardSessions.id, entityId))
      .limit(1)
      .for('update');
    return row?.ownerId ?? notFound();
  }
  if (entityType === 'comment') {
    const [row] = await executor
      .select({ ownerId: schema.comments.userId })
      .from(schema.comments)
      .where(and(eq(schema.comments.uuid, entityId), sql`${schema.comments.deletedAt} IS NULL`))
      .limit(1)
      .for('update');
    return row?.ownerId ?? notFound();
  }
  if (entityType === 'playlist') {
    const rows = await executor
      .select({ ownerId: schema.playlistOwnership.userId })
      .from(schema.playlistOwnership)
      .innerJoin(schema.playlists, eq(schema.playlists.id, schema.playlistOwnership.playlistId))
      .where(and(eq(schema.playlists.uuid, entityId), eq(schema.playlistOwnership.role, 'owner')))
      .for('update');
    return rows.find((row) => row.ownerId === requestingUserId)?.ownerId ?? rows[0]?.ownerId ?? notFound();
  }
  if (isVideoId(entityId)) {
    const [row] = await executor.select({ ownerId: videos.userId }).from(videos).where(isPosted(entityId));
    return row?.ownerId ?? notFound();
  }
  const firstColon = entityId.indexOf(':');
  const secondColon = entityId.indexOf(':', firstColon + 1);
  if (firstColon < 1 || secondColon < 0) {
    notFound();
  }
  const [row] = await executor
    .select({ ownerId: schema.boardBetaLinks.createdByUserId })
    .from(schema.boardBetaLinks)
    .where(
      and(
        eq(schema.boardBetaLinks.boardType, entityId.slice(0, firstColon)),
        eq(schema.boardBetaLinks.climbUuid, entityId.slice(firstColon + 1, secondColon)),
        eq(schema.boardBetaLinks.link, entityId.slice(secondColon + 1)),
      ),
    )
    .limit(1)
    .for('update');
  return row?.ownerId ?? notFound();
}
