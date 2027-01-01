import { trimLength } from '@boardsesh/video-edit';
import { realClimbName } from '../climb-name';
import type {
  ClimbVideo,
  ClimbVideoAppeal,
  ClimbVideoBoard,
  ClimbVideoClimber,
  ClimbVideoRemovedReason,
  ClimbVideoWallSize,
} from '../video-post/climb-video-requests';
import type { PostStatus } from '../video-post/post-queue';
import type { PostView } from '../video-post/post-views';
import { whyItFailed } from '../video-post/server-failures';
import type { VideoLike } from './video-likes';

/** Why a video is off the climb, for its own climber and the admins. Nobody else hears about it. */
export type TakenDown = {
  /** `CHECKING`: hidden while we check a report. */
  because: ClimbVideoRemovedReason;
  /** When its files go. */
  until: string | null;
  appeal: ClimbVideoAppeal | null;
};

/** Where a video is, for the card, the line above the cards and the player. */
export type VideoStage =
  | PostStatus
  /** Being sent by another phone of theirs, or by this one before the app was installed again. */
  | { kind: 'elsewhere' }
  /** Off the climb, for a while or for good. The server still has it, so its climber can still watch it. */
  | ({ kind: 'taken-down' } & TakenDown);

/**
 * One hosted video as every card and the player show it, whoever knows about it: this phone's queue,
 * the server, or both.
 */
export type ShownVideo = {
  id: string;
  climb: {
    boardName: string;
    uuid: string;
    /** Null until the server has said, and for a climb it doesn't know. */
    layoutId: number | null;
    /** Null on a wall its climber can no longer see. */
    name: string | null;
    difficulty: string | null;
    angle: number;
    isMirror: boolean;
  };
  stage: VideoStage;
  isMine: boolean;
  /** Null until the server has answered about this one, and then it is always their own. */
  climber: ClimbVideoClimber | null;
  /** Where it was filmed. Null when nobody said, and when this viewer may not know. */
  board: ClimbVideoBoard | null;
  /** How big the wall was, when its climber gave that and no board. */
  wallSize: ClimbVideoWallSize | null;
  /** It names a board that its climber can't open any more. Others may still see that name. */
  namesLostBoard: boolean;
  /** The log it is on, for whoever may read that. */
  logUuid: string | null;
  /** What its climber has of this climb on Instagram or TikTok, as addresses. `standInFor` folds those cards. */
  linksElsewhere: readonly string[];
  seconds: number | null;
  size: { width: number; height: number } | null;
  hasAudio: boolean | null;
  posterUrl: string | null;
  /** As its list had it. `useVideoLike` has the one that counts now. */
  like: VideoLike;
  /** Also as its list had it, for `useVideoCommentCount`. */
  commentCount: number;
  /** While this phone's queue has it. It has the file, so the video plays from here until it is live. */
  post: PostView | null;
};

/** `REMOVED` is a video that was deleted, by its climber on another phone for one. One we took down stays `READY`. */
const DELETED: VideoStage = { kind: 'failed', reason: 'removed', canTryAgain: false };

function stageOf(post: PostView | null, row: ClimbVideo | null): VideoStage {
  // Before anything a list says: an older one can still have it as live.
  if (row?.state === 'REMOVED' || (post?.status.kind === 'failed' && post.status.reason === 'removed')) {
    return DELETED;
  }
  // Whoever hears it first is right: the queue asks every few seconds, a list only now and then.
  if (row?.state === 'READY') {
    const { removedReason: because, removedUntil: until, appeal } = row;
    return because ? { kind: 'taken-down', because, until, appeal } : { kind: 'live' };
  }
  if (post) {
    return post.status;
  }
  switch (row?.state) {
    case 'PROCESSING':
      return { kind: 'almost-live' };
    case 'FAILED':
      // Another phone has the file, so there is nothing here to send again.
      return { kind: 'failed', reason: whyItFailed(row.failure), canTryAgain: false };
    default:
      return { kind: 'elsewhere' };
  }
}

const secondsOf = (ms: number | null | undefined) => (ms ? ms / 1000 : null);

/** Nobody can have liked one that no list has yet. */
const NO_LIKES: VideoLike = { liked: false, count: 0 };
const NO_LINKS: readonly string[] = [];

const make = (id: string, post: PostView | null, row: ClimbVideo | null): ShownVideo => ({
  id,
  climb: {
    boardName: row?.boardName ?? post?.climb.boardName ?? '',
    uuid: row?.climbUuid ?? post?.climb.uuid ?? '',
    layoutId: row?.layoutId ?? null,
    // One that was saved without its name has '' here, and the server has a name for a climb it doesn't know.
    name: realClimbName(row?.climbName ?? post?.climb.name) || null,
    difficulty: row?.difficulty ?? null,
    angle: row?.angle ?? post?.climb.angle ?? 0,
    isMirror: row?.isMirror ?? post?.climb.isMirror ?? false,
  },
  stage: stageOf(post, row),
  isMine: post !== null || row?.isMine === true,
  climber: row?.climber ?? null,
  board: row?.board ?? null,
  // Not in a list from an older server, or one kept by an older app.
  wallSize: row?.wallSize ?? null,
  namesLostBoard: row?.namesLostBoard ?? false,
  // The server can have put it on another log. A list kept by an older app says nothing about logs.
  logUuid: (row ? row.logUuid : post?.logUuid) ?? null,
  linksElsewhere: row?.linksElsewhere ?? NO_LINKS,
  seconds: secondsOf(row?.durationMs) ?? (post && secondsOf(trimLength(post.edit))),
  size: row?.width && row.height ? { width: row.width, height: row.height } : null,
  hasAudio: row?.hasAudio ?? null,
  posterUrl: row?.posterUrl ?? null,
  like: row ? { liked: row.viewerLiked, count: row.likeCount } : NO_LIKES,
  // A list kept by an older app has no comments.
  commentCount: row?.commentCount ?? 0,
  post,
});

const made = new WeakMap<PostView | ClimbVideo, { row: ClimbVideo | null; shown: ShownVideo }>();

function shownOnce(source: PostView | ClimbVideo, post: PostView | null, row: ClimbVideo | null): ShownVideo {
  const before = made.get(source);
  if (before?.row === row) {
    return before.shown;
  }
  const shown = make(source.id, post, row);
  made.set(source, { row, shown });
  return shown;
}

/** The same object for as long as neither side of it changed, so a card draws again only for its own news. */
export const shownPost = (post: PostView, row: ClimbVideo | null = null): ShownVideo => shownOnce(post, post, row);
export const shownRow = (row: ClimbVideo): ShownVideo => shownOnce(row, null, row);

/** The server has it ready to play. That stays so after it was taken down. */
export const isOnServer = ({ stage }: Pick<ShownVideo, 'stage'>) =>
  stage.kind === 'live' || stage.kind === 'taken-down';

/** Not on the climb for others yet, or not any more. */
export const isUnfinished = ({ stage }: Pick<ShownVideo, 'stage'>) => stage.kind !== 'live';

/** It is in this phone's queue and not up yet: there is more to say about it than there is to watch. */
export const isPosting = ({ post, stage }: Pick<ShownVideo, 'post' | 'stage'>) =>
  post !== null && stage.kind !== 'live' && stage.kind !== 'taken-down';
