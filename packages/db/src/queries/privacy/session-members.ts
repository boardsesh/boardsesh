import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { notBlockedCondition } from './blocks';
import { resourceAccessCondition } from './resources';
import type { ViewerId } from './viewer';

/**
 * The author's own action on one exact board: a tick there, or a lit climb that
 * passed the durable dwell gate (`board_climb_events`). Given a session column,
 * only an action in that session counts; a NULL session (a row that belongs to
 * no live session) accepts an action in any session. `alias` keeps the two
 * subqueries' table names unique where several of these nest in one query.
 */
function authorActedOnBoardCondition(
  authorIdColumn: SQLWrapper,
  boardIdSql: SQL,
  sessionIdColumn: SQLWrapper | undefined,
  alias: 'identity_author' | 'anon_own_action',
): SQL<boolean> {
  const tick = sql.raw(`${alias}_tick`);
  const event = sql.raw(`${alias}_event`);
  const inSession = (table: SQL) =>
    sessionIdColumn ? sql`AND (${sessionIdColumn} IS NULL OR ${table}.session_id = ${sessionIdColumn})` : sql``;
  return sql<boolean>`(EXISTS (SELECT 1 FROM boardsesh_ticks ${tick}
      WHERE ${tick}.board_id = ${boardIdSql} AND ${tick}.user_id = ${authorIdColumn} ${inSession(tick)})
    OR EXISTS (SELECT 1 FROM board_climb_events ${event}
      WHERE ${event}.board_id = ${boardIdSql} AND ${event}.user_id = ${authorIdColumn} ${inSession(event)}))`;
}

/**
 * Names inside a restricted board may be shared with its current approved
 * members, except between two climbers when one blocks the other.
 */
export function restrictedBoardMemberIdentityCondition(
  authorIdColumn: SQLWrapper,
  boardIdColumn: SQLWrapper,
  viewerId: ViewerId,
  sessionIdColumn?: SQLWrapper,
): SQL<boolean> {
  if (!viewerId) {
    return sql<boolean>`false`;
  }
  return sql<boolean>`(EXISTS (SELECT 1 FROM user_boards identity_member_board
    LEFT JOIN resource_privacy identity_member_policy ON identity_member_policy.kind = 'board'
      AND identity_member_policy.resource_id = identity_member_board.uuid
    WHERE identity_member_board.id = (${boardIdColumn})::bigint AND identity_member_board.deleted_at IS NULL
      AND COALESCE(identity_member_policy.audience, CASE
        WHEN identity_member_board.owner_id = '00000000-0000-0000-0000-000000000000' THEN 'public'
        WHEN identity_member_board.is_unlisted THEN 'unlisted'
        WHEN identity_member_board.is_public THEN 'public' ELSE 'only_me' END) IN ('only_me', 'followers', 'invite_only')
      AND (identity_member_board.owner_id = ${viewerId} OR EXISTS (
        SELECT 1 FROM resource_grants identity_member_grant WHERE identity_member_grant.kind = 'board'
          AND identity_member_grant.resource_id = identity_member_board.uuid
          AND identity_member_grant.user_id = ${viewerId} AND identity_member_grant.status = 'approved'))
      AND ${resourceAccessCondition('board', sql`identity_member_board.uuid`, viewerId, { allowUnlistedLink: false })}
      AND ${authorActedOnBoardCondition(authorIdColumn, sql`identity_member_board.id`, sessionIdColumn, 'identity_author')})
    AND ${notBlockedCondition(authorIdColumn, viewerId)})`;
}

/**
 * Whether a climber shows as anonymous on a board-facing row (wall feed,
 * presence stats, leaderboard, live roster, Bluetooth holder) projected for
 * `boardIdColumn`: they chose to stay anonymous on boards they don't own, they
 * don't own this one, and the viewer is not them. Read-time only, so it is
 * retroactive and reversible: rows and counts keep the climber. It fails
 * closed: a board that no longer exists, a board the app made only to climb on
 * someone else's wall (`is_owned = false`), or none at all (a live session
 * nothing places on a board yet), is not theirs. Never NULL, so `NOT` of it is
 * safe.
 *
 * In a live session (`sessionIdColumn`) owning the board is not enough: any
 * member can move a session onto someone's public board. The owner is named
 * there only after their own tick or durable lit climb on that board in that
 * session, the same evidence the restricted-board member exception asks for.
 */
export function anonymousOnBoardCondition(
  authorIdColumn: SQLWrapper,
  boardIdColumn: SQLWrapper,
  viewerId: ViewerId,
  sessionIdColumn?: SQLWrapper,
): SQL<boolean> {
  const ownActionInSession = sessionIdColumn
    ? sql`AND (${sessionIdColumn} IS NULL OR ${authorActedOnBoardCondition(authorIdColumn, sql`anon_own_board.id`, sessionIdColumn, 'anon_own_action')})`
    : sql``;
  return sql<boolean>`(${authorIdColumn} IS NOT NULL AND ${authorIdColumn} IS DISTINCT FROM ${viewerId ?? null}
    AND EXISTS (SELECT 1 FROM user_profiles anon_profile
      WHERE anon_profile.user_id = ${authorIdColumn} AND anon_profile.anonymous_on_foreign_boards)
    AND NOT ${restrictedBoardMemberIdentityCondition(authorIdColumn, boardIdColumn, viewerId, sessionIdColumn)}
    AND NOT EXISTS (SELECT 1 FROM user_boards anon_own_board
      WHERE anon_own_board.id = (${boardIdColumn})::bigint AND anon_own_board.owner_id = ${authorIdColumn}
        AND anon_own_board.is_owned AND anon_own_board.deleted_at IS NULL ${ownActionInSession}))`;
}

/**
 * Whether `userIdSql` belongs to session `sessionIdColumn`: its host, or a
 * signed-in climber who joined it (`board_session_participants`, written on join
 * and kept after they leave), with no revoked grant on it. `alias` keeps the
 * subqueries' table names unique where the viewer's and the climber's tests sit
 * side by side.
 */
function sessionMemberCondition(
  userIdSql: SQLWrapper,
  sessionIdColumn: SQLWrapper,
  alias: 'co_viewer' | 'co_climber',
): SQL<boolean> {
  const host = sql.raw(`${alias}_host`);
  const joined = sql.raw(`${alias}_joined`);
  const revoked = sql.raw(`${alias}_revoked`);
  return sql<boolean>`((EXISTS (SELECT 1 FROM board_sessions ${host}
      WHERE ${host}.id = ${sessionIdColumn} AND ${host}.created_by_user_id = ${userIdSql})
    OR EXISTS (SELECT 1 FROM board_session_participants ${joined}
      WHERE ${joined}.session_id = ${sessionIdColumn} AND ${joined}.user_id = ${userIdSql}))
    AND NOT EXISTS (SELECT 1 FROM resource_grants ${revoked}
      WHERE ${revoked}.kind = 'session' AND ${revoked}.resource_id = ${sessionIdColumn}
        AND ${revoked}.user_id = ${userIdSql} AND ${revoked}.status = 'revoked'))`;
}

/**
 * Whether the viewer and `climberIdColumn` are fellow members of session
 * `sessionIdColumn` (#6582, owner decision 2026-10-19: sessions are for friends,
 * so everyone who joined sees everyone else in it by name). Both are members by
 * `sessionMemberCondition`, and the viewer can still open the session, so a
 * member who was removed, or lost access when its audience narrowed to Only me,
 * stops seeing names. A signed-out viewer never is one. A permanent session
 * (`is_permanent`) names nobody this way: it behaves like a gym wall, and its
 * membership has no end. Two members who block each other stay in the session,
 * unnamed to one another.
 *
 * Pass a bound session id, and the viewer's half is evaluated once per
 * statement; pass a column (a page of session cards) and it is checked per row.
 * Never NULL.
 */
export function sessionCoMemberCondition(
  climberIdColumn: SQLWrapper,
  sessionIdColumn: SQLWrapper,
  viewerId: ViewerId,
): SQL<boolean> {
  if (!viewerId) {
    return sql<boolean>`false`;
  }
  return sql<boolean>`(EXISTS (SELECT 1 FROM board_sessions co_member_session
      WHERE co_member_session.id = ${sessionIdColumn} AND NOT co_member_session.is_permanent)
    AND ${sessionMemberCondition(sql`${viewerId}::text`, sessionIdColumn, 'co_viewer')}
    AND ${resourceAccessCondition('session', sessionIdColumn, viewerId)}
    AND ${sessionMemberCondition(climberIdColumn, sessionIdColumn, 'co_climber')}
    AND ${notBlockedCondition(climberIdColumn, viewerId)})`;
}

/**
 * How far a phone's clock may run from the server's when it stamps a send on
 * the session's own wall: a tick that far before its climber joined, or after
 * the session ended, still counts there. Not applied off the session's boards.
 */
const SESSION_TICK_CLOCK_GRACE = sql.raw(`interval '10 minutes'`);

/**
 * Whether a fellow member of the tick's session (`sessionCoMemberCondition`) may
 * see this tick there: its climb, grade, attempts and result under the climber's
 * name, never its note or clips. Only a tick logged while its climber was in the
 * session counts. Reconciliation stamps the session id on a climber's whole run
 * of ticks with gaps of 8 h or less, on any wall, so the id alone is no
 * evidence:
 *
 * - on one of the session's boards (its primary board or one in
 *   `session_boards`), it was climbed between the climber joining (`joined_at`,
 *   or the session's start for its host) and the session's end (now while it is
 *   still open), give or take `SESSION_TICK_CLOCK_GRACE` for a phone's clock;
 * - a session on a config path with no board row has only the time window to go
 *   on, so it gets no grace, and the tick must be on a board of that path's
 *   board type and layout: `saveTick` files a config-path send under a board of
 *   that config (the climber's own, the connected wall or the shared feed), so
 *   a boardless or imported tick, or one from another board model, is not it;
 * - a tick with no board, or on a board the session never named, fails closed.
 *
 * A tick its climber kept to themselves (`only_me`) is never released. Never
 * NULL.
 */
export function sessionCoMemberTickCondition(
  ticks: { uuid: SQLWrapper; userId: SQLWrapper; sessionId: SQLWrapper; climbedAt: SQLWrapper; boardId: SQLWrapper },
  viewerId: ViewerId,
): SQL<boolean> {
  if (!viewerId) {
    return sql<boolean>`false`;
  }
  // Timestamps are stored without a zone, written as UTC; LOCALTIMESTAMP is the
  // same reading `defaultNow()` gives `joined_at`.
  return sql<boolean>`(${ticks.sessionId} IS NOT NULL
    AND ${sessionCoMemberCondition(ticks.userId, ticks.sessionId, viewerId)}
    AND NOT EXISTS (SELECT 1 FROM content_privacy co_tick_privacy
      WHERE co_tick_privacy.entity_type = 'tick' AND co_tick_privacy.entity_id = ${ticks.uuid}
        AND co_tick_privacy.owner_id = ${ticks.userId} AND co_tick_privacy.audience = 'only_me')
    AND EXISTS (SELECT 1 FROM board_sessions co_tick_session
      CROSS JOIN LATERAL (SELECT
        LEAST(
          CASE WHEN co_tick_session.created_by_user_id = ${ticks.userId}
            THEN COALESCE(co_tick_session.started_at, co_tick_session.created_at) END,
          (SELECT co_tick_joined.joined_at FROM board_session_participants co_tick_joined
            WHERE co_tick_joined.session_id = co_tick_session.id AND co_tick_joined.user_id = ${ticks.userId})
        ) AS joined_at,
        COALESCE(co_tick_session.ended_at, LOCALTIMESTAMP) AS ended_at,
        COALESCE(${ticks.boardId} = co_tick_session.board_id OR EXISTS (SELECT 1 FROM session_boards co_tick_board
          WHERE co_tick_board.session_id = co_tick_session.id AND co_tick_board.board_id = ${ticks.boardId}), false)
          AS on_session_board,
        co_tick_session.board_id IS NULL AND NOT EXISTS (SELECT 1 FROM session_boards co_tick_any_board
          WHERE co_tick_any_board.session_id = co_tick_session.id) AS config_path_only,
        -- The path's board type and layout, normalised the way sessionBoardReferences
        -- reads a path (slashes, an optional locale), against the tick's own board.
        EXISTS (SELECT 1 FROM user_boards co_tick_config_board
          WHERE co_tick_config_board.id = ${ticks.boardId}
            AND co_tick_config_board.board_type
              = split_part(regexp_replace(regexp_replace(trim(both '/' from co_tick_session.board_path), '/+', '/', 'g'), '^[a-z]{2}/', ''), '/', 1)
            AND co_tick_config_board.layout_id::text
              = split_part(regexp_replace(regexp_replace(trim(both '/' from co_tick_session.board_path), '/+', '/', 'g'), '^[a-z]{2}/', ''), '/', 2))
          AS on_path_config
      ) co_tick_window
      WHERE co_tick_session.id = ${ticks.sessionId}
        AND ((co_tick_window.on_session_board
            AND ${ticks.climbedAt} >= co_tick_window.joined_at - ${SESSION_TICK_CLOCK_GRACE}
            AND ${ticks.climbedAt} <= co_tick_window.ended_at + ${SESSION_TICK_CLOCK_GRACE})
          OR (co_tick_window.config_path_only
            AND co_tick_window.on_path_config
            AND ${ticks.climbedAt} >= co_tick_window.joined_at
            AND ${ticks.climbedAt} <= co_tick_window.ended_at))))`;
}
