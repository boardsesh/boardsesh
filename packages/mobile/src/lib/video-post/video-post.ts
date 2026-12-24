import type { VideoEdit } from '@boardsesh/video-edit';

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
  /** Taken off the climb before it was live. */
  'removed',
  /** The server does not take this video on this climb, or none from this account. */
  'unavailable',
  /** The day's or the account's limit. */
  'limit',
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
 * One video on its way to a climb, exactly as it is saved on the phone. The links it is sent to are
 * never saved: they are keys, they run out, and the server gives new ones for the same id.
 */
export type VideoPost = {
  version: 1;
  /** Made on the phone, so a request whose answer got lost can be sent again and mean the same video. */
  id: string;
  owner: string;
  climb: PostedClimb;
  edit: VideoEdit;
  /** How long the picked clip is. */
  clipMs: number;
  /** The name of the copy in the app's own folder. Never a path: the folder moves with an app update. */
  file: string;
  bytes: number;
  stage: PostStage;
  /** 0 to 99 while it uploads, and it never goes down. */
  percent: number;
  /** The server was asked about this id, so it may know it even if we never heard back. */
  asked: boolean;
  /** Parts were given to iOS, which may still be sending them after the app was closed. */
  handedOver: boolean;
  mobileData: MobileData;
};

/** Everything about the phone that decides whether a video may go up now. */
export type PhoneState = {
  online: boolean;
  /** Mobile data, or a hotspot the phone counts as one. */
  metered: boolean;
  /** The app is on screen. */
  front: boolean;
};

export const MAX_BYTES = 250 * 1024 * 1024;
/** With more than this left to send over mobile data, the climber is asked first. */
export const ASK_OVER_BYTES = 50 * 1024 * 1024;

export const isMoving = ({ stage }: Pick<VideoPost, 'stage'>) => stage.kind === 'copying' || stage.kind === 'uploading';

/**
 * Whether Try again can help. A video the server could not use stays unusable, and so does one that
 * is no longer on the phone. A timeout counts as the video's fault: the server gives up on it for good.
 */
export function canTryAgain(reason: PostFailure): boolean {
  switch (reason) {
    case 'kept-dropping':
    case 'phone-full':
    case 'limit':
    case 'expired':
    case 'internal':
      return true;
    case 'too-long':
    case 'too-large':
    case 'unreadable':
    case 'no-video':
    case 'timeout':
    case 'removed':
    case 'unavailable':
    case 'file-gone':
      return false;
  }
}

/** After these the server is done with the id for good. Trying again starts a new upload under a new one. */
export const needsNewId = (reason: PostFailure) => reason === 'expired' || reason === 'internal';
