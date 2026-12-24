/**
 * Real-DB coverage for `sessionInvitePreview` (#6004), the unauthenticated
 * query behind the www invite page and the app's join screen.
 *
 * Presence (the room manager) is mocked; every row is real. What this pins:
 *
 *  - the four states, including DORMANT: the durable row is active and the
 *    live roster is empty. `session` returns null there, which is the bug that
 *    made a running session read as "not found" while the host's phone slept.
 *  - what a stranger holding the link learns: a display name, never an email;
 *    a board or gym name only when that row is open to anyone; no ids, no
 *    roster; and nothing but the state for an ended or missing session.
 *  - null handling: no board attached, a board with no gym, no creator.
 *  - the resolver validates the id and takes the rate limit before reading.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';

const presence = vi.hoisted(() => ({ getSessionUsers: vi.fn() }));
vi.mock('../services/room-manager', () => ({
  roomManager: { getSessionUsers: (...args: unknown[]) => presence.getSessionUsers(...args) },
}));
vi.mock('../pubsub/index', () => ({ pubsub: {} }));
vi.mock('../services/distributed-state', () => ({ getDistributedState: () => null }));

// A spray wall's visibility lives in five side tables; the rule itself is
// covered by the spray suites. Here the answer is switched directly so the
// test can prove the preview ASKS, and obeys a "not readable".
const spray = vi.hoisted(() => ({ readableByAnyone: true }));
vi.mock('../graphql/resolvers/climbs/spray-read-access', () => ({
  isSprayBoardType: (boardType: string | null | undefined) => boardType === 'spray',
  sprayLayoutIsReadableWithCapability: async (boardType: string | null | undefined) =>
    boardType !== 'spray' || spray.readableByAnyone,
}));

const rateLimit = vi.hoisted(() => ({ applyRateLimit: vi.fn(async () => {}) }));
vi.mock('../graphql/resolvers/shared/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../graphql/resolvers/shared/helpers')>();
  return { ...actual, applyRateLimit: rateLimit.applyRateLimit };
});

import { db } from '../db/client';
import { sessionQueries } from '../graphql/resolvers/sessions/queries';

import {
  PREFIX,
  HOST_ID,
  HOST_EMAIL,
  EMAIL_NAMED_HOST_ID,
  GYM_PUBLIC_UUID,
  SESSION,
  BOARD_PATH,
  boardIds,
  cleanup,
  seedInviteBoards,
  seedInvites,
} from './helpers/session-invite-fixtures';

const anonymousContext = { connectionId: 'http-test', isAuthenticated: false } as unknown as ConnectionContext;

const preview = (sessionId: string) => sessionQueries.sessionInvitePreview({}, { sessionId }, anonymousContext);

describe('sessionInvitePreview (real DB)', () => {
  beforeAll(seedInviteBoards);
  afterAll(async () => {
    await cleanup();
  });

  // The shared setup file truncates board_sessions before every test, so the
  // sessions are seeded here, after it, and the boards they point at once.
  beforeEach(async () => {
    presence.getSessionUsers.mockReset();
    presence.getSessionUsers.mockResolvedValue([]);
    rateLimit.applyRateLimit.mockClear();
    spray.readableByAnyone = true;

    await seedInvites();
  });

  describe('state', () => {
    it('is live when the session is running and someone is connected', async () => {
      presence.getSessionUsers.mockResolvedValue([{ id: 'connection-1', username: 'Alex' }]);

      expect(await preview(SESSION.live)).toEqual({
        sessionId: SESSION.live,
        state: 'live',
        isPermanent: false,
        hostName: 'Alex Honnold',
        boardName: 'Hangar Kilter',
        boardPath: BOARD_PATH,
        gymName: 'The Climbing Hangar',
      });
    });

    it('is dormant, not missing, when the durable row is active and the live roster is empty', async () => {
      presence.getSessionUsers.mockResolvedValue([]);

      expect(await preview(SESSION.dormant)).toEqual({
        sessionId: SESSION.dormant,
        state: 'dormant',
        isPermanent: false,
        hostName: 'Alex Honnold',
        boardName: 'Hangar Kilter',
        boardPath: BOARD_PATH,
        gymName: 'The Climbing Hangar',
      });
    });

    it('identifies permanent gym sessions even when nobody is connected', async () => {
      await db.execute(sql`UPDATE board_sessions SET is_permanent = true WHERE id = ${SESSION.dormant}`);
      expect((await preview(SESSION.dormant)).isPermanent).toBe(true);
    });

    it('is ended for an ended row, returns the state alone, and never reads presence', async () => {
      presence.getSessionUsers.mockResolvedValue([{ id: 'straggler' }]);

      expect(await preview(SESSION.ended)).toEqual({
        sessionId: SESSION.ended,
        state: 'ended',
        isPermanent: false,
        hostName: null,
        boardName: null,
        boardPath: null,
        gymName: null,
      });
      expect(presence.getSessionUsers).not.toHaveBeenCalled();
    });

    it('is ended for a skewed row with endedAt set and status still active', async () => {
      expect((await preview(SESSION.endedSkewed)).state).toBe('ended');
    });

    it('is not_found for an id with no row, with the state alone', async () => {
      expect(await preview(`${PREFIX}-never-existed`)).toEqual({
        sessionId: `${PREFIX}-never-existed`,
        state: 'not_found',
        isPermanent: false,
        hostName: null,
        boardName: null,
        boardPath: null,
        gymName: null,
      });
      expect(presence.getSessionUsers).not.toHaveBeenCalled();
    });

    it('is not_found for an inferred session, which nobody started and nobody can join', async () => {
      const result = await preview(SESSION.inferred);

      expect(result.state).toBe('not_found');
      expect(result.hostName).toBeNull();
    });
  });

  describe('null board and gym', () => {
    it('returns the host and path with no board or gym name when no board is attached', async () => {
      expect(await preview(SESSION.noBoard)).toEqual({
        sessionId: SESSION.noBoard,
        state: 'dormant',
        isPermanent: false,
        hostName: 'Alex Honnold',
        boardName: null,
        boardPath: BOARD_PATH,
        gymName: null,
      });
    });

    it('returns the board name and a null gym for a board that belongs to no gym', async () => {
      const result = await preview(SESSION.boardWithoutGym);

      expect(result.boardName).toBe('Home Wall');
      expect(result.gymName).toBeNull();
    });
  });

  describe('what a stranger holding the link may learn', () => {
    it('returns only the documented fields: no ids, no roster, no email', async () => {
      presence.getSessionUsers.mockResolvedValue([
        { id: 'connection-1', userId: HOST_ID, username: 'Alex', avatarUrl: 'https://example.com/alex.png' },
      ]);

      const result = await preview(SESSION.live);

      expect(Object.keys(result).sort()).toEqual([
        'boardName',
        'boardPath',
        'gymName',
        'hostName',
        'isPermanent',
        'sessionId',
        'state',
      ]);
      const serialized = JSON.stringify(result);
      expect(serialized).not.toContain(HOST_ID);
      expect(serialized).not.toContain(HOST_EMAIL);
      expect(serialized).not.toContain('connection-1');
      expect(serialized).not.toContain('avatar');
    });

    it('prefers the profile display name over the account name, trimmed', async () => {
      expect((await preview(SESSION.live)).hostName).toBe('Alex Honnold');
    });

    it('drops an account name that is an email address', async () => {
      const result = await preview(SESSION.emailNamedHost);

      expect(result.hostName).toBeNull();
      expect(JSON.stringify(result)).not.toContain('@');
    });

    it('drops an address with no dot after the @, and falls back to the account name', async () => {
      await db.execute(sql`UPDATE user_profiles SET display_name = 'alex@localhost' WHERE user_id = ${HOST_ID}`);
      try {
        const result = await preview(SESSION.live);

        expect(result.hostName).toBe('Account Name');
        expect(JSON.stringify(result)).not.toContain('@');
      } finally {
        await db.execute(sql`UPDATE user_profiles SET display_name = '  Alex Honnold  ' WHERE user_id = ${HOST_ID}`);
      }
    });

    it('keeps a handle-style display name that merely contains an @', async () => {
      await db.execute(sql`UPDATE user_profiles SET display_name = '@alexclimbs' WHERE user_id = ${HOST_ID}`);
      try {
        expect((await preview(SESSION.live)).hostName).toBe('@alexclimbs');
      } finally {
        await db.execute(sql`UPDATE user_profiles SET display_name = '  Alex Honnold  ' WHERE user_id = ${HOST_ID}`);
      }
    });

    it('falls back past an email-shaped profile name to the account name', async () => {
      await db.execute(sql`UPDATE user_profiles SET display_name = 'alex@example.com' WHERE user_id = ${HOST_ID}`);
      try {
        expect((await preview(SESSION.live)).hostName).toBe('Account Name');
      } finally {
        await db.execute(sql`UPDATE user_profiles SET display_name = '  Alex Honnold  ' WHERE user_id = ${HOST_ID}`);
      }
    });

    it('returns a null host for an account with no name and for a session with no creator', async () => {
      expect((await preview(SESSION.namelessHost)).hostName).toBeNull();
      expect((await preview(SESSION.noCreator)).hostName).toBeNull();
    });

    it.each([
      ['private', SESSION.privateBoard],
      ['unlisted', SESSION.unlistedBoard],
      ['deleted', SESSION.deletedBoard],
    ])('names neither a %s board nor its gym', async (_label, sessionId) => {
      const result = await preview(sessionId);

      expect(result.state).toBe('dormant');
      expect(result.hostName).toBe('Alex Honnold');
      expect(result.boardName).toBeNull();
      expect(result.gymName).toBeNull();
      expect(result.boardPath).toBe(BOARD_PATH);
      expect(presence.getSessionUsers).toHaveBeenCalled();
    });

    it('names a public gym even when the board hides its own location', async () => {
      const result = await preview(SESSION.hiddenLocationBoard);

      expect(result.boardName).toBe('No Address Board');
      expect(result.gymName).toBe('The Climbing Hangar');
    });

    it('withholds both names when the gym is private', async () => {
      const result = await preview(SESSION.privateGym);

      expect(result.boardName).toBeNull();
      expect(result.gymName).toBeNull();
    });

    it('withholds both names when the gym is unlisted', async () => {
      await db.execute(sql`UPDATE gyms SET is_listed = false WHERE uuid = ${GYM_PUBLIC_UUID}`);
      try {
        expect(await preview(SESSION.live)).toMatchObject({ boardName: null, gymName: null });
      } finally {
        await db.execute(sql`UPDATE gyms SET is_listed = true WHERE uuid = ${GYM_PUBLIC_UUID}`);
      }
    });

    it('names a spray wall only when an anonymous visitor could read it', async () => {
      spray.readableByAnyone = true;
      expect((await preview(SESSION.sprayBoard)).boardName).toBe('Basement Spray');

      spray.readableByAnyone = false;
      const hidden = await preview(SESSION.sprayBoard);
      expect(hidden.boardName).toBeNull();
      expect(hidden.gymName).toBeNull();
    });

    it('withholds the path of a hidden spray wall, attached or only named by the path', async () => {
      await db.execute(sql`
        INSERT INTO board_sessions (id, board_path, created_by_user_id, status, is_public)
        VALUES (${SESSION.sprayPathOnly}, 'spray/4242/1/1/40', ${HOST_ID}, 'active', true)
      `);

      spray.readableByAnyone = true;
      expect((await preview(SESSION.sprayBoard)).boardPath).toBe(BOARD_PATH);
      expect((await preview(SESSION.sprayPathOnly)).boardPath).toBe('spray/4242/1/1/40');

      spray.readableByAnyone = false;
      const attached = await preview(SESSION.sprayBoard);
      expect(attached.state).toBe('dormant');
      expect(attached.boardPath).toBeNull();

      const pathOnly = await preview(SESSION.sprayPathOnly);
      expect(pathOnly.state).toBe('dormant');
      expect(pathOnly.boardPath).toBeNull();
      expect(JSON.stringify(pathOnly)).not.toContain('4242');
    });

    it('withholds the path of a hidden spray wall named only by its slug, with no board row attached', async () => {
      const spraySlugPath = `/b/${PREFIX}-board-spray/40`;
      await db.execute(sql`
        INSERT INTO board_sessions (id, board_path, created_by_user_id, status, is_public)
        VALUES (${SESSION.spraySlugOnly}, ${spraySlugPath}, ${HOST_ID}, 'active', true)
      `);

      spray.readableByAnyone = true;
      expect((await preview(SESSION.spraySlugOnly)).boardPath).toBe(spraySlugPath);

      spray.readableByAnyone = false;
      const hidden = await preview(SESSION.spraySlugOnly);
      expect(hidden.state).toBe('dormant');
      expect(hidden.boardPath).toBeNull();
      expect(JSON.stringify(hidden)).not.toContain(`${PREFIX}-board-spray`);
    });

    it('checks a named spray path even when the original board was a Kilter', async () => {
      await db.execute(
        sql`UPDATE board_sessions SET board_path = ${`/b/${PREFIX}-board-spray/40`} WHERE id = ${SESSION.dormant}`,
      );
      spray.readableByAnyone = false;
      expect(await preview(SESSION.dormant)).toMatchObject({ boardPath: null, boardName: null, gymName: null });
    });

    it('withholds a deleted spray wall named only by its slug', async () => {
      const spraySlugPath = `/b/${PREFIX}-board-spray/40`;
      await db.execute(sql`
        INSERT INTO board_sessions (id, board_path, created_by_user_id, status, is_public)
        VALUES (${SESSION.spraySlugOnly}, ${spraySlugPath}, ${HOST_ID}, 'active', true)
      `);
      await db.execute(sql`UPDATE user_boards SET deleted_at = now() WHERE id = ${boardIds.spray}`);
      spray.readableByAnyone = false;
      try {
        const result = await preview(SESSION.spraySlugOnly);
        expect(result.state).toBe('dormant');
        expect(result.boardPath).toBeNull();
        expect(result.boardName).toBeNull();
        expect(result.gymName).toBeNull();
      } finally {
        await db.execute(sql`UPDATE user_boards SET deleted_at = NULL WHERE id = ${boardIds.spray}`);
      }
    });

    it('projects a private named board to geometry without exposing its slug', async () => {
      const privateSlugPath = `/b/${PREFIX}-board-private/40`;
      await db.execute(sql`
        INSERT INTO board_sessions (id, board_path, created_by_user_id, status, board_id)
        VALUES (${SESSION.privateNamedBoard}, ${privateSlugPath}, ${HOST_ID}, 'active', ${boardIds.private})
      `);

      const result = await preview(SESSION.privateNamedBoard);

      expect(result.state).toBe('dormant');
      expect(result.hostName).toBe('Alex Honnold');
      expect(result.boardName).toBeNull();
      expect(result.gymName).toBeNull();
      expect(result.boardPath).toBe('/kilter/1/12/1,20/40');
      expect(presence.getSessionUsers).toHaveBeenCalled();
    });

    it('keeps a legacy-private session invite readable as Unlisted', async () => {
      await db.execute(sql`UPDATE board_sessions SET is_public = false WHERE id = ${SESSION.dormant}`);
      try {
        expect(await preview(SESSION.dormant)).toEqual({
          sessionId: SESSION.dormant,
          state: 'dormant',
          isPermanent: false,
          hostName: 'Alex Honnold',
          boardName: 'Hangar Kilter',
          boardPath: BOARD_PATH,
          gymName: 'The Climbing Hangar',
        });
        expect(presence.getSessionUsers).toHaveBeenCalled();
      } finally {
        await db.execute(sql`UPDATE board_sessions SET is_public = true WHERE id = ${SESSION.dormant}`);
      }
    });

    it('honors an invite-only override on a legacy-public session', async () => {
      await db.execute(sql`
        INSERT INTO resource_privacy (kind, resource_id, audience, location_audience)
        VALUES ('session', ${SESSION.dormant}, 'invite_only', 'only_me')
      `);
      try {
        const result = await preview(SESSION.dormant);
        expect(result.state).toBe('not_found');
        expect(result.hostName).toBeNull();
        expect(result.boardPath).toBeNull();
        expect(presence.getSessionUsers).not.toHaveBeenCalled();
      } finally {
        await db.execute(sql`DELETE FROM resource_privacy WHERE kind = 'session' AND resource_id = ${SESSION.dormant}`);
      }
    });

    it.each(['followers', 'invite_only', 'unlisted'] as const)(
      'withholds board identity under a modern %s audience override',
      async (audience) => {
        const boardUuid = `${PREFIX}-board-gym`;
        await db.execute(sql`
          INSERT INTO resource_privacy (kind, resource_id, audience, location_audience)
          VALUES ('board', ${boardUuid}, ${audience}, 'only_me')
        `);
        try {
          await db.execute(
            sql`UPDATE board_sessions SET board_path = ${`/b/${boardUuid}/40`} WHERE id = ${SESSION.live}`,
          );
          const result = await preview(SESSION.live);
          expect(result.state).toBe('dormant');
          expect(result.hostName).toBe('Alex Honnold');
          expect(result.boardName).toBeNull();
          expect(result.gymName).toBeNull();
          expect(result.boardPath).toBe('/kilter/1/10/1,20/40');
        } finally {
          await db.execute(sql`DELETE FROM resource_privacy WHERE kind = 'board' AND resource_id = ${boardUuid}`);
        }
      },
    );

    it('respects the host staying anonymous on boards they do not own', async () => {
      await db.execute(sql`UPDATE user_profiles SET anonymous_on_foreign_boards = true WHERE user_id = ${HOST_ID}`);
      try {
        await db.execute(sql`UPDATE user_boards SET owner_id = ${EMAIL_NAMED_HOST_ID} WHERE id = ${boardIds.gym}`);
        const result = await preview(SESSION.live);
        expect(result.state).toBe('dormant');
        expect(result.hostName).toBeNull();
        expect(result.boardName).toBe('Hangar Kilter');
      } finally {
        await db.execute(sql`UPDATE user_profiles SET anonymous_on_foreign_boards = false WHERE user_id = ${HOST_ID}`);
        await db.execute(sql`UPDATE user_boards SET owner_id = ${HOST_ID} WHERE id = ${boardIds.gym}`);
      }
    });

    it('withholds a private host identity even on a public session', async () => {
      await db.execute(sql`UPDATE user_profiles SET is_private = true WHERE user_id = ${HOST_ID}`);
      try {
        const result = await preview(SESSION.live);
        expect(result.state).toBe('dormant');
        expect(result.hostName).toBeNull();
        expect(result.boardName).toBe('Hangar Kilter');
      } finally {
        await db.execute(sql`UPDATE user_profiles SET is_private = false WHERE user_id = ${HOST_ID}`);
      }
    });

    it('keeps the public gym visible despite a board location override', async () => {
      const boardUuid = `${PREFIX}-board-gym`;
      await db.execute(sql`
        INSERT INTO resource_privacy (kind, resource_id, audience, location_audience)
        VALUES ('board', ${boardUuid}, 'public', 'only_me')
      `);
      try {
        const result = await preview(SESSION.live);
        expect(result.boardName).toBe('Hangar Kilter');
        expect(result.gymName).toBe('The Climbing Hangar');
      } finally {
        await db.execute(sql`DELETE FROM resource_privacy WHERE kind = 'board' AND resource_id = ${boardUuid}`);
      }
    });
  });

  describe('resolver gates', () => {
    it('takes the rate limit under its own operation name', async () => {
      await preview(SESSION.dormant);

      expect(rateLimit.applyRateLimit).toHaveBeenCalledWith(anonymousContext, 60, 'sessionInvitePreview');
    });

    it('rejects a malformed session id without reading presence', async () => {
      await expect(preview('bad id!')).rejects.toThrow();
      expect(presence.getSessionUsers).not.toHaveBeenCalled();
    });

    it('does not answer once the rate limit refuses', async () => {
      rateLimit.applyRateLimit.mockRejectedValueOnce(new Error('Rate limit exceeded'));

      await expect(preview(SESSION.live)).rejects.toThrow('Rate limit exceeded');
      expect(presence.getSessionUsers).not.toHaveBeenCalled();
    });
  });
});
