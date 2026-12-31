import { and, eq, inArray, ne, notExists } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm/alias';
import { GraphQLError } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import { findCanonicalClimbUuid } from '@boardsesh/db/queries';
import { betaLinkIdentity } from '@boardsesh/shared-schema';
import type { DbTransaction } from '../../../db/after-commit';
import { db } from '../../../db/client';
import { TickMutationSurfaceChangedError } from './tick-mutation-concurrency';

type LinkForLog = {
  boardType: string;
  climbUuid: string;
  angle?: number | null;
  tickUuid?: string | null;
  link?: string;
  /** The climber says it is their own video. */
  isOwnVideo?: boolean | null;
};

type BetaLinkTickContext = {
  tickUuid: string | null;
  boardId: number | null;
  angle: number | null;
};

const tickClimbAlias = aliasedTable(dbSchema.boardClimbAliases, 'beta_link_tick_climb_alias');
const inputClimbAlias = aliasedTable(dbSchema.boardClimbAliases, 'beta_link_input_climb_alias');

export async function resolveBetaLinkTickContext(
  input: LinkForLog,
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
      return { tickUuid: tick.uuid, boardId: tick.boardId, angle: tick.angle };
    }
    throw new GraphQLError('This tick already has a beta video linked', {
      extensions: { code: 'BETA_LINK_TICK_ALREADY_LINKED' },
    });
  }

  return { tickUuid: tick.uuid, boardId: tick.boardId, angle: tick.angle };
}

const { boardseshTicks: ticks, boardBetaLinks, boardClimbAliases, contentPrivacy } = dbSchema;

/**
 * The one send this climber has of the climb, at any angle, for a link of their own that came without a log. Null when there are
 * none or several, because nobody can tell which it is of. Null too when that send has a link, or when fewer people
 * may see the log than the link. Only its author can explicitly choose a restricted log.
 */
async function findOnlySend(
  tx: DbTransaction,
  { boardType, climbUuid }: LinkForLog,
  userId: string,
): Promise<string | null> {
  const canonicalUuid = (await findCanonicalClimbUuid(tx, boardType, climbUuid)) ?? climbUuid;
  const otherNames = await tx
    .select({ uuid: boardClimbAliases.aliasUuid })
    .from(boardClimbAliases)
    .where(and(eq(boardClimbAliases.boardType, boardType), eq(boardClimbAliases.canonicalUuid, canonicalUuid)));
  const sends = await tx
    .select({ uuid: ticks.uuid })
    .from(ticks)
    .where(
      and(
        eq(ticks.userId, userId),
        eq(ticks.boardType, boardType),
        inArray(ticks.climbUuid, [canonicalUuid, climbUuid, ...otherNames.map(({ uuid }) => uuid)]),
        ne(ticks.status, 'attempt'),
      ),
    );
  if (sends.length !== 1) {
    return null;
  }
  const [send] = await tx
    .select({ uuid: ticks.uuid })
    .from(ticks)
    .where(
      and(
        eq(ticks.uuid, sends[0].uuid),
        notExists(
          tx.select({ link: boardBetaLinks.link }).from(boardBetaLinks).where(eq(boardBetaLinks.tickUuid, ticks.uuid)),
        ),
        notExists(
          tx
            .select({ id: contentPrivacy.entityId })
            .from(contentPrivacy)
            .where(
              and(
                eq(contentPrivacy.entityType, 'tick'),
                eq(contentPrivacy.entityId, ticks.uuid),
                ne(contentPrivacy.audience, 'public'),
              ),
            ),
        ),
      ),
    );
  return send?.uuid ?? null;
}

/**
 * The log a new link goes on, locked until `tx` ends: the one it came with, or else, for their own video,
 * their only send of the climb. A link that nobody said that of can be of somebody else, and stays off their logs. The
 * angle is the one it came with, as far as it had one.
 */
export async function lockLogForLink(
  tx: DbTransaction,
  input: LinkForLog,
  userId: string,
): Promise<BetaLinkTickContext> {
  const onlySend = input.tickUuid || !input.isOwnVideo ? null : await findOnlySend(tx, input, userId);
  // They climbed that at whatever angle, so it is not compared.
  const wanted = onlySend === null ? input : { ...input, tickUuid: onlySend, angle: null };
  const context = await resolveBetaLinkTickContext(wanted, userId, tx);
  if (!context.tickUuid) {
    return context;
  }
  if (context.boardId !== null) {
    // Board-before-tick matches tick edits and merge. Ordinary deleted
    // boards retain historical beta attribution; merge tombstones do not.
    const [board] = await tx
      .select({ id: dbSchema.userBoards.id, mergedIntoBoardUuid: dbSchema.userBoards.mergedIntoBoardUuid })
      .from(dbSchema.userBoards)
      .where(eq(dbSchema.userBoards.id, context.boardId))
      .for('share')
      .limit(1);
    if (!board || board.mergedIntoBoardUuid) {
      throw new TickMutationSurfaceChangedError();
    }
  }
  const [lockedTick] = await tx
    .select({ boardId: ticks.boardId })
    .from(ticks)
    .where(eq(ticks.uuid, context.tickUuid))
    .for('share')
    .limit(1);
  if (!lockedTick || lockedTick.boardId !== context.boardId) {
    throw new TickMutationSurfaceChangedError();
  }
  const locked = await resolveBetaLinkTickContext(wanted, userId, tx);
  return { ...locked, angle: input.angle ?? locked.angle };
}
