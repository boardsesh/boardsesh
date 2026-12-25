import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { publishSocialEvent } from '../events';
import { socialVoteMutations } from '../graphql/resolvers/social/votes';
import { validateEntityExists } from '../graphql/resolvers/social/entity-validation';

const { rows, landed, insertVote, updateVote, deleteVote } = vi.hoisted(() => ({
  rows: vi.fn().mockResolvedValue([]),
  landed: vi.fn().mockResolvedValue([{ id: 1 }]),
  insertVote: vi.fn(),
  updateVote: vi.fn(),
  deleteVote: vi.fn(),
}));

vi.mock('../db/client', () => ({
  db: {
    select: () => ({ from: () => ({ where: () => ({ limit: rows }) }) }),
    insert: () => ({
      values: (vote: unknown) => {
        insertVote(vote);
        return { onConflictDoNothing: () => ({ returning: landed }) };
      },
    }),
    update: () => ({ set: () => ({ where: updateVote }) }),
    delete: () => ({ where: deleteVote }),
  },
}));
vi.mock('../events', () => ({ publishSocialEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn() }));
vi.mock('../graphql/resolvers/social/entity-validation', () => ({ validateEntityExists: vi.fn() }));
vi.mock('../graphql/resolvers/shared/activity-privacy', () => ({ canReadSocialEntity: async () => true }));
vi.mock('../graphql/resolvers/social/entity-read-access', () => ({
  readableSocialEntityIds: async () => new Set(['target-1']),
}));

const actor = { connectionId: 'vote-test', userId: 'voter', isAuthenticated: true };

function vote(entityType: string, direction: 1 | -1) {
  return socialVoteMutations.vote(null, { input: { entityType, entityId: 'target-1', value: direction } }, actor);
}

describe('vote notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(['comment', 'proposal'])('stores a %s downvote without announcing a like', async (entityType) => {
    await vote(entityType, -1);
    expect(insertVote).toHaveBeenCalledWith({ entityType, entityId: 'target-1', userId: 'voter', value: -1 });
    expect(publishSocialEvent).not.toHaveBeenCalled();
  });

  it.each(['session', 'tick', 'climb_video'])(
    'rejects a %s downvote before accessing the target',
    async (entityType) => {
      await expect(vote(entityType, -1)).rejects.toThrow('only support likes');
      expect(validateEntityExists).not.toHaveBeenCalled();
      expect(insertVote).not.toHaveBeenCalled();
      expect(publishSocialEvent).not.toHaveBeenCalled();
    },
  );

  it('announces a first comment like once', async () => {
    await vote('comment', 1);
    expect(publishSocialEvent).toHaveBeenCalledTimes(1);
    expect(publishSocialEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'vote.cast', entityType: 'comment', entityId: 'target-1', actorId: 'voter' }),
    );
  });

  it('leaves the telling to the other request when that one was first', async () => {
    landed.mockResolvedValueOnce([]);
    await vote('comment', 1);
    expect(publishSocialEvent).not.toHaveBeenCalled();
  });

  it('removes a repeated like quietly', async () => {
    rows.mockResolvedValueOnce([{ id: 1, value: 1 }]);
    await vote('session', 1);
    expect(deleteVote).toHaveBeenCalledOnce();
    expect(publishSocialEvent).not.toHaveBeenCalled();
  });

  it('changes an existing vote quietly', async () => {
    rows.mockResolvedValueOnce([{ id: 1, value: -1 }]);
    await vote('comment', 1);
    expect(updateVote).toHaveBeenCalledOnce();
    expect(publishSocialEvent).not.toHaveBeenCalled();
  });
});
