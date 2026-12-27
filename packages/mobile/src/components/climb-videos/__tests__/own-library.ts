import { vi } from 'vitest';
import type { Attempt } from '../../../lib/attempts/types';
import { myRow } from '../../../lib/climb-videos/__tests__/fixture';
import { logExtras, type LogExtras } from '../../../lib/climb-videos/log-extras';
import { postFates } from '../../../lib/climb-videos/post-fates';
import type { ClimbVideo } from '../../../lib/video-post/climb-video-requests';
import type { PostView } from '../../../lib/video-post/post-views';
import { keyOfOwn, type OwnVideoList } from '../../video-player/own-videos';
import type { VideosByLog } from '../use-log-videos';

// What this phone and the server know about the climber's own logs, for the lists that the player goes through.

/** No answer yet about what is posted on a climb, and one may come. */
export const COMING: VideosByLog = { byLog: new Map(), own: [], isAnswered: false, isComing: true };

export const phone = {
  clips: new Map<string, readonly Attempt[]>(),
  posts: [] as PostView[],
  /** The climb's list of videos, by climb, for whoever asks for it. */
  climbs: new Map<string, VideosByLog>(),
  /** The climbs it was asked for, one for each render that asked. */
  asked: [] as string[],
};
vi.mock('../../../lib/attempts/log-clips', () => ({ logClips: { of: (uuid: string) => phone.clips.get(uuid) ?? [] } }));
vi.mock('../../../lib/video-post/video-posts', () => ({
  postViews: { all: () => phone.posts, onClimb: () => phone.posts, byId: () => null },
}));
// It reaches for the whole app.
vi.mock('../use-log-videos', () => ({
  useVideosByLog: (_boardName: string, climbUuid: string, enabled: boolean) => {
    if (!enabled) {
      return COMING;
    }
    phone.asked.push(climbUuid);
    return phone.climbs.get(climbUuid) ?? COMING;
  },
}));

export function startOver() {
  phone.clips.clear();
  phone.posts = [];
  phone.climbs.clear();
  phone.asked = [];
  logExtras.clear();
  postFates.clear();
}

/** The server's answer about one log: these videos are on it. */
export function serverSays(tickUuid: string, ...ids: string[]) {
  const videos = ids.map((id): ClimbVideo => myRow({ id, logUuid: tickUuid }));
  const extras: LogExtras = {
    tickUuid,
    likeCount: 0,
    viewerLiked: false,
    commentCount: 0,
    videoCount: videos.length,
    videos,
    audience: null,
  };
  logExtras.hear([tickUuid], [extras], logExtras.now());
}

export const keys = (list: OwnVideoList) => list.now().pages.map(keyOfOwn);
/** All promises that were on their way. */
export const soon = async () => {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
};
