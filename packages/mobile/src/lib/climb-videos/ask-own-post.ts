import { GET_OWN_CLIMB_VIDEO } from '@boardsesh/graphql/operations/log-extras';
import { askWithoutWallSize } from '../video-post/ask-for-videos';
import type { ClimbVideo } from '../video-post/climb-video-requests';
import type { AskOwnPost } from './post-fates';
import { logUuidRefusal } from './server-refuses';

type Answer = {
  climbVideoAccess: { canWatch: boolean };
  profile: { id: string } | null;
  climbVideo: ClimbVideo | null;
};

/** For `postFates.look`. The server gives a climber their own video in every state, so none means that it is gone. */
export const askOwnPost: AskOwnPost = async (id) => {
  if (logUuidRefusal.isRefused()) {
    return undefined;
  }
  try {
    const { climbVideoAccess, profile, climbVideo } = await askWithoutWallSize<Answer>(GET_OWN_CLIMB_VIDEO, {
      id,
    });
    // Without these two it says null about every video of theirs.
    const isSure = climbVideoAccess.canWatch && profile !== null && (climbVideo === null || climbVideo.isMine);
    return isSure ? climbVideo : undefined;
  } catch (error) {
    if (logUuidRefusal.learn(error)) {
      return undefined;
    }
    throw error;
  }
};
