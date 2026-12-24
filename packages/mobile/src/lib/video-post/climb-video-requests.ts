// The three requests the queue makes, as the server understands them. Not connected yet: the
// operations come with #9070. Replace the bodies below and nothing else has to change.

/**
 * `PostClimbVideoInput`. The same input again, with the same id, is how an upload resumes. The id of a
 * video that was deleted since answers `REMOVED`, and never starts it over.
 */
export type PostClimbVideoInput = {
  id: string;
  boardName: string;
  climbUuid: string;
  angle: number;
  isMirror: boolean;
  bytes: number;
  trimStartMs: number | null;
  trimEndMs: number | null;
  muted: boolean;
  coverAtMs: number | null;
};

export type ClimbVideoState = 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED' | 'REMOVED';
export type ClimbVideoFailure =
  | 'TOO_LONG'
  | 'TOO_LARGE'
  | 'UNREADABLE'
  | 'NO_VIDEO'
  | 'TIMEOUT'
  | 'EXPIRED'
  | 'INTERNAL';

/** `ClimbVideoUpload`. */
export type ClimbVideoUpload = {
  id: string;
  state: ClimbVideoState;
  partSize: number;
  urls: readonly string[];
  uploadedParts: readonly number[];
};

/** The part of `ClimbVideo` the queue reads. */
export type ClimbVideoProgress = { id: string; state: ClimbVideoState; failure: ClimbVideoFailure | null };

const notConnected = (operation: string) => new Error(`${operation} is not connected to the server yet`);

/** `mutation postClimbVideo(input)` */
export const postClimbVideo = async (_input: PostClimbVideoInput): Promise<ClimbVideoUpload> => {
  throw notConnected('postClimbVideo');
};

/** `query climbVideos(boardName, climbUuid) { id state failure }` */
export const climbVideos = async (_boardName: string, _climbUuid: string): Promise<readonly ClimbVideoProgress[]> => {
  throw notConnected('climbVideos');
};

/** `mutation deleteClimbVideo(id)`. True for an id the server does not know, too: then nothing is left to delete. */
export const deleteClimbVideo = async (_id: string): Promise<boolean> => {
  throw notConnected('deleteClimbVideo');
};
