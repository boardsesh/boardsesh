import { and, count, eq, gt, isNotNull, isNull, ne, or } from 'drizzle-orm';
import { hostedBetaVideos as videos } from '@boardsesh/db/schema';
import type { db } from '../../../db/client';
import type { ClimbTarget } from '../../../services/hosted-beta/admission';
import { ONE_DAY } from '../../../services/hosted-beta/lifecycle';
import { refusal } from './access';

const MAX_VIDEOS = 200;
const MAX_STARTED_A_DAY = 20;
/** How many of one climber's videos can wait for the yes of one friend. */
const MAX_WAITING_FOR_ONE = 20;

type Database = Pick<typeof db, 'select'>;

// Failed uploads are not the climber's fault, so they take up no room.
const isCounted = and(isNotNull(videos.postedAt), ne(videos.status, 'FAILED'));
const countedOf = (userId: string) => and(eq(videos.userId, userId), isCounted);
const onClimb = ({ boardName, climbUuid }: ClimbTarget) =>
  and(eq(videos.boardName, boardName), eq(videos.climbUuid, climbUuid));

async function countVideos(database: Database, isIt: ReturnType<typeof and>) {
  const [found] = await database.select({ videos: count() }).from(videos).where(isIt);
  return found.videos;
}

/**
 * One video per climber on a climb, and how many somebody can have. Never replace a live or
 * pending video implicitly. Call it in `admitUpload`, which holds the account across devices.
 */
export async function requireSlot(database: Database, userId: string, climb: ClimbTarget) {
  // What waits for a friend's yes is no video of whoever filmed it, so it leaves them their slot.
  if (await countVideos(database, and(countedOf(userId), isNull(videos.awaitingSince), onClimb(climb)))) {
    throw refusal('CLIMB_VIDEO_SLOT_TAKEN');
  }
  if ((await countVideos(database, countedOf(userId))) >= MAX_VIDEOS) {
    throw refusal('CLIMB_VIDEO_LIMIT');
  }
}

/** The same for a video that waits for this friend: one of each friend on a climb. */
async function requireSlotForFriend(database: Database, userId: string, climb: ClimbTarget, friendId: string) {
  const isForThem = and(countedOf(userId), isNotNull(videos.awaitingSince), eq(videos.forUserId, friendId));
  if (await countVideos(database, and(isForThem, onClimb(climb)))) {
    throw refusal('CLIMB_VIDEO_SLOT_TAKEN');
  }
  const [forThem, all] = [await countVideos(database, isForThem), await countVideos(database, countedOf(userId))];
  if (forThem >= MAX_WAITING_FOR_ONE || all >= MAX_VIDEOS) {
    throw refusal('CLIMB_VIDEO_LIMIT');
  }
}

/** Room for a new video, for this climber or for a friend of theirs. A retry of the same id never gets here. */
export async function requireRoom(database: Database, userId: string, climb: ClimbTarget, friendId: string | null) {
  await (friendId === null
    ? requireSlot(database, userId, climb)
    : requireSlotForFriend(database, userId, climb, friendId));
  const yesterday = new Date(Date.now() - ONE_DAY);
  // A day counts for whoever filmed and uploaded, never for the friend who says yes. The yes
  // writes a new `posted_at`, so for those it is about when the row was made.
  const startedToday = or(
    and(countedOf(userId), isNull(videos.filmedById), gt(videos.postedAt, yesterday)),
    and(eq(videos.filmedById, userId), isCounted, gt(videos.createdAt, yesterday)),
  );
  if ((await countVideos(database, startedToday)) >= MAX_STARTED_A_DAY) {
    throw refusal('CLIMB_VIDEO_LIMIT');
  }
}
