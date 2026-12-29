import { parseCrop, type ClipCrop } from '@boardsesh/video-edit';
import { readFiledBy, type FiledBy } from './filed-by';
import type { LibraryItem } from './link-version';
import type { ReviewSession } from './review-session';

export type AttemptProject = {
  boardName: string;
  climbUuid: string;
  climbName: string;
  layoutId: number | null;
  angle: number;
  isMirror: boolean;
  sessionId: string | null;
  tickUuid: string | null;
};

/**
 * Whether the phone still lets us open a linked video. `gone` can pass, and also stands for one that left the
 * climber's limited selection. `access`: they turned our access to their photos off. `unmatched`: the row came
 * along from another phone, and which video it is here is not known yet.
 */
export type LinkState = 'here' | 'gone' | 'access' | 'unmatched';
/**
 * What a row says about the size of a linked video. It takes no space here, and an iPhone doesn't tell. Not
 * zero, because an app from before links refuses a row without a size.
 */
export const linkedBytes = 1;

/** What is known of a video whose file doesn't say when it was filmed. */
export type Undated = {
  /** The session it was imported from. Its climb says nothing about that, and moving it to another one changes nothing. */
  sessionId: string | null;
};

export type Attempt = AttemptProject & {
  id: string;
  /** When it was filmed. For an `undated` one, when it came in: good for keeping an order, never to show. */
  recordedAt: number;
  undated?: Undated;
  attemptNumber: number;
  outcome: 'try' | 'send';
  durationMs: number;
  width: number;
  height: number;
  bytes: number;
  startMs: number;
  endMs: number;
  coverMs: number;
  /** The part that fills an upright frame. Missing until they choose one, and an app from before it leaves it out. */
  crop?: ClipCrop;
  /** An edit in their photos put the trim and the crop back to all of it, and they haven't looked at it since. */
  isResetByEdit?: true;
  /** Who decided on its climb and label. An app from before it leaves it out, like the crop. */
  filedBy?: FiledBy;
  /** Show this take before bulk posting. Only the importing phone knows about the prompt. */
  checkFinishBeforePost?: true;
  /** Plays without anything being fetched into Boardsesh. */
  local: boolean;
  /** Only for a video that stays in the phone's own library. */
  link?: LinkState;
  /** Opaque identity of the library item that plays, only for the lifetime of this read. */
  libraryItem?: LibraryItem;
  /** A linked video that also has a copy in Boardsesh. */
  isKept?: true;
  /** That copy was made before the climber changed the video in their photos. */
  isCopyOld?: true;
  /** Tells an edit of a linked video: opaque, and of the copy when there is one, because that is what plays. */
  version?: string;
  canEvict?: boolean;
  transferPending?: boolean;
  cloud: boolean;
  postId: string | null;
};

/** When it was filmed, or null when nobody knows. For anything that a filming time decides. */
export const filmedMsOf = ({ recordedAt, undated }: Pick<Attempt, 'recordedAt' | 'undated'>): number | null =>
  undated ? null : recordedAt;
/** The newest first. Those that nobody knows the time of come after all others, the last that came in first. */
export const newestAttemptFirst = (left: Attempt, right: Attempt): number =>
  Number(!!left.undated) - Number(!!right.undated) || right.recordedAt - left.recordedAt;
/** In the order they were filmed. Those that nobody knows the time of come last here too. */
export const oldestAttemptFirst = (left: Attempt, right: Attempt): number =>
  Number(!!left.undated) - Number(!!right.undated) || left.recordedAt - right.recordedAt;

export type AttemptEdit = Partial<
  Pick<
    Attempt,
    'tickUuid' | 'sessionId' | 'outcome' | 'startMs' | 'endMs' | 'coverMs' | 'crop' | 'attemptNumber' | 'postId'
  >
>;
export type ImportSource = Pick<Attempt, 'width' | 'height' | 'durationMs'> &
  Partial<Pick<Attempt, 'recordedAt' | 'outcome'>> & { uri: string };

export type ProjectKey = Pick<AttemptProject, 'boardName' | 'climbUuid'>;
/** Nothing of it is with a provider, so taking it out of the library is all there is to do. */
export const deviceOnly = (clip: Attempt) => (clip.local || !!clip.link) && !clip.cloud && !clip.transferPending;

/**
 * It can still be had: on this phone, in their photos, or in their personal storage while that is connected. What
 * starts with the video itself, such as sharing it, has nowhere to go without this.
 */
export const isWithinReach = ({ local, link, cloud }: Attempt, isSyncing: boolean) =>
  local || link === 'here' || (cloud && isSyncing);

/** Of one climb, or of one session. Without either it is about every video there is. */
export type LibraryScope =
  | (ProjectKey & { session?: undefined })
  | { boardName?: undefined; climbUuid?: undefined; session?: ReviewSession };

export type AttemptQuery = LibraryScope & {
  tickUuid?: string | null;
  angle?: number;
  until?: number;
  outcome?: Attempt['outcome'];
  /** Only what went up on Boardsesh, also when its post is gone by now. Only the caller knows about that. */
  hasPost?: boolean;
  offset?: number;
  limit?: number;
};

/** How much there is, for a list that has not read all of it. */
export type LibraryExtent = { count: number; angles: number[] };

export type ProjectUsage = ProjectKey & {
  climbName: string;
  count: number;
  localBytes: number;
  cloudBytes: number;
  sends: number;
  reclaimable: number;
};
export type Clip = Omit<
  Attempt,
  | 'local'
  | 'link'
  | 'libraryItem'
  | 'isKept'
  | 'isCopyOld'
  | 'version'
  | 'cloud'
  | 'canEvict'
  | 'transferPending'
  | 'checkFinishBeforePost'
>;

const bounded = (input: unknown): input is string =>
  typeof input === 'string' && input.length > 0 && input.length <= 1024;
const positive = (input: unknown): input is number =>
  typeof input === 'number' && Number.isSafeInteger(input) && input > 0;
export const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);

export function readProject(input: unknown): AttemptProject {
  if (input && typeof input === 'object') {
    const { boardName, climbUuid, climbName, layoutId, angle, isMirror, sessionId, tickUuid } =
      input as Partial<AttemptProject>;
    if (
      bounded(boardName) &&
      bounded(climbUuid) &&
      typeof climbName === 'string' &&
      climbName.length <= 1024 &&
      (layoutId === null || (typeof layoutId === 'number' && Number.isSafeInteger(layoutId))) &&
      typeof angle === 'number' &&
      Number.isFinite(angle) &&
      Math.abs(angle) <= 180 &&
      typeof isMirror === 'boolean' &&
      (sessionId === null || bounded(sessionId)) &&
      (tickUuid === null || (bounded(tickUuid) && !tickUuid.startsWith('temp-')))
    ) {
      return { boardName, climbUuid, climbName, layoutId, angle, isMirror, sessionId, tickUuid };
    }
  }
  throw new Error('Invalid attempt project');
}

export function readMedia(input: Partial<Pick<Clip, 'durationMs' | 'width' | 'height' | 'bytes'>>) {
  const { durationMs, width, height, bytes } = input;
  if (!positive(durationMs) || !positive(width) || !positive(height) || !positive(bytes)) {
    throw new Error('Invalid attempt media');
  }
  return { durationMs, width, height, bytes };
}

export const validTimestamp = (input: unknown): input is number => positive(input) && input < 8640000000000000;

function readUndated(input: unknown): Undated | null {
  if (!input || typeof input !== 'object') {
    return null;
  }
  const { sessionId } = input as Partial<Undated>;
  return { sessionId: bounded(sessionId) ? sessionId : null };
}

/** Extract only known fields. A manifest must never supply a path or change storage state. */
export function readClip(input: unknown): Clip {
  if (input && typeof input === 'object') {
    const clip = input as Partial<Clip>;
    const { id, recordedAt, attemptNumber, outcome, startMs, endMs, coverMs, postId } = clip;
    const media = readMedia(clip);
    if (
      validId(id) &&
      validTimestamp(recordedAt) &&
      positive(attemptNumber) &&
      (outcome === 'try' || outcome === 'send') &&
      typeof startMs === 'number' &&
      Number.isFinite(startMs) &&
      startMs >= 0 &&
      typeof endMs === 'number' &&
      startMs < endMs &&
      endMs <= media.durationMs &&
      typeof coverMs === 'number' &&
      startMs <= coverMs &&
      coverMs <= endMs &&
      (postId === null || bounded(postId))
    ) {
      // One that can't be read is no reason to lose the video.
      const crop = parseCrop(clip.crop);
      const undated = readUndated(clip.undated);
      const filedBy = readFiledBy(clip.filedBy);
      return {
        id,
        ...readProject(clip),
        recordedAt,
        ...(undated && { undated }),
        attemptNumber,
        outcome,
        ...media,
        startMs,
        endMs,
        coverMs,
        ...(crop && { crop }),
        ...(clip.isResetByEdit === true && { isResetByEdit: true }),
        ...(filedBy && { filedBy }),
        postId,
      };
    }
  }
  throw new Error('Invalid attempt');
}
