import { and, eq } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm/alias';
import { GraphQLError } from 'graphql';
import { betaLinkIdentity, type ConnectionContext } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { AttachBetaLinkInputSchema } from '../../../validation/schemas';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { getInstagramMediaId, normalizeBetaVideoUrl } from '../../../lib/instagram-meta';
import { setContentPrivacy, betaPrivacyEntityId } from '../../../services/privacy';
import { invalidateRecentBetaLinksCache } from '../beta-videos/queries';
import { logger } from '../../../utils/logger';
import { validateAndEnrichBetaLinkInsert, type BetaLinkInsertPlan } from './beta-link-validation';
import { retryTickMutationOnChangedSurface, TickMutationSurfaceChangedError } from './mutation-surface';
import { InstagramBetaValidationError } from '../../../utils/instagram-beta-validation';

type BetaLinkTickContext = {
  tickUuid: string | null;
  boardId: number | null;
  angle: number | null;
  alreadyAttached?: boolean;
};

const tickClimbAlias = aliasedTable(dbSchema.boardClimbAliases, 'beta_link_tick_climb_alias');
const inputClimbAlias = aliasedTable(dbSchema.boardClimbAliases, 'beta_link_input_climb_alias');

export async function resolveBetaLinkTickContext(
  input: { boardType: string; climbUuid: string; angle?: number | null; tickUuid?: string | null; link?: string },
  userId: string,
  executor: Pick<typeof db, 'select'> = db,
): Promise<BetaLinkTickContext> {
  if (!input.tickUuid) {
    return { tickUuid: null, boardId: null, angle: input.angle ?? null };
  }

  const [tick] = await executor
    .select({
      uuid: dbSchema.boardseshTicks.uuid,
      userId: dbSchema.boardseshTicks.userId,
      boardType: dbSchema.boardseshTicks.boardType,
      climbUuid: dbSchema.boardseshTicks.climbUuid,
      canonicalClimbUuid: tickClimbAlias.canonicalUuid,
      inputCanonicalClimbUuid: inputClimbAlias.canonicalUuid,
      angle: dbSchema.boardseshTicks.angle,
      status: dbSchema.boardseshTicks.status,
      boardId: dbSchema.boardseshTicks.boardId,
    })
    .from(dbSchema.boardseshTicks)
    .leftJoin(
      tickClimbAlias,
      and(
        eq(tickClimbAlias.boardType, dbSchema.boardseshTicks.boardType),
        eq(tickClimbAlias.aliasUuid, dbSchema.boardseshTicks.climbUuid),
      ),
    )
    .leftJoin(
      inputClimbAlias,
      and(eq(inputClimbAlias.boardType, input.boardType), eq(inputClimbAlias.aliasUuid, input.climbUuid)),
    )
    .where(eq(dbSchema.boardseshTicks.uuid, input.tickUuid))
    .limit(1);

  if (!tick) {
    throw new GraphQLError('Tick not found', { extensions: { code: 'TICK_NOT_FOUND' } });
  }
  if (tick.userId !== userId) {
    throw new GraphQLError('You can only attach beta to your own ticks', { extensions: { code: 'FORBIDDEN' } });
  }
  if (tick.status === 'attempt') {
    throw new GraphQLError('Beta videos can only be attached to sends or flashes', {
      extensions: { code: 'BETA_LINK_TICK_NOT_ASCENT' },
    });
  }
  if (tick.boardType !== input.boardType) {
    throw new GraphQLError('The selected tick is for a different board type', {
      extensions: { code: 'BETA_LINK_TICK_MISMATCH' },
    });
  }

  const canonicalTickClimbUuid = tick.canonicalClimbUuid ?? tick.climbUuid;
  const canonicalInputClimbUuid = tick.inputCanonicalClimbUuid ?? input.climbUuid;
  if (canonicalTickClimbUuid !== canonicalInputClimbUuid) {
    throw new GraphQLError('The selected tick is for a different climb', {
      extensions: { code: 'BETA_LINK_TICK_MISMATCH' },
    });
  }
  if (input.angle != null && input.angle !== tick.angle) {
    throw new GraphQLError('The selected tick is for a different angle', {
      extensions: { code: 'BETA_LINK_TICK_MISMATCH' },
    });
  }

  const [existingTickBetaLink] = await executor
    .select({ link: dbSchema.boardBetaLinks.link })
    .from(dbSchema.boardBetaLinks)
    .where(eq(dbSchema.boardBetaLinks.tickUuid, tick.uuid))
    .limit(1);
  if (existingTickBetaLink) {
    // Idempotency: if the same canonical video is being re-submitted for the
    // same tick (e.g. mobile retry after a network blip), treat it as a
    // no-op success. A different video URL on an already-linked tick is
    // a genuine conflict and still throws.
    if (input.link && betaLinkIdentity(input.link) === betaLinkIdentity(existingTickBetaLink.link)) {
      return { tickUuid: tick.uuid, boardId: tick.boardId, angle: tick.angle, alreadyAttached: true };
    }
    throw new GraphQLError('Each ascent can have one beta video. Choose another ascent or log a new one.', {
      extensions: { code: 'BETA_LINK_TICK_ALREADY_LINKED' },
    });
  }

  return { tickUuid: tick.uuid, boardId: tick.boardId, angle: tick.angle };
}

/**
 * Attach an Instagram or TikTok video as beta for a climb.
 * Legacy clients can attach without a tick UUID; video deduplication still applies.
 * When tickUuid is supplied, re-submitting the same canonical video for the
 * same tick is also idempotent. Submitting a *different* video for an
 * already-linked tick throws BETA_LINK_TICK_ALREADY_LINKED.
 */
export const attachBetaLink = async (
  _: unknown,
  { input }: { input: unknown },
  ctx: ConnectionContext,
): Promise<boolean> => {
  requireAuthenticated(ctx);

  const validated = validateInput(AttachBetaLinkInputSchema, input, 'input');
  // Strip Instagram share-attribution params (`?igsh=...`) before the dedup
  // probe and insert so the stored `link` opens straight to the reel.
  const normalizedLink = normalizeBetaVideoUrl(validated.link);
  const userId = ctx.userId!;
  const now = new Date().toISOString();

  // Each attachBetaLink call burns 2 rate-limit tokens (effective ceiling:
  // 15 link-attaches/min per user, not 30):
  //   1. Here — gates the tick-context DB probe so an authenticated caller
  //      cannot enumerate tick UUIDs for free by watching which error code
  //      comes back (TICK_NOT_FOUND vs FORBIDDEN vs BETA_LINK_TICK_MISMATCH).
  //   2. Inside validateAndEnrichBetaLinkInsert — gates the cross-climb dedup
  //      probe and the outbound IG validation fetch.
  // Both burns are intentional. 15 link-attaches/min is well above legitimate
  // use; the two-token cost is a side effect of the gating architecture, not
  // a deliberate rate ceiling, but 15/min is still the effective limit.
  await applyRateLimit(ctx, 30, 'beta-link-validation');
  const initialContext = await resolveBetaLinkTickContext({ ...validated, link: normalizedLink }, userId);
  if (initialContext.alreadyAttached) {
    return true;
  }

  // Validation runs first — it's an outbound HTTP fetch we don't want to
  // hold a DB connection open for. attachBetaLink is a deliberate user
  // action so a same-climb video dup is fatal (the user gets the
  // friendly "already linked" message); cross-climb dup is also fatal.
  // The catch on the insert covers the rare case where validation passed
  // but the write fails (constraint, connection drop), surfacing an
  // explicit error rather than a generic toast.
  let betaPlan: BetaLinkInsertPlan;
  try {
    betaPlan = await validateAndEnrichBetaLinkInsert(ctx, validated.boardType, validated.climbUuid, normalizedLink, {
      onSameClimbDup: 'throw',
    });
  } catch (error) {
    // A previous attempt may commit between the initial context read and the
    // duplicate probe. Recheck its authorized tick before rejecting that retry.
    if (error instanceof InstagramBetaValidationError && validated.tickUuid) {
      const currentContext = await resolveBetaLinkTickContext({ ...validated, link: normalizedLink }, userId);
      if (currentContext.alreadyAttached) {
        return true;
      }
    }
    throw error;
  }
  // With onSameClimbDup: 'throw' the helper either returns 'insert' or
  // throws. Asserting here keeps the type narrowing honest.
  if (betaPlan.action !== 'insert') {
    throw new GraphQLError('Unexpected beta-link plan for attachBetaLink', {
      extensions: { code: 'BETA_LINK_INTERNAL' },
    });
  }

  try {
    await retryTickMutationOnChangedSurface(() =>
      db.transaction(async (tx) => {
        // The validation fetch deliberately held no database locks. Its tick
        // may now belong to the merge survivor, so derive the context again.
        let tickContext = await resolveBetaLinkTickContext({ ...validated, link: normalizedLink }, userId, tx);
        if (tickContext.tickUuid) {
          if (tickContext.boardId !== null) {
            // Board-before-tick matches tick edits and merge. Ordinary deleted
            // boards retain historical beta attribution; merge tombstones do not.
            const [board] = await tx
              .select({ id: dbSchema.userBoards.id, mergedIntoBoardUuid: dbSchema.userBoards.mergedIntoBoardUuid })
              .from(dbSchema.userBoards)
              .where(eq(dbSchema.userBoards.id, tickContext.boardId))
              .for('share')
              .limit(1);
            if (!board || board.mergedIntoBoardUuid) {
              throw new TickMutationSurfaceChangedError();
            }
          }
          const [lockedTick] = await tx
            .select({ boardId: dbSchema.boardseshTicks.boardId })
            .from(dbSchema.boardseshTicks)
            .where(eq(dbSchema.boardseshTicks.uuid, tickContext.tickUuid))
            .for('share')
            .limit(1);
          if (!lockedTick || lockedTick.boardId !== tickContext.boardId) {
            throw new TickMutationSurfaceChangedError();
          }
          tickContext = await resolveBetaLinkTickContext({ ...validated, link: normalizedLink }, userId, tx);
        }
        if (tickContext.alreadyAttached) {
          return;
        }
        const [inserted] = await tx
          .insert(dbSchema.boardBetaLinks)
          .values({
            boardType: validated.boardType,
            climbUuid: validated.climbUuid,
            link: normalizedLink,
            shortcode: getInstagramMediaId(normalizedLink),
            videoIdentity: betaLinkIdentity(normalizedLink),
            tickUuid: tickContext.tickUuid,
            boardId: tickContext.boardId,
            angle: tickContext.angle,
            isListed: true,
            thumbnail: betaPlan.thumbnail,
            foreignUsername: betaPlan.foreignUsername,
            createdAt: now,
            createdByUserId: userId,
          })
          .onConflictDoNothing()
          .returning({ link: dbSchema.boardBetaLinks.link });
        if (!inserted) {
          // The unique indexes decide races after the remote validation. A
          // winning retry of this exact attachment is success; every other
          // conflict must stay visible instead of pretending the video saved.
          const currentContext = await resolveBetaLinkTickContext({ ...validated, link: normalizedLink }, userId, tx);
          if (currentContext.alreadyAttached) {
            return;
          }
          throw new InstagramBetaValidationError(
            'This video is already attached to an ascent. Share a different video for this ascent.',
          );
        }
        if (inserted && validated.privacy) {
          await setContentPrivacy(
            tx,
            userId,
            'beta',
            betaPrivacyEntityId(validated.boardType, validated.climbUuid, normalizedLink),
            validated.privacy.audience,
            validated.privacy.privacyRevision,
          );
        }
      }),
    );
  } catch (err) {
    if (err instanceof GraphQLError) {
      throw err;
    }
    logger.error('[attachBetaLink] insert failed after validation passed:', err);
    throw new GraphQLError("Couldn't save the beta link. Please try again.", {
      extensions: { code: 'BETA_LINK_INSERT_FAILED' },
    });
  }

  // Bust the home-strip cache so this new link surfaces on the next read
  // instead of waiting for the 24h TTL. Fire-and-forget — never blocks
  // the mutation result on Redis.
  invalidateRecentBetaLinksCache().catch((err) => {
    logger.error('[attachBetaLink] recent-beta-links cache invalidation failed:', err);
  });

  return true;
};
