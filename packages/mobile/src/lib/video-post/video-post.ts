import type { VideoEdit } from '@boardsesh/video-edit';
import type { PostedAttempt } from '../attempts/post-links';

export type PostedClimb = { boardName: string; uuid: string; name: string; angle: number; isMirror: boolean };

/** Why a video did not make it. The first seven come from the server, about the video itself. */
export const POST_FAILURES = [
  'too-long',
  'too-large',
  'unreadable',
  'no-video',
  'timeout',
  'expired',
  'internal',
  /** Deleted, by its climber on another phone for one, or the server no longer knows it. */
  'removed',
  /** The server does not take this video now: not on this climb, not from this account, or none at all. */
  'unavailable',
  /** An older queued post needs a fresh decision in the composer before it can be shared. */
  'public-confirmation',
  /** An existing send must be taken down before posting its replacement. */
  'slot-taken',
  /** The day's or the account's limit. */
  'limit',
  /** They have to agree to the rules for videos first, or to a new version of them. */
  'rules',
  /** We turned off posting for this account. */
  'stopped',
  /** The connection broke off too many times in a row. */
  'kept-dropping',
  /** The copy on this phone is gone. */
  'file-gone',
  /** No room on the phone to send it. */
  'phone-full',
] as const;
export type PostFailure = (typeof POST_FAILURES)[number];

export type PostStage =
  /** The picked video is being copied into the app's own folder. */
  | { kind: 'copying' }
  | { kind: 'uploading' }
  /** Every part is there. The server is making it ready to watch. */
  | { kind: 'processing' }
  | { kind: 'live' }
  /** The climber took it back. Kept only until the server has been told. */
  | { kind: 'stopping' }
  | { kind: 'failed'; reason: PostFailure };

/** The climber's answer to "Use mobile data?" for one video. */
export type MobileData = 'unasked' | 'allowed' | 'wait';

/**
 * One video on its way to a climb, exactly as it is saved on the phone. The links it is sent to are never in here: they
 * are keys, they run out, and the server gives new ones for the same id. Only the native uploader's ledger has them.
 */
export type VideoPost = {
  version: 1;
  /** Made on the phone, so a request whose answer got lost can be sent again and mean the same video. */
  id: string;
  owner: string;
  climb: PostedClimb;
  /** The board in the video. Null when they left it out, and for a post from before there was one. */
  boardUuid: string | null;
  /** How big the wall was, when they gave that and no board. Null for a post from before there was one, too. */
  wallSizeId: number | null;
  /** The log it goes on, which can still be on its way too. Null lets the server find the one that fits. */
  logUuid: string | null;
  /** That log is not for everyone, or this phone couldn't tell, so the video only goes to a server that keeps the two together. */
  isBoundToLog: boolean;
  /** Absent on posts queued before the public video notice. Never infer this on a retry. */
  confirmPublicBeta?: true;
  edit: VideoEdit;
  /** How long the picked clip is. */
  clipMs: number;
  /** The name of the copy in the app's own folder. Never a path: the folder moves with an app update. */
  file: string;
  bytes: number;
  /**
   * This phone made the file for this post: only what is kept is in it, and no sound when `edit` has none.
   * False for a video that went up as it was picked, however little of it is kept.
   */
  isCut: boolean;
  stage: PostStage;
  /** 0 to 99 while it uploads, and it never goes down. For showing only: it counts what is still in the air. */
  percent: number;
  /**
   * How many bytes the server says it has. Null when only the server knows: after a restart, while iOS
   * may have sent more in the meantime.
   */
  landed: number | null;
  /** The server was asked about this id, so it may know it even if we never heard back. */
  asked: boolean;
  /** Parts were given to iOS, which may still be sending them after the app was closed. */
  handedOver: boolean;
  /** The native uploader sends it (`native-upload.ts`). Decided when it is posted, and it stays that way. */
  isSentNatively: boolean;
  /** Went up again by itself under this id, because the server had given up on the one before. */
  startedOver: boolean;
  /** The ids it went up under before this one, oldest first. A saved attempt can still go by one of them. */
  earlierIds: readonly string[];
  mobileData: MobileData;
  /** What it was made of, until the attempt knows of this post (`follow-posts.ts`). Never sent. */
  attempt?: PostedAttempt;
};

/** Everything about the phone that decides whether a video may go up now. */
export type PhoneState = {
  online: boolean;
  /** Mobile data. On Android also any other network the phone counts as costing money, such as a hotspot. */
  metered: boolean;
  /** The app is on screen. */
  front: boolean;
  /**
   * The system keeps the app running in the background for the climber's posts, with its card (iOS 26 and later,
   * `background-work.ts`). Not on screen, so nobody is there to answer a question.
   */
  keptRunning: boolean;
};

export const MAX_BYTES = 250 * 1024 * 1024;
/** With more than this left to send over mobile data, the climber is asked first. */
export const ASK_OVER_BYTES = 50 * 1024 * 1024;

export const isMoving = ({ stage }: Pick<VideoPost, 'stage'>) => stage.kind === 'copying' || stage.kind === 'uploading';

/**
 * Whether Try again can help. A video the server could not use stays unusable, and so does one that
 * is no longer on the phone. A timeout counts as the video's fault: the server gives up on it for good.
 * "Unavailable" can pass, when a switch was off or the server was being updated. "Rules" goes on by itself
 * once they agree (`agreeToRules`), so nothing offers a plain Try again for it.
 */
export function canTryAgain(reason: PostFailure): boolean {
  switch (reason) {
    case 'kept-dropping':
    case 'phone-full':
    case 'slot-taken':
    case 'limit':
    case 'unavailable':
    case 'rules':
    case 'expired':
    case 'internal':
      return true;
    case 'too-long':
    case 'too-large':
    case 'unreadable':
    case 'no-video':
    case 'timeout':
    case 'removed':
    case 'stopped':
    case 'public-confirmation':
    case 'file-gone':
      return false;
  }
}

/** After these the server is done with the id for good. Trying again starts a new upload under a new one. */
export const needsNewId = (reason: PostFailure) => reason === 'expired' || reason === 'internal';
