import { router } from 'expo-router';
import { betaVideoOpened, type VideoOpenedSource } from '@boardsesh/analytics';
import type { Climb } from '@boardsesh/shared-schema';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { isAttributionAuthorityGranted } from '../../lib/consent-state';
import type { StartedFeed } from '../../lib/climb-videos/feed-pages';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { drawerOverVideo, videoRouteUnder, type PlayerRoute } from '../../lib/climb-videos/drawer-over-video';
import { forgetWayBack, videoUnder } from '../../lib/climb-videos/way-back';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import type { OwnVideoList } from './own-videos';
import type { PagerPlace } from './player-visit';
import type { AskForLinks } from './use-video-links';

/** The page the videos are from, which is also what the list goes on with and how it ends. */
export type VideosFrom =
  | { kind: 'climb'; boardName: string; uuid: string; name: string | null; isMirrored?: boolean }
  /** `pageSize`: the page's own, so the player goes on with the same list. */
  | { kind: 'climber'; userId: string; pageSize?: number; restrictedProfile?: boolean }
  /** A session's own page: everybody's videos of that session. */
  | { kind: 'session'; sessionId: string }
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
  /** Back from the climb of a video: where they were. Left out for one they tapped. */
  startsAt?: PagerPlace;
  /** The screen they tapped it on, for the count of opened videos. `other` when left out. */
  source?: VideoOpenedSource;
};

/** The climber's own videos, posted and private, from their own logs or from Your videos. */
export type OwnToWatch = {
  own: OwnVideoList;
  /** From the climb's own drawer, so every video in it is of that climb. Left out everywhere else. */
  isFromClimb?: true;
} & Pick<VideoToWatch, 'leaveClimb' | 'startsAt' | 'source'>;

// In memory, because a route's address is written to logs and to analytics, and has no room for this.
const videos = new Map<string, VideoToWatch | OwnToWatch>();
/** The account that each was opened for. */
const accounts = new Map<string, number>();

function keep(id: string, toWatch: VideoToWatch | OwnToWatch): void {
  videos.set(id, toWatch);
  accounts.set(id, captureAuthCredentialGeneration());
}
let visits = 0;

/** The video under the drawer is this one, in this climb's list, and the way back to it still holds. */
function isUnderDrawer(toWatch: VideoToWatch | OwnToWatch): boolean {
  const under = videoUnder();
  if (!under || 'own' in toWatch) {
    return false;
  }
  const from = toWatch.list?.from;
  return toWatch.video.id === under.videoId && from?.kind === 'climb' && from.uuid === under.climbUuid;
}

/**
 * Another video in place of the one video under the drawer, and then only the drawer closes. The screen of the one
 * before goes as on a close. It comes under a new id, also for the same video from another list. False where there
 * is no such route, such as with two videos under the drawer.
 */
function isShownUnderDrawer(drawer: PlayerRoute, toWatch: VideoToWatch | OwnToWatch): boolean {
  const show = videoRouteUnder(drawer);
  if (!show) {
    return false;
  }
  // A new choice: what they did in the drawer before doesn't take this one away, and nothing opens again after it.
  forgetWayBack();
  visits += 1;
  const id = 'own' in toWatch ? `own-${visits}` : `${toWatch.video.id}~${visits}`;
  // The drawer it was opened from is gone with the close.
  keep(id, { ...toWatch, leaveClimb: undefined });
  show(id);
  drawer.closeOverVideo();
  return true;
}

/**
 * From a drawer that lies on the video its climb was opened from, a video never goes on top: that would pile up
 * video, drawer, video, drawer. The same video of the same climb's list is still there under the drawer, so the
 * drawer closes. Another one takes the place of the video under it (`isShownUnderDrawer`). With more videos under
 * the drawer, it opens once the drawer and those are gone, and with nothing in its way. True when that is taken care
 * of.
 */
function isOpenedPastDrawer<ToWatch extends VideoToWatch | OwnToWatch>(
  toWatch: ToWatch,
  open: (toWatch: ToWatch) => void,
): boolean {
  const drawer = drawerOverVideo();
  if (!drawer) {
    return false;
  }
  if (isUnderDrawer(toWatch)) {
    drawer.close();
    return true;
  }
  if (isShownUnderDrawer(drawer, toWatch)) {
    return true;
  }
  // Without its own way out (a notice, a row that never knew it was in a drawer), the drawer's own exit does it.
  const leave = toWatch.leaveClimb ?? drawer.leave;
  forgetWayBack();
  leave(() => open({ ...toWatch, leaveClimb: undefined }));
  return true;
}

/**
 * Counts one that they opened, without saying which. Coming back to one from its climb is not another one, and
 * neither is the one that is still open under the drawer. An admin at work watches nothing, and a private attempt is never counted. Like the first swipe it takes their own Allow.
 */
function countOpened(toWatch: VideoToWatch | OwnToWatch): void {
  const isStillOpen = drawerOverVideo() !== null && isUnderDrawer(toWatch);
  if (toWatch.startsAt || isStillOpen || !isAttributionAuthorityGranted()) {
    return;
  }
  const videoOpened = () => {
    if ('own' in toWatch) {
      const page = toWatch.own.now().pages.at(toWatch.own.start);
      return page?.kind === 'posted' ? page.video : null;
    }
    return toWatch.review || toWatch.isForWork ? null : toWatch.video;
  };
  const video = videoOpened();
  if (video) {
    const { source = 'other' } = toWatch;
    const { name, properties } = betaVideoOpened({ source, boardName: video.climb.boardName, isOwn: video.isMine });
    track(name, properties);
  }
}

/** Opens the player on one video posted here, with the rest of its list after it. */
export function openVideo(toWatch: VideoToWatch): void {
  countOpened(toWatch);
  if (isOpenedPastDrawer(toWatch, pushVideo)) {
    return;
  }
  pushVideo(toWatch);
}

/** Once the drawer is out of the way, straight on: it is not asked again, so a drawer that stayed can't loop. */
function pushVideo(toWatch: VideoToWatch): void {
  forgetWayBack();
  const { id } = toWatch.video;
  keep(id, toWatch);
  router.push({ pathname: '/video', params: { id } });
}

/** Opens the player on the one they tapped. The id of an attempt stays out of the address. */
export function openOwnVideos(toWatch: OwnToWatch): void {
  countOpened(toWatch);
  if (isOpenedPastDrawer(toWatch, pushOwnVideos)) {
    return;
  }
  pushOwnVideos(toWatch);
}

function pushOwnVideos(toWatch: OwnToWatch): void {
  forgetWayBack();
  visits += 1;
  const id = `own-${visits}`;
  keep(id, toWatch);
  router.push({ pathname: '/video', params: { id } });
}

export const openAgain = (toWatch: VideoToWatch | OwnToWatch): void =>
  'own' in toWatch ? openOwnVideos(toWatch) : openVideo(toWatch);

export const videoToWatch = (id: string | undefined): VideoToWatch | OwnToWatch | null =>
  (id === undefined ? undefined : videos.get(id)) ?? null;

/** The account it was opened for. Undefined once it is dropped. */
export const openedFor = (id: string | undefined): number | undefined =>
  id === undefined ? undefined : accounts.get(id);

export const dropVideoToWatch = (id: string): void => {
  videos.delete(id);
  accounts.delete(id);
};
