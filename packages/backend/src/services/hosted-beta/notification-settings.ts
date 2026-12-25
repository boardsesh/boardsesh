import { eq } from 'drizzle-orm';
import { climbVideoNotificationSettings as settings } from '@boardsesh/db/schema';
import { db } from '../../db/client';

export type VideoNotificationSettings = Omit<typeof settings.$inferSelect, 'userId'>;

const choices = { likes: settings.likes, comments: settings.comments, commentPushes: settings.commentPushes };
const everythingOn: VideoNotificationSettings = { likes: true, comments: true, commentPushes: true };

/** What this climber wants to hear about videos. Everything, until they switch something off. */
export async function readVideoNotificationSettings(
  userId: string,
  database: Pick<typeof db, 'select'> = db,
): Promise<VideoNotificationSettings> {
  const [chosen] = await database.select(choices).from(settings).where(eq(settings.userId, userId));
  return chosen ?? everythingOn;
}

/** Writes only what is in `change`, so two phones that switch different things don't undo each other. */
export async function changeVideoNotificationSettings(
  userId: string,
  change: Partial<VideoNotificationSettings>,
): Promise<VideoNotificationSettings> {
  if (Object.keys(change).length === 0) {
    return readVideoNotificationSettings(userId);
  }
  const [saved] = await db
    .insert(settings)
    .values({ userId, ...change })
    .onConflictDoUpdate({ target: settings.userId, set: change })
    .returning(choices);
  return saved;
}
