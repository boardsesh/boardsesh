import { and, eq, ne, or } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import { betaLinkIdentity, type ConnectionContext } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { cacheInstagramThumbnail, isS3Configured } from '../../../lib/beta-link-thumbnails';
import { getInstagramMediaId, isInstagramUrl } from '../../../lib/instagram-meta';
import {
  InstagramBetaValidationError,
  validateInstagramBetaLink,
  type InstagramPageMetadata,
} from '../../../utils/instagram-beta-validation';
import { lockReportsOfVideo } from '../beta-link-reports/lock';
import { applyRateLimit } from '../shared/helpers';

export type ShortcodeConflict =
  | { kind: 'none' }
  | { kind: 'same-climb' }
  | { kind: 'cross-climb'; climbName: string; existingBoardType: string };

// Looks up whether the same canonical video is already attached anywhere.
// Returns a structured result so each caller can decide how to handle
// conflicts (attachBetaLink throws on both kinds; saveTick treats same-climb as
// a silent skip since the user just wanted to log a climb, not re-attach beta).
//
// Uses the indexed `video_identity` column for an exact-match lookup — no LIKE
// prefilter, no JS post-filter.
//
// Race: two concurrent attaches of the same canonical video can both pass this
// check. The partial unique index on `video_identity` + onConflictDoNothing
// makes the loser a silent no-op rather than a duplicate row. The loser misses
// the friendly "already linked" toast — accepted trade-off, see PR #1727
// review notes.
export async function findInstagramShortcodeConflict(
  boardType: string,
  selectedClimbUuid: string,
  instagramUrl: string,
  viewerUserId?: string | null,
): Promise<ShortcodeConflict> {
  return findBetaLinkIdentityConflict(boardType, selectedClimbUuid, instagramUrl, viewerUserId);
}

export async function findBetaLinkIdentityConflict(
  boardType: string,
  selectedClimbUuid: string,
  videoUrl: string,
  viewerUserId?: string | null,
): Promise<ShortcodeConflict> {
  const incomingVideoIdentity = betaLinkIdentity(videoUrl);

  const existingLinks = await db
    .select({
      boardType: dbSchema.boardBetaLinks.boardType,
      climbName: dbSchema.boardClimbs.name,
      climbUuid: dbSchema.boardBetaLinks.climbUuid,
    })
    .from(dbSchema.boardBetaLinks)
    .leftJoin(
      dbSchema.boardClimbs,
      and(
        eq(dbSchema.boardClimbs.boardType, dbSchema.boardBetaLinks.boardType),
        eq(dbSchema.boardClimbs.uuid, dbSchema.boardBetaLinks.climbUuid),
        // The conflict message names the climb the video is already on. Narrow —
        // the caller must already hold that video URL — but a private wall's climb
        // name is not ours to put in an error. Null here just makes the message
        // generic.
        sprayClimbVisibilityCondition(
          { boardType: dbSchema.boardClimbs.boardType, layoutId: dbSchema.boardClimbs.layoutId },
          viewerUserId,
        ),
      ),
    )
    .where(eq(dbSchema.boardBetaLinks.videoIdentity, incomingVideoIdentity));

  // Scan every match before deciding. If the same video is attached to *both*
  // the selected climb and a different climb (from a prior race or data drift),
  // the saveTick path's `onSameClimbDup: 'skip'` would otherwise silently no-op
  // when a same-climb row happens to come back first — letting a known
  // cross-climb dup pass through. Cross-climb conflicts must always win.
  let sawSameClimb = false;
  for (const entry of existingLinks) {
    if (entry.boardType === boardType && entry.climbUuid === selectedClimbUuid) {
      sawSameClimb = true;
      continue;
    }
    return { kind: 'cross-climb', climbName: entry.climbName ?? 'another climb', existingBoardType: entry.boardType };
  }
  if (sawSameClimb) {
    return { kind: 'same-climb' };
  }
  return { kind: 'none' };
}

/**
 * Did an admin take this video off, here or everywhere? The read rule
 * (`betaLinkShownCondition`) would hide a new row anyway, so this is only to tell
 * people: whoever adds the link, who would otherwise see it vanish, and whoever
 * reported it.
 */
export async function findCoveringRemoval(
  boardType: string,
  climbUuid: string,
  videoUrl: string,
  executor: Pick<typeof db, 'select'> = db,
): Promise<'every-climb' | 'this-climb' | null> {
  const { betaLinkRemovals } = dbSchema;
  const removals = await executor
    .select({ reason: betaLinkRemovals.reason })
    .from(betaLinkRemovals)
    .where(
      and(
        eq(betaLinkRemovals.videoIdentity, betaLinkIdentity(videoUrl)),
        or(
          ne(betaLinkRemovals.reason, 'NOT_THE_CLIMB'),
          and(eq(betaLinkRemovals.boardType, boardType), eq(betaLinkRemovals.climbUuid, climbUuid)),
        ),
      ),
    );
  if (removals.length === 0) {
    return null;
  }
  return removals.some(({ reason }) => reason !== 'NOT_THE_CLIMB') ? 'every-climb' : 'this-climb';
}

// Apps show these words as they are.
const takenOffError = (reach: 'every-climb' | 'this-climb'): GraphQLError =>
  reach === 'every-climb'
    ? new GraphQLError("We took this video off Boardsesh, so it can't go on a climb.", {
        extensions: { code: 'BETA_LINK_TAKEN_OFF' },
      })
    : new GraphQLError("This video doesn't show this climb, so we took it off. Add it to the climb it shows.", {
        extensions: { code: 'BETA_LINK_NOT_THIS_CLIMB' },
      });

const SAME_CLIMB_DUP_MESSAGE = 'We already have this video linked for this climb. Try a different post or reel.';
const crossClimbDupMessage = (
  otherClimbName: string,
  existingBoardType: string,
  requestedBoardType: string,
): string => {
  if (existingBoardType !== requestedBoardType) {
    return `This video is already attached to "${otherClimbName}" on a different board. A video can only belong to one climb across all boards — please post a separate clip for this climb.`;
  }
  return `This video is already attached to "${otherClimbName}". Multi-climb videos are hard to navigate - please post a separate clip for this climb and share that one instead.`;
};

type EnrichedBetaInsert = {
  thumbnail: string | null;
  foreignUsername: string | null;
};

async function enrichInstagramBetaInsert(metadata: InstagramPageMetadata): Promise<EnrichedBetaInsert> {
  const foreignUsername = metadata.username;

  if (!isS3Configured() || !metadata.imageUrl) {
    return { thumbnail: null, foreignUsername };
  }

  const mediaId = metadata.mediaId;
  if (!mediaId) {
    return { thumbnail: null, foreignUsername };
  }

  // Note: this S3 write happens before the boardseshTicks/boardBetaLinks
  // insert in saveTick. If that subsequent transaction rolls back (bad
  // sessionId, DB hiccup, dup conflict that we don't surface), the S3
  // object is orphaned. Acceptable trade-off: the cache key is the IG
  // media ID, so any future attach for the same post idempotently reuses
  // the existing object — orphans aren't duplicated, they just sit at a
  // few KB each indexed by media ID. If this becomes meaningful a
  // periodic GC keyed on `boardBetaLinks.thumbnail` could sweep them.
  const cached = await cacheInstagramThumbnail(mediaId, metadata.imageUrl);
  return { thumbnail: cached, foreignUsername };
}

export type BetaLinkInsertPlan =
  // Insert the row. For non-Instagram URLs (TikTok et al.) the enrichment
  // fields are null — the read-time resolver will fill them in lazily.
  | { action: 'insert'; thumbnail: string | null; foreignUsername: string | null }
  // The canonical video is already attached to *this* climb, or an admin took it
  // off. saveTick treats both as a silent skip (the user logged a climb; the video
  // URL is incidental, and a log never fails over it). attachBetaLink should pass
  // `onSameClimbDup: 'throw'` and never observe this case.
  | { action: 'skip-existing' }
  // The caller never had a URL to attach (e.g. saveTick on `attempt` status,
  // or saveTick without `videoUrl`). Distinct from `skip-existing` so the
  // call site can differentiate "we deliberately skipped a dup" from "there
  // was nothing to do" — and so a future refactor that drops the
  // attachedVideoUrl guard doesn't silently start dropping legitimate
  // inserts.
  | { action: 'no-url' };

export type ValidateAndEnrichOptions = {
  // Decides whether a same-climb video duplicate, or a video that an admin took
  // off, is fatal (attachBetaLink) or a silent skip (saveTick).
  onSameClimbDup: 'throw' | 'skip';
  // Decides what happens when the same video is attached to a *different board
  // type* (e.g. the video is on a Kilter climb and saveTick is for a Tension
  // climb). video_identity is global, so a cross-board conflict can occur even
  // when the user is legitimately attaching beta for a completely different
  // climb. saveTick passes 'skip' because the video URL is incidental; the
  // tick itself is still valid. attachBetaLink passes 'throw' (the default)
  // because the user explicitly chose this URL.
  onCrossBoardDup?: 'throw' | 'skip';
};

// Single gated entrypoint for write-time beta-link validation. Steps:
//   1. Apply the per-user rate limit on beta-link writes — 30/min, well above
//      legitimate use, well below what would let a caller spam writes or
//      probe video existence at scale via the dedup query below.
//      The limit gates the DB probe, the outbound IG fetch, AND non-IG
//      (TikTok et al.) write paths so every beta-link attach burns budget.
//   2. Refuse a video that an admin took off, here or everywhere. It goes before
//      the dedup check: the row it was on is still there, and "already attached"
//      would name a climb where nobody sees it.
//   3. Run the cross-climb dedup check. Cross-climb dup -> friendly error
//      via InstagramBetaValidationError. Same-climb dup -> branch on the
//      caller's `onSameClimbDup`.
//   4. Non-Instagram URLs (TikTok, etc.) return `action: 'insert'` with null
//      enrichment after dedup — the read-time `betaLinks` resolver enriches
//      them lazily.
//   5. Fetch the canonical post page, validate it's public + the caption
//      mentions the climb name.
//   6. Eagerly cache the thumbnail to S3 if configured (best-effort; the
//      read resolver still has the lazy fallback).
//
// Exported for testing.
export async function validateAndEnrichBetaLinkInsert(
  ctx: ConnectionContext,
  boardType: string,
  climbUuid: string,
  url: string,
  options: ValidateAndEnrichOptions,
): Promise<BetaLinkInsertPlan> {
  // Rate limit BEFORE branching on platform so TikTok / future non-IG
  // platforms get the same write-budget as IG. Also runs before the dedup
  // probe so an authenticated caller can't enumerate "is this video
  // attached anywhere?" by watching the error variant (cross-climb vs
  // same-climb vs none) without consuming budget. See review of PR #1745.
  await applyRateLimit(ctx, 30, 'beta-link-validation');

  const removalReach = await findCoveringRemoval(boardType, climbUuid, url);
  if (removalReach) {
    if (options.onSameClimbDup === 'throw') {
      throw takenOffError(removalReach);
    }
    return { action: 'skip-existing' };
  }

  const conflict = await findBetaLinkIdentityConflict(boardType, climbUuid, url, ctx.userId);
  if (conflict.kind === 'cross-climb') {
    const isCrossBoard = conflict.existingBoardType !== boardType;
    if (isCrossBoard && (options.onCrossBoardDup ?? 'throw') === 'skip') {
      return { action: 'skip-existing' };
    }
    throw new InstagramBetaValidationError(
      crossClimbDupMessage(conflict.climbName, conflict.existingBoardType, boardType),
    );
  }
  if (conflict.kind === 'same-climb') {
    if (options.onSameClimbDup === 'throw') {
      throw new InstagramBetaValidationError(SAME_CLIMB_DUP_MESSAGE);
    }
    return { action: 'skip-existing' };
  }

  if (!isInstagramUrl(url)) {
    return { action: 'insert', thumbnail: null, foreignUsername: null };
  }

  const metadata = await validateInstagramBetaLink(url);
  const enriched = await enrichInstagramBetaInsert(metadata);
  return { action: 'insert', thumbnail: enriched.thumbnail, foreignUsername: enriched.foreignUsername };
}

const videoColumns = (link: string, { thumbnail, foreignUsername }: EnrichedBetaInsert) => ({
  link,
  shortcode: getInstagramMediaId(link),
  videoIdentity: betaLinkIdentity(link),
  isListed: true,
  thumbnail,
  foreignUsername,
});
export type VideoColumns = ReturnType<typeof videoColumns>;
type LinkOnClimb = { boardType: string; climbUuid: string; link: string };

/**
 * What a new row says about its video, once it is sure that no admin took that off since
 * `validateAndEnrichBetaLinkInsert` looked. That can be seconds ago, because it asks
 * Instagram about the post. Nobody would see the row either way, but it would hold on to
 * its log, and keep the video off the climb it does show.
 *
 * The next answer about the video waits until `tx` ends, and then finds the row. Call this
 * before `tx` locks a row: whoever answers holds the same lock while they wait for some.
 */
export async function describeNewBetaLink(
  tx: DbTransaction,
  on: LinkOnClimb,
  enriched: EnrichedBetaInsert,
  onTakenOff: 'throw',
): Promise<VideoColumns>;
export async function describeNewBetaLink(
  tx: DbTransaction,
  on: LinkOnClimb,
  enriched: EnrichedBetaInsert,
  onTakenOff: 'skip',
): Promise<VideoColumns | null>;
export async function describeNewBetaLink(
  tx: DbTransaction,
  { boardType, climbUuid, link }: LinkOnClimb,
  enriched: EnrichedBetaInsert,
  onTakenOff: 'throw' | 'skip',
) {
  await lockReportsOfVideo(tx, betaLinkIdentity(link));
  const removalReach = await findCoveringRemoval(boardType, climbUuid, link, tx);
  if (removalReach && onTakenOff === 'throw') {
    throw takenOffError(removalReach);
  }
  return removalReach ? null : videoColumns(link, enriched);
}
