import { router } from 'expo-router';
import type { Climb } from '@boardsesh/shared-schema';
import type { Attempt } from '../../lib/attempts/types';
import type { StartedFeed } from '../../lib/climb-videos/feed-pages';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { forgetWayBack } from '../../lib/climb-videos/way-back';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import type { PagerPlace } from './player-visit';
import type { AskForLinks } from './use-video-links';

/** The page the videos are from, which is also what the list goes on with and how it ends. */
export type VideosFrom =
  | { kind: 'climb'; boardName: string; uuid: string; name: string | null; isMirrored?: boolean }
  /** `pageSize`: the page's own, so the player goes on with the same list. */
  | { kind: 'climber'; userId: string; pageSize?: number }
  /** Fresh beta on Home: videos on many climbs. */
  | { kind: 'feed'; feed: StartedFeed };

export type VideoList = { videos: readonly ShownVideo[]; from: VideosFrom };

/** Where the comments open: at this comment, under the one it answers. At the top without one. */
export type CommentsAt = { commentUuid: string | null; parentCommentUuid: string | null };

/** A video and what the page it was opened from knows about it. */
export type VideoToWatch = {
  video: ShownVideo;
  /**
   * The videos around it, in the order of their cards. The player starts where `video` is in there, and a
   * swipe goes to the next. Left out for a video on its own.
   */
  list?: VideoList;
  /** Only from a climb. A profile knows the climb's name and no more. */
  climb?: Climb;
  board?: BoardConfig;
  /**
   * Closes the climb's own player, which is under this one, and only then goes somewhere else: a page pushed
   * over it would be a modal on that player. Left out where nothing is in the way, as on a climber's profile.
   */
  leaveClimb?: (push: () => void) => void;
  /** Straight to why it was taken down, with the video under it. */
  whyFirst?: boolean;
  /** With its comments up, for a notice about one of them. */
  commentsAt?: CommentsAt;
  /** For an admin who checks reports: where the links come from, and nothing to do with it but watch. */
  review?: { askForLinks: AskForLinks };
  /** For an admin who checks a comment on it: the player as it always is, and nothing in their watch history. */
  isForWork?: boolean;
  /** Their own log has a saved attempt that is on no page here. For the ⋯ of the videos on that log, and no others. */
  attemptsOfLog?: { videos: readonly string[]; open: () => void };
  /** Back from the climb of a video: where they were. Left out for one they tapped. */
  startsAt?: PagerPlace;
};

/**
 * Private attempts that are saved on this phone. They never pass for a post: a post has an id on the server, and
 * people who like it.
 */
export type AttemptsToWatch = {
  /** Whose library they are in. */
  owner: string;
  /** The posted videos of the same log, which come before them. */
  posted: readonly ShownVideo[];
  attempts: readonly Attempt[];
  /** Opens My attempts. Null when that is what the player lies on, and closing it is enough. */
  seeAttempts: (() => void) | null;
} & Pick<VideoToWatch, 'leaveClimb' | 'attemptsOfLog' | 'startsAt'>;

// In memory, because a route's address is written to logs and to analytics, and has no room for this.
const videos = new Map<string, VideoToWatch | AttemptsToWatch>();

/** Opens the player on one video posted here, with the rest of its list after it. */
export function openVideo(toWatch: VideoToWatch): void {
  forgetWayBack();
  const { id } = toWatch.video;
  videos.set(id, toWatch);
  router.push({ pathname: '/video', params: { id } });
}

let visits = 0;
/** Opens the player on the first of them. The id of an attempt stays out of the address. */
export function openAttemptVideos(toWatch: AttemptsToWatch): void {
  forgetWayBack();
  visits += 1;
  const id = `attempts-${visits}`;
  videos.set(id, toWatch);
  router.push({ pathname: '/video', params: { id } });
}

export const openAgain = (toWatch: VideoToWatch | AttemptsToWatch): void =>
  'attempts' in toWatch ? openAttemptVideos(toWatch) : openVideo(toWatch);

export const videoToWatch = (id: string | undefined): VideoToWatch | AttemptsToWatch | null =>
  (id === undefined ? undefined : videos.get(id)) ?? null;

export const dropVideoToWatch = (id: string): void => {
  videos.delete(id);
};
