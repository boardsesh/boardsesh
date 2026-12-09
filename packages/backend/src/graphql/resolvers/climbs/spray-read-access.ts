import { GraphQLError } from 'graphql';
import { and, eq, sql } from 'drizzle-orm';
import {
  sprayLayoutVisibilitySql,
  sprayReferenceClimbExistsCondition,
  sprayReferenceVisibilityCondition,
} from '@boardsesh/db/queries';
import { rowsFromResult } from '@boardsesh/db/client';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { esp32Controllers } from '@boardsesh/db/schema';
import { db, dbRead } from '../../../db/client';

/**
 * Read-side visibility for the climbs on a spray wall.
 *
 * A spray climb is an ordinary `board_climbs` row with `is_listed = true`, so every
 * predicate written for the eight catalogue boards reads it as public — and a
 * wall's `layout_id` comes out of a sequence, so it is guessable. Any read that
 * takes `boardType + layoutId` from a caller is therefore an enumeration of every
 * wall in the database unless it goes through here first.
 *
 * Two shapes, because the reads split two ways:
 *
 *  - a resolver that has already narrowed to ONE board type and layout calls
 *    {@link sprayLayoutIsReadable} and, when it answers false, returns an **empty
 *    page** — not an error, not a different shape, so a private wall's existence
 *    is not observable;
 *  - a query that spans board types (a user's climbs, an ascents feed) carries
 *    `sprayClimbVisibilityCondition` in its WHERE instead, which is a no-op on
 *    every other board type.
 *
 * The rule itself is the by-layout one — owner, gym member, or a public wall —
 * mirroring `viewerCanSeeSprayWallByLayout` in `../board/spray-walls.ts`.
 * `is_unlisted` is NOT an exemption: unlisted means reachable by uuid, and a layout
 * id is not a uuid.
 */

/**
 * How long a wall device's controller registration is trusted before it is read
 * again. Deleting a controller in Settings therefore cuts an open socket's
 * owner reads within this window, without a database read per pushed event.
 */
export const CONTROLLER_RECHECK_MS = 30_000;
const CONTROLLER_CHECK_CACHE_MAX = 5_000;
const controllerOwnerChecks = new Map<string, { ownerId: string | null; checkedAt: number }>();

/** Forget every cached controller check. Tests only. */
export function resetControllerOwnerChecksForTests(): void {
  controllerOwnerChecks.clear();
}

/**
 * The owner the connection's controller key belongs to RIGHT NOW: the owner
 * stamped at connect, but only while the same registration (id + key) still
 * exists and still names that owner. Cached per controller for
 * {@link CONTROLLER_RECHECK_MS}.
 */
async function currentControllerOwner(
  ctx: Pick<ConnectionContext, 'controllerId' | 'controllerApiKey' | 'controllerOwnerUserId'>,
): Promise<string | undefined> {
  const { controllerId, controllerApiKey, controllerOwnerUserId } = ctx;
  if (!controllerId || !controllerApiKey || !controllerOwnerUserId) {
    return undefined;
  }
  const now = Date.now();
  const cached = controllerOwnerChecks.get(controllerId);
  let ownerId: string | null;
  if (cached && now - cached.checkedAt < CONTROLLER_RECHECK_MS) {
    ownerId = cached.ownerId;
  } else {
    // The primary, not the replica: a deletion must be seen as soon as it lands.
    const [registration] = await db
      .select({ userId: esp32Controllers.userId })
      .from(esp32Controllers)
      .where(and(eq(esp32Controllers.id, controllerId), eq(esp32Controllers.apiKey, controllerApiKey)))
      .limit(1);
    ownerId = registration?.userId ?? null;
    if (controllerOwnerChecks.size >= CONTROLLER_CHECK_CACHE_MAX) {
      const oldest = controllerOwnerChecks.keys().next().value;
      if (oldest !== undefined) {
        controllerOwnerChecks.delete(oldest);
      }
    }
    controllerOwnerChecks.delete(controllerId);
    controllerOwnerChecks.set(controllerId, { ownerId, checkedAt: now });
  }
  return ownerId === controllerOwnerUserId ? ownerId : undefined;
}

/**
 * The user whose READ access this connection carries for ONE board: the
 * signed-in user; or, for a socket that presented a controller API key, the
 * key's owner, but only on a board that owner OWNS and only while the
 * registration still exists. Anything else reads as signed out.
 *
 * Exists for wall devices. An ESP32 controller or an external projector
 * (`docs/boards/wall-devices.md`) connects with `connectionParams.controllerApiKey`
 * instead of a user token, and has to see the climbs on its owner's private
 * spray wall. Setting `ctx.userId` for it would also hand the key every mutation,
 * the queue, the account and anything else keyed on a signed-in user, so the
 * owner travels in its own field (`controllerOwnerUserId`). Ownership is the
 * whole grant: a board the owner merely follows, was invited to, or sees as a
 * gym member stays at the signed-out reading, so a key opens exactly the
 * boards `controllerBoards` lists.
 *
 * Honoured only by the `boardNowPlaying` access gates and the climb-content half
 * of its redaction, its backfill reads (`boardRecentClimbs`,
 * `boardRecentHistory`), and the `sprayWall` / `sprayWallRenderData` visibility
 * check. Use it ONLY for "may this caller read this board's climbs and holds".
 * Anything that writes, stamps membership, names other climbers, projects
 * owner-only fields, starts work on the owner's behalf, or picks a rate-limit
 * bucket keeps reading `ctx.userId`.
 */
export async function readViewerIdForBoard(
  ctx: Pick<ConnectionContext, 'userId' | 'controllerId' | 'controllerApiKey' | 'controllerOwnerUserId'>,
  board: { ownerId: string } | null | undefined,
): Promise<string | undefined> {
  if (ctx.userId) {
    return ctx.userId;
  }
  if (!board || !ctx.controllerOwnerUserId || board.ownerId !== ctx.controllerOwnerUserId) {
    return undefined;
  }
  return currentControllerOwner(ctx);
}

/**
 * True only for spray. Exported because call sites **must** short-circuit on it:
 *
 *     if (isSprayBoardType(boardType) && !(await sprayLayoutIsReadable(...))) return [];
 *
 * written that way, not as a bare `await`, so the eight catalogue boards pay
 * nothing — not even the microtask an `async` call costs. That is not premature
 * tuning: `recentBetaLinks` starts a single-flight CTE synchronously and its
 * concurrency tests assert the dedupe by counting calls before any await, so a
 * microtask ahead of it changes observable behaviour on the hot path.
 */
export function isSprayBoardType(boardType: string | null | undefined): boolean {
  return boardType === 'spray';
}

/**
 * Whether this caller may read the climbs on the wall at `layoutId`.
 *
 * Answers true immediately for a non-spray board type — the cheap path, and the
 * reason every call site can be unconditional. One round trip for spray.
 *
 * Pass `userId` as null/undefined for an anonymous reader; anything reachable
 * without signing in MUST pass null rather than a hopeful value.
 */
export async function sprayLayoutIsReadable(
  boardType: string | null | undefined,
  layoutId: number | null | undefined,
  userId: string | null | undefined,
): Promise<boolean> {
  if (!isSprayBoardType(boardType)) {
    return true;
  }
  // A spray read with no layout id cannot be scoped to a wall, so there is no wall
  // whose visibility could permit it.
  if (layoutId == null || !Number.isFinite(layoutId)) {
    return false;
  }

  const rows = rowsFromResult<{ visible: boolean }>(
    await dbRead.execute(sprayLayoutVisibilitySql(Number(layoutId), userId ?? null)),
  );
  return rows[0]?.visible === true;
}

/**
 * Throwing form for the board-presence reads, which resolve a board by its numeric
 * `user_boards.id` rather than a layout id.
 *
 * `assertAnonReadableBoard` returns early for ANY authenticated caller — its
 * docblock says the history feed is "intentionally public… no membership check" —
 * which is a defensible rule for a catalogue board someone else owns and the wrong
 * one for a photograph of a stranger's garage. Board ids are small integers, so
 * without this a signed-in caller could walk them and read a private wall's send
 * log: climb names, frames and grades.
 *
 * Reports "Board not found", the same message and code the anonymous gate uses, so
 * the two are indistinguishable.
 */
export async function assertSprayBoardIsReadable(
  board: { boardType: string; layoutId: number | string },
  viewerUserId: string | null | undefined,
  wallUuid?: string | null,
  executor: Pick<typeof dbRead, 'execute'> = dbRead,
): Promise<void> {
  if (!isSprayBoardType(board.boardType)) {
    return;
  }
  if (
    await sprayLayoutIsReadableWithCapability(board.boardType, Number(board.layoutId), viewerUserId, wallUuid, executor)
  ) {
    return;
  }
  throw new GraphQLError('Board not found', { extensions: { code: 'NOT_FOUND' } });
}

/**
 * The layout rule with the wall's UUID accepted as a CAPABILITY, for the reads a
 * link-holder is supposed to be able to make.
 *
 * `saveClimb` takes the wall uuid as proof of the right to SET on an unlisted wall
 * — that is what "unlisted" means, and `sprayWall(uuid)` opens one — but every
 * read gate is by LAYOUT, which has no unlisted exemption. So a climber handed a
 * link could set climbs on the wall and then never list them: the wall rendered,
 * their own climb did not come back from `searchClimbs`, and there was no way in
 * the API to see what was on the wall.
 *
 * The uuid has to name THIS layout. The shared SQL visibility predicate reads
 * the current resource policy and wall state, so a PRIVATE or admin-hidden wall
 * does not open merely because a caller still holds its UUID.
 *
 * Falls through to the plain by-layout answer whenever no uuid is presented, so a
 * caller can pass the field through unconditionally.
 */
export async function sprayLayoutIsReadableWithCapability(
  boardType: string | null | undefined,
  layoutId: number | null | undefined,
  userId: string | null | undefined,
  wallUuid: string | null | undefined,
  executor: Pick<typeof dbRead, 'execute'> = dbRead,
): Promise<boolean> {
  if (!isSprayBoardType(boardType)) {
    return true;
  }
  if (layoutId == null || !Number.isFinite(layoutId)) {
    return false;
  }

  // One current-policy query binds a presented UUID to this layout and still
  // checks hidden/deleted walls, revoked grants, and modern Unlisted settings.
  // Numeric layout IDs and absent UUIDs retain the no-link reading.
  const rows = rowsFromResult<{ visible: boolean }>(
    await executor.execute(sprayLayoutVisibilitySql(Number(layoutId), userId ?? null, wallUuid)),
  );
  return rows[0]?.visible === true;
}

/**
 * Whether this caller may read the climbs on a spray channel RIGHT NOW, for the
 * subscriptions — which check visibility once, at subscribe, and then hold the
 * socket open for as long as the client likes.
 *
 * A wall going private, or a gym membership being revoked, has to end a stream that
 * is already running: otherwise the flip only stops NEW subscribers and the client
 * that was watching keeps receiving climb names, frames and grades. Returns null
 * for every non-spray channel so the emit path pays nothing at all — not even the
 * microtask an `async` call costs — and the call site reads:
 *
 *     const gate = sprayStreamGate(boardType, layoutId, ctx.userId);
 *     for await (const event of iterator) {
 *       if (gate && !(await gate())) return;
 *       yield event;
 *     }
 *
 * Ending the iterator is the subscription's "empty page": the client sees a normal
 * completion rather than an error naming a wall it may not see.
 */
export function sprayStreamGate(
  boardType: string | null | undefined,
  layoutId: number | null | undefined,
  userId: string | null | undefined,
  wallUuid?: string | null,
  executor: Pick<typeof dbRead, 'execute'> = dbRead,
): (() => Promise<boolean>) | null {
  if (!isSprayBoardType(boardType)) {
    return null;
  }
  return () => sprayLayoutIsReadableWithCapability(boardType, layoutId, userId, wallUuid, executor);
}

/**
 * The wall rule for a `user_boards` ROW, for the board readers that resolve a
 * wall without ever going through `sprayWall*`.
 *
 * `board(boardUuid)` and `boardBySlug(slug)` deliberately let ANY signed-in
 * climber open a private board by a direct link — "direct private-board links
 * keep working for signed-in climbers" — because a private Kilter board is a
 * piece of gym furniture whose name gives nothing away. A spray wall is a
 * photograph of somebody's living room, it is **private by default** (inverted
 * from every other board type), and its row carries the wall's name and its
 * location. So those two readers need the wall's own rule, and they need the two
 * halves of it separately:
 *
 *  - `'capability'` — the caller presented the wall's uuid, an unguessable
 *    122-bit token, so an UNLISTED wall opens up. Mirrors `sprayWall(uuid)` and
 *    `viewerCanSeeSprayWall`.
 *  - `'enumerable'` — the caller presented a guessable key. A slug is derived
 *    from the wall's NAME, so it is a guess, not a capability. Mirrors
 *    `sprayWallByLayout` and `viewerCanSeeSprayWallByLayout`: no unlisted
 *    exemption.
 *
 * Answers true for every non-spray board, so the call site needs no branch.
 * A refused wall must be reported as the caller's "not found", never as an
 * error of its own — otherwise the response is an oracle.
 */
type SprayBoardRow = { boardType: string; layoutId: number | null };
/** The `'capability'` reading presents the row's own uuid, so the row must carry it. */
export async function sprayBoardRowIsReadable(
  board: SprayBoardRow & { uuid: string },
  viewerUserId: string | null | undefined,
  lookupKey: 'capability' | 'enumerable',
  executor?: Pick<typeof dbRead, 'execute'>,
): Promise<boolean>;
export async function sprayBoardRowIsReadable(
  board: SprayBoardRow,
  viewerUserId: string | null | undefined,
  lookupKey: 'enumerable',
  executor?: Pick<typeof dbRead, 'execute'>,
): Promise<boolean>;
export async function sprayBoardRowIsReadable(
  board: SprayBoardRow & { uuid?: string },
  viewerUserId: string | null | undefined,
  lookupKey: 'capability' | 'enumerable',
  executor: Pick<typeof dbRead, 'execute'> = dbRead,
): Promise<boolean> {
  return sprayLayoutIsReadableWithCapability(
    board.boardType,
    board.layoutId,
    viewerUserId,
    lookupKey === 'capability' ? board.uuid : null,
    executor,
  );
}

/**
 * Whether the viewer may reach the climb behind a bare CLIMB UUID, for the
 * readers that hold a reference to a climb and never join `board_climbs` at all
 * — a comment thread, the proposals on a climb.
 *
 * Phrased through {@link sprayReferenceVisibilityCondition}, so it is the same
 * "there is no INVISIBLE spray climb behind this reference" rule the reference
 * queries carry in their WHERE, and so a reference whose climb row is missing
 * survives. Answers true for every non-spray climb, so a call site needs no
 * board-type branch — and the caller must answer an unreadable climb with its
 * own EMPTY PAGE, never an error.
 *
 * `executor` defaults to the read replica. A caller that has just read the climb
 * row from the PRIMARY must pass the primary here too. The rule answers "visible"
 * when there is no climb row, so a climb the primary has and the replica does not
 * have yet (created inside the replication lag) would otherwise pass for a
 * reference to nothing and open up whatever the caller reads next.
 */
export async function sprayClimbUuidIsReadable(
  climbUuid: string,
  viewerUserId: string | null | undefined,
  executor: Pick<typeof dbRead, 'execute'> = dbRead,
): Promise<boolean> {
  const rows = rowsFromResult<{ visible: boolean }>(
    await executor.execute(
      sql`SELECT ${sprayReferenceVisibilityCondition(
        { boardType: sql`'spray'`, climbUuid: sql`${climbUuid}` },
        viewerUserId ?? null,
      )} AS visible`,
    ),
  );
  return rows[0]?.visible === true;
}

/**
 * The same question for a PROPOSAL uuid, for the comment threads hung off one.
 *
 * A `hide` proposal persists its reason as a comment with
 * `entity_type = 'proposal'` (`social/proposals/mutations.ts`), so the thread on
 * a proposal is prose about a climb — written by someone who could see it, read
 * by anyone holding the proposal uuid. The proposal names its climb, so the
 * wall's rule reaches it one hop away.
 *
 * True for a proposal that does not exist and for one on any other board type,
 * so the caller needs no branch beyond the entity type. False for a spray
 * proposal whose climb row has been hard-deleted: the proposal carries its own
 * board type, so this fails closed without guessing (#5981).
 */
export async function sprayProposalUuidIsReadable(
  proposalUuid: string,
  viewerUserId: string | null | undefined,
): Promise<boolean> {
  const rows = rowsFromResult<{ visible: boolean }>(
    await dbRead.execute(
      sql`SELECT NOT EXISTS (
        SELECT 1
        FROM climb_proposals cp
        WHERE cp.uuid = ${proposalUuid}
          AND NOT (
            ${sprayReferenceVisibilityCondition(
              { boardType: sql`cp.board_type`, climbUuid: sql`cp.climb_uuid` },
              viewerUserId ?? null,
            )}
            AND ${sprayReferenceClimbExistsCondition({ boardType: sql`cp.board_type`, climbUuid: sql`cp.climb_uuid` })}
          )
      ) AS visible`,
    ),
  );
  return rows[0]?.visible === true;
}

/**
 * Whether a spray climb's `board_climbs` row still exists, for a caller that
 * already KNOWS the board type is spray.
 *
 * {@link sprayClimbUuidIsReadable} answers true when there is no climb row, and
 * a spray climb row does go: `deleteDraftClimb` and account deletion hard-delete
 * a draft and leave the proposals that named it. With no climb there is no wall
 * to check, so the caller answers its empty page (#5981).
 *
 * A separate function rather than an option on `sprayClimbUuidIsReadable`, so
 * that function's signature stays as it is. Reads the replica, like its
 * neighbours: a climb created inside the replication lag answers false here,
 * so its proposals read as empty until the replica has the row.
 *
 * Never call it for a climb whose board type is unknown (a comment thread):
 * every thread on a catalogue board's missing climb would go empty.
 */
export async function sprayClimbRowExists(climbUuid: string): Promise<boolean> {
  const rows = rowsFromResult<{ present: boolean }>(
    await dbRead.execute(
      sql`SELECT ${sprayReferenceClimbExistsCondition({ boardType: sql`'spray'`, climbUuid: sql`${climbUuid}` })} AS present`,
    ),
  );
  return rows[0]?.present === true;
}
