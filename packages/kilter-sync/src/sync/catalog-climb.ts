import { sql } from 'drizzle-orm';
import { boardClimbs } from '@boardsesh/db/schema';
import { isNoMatchClimb, CLIMB_CHARACTERISTICS } from '@boardsesh/shared-schema';
import type { KilterCatalogClimb } from '../api/kilter-rest';

export type DraftDetails = { name: string | null; description: string | null; setter: string | null };

// Only animated climbs need the off-tokens missing from the fingerprint.
// Drafts can change name and description without a hold edit.
export const catalogClimbColumns = {
  uuid: boardClimbs.uuid,
  layoutId: boardClimbs.layoutId,
  fingerprint: boardClimbs.holdFingerprint,
  isListed: boardClimbs.isListed,
  userId: boardClimbs.userId,
  isDraft: boardClimbs.isDraft,
  synced: boardClimbs.synced,
  isBoardseshAuthored: boardClimbs.isBoardseshAuthored,
  framesCount: boardClimbs.framesCount,
  animatedFrames: sql<string | null>`CASE WHEN ${boardClimbs.framesCount} > 1 THEN ${boardClimbs.frames} END`,
  draftDetails: sql<DraftDetails | null>`
    CASE WHEN ${boardClimbs.isDraft} THEN jsonb_build_object(
      'name', ${boardClimbs.name}, 'description', ${boardClimbs.description}, 'setter', ${boardClimbs.setterUsername}
    ) END`,
};

export function catalogClimbFields(climb: KilterCatalogClimb, frames: string, fingerprint: string) {
  return {
    setterUsername: climb.username,
    name: climb.name,
    description: climb.description ?? '',
    characteristics: isNoMatchClimb(climb.description) ? [CLIMB_CHARACTERISTICS.NO_MATCH] : null,
    edgeLeft: climb.edgeLeft,
    edgeRight: climb.edgeRight,
    edgeBottom: climb.edgeBottom,
    edgeTop: climb.edgeTop,
    framesCount: climb.frameCount,
    framesPace: climb.framesPace,
    frames,
    isDraft: climb.isDraft,
    isListed: !climb.isDraft && climb.isListed,
    holdFingerprint: fingerprint,
  };
}

// A newly-ingested climb only fires "your setter posted a new climb" if it was
// actually created upstream recently. Without this, any ingest that recovers a
// backlog — like the multi-frame decoder landing in #3523, which picks up
// animated climbs first published as far back as 2021 — would spam every
// follower of those setters with years-old climbs presented as new.
const NOTIFY_MAX_CLIMB_AGE_DAYS = 30;

/**
 * Whether a newly-inserted canonical should notify the setter's followers.
 * A climb with no parseable upstream `createdAt` is treated as new, matching
 * the behaviour before this gate existed. Pure + exported for unit testing.
 */
export function shouldNotifyForNewCanonical(createdAt: string | null | undefined, now: Date): boolean {
  if (!createdAt) {
    return true;
  }
  const createdMs = Date.parse(createdAt);
  if (Number.isNaN(createdMs)) {
    return true;
  }
  return now.getTime() - createdMs <= NOTIFY_MAX_CLIMB_AGE_DAYS * 24 * 60 * 60 * 1000;
}

// REST arrays arrive as JSON. Missing flags must never publish private rows.
export function isPublishedCatalogClimb(climb: KilterCatalogClimb): boolean {
  return climb.isDraft === false && climb.isListed === true && climb.isDeleted === false;
}
