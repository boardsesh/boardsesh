import { and, count, eq, gt } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymNotice } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { requireAllowedWords } from '../../../../services/comment-filter';
import { isGymNoticesEnabled } from '../../../../services/gym-notices-flag';
import { ONE_DAY } from '../../../../services/hosted-beta/lifecycle';
import { lockAccounts } from '../../../../services/lock-accounts';
import { logger } from '../../../../utils/logger';
import { withoutQueryValues } from '../../../../utils/query-errors';
import { UUIDSchema } from '../../../../validation/schemas';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { requireReportingUser } from '../gym-reporting';
import { lockGymSettings } from '../gym-reporting-settings';
import { requireGymEditAccess } from '../gyms';
import { readNotice, readStanding } from './read';
import { takeDownNotice } from './take-down';
import { hasLink, NoticeBodySchema } from './text';

const { gymNotices } = dbSchema;

const DAYS_UP = 14;
const POSTS_A_DAY = 3;

const refused = (message: string, code: string) => new GraphQLError(message, { extensions: { code } });

export async function requireNoticesOn(): Promise<void> {
  if (!(await isGymNoticesEnabled())) {
    throw refused("Gym notices aren't available yet.", 'FEATURE_DISABLED');
  }
}

/** Editing the gym is not enough: an admin or a community leader of ours doesn't speak for it. */
async function requirePoster(gymId: number, userId: string, tx?: DbTransaction): Promise<void> {
  const { isRunByStaff, isStaff } = await readStanding(gymId, userId, tx);
  if (!isRunByStaff) {
    throw refused('Only a gym that its own staff run on Boardsesh can post a notice.', 'GYM_HAS_NO_STAFF');
  }
  if (!isStaff) {
    throw refused("Only the gym's own staff can post its notice.", 'FORBIDDEN');
  }
}

export const postingMutations = {
  postGymNotice: async (
    _: unknown,
    args: { gymUuid: string; body: string },
    ctx: ConnectionContext,
  ): Promise<GymNotice> => {
    const authorUserId = requireReportingUser(ctx);
    await requireNoticesOn();
    await applyRateLimit(ctx, 10, 'gym-notice-post');
    const gymUuid = validateInput(UUIDSchema, args.gymUuid, 'gymUuid');
    const body = validateInput(NoticeBodySchema, args.body, 'body');
    // Before the text is judged, so a stranger learns nothing about it.
    await requirePoster((await requireGymEditAccess(gymUuid, authorUserId)).id, authorUserId);
    if (hasLink(body)) {
      throw refused("Links can't go in a notice. Take the link out and post it again.", 'GYM_NOTICE_LINK');
    }
    requireAllowedWords(body);

    const notice = await db.transaction(async (tx) => {
      // Before the gym: deleting an account locks it before the gyms it owns.
      await lockAccounts(tx, [authorUserId]);
      // One post at a time per gym, and access is read again under the lock.
      const gym = await lockGymSettings(tx, gymUuid, authorUserId, requireGymEditAccess);
      await requirePoster(gym.id, authorUserId, tx);
      const createdAt = new Date();
      const [{ posts }] = await tx
        .select({ posts: count() })
        .from(gymNotices)
        .where(and(eq(gymNotices.gymId, gym.id), gt(gymNotices.createdAt, new Date(createdAt.getTime() - ONE_DAY))));
      if (posts >= POSTS_A_DAY) {
        throw refused(`A gym can post ${POSTS_A_DAY} notices a day. Try again tomorrow.`, 'GYM_NOTICE_LIMIT');
      }
      // Also one that ran out: it still holds the gym's place in `gym_notices_live_idx`.
      await takeDownNotice(tx, eq(gymNotices.gymId, gym.id), { by: authorUserId, reason: 'staff', at: createdAt });
      const expiresAt = new Date(createdAt.getTime() + DAYS_UP * ONE_DAY);
      await withoutQueryValues(
        tx.insert(gymNotices).values({ gymId: gym.id, authorUserId, postedByStaff: true, body, createdAt, expiresAt }),
      );
      return readNotice(gym.id, { viewerId: authorUserId, canEdit: true }, tx);
    });
    // Never the words.
    logger.info('[GymNotices] Notice posted', { gymUuid: notice!.gymUuid, noticeUuid: notice!.uuid });
    return notice!;
  },

  removeGymNotice: async (_: unknown, args: { gymUuid: string }, ctx: ConnectionContext): Promise<boolean> => {
    const userId = requireReportingUser(ctx);
    await requireNoticesOn();
    await applyRateLimit(ctx, 10, 'gym-notice-remove');
    const gymUuid = validateInput(UUIDSchema, args.gymUuid, 'gymUuid');
    return db.transaction(async (tx) => {
      await lockAccounts(tx, [userId]);
      const gym = await lockGymSettings(tx, gymUuid, userId, requireGymEditAccess);
      const { isStaff } = await readStanding(gym.id, userId, tx);
      // Whoever else may edit the gym is on our side: an admin or a community leader.
      const reason = isStaff ? 'staff' : 'admin';
      return takeDownNotice(tx, eq(gymNotices.gymId, gym.id), { by: userId, reason });
    });
  },
};
