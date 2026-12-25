import * as dbSchema from '@boardsesh/db/schema';
import type { db } from '../../../db/client';
import { enqueueBetaReplan } from '../../../services/contribution-points/enqueue';
import type { VideoColumns } from './beta-link-insert';

/**
 * A climber's beta video, attached on a send (`saveTick`) or afterwards
 * (`attachBetaLink`). The video's own columns come from `describeNewBetaLink`.
 */
export type UserBetaLink = VideoColumns & {
  boardType: string;
  climbUuid: string;
  tickUuid: string | null;
  boardId: number | null;
  /** The angle the climber logged it at, so the video opens there. */
  angle: number | null;
  /** ISO server time: the order first beta is decided by. */
  createdAt: string;
  createdByUserId: string;
};

/**
 * Insert a climber's beta row, in the caller's transaction. The
 * `(board_type, climb_uuid, link)` key makes a re-submission a no-op, which
 * returns false. A new row can become the climb's first beta, so it drops the
 * climb's key for the contribution points worker (#8409).
 */
export async function insertUserBetaLink(
  executor: Pick<typeof db, 'insert'>,
  betaLink: UserBetaLink,
): Promise<boolean> {
  const [inserted] = await executor
    .insert(dbSchema.boardBetaLinks)
    .values(betaLink)
    .onConflictDoNothing()
    .returning({ link: dbSchema.boardBetaLinks.link });
  if (!inserted) {
    return false;
  }
  await enqueueBetaReplan(executor, [betaLink]);
  return true;
}
