/**
 * Tests for the `updateUsername` mutation: the name (and picture) a person goes
 * by in a crew session, sent again to everybody in it.
 *
 * The limiter is the real one with its in-memory tier, so these count what a
 * caller can do in a minute. Room manager and pubsub are mocked.
 */

import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import type { ConnectionContext } from '@boardsesh/shared-schema';

const { roomManagerMock, publishSessionEventMock } = vi.hoisted(() => ({
  roomManagerMock: { updateUsername: vi.fn(), getClient: vi.fn() },
  publishSessionEventMock: vi.fn(),
}));

vi.mock('../services/room-manager', () => ({ roomManager: roomManagerMock }));
vi.mock('../pubsub/index', () => ({ pubsub: { publishSessionEvent: publishSessionEventMock } }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));

const { sessionMutations } = await import('../graphql/resolvers/sessions/mutations');
const { RATE_LIMIT_UPDATE_USERNAME } = await import('../graphql/resolvers/sessions/update-username');
const { applyRateLimit, RATE_LIMIT_SESSION, RATE_LIMIT_SESSION_OP } =
  await import('../graphql/resolvers/shared/helpers');

/** A person who joined a crew without an account. Each test takes its own address, so its own count. */
function guestAt(clientIp: string): ConnectionContext {
  return {
    connectionId: `conn-${clientIp}`,
    transport: 'ws',
    sessionId: 'session-1',
    userId: undefined,
    isAuthenticated: false,
    clientIp,
  };
}

function rename(ctx: ConnectionContext, username: string) {
  return sessionMutations.updateUsername(undefined, { username }, ctx);
}

describe('updateUsername mutation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    roomManagerMock.updateUsername.mockResolvedValue(undefined);
    roomManagerMock.getClient.mockReturnValue({
      connectionId: 'conn-1',
      participantId: 'participant-1',
      isLeader: false,
      avatarUrl: undefined,
      userId: undefined,
    });
  });

  it('renames a person without an account and tells the crew', async () => {
    await expect(rename(guestAt('203.0.113.1'), 'Sam')).resolves.toBe(true);

    expect(roomManagerMock.updateUsername).toHaveBeenCalledWith('conn-203.0.113.1', 'Sam', undefined);
    expect(publishSessionEventMock).toHaveBeenCalledWith('session-1', {
      __typename: 'UserJoined',
      user: expect.objectContaining({ id: 'participant-1', username: 'Sam' }),
    });
  });

  it('refuses the rename after the last one a minute allows, and tells the crew nothing', async () => {
    const guest = guestAt('203.0.113.2');
    for (let sent = 0; sent < RATE_LIMIT_UPDATE_USERNAME; sent += 1) {
      await rename(guest, `Sam ${sent}`);
    }
    roomManagerMock.updateUsername.mockClear();
    publishSessionEventMock.mockClear();

    await expect(rename(guest, 'One more')).rejects.toMatchObject({
      extensions: { code: 'RATE_LIMITED', operation: 'updateUsername' },
    });
    expect(roomManagerMock.updateUsername).not.toHaveBeenCalled();
    expect(publishSessionEventMock).not.toHaveBeenCalled();
  });

  it('counts apart from the queue: a crew that used up its climb switches can still rename', async () => {
    const guest = guestAt('203.0.113.3');
    for (let sent = 0; sent < RATE_LIMIT_SESSION; sent += 1) {
      await applyRateLimit(guest, RATE_LIMIT_SESSION, RATE_LIMIT_SESSION_OP);
    }
    await expect(applyRateLimit(guest, RATE_LIMIT_SESSION, RATE_LIMIT_SESSION_OP)).rejects.toMatchObject({
      extensions: { code: 'RATE_LIMITED' },
    });

    await expect(rename(guest, 'Sam')).resolves.toBe(true);
  });
});
