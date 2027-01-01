// What is written down about a send that is still being made ready, so that an app that was closed meanwhile goes on
// with it. A private video is named by its attempt, and one in the climber's photos by a digest of it: never by an
// address, neither of a file nor of their photos.

import { parseVideoEdit } from '@boardsesh/video-edit';
import type { LogAudience } from '../../components/video-post/audience';
import type { VideoPostTarget } from '../../components/video-post/video-post-target';
import type { ApprovedLog } from '../../components/video-post/use-log-to-post';
import { matchesPost, parsePostSource, type PostSource } from '../attempts/post-links';
import { readClip, type Attempt, type LinkState } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { isBeingSaved } from './log-to-post';
import { fields, finite, isId, parseClimb, sizeId, text } from './parse-video-post';
import type { JobProblem } from './post-jobs';
import type { PostView } from './post-views';
import type { SendToPost } from './send-batch';

type SavedTarget = Pick<VideoPostTarget, 'climb' | 'layoutId' | 'isBenchmark' | 'isHidden'>;

/** One of their own archive, as they approved it. All that posting it takes is in here or still on the phone. */
export type SavedSend = {
  confirmPublicBeta?: true;
  attempt: Omit<Attempt, 'libraryItem'>;
  waitForWifi: boolean;
  /** Tells the video in their photos from another one. */
  source?: PostSource;
  boardUuid: string | null;
  /** Null in one that an older app wrote down, too. */
  wallSizeId: number | null;
  log: Omit<ApprovedLog, 'settle' | 'target'> & { target: SavedTarget };
};

export type PostMarker = Pick<PostView, 'id' | 'climb' | 'logUuid' | 'edit' | 'clipMs' | 'bytes'> & {
  version: 1;
  /** Why it is not in the queue, once that was tried. */
  problem: JobProblem | null;
  needsConfirmation?: true;
  /** Null for a video that this app cannot resume, including a temporary file from the picker. */
  send: SavedSend | null;
};

/** Field by field, so that nothing new on an attempt or a log is written down without a thought. */
function savedAttempt(attempt: Attempt): SavedSend['attempt'] {
  const { id, boardName, climbUuid, climbName, layoutId, angle, isMirror, sessionId, tickUuid } = attempt;
  const { recordedAt, undated, attemptNumber, outcome, durationMs, width, height, bytes, startMs, endMs, coverMs } =
    attempt;
  const { crop, isResetByEdit, checkFinishBeforePost, local, link, isKept, isCopyOld, version, cloud, postId } =
    attempt;
  return {
    id,
    boardName,
    climbUuid,
    climbName,
    layoutId,
    angle,
    isMirror,
    sessionId,
    tickUuid,
    recordedAt,
    attemptNumber,
    outcome,
    durationMs,
    width,
    height,
    bytes,
    startMs,
    endMs,
    coverMs,
    local,
    cloud,
    postId,
    ...(undated && { undated }),
    ...(crop && { crop }),
    ...(isResetByEdit && { isResetByEdit }),
    ...(checkFinishBeforePost && { checkFinishBeforePost }),
    ...(link && { link }),
    ...(isKept && { isKept }),
    ...(isCopyOld && { isCopyOld }),
    ...(version !== undefined && { version }),
  };
}

export function savedSend(
  { attempt, board, wallSize, log }: Omit<SendToPost, 'edit'>,
  before?: PostSource,
  waitForWifi = false,
): SavedSend {
  const { uuid, newUuid, form, audience, privacyRevision, isSavedHere, target } = log;
  const { status, tries } = form;
  const { climb, layoutId, isBenchmark, isHidden } = target;
  const source = attempt.libraryItem?.postFingerprint(attempt.id, attempt.version) ?? before;
  return {
    confirmPublicBeta: true,
    attempt: savedAttempt(attempt),
    waitForWifi,
    ...(source && { source }),
    boardUuid: board?.uuid ?? null,
    wallSizeId: wallSize?.id ?? null,
    log: {
      uuid,
      newUuid,
      audience,
      privacyRevision,
      isSavedHere,
      form: {
        status,
        tries,
      },
      target: {
        climb,
        layoutId,
        isBenchmark,
        isHidden,
      },
    },
  };
}

const LINK_STATES: readonly unknown[] = ['here', 'gone', 'access', 'unmatched'] satisfies LinkState[];
const AUDIENCES: readonly unknown[] = ['public', 'followers', 'only_me', 'unknown'] satisfies LogAudience[];
const FORMS: readonly unknown[] = ['flash', 'send', 'attempt'] satisfies ApprovedLog['form']['status'][];
const isLink = (stored: unknown): stored is LinkState => LINK_STATES.includes(stored);
const isAudience = (stored: unknown): stored is LogAudience => AUDIENCES.includes(stored);
const isForm = (stored: unknown): stored is ApprovedLog['form']['status'] => FORMS.includes(stored);

function parseLog(stored: unknown): SavedSend['log'] | null {
  const { uuid, newUuid, form, audience, privacyRevision, isSavedHere, target } = fields(stored) ?? {};
  const { status, tries } = fields(form) ?? {};
  const { climb: savedClimb, layoutId, isBenchmark, isHidden } = fields(target) ?? {};
  const climb = parseClimb(savedClimb);
  const isNamed = uuid === null || (text(uuid) && !isBeingSaved(uuid));
  if (!climb || !isNamed || !text(newUuid) || !isForm(status) || !finite(tries) || !isAudience(audience)) {
    return null;
  }
  return {
    uuid,
    newUuid,
    form: { status, tries },
    audience,
    privacyRevision: finite(privacyRevision) ? privacyRevision : null,
    isSavedHere: isSavedHere === true,
    target: {
      climb,
      ...(finite(layoutId) && { layoutId }),
      isBenchmark: isBenchmark === true,
      isHidden: typeof isHidden === 'boolean' ? isHidden : null,
    },
  };
}

function parseSend(stored: unknown, waitForWifi: boolean): SavedSend | null {
  // An old pre-upload draft was approved before the public posting notice.
  // Leave it on the device for its author to review instead of automatically sending it.
  if (fields(stored)?.confirmPublicBeta !== true) {
    return null;
  }
  const { attempt, source, boardUuid, wallSizeId, log: savedLog } = fields(stored) ?? {};
  const { link, version, isKept, isCopyOld, checkFinishBeforePost, local, cloud } = fields(attempt) ?? {};
  const log = parseLog(savedLog);
  const known = parsePostSource(source);
  if (!log) {
    return null;
  }
  try {
    return {
      confirmPublicBeta: true,
      waitForWifi,
      attempt: {
        ...readClip(attempt),
        local: local === true,
        cloud: cloud === true,
        ...(isLink(link) && { link }),
        ...(text(version) && { version }),
        ...(isKept === true && { isKept }),
        ...(isCopyOld === true && { isCopyOld }),
        ...(checkFinishBeforePost === true && { checkFinishBeforePost }),
      },
      ...(known && { source: known }),
      boardUuid: text(boardUuid) ? boardUuid : null,
      wallSizeId: sizeId(wallSizeId),
      log,
    };
  } catch {
    // Without its attempt there is nothing to go on with. It is still on the list, as one that didn't go up.
    return null;
  }
}

function parseMarker(stored: unknown): PostMarker | null {
  const {
    version,
    id,
    climb: savedClimb,
    logUuid,
    edit: savedEdit,
    clipMs,
    bytes,
    problem,
    send,
    wifiSend,
  } = fields(stored) ?? {};
  const climb = parseClimb(savedClimb);
  if (version !== 1 || !isId(id) || !climb || !finite(clipMs) || !finite(bytes)) {
    return null;
  }
  const edit = parseVideoEdit(savedEdit, clipMs);
  const { words, canTryAgain } = fields(problem) ?? {};
  const original = wifiSend === undefined ? send : wifiSend;
  const draft = fields(original);
  const needsConfirmation = fields(stored)?.needsConfirmation === true || (draft && draft.confirmPublicBeta !== true);
  return (
    edit && {
      version,
      id,
      climb,
      logUuid: text(logUuid) ? logUuid : null,
      edit,
      clipMs,
      bytes,
      problem: typeof words === 'string' ? { words, canTryAgain: canTryAgain === true } : null,
      ...(needsConfirmation && { needsConfirmation: true as const }),
      send: needsConfirmation ? null : parseSend(original, wifiSend !== undefined),
    }
  );
}

/** Never throws. One that can't be read is left out: its video is still where the climber has it. */
export function parseMarkers(saved: string | null): PostMarker[] {
  try {
    const stored: unknown = saved ? JSON.parse(saved) : [];
    return (Array.isArray(stored) ? (stored as unknown[]) : []).flatMap((each) => parseMarker(each) ?? []);
  } catch {
    return [];
  }
}

/** The phone measures a video that was filmed here a little differently once it is in their photos. */
const SAME_LENGTH_MS = 500;

/**
 * What they approved, with what this phone calls the video by now. After a restart one in their photos has to be
 * found again, and what was filmed here can have moved to their photos since. Anything else that changed stays
 * different, and `queueSends` sees that.
 */
export async function asItIsNow(archive: Archive, send: SendToPost, source?: PostSource): Promise<SendToPost> {
  const { attempt, edit } = send;
  if (attempt.libraryItem) {
    return send;
  }
  if (attempt.link) {
    const row = await archive.links.certain(attempt.id);
    const isIt = source !== undefined && row !== undefined && matchesPost({ source }, attempt.id, row);
    return isIt ? { ...send, attempt: { ...attempt, libraryItem: row.libraryItem } } : send;
  }
  const [stored] = await archive.run(() => archive.catalog.byIds([attempt.id]));
  const row = stored?.link ? await archive.links.certain(attempt.id) : undefined;
  if (
    !row ||
    row.isResetByEdit ||
    row.recordedAt !== attempt.recordedAt ||
    row.startMs !== attempt.startMs ||
    Math.abs(row.durationMs - attempt.durationMs) > SAME_LENGTH_MS
  ) {
    return send;
  }
  const { link, libraryItem, version, isKept, local, bytes, durationMs, width, height, endMs, coverMs } = row;
  const { startMs } = edit.trim;
  return {
    ...send,
    edit: {
      ...edit,
      trim: { startMs, endMs: Math.min(edit.trim.endMs, durationMs) },
      coverAtMs: edit.coverAtMs === null ? null : Math.min(edit.coverAtMs, durationMs),
    },
    attempt: {
      ...attempt,
      link,
      libraryItem,
      version,
      isKept,
      local,
      bytes,
      durationMs,
      width,
      height,
      endMs,
      coverMs,
    },
  };
}
