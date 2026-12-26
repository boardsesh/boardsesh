import type { ProjectKey } from '../attempts/types';
import { userVideos, type ClimbVideo } from './climb-video-requests';

export const sendSlot = ({ boardName, climbUuid }: ProjectKey) => JSON.stringify([boardName, climbUuid]);

/** Look through the signed-in climber’s own posts, including ones still processing.
 * A popular climb's first page can be filled by other climbers. Never replace a post. */
export async function postedSends(owner: string, projects: readonly ProjectKey[], current: () => boolean) {
  const wanted = new Set(projects.map(sendSlot));
  const existing = new Map<string, ClimbVideo>();
  const limit = 100;
  for (let offset = 0; current() && existing.size < wanted.size; offset += limit) {
    const posts = await userVideos(owner, limit, offset);
    for (const row of posts) {
      if (row.isMine && row.state !== 'FAILED' && row.state !== 'REMOVED' && wanted.has(sendSlot(row))) {
        existing.set(sendSlot(row), row);
      }
    }
    if (posts.length < limit) {
      break;
    }
  }
  return existing;
}
