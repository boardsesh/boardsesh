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

export type Attempt = AttemptProject & {
  id: string;
  recordedAt: number;
  attemptNumber: number;
  outcome: 'try' | 'send';
  durationMs: number;
  width: number;
  height: number;
  bytes: number;
  startMs: number;
  endMs: number;
  coverMs: number;
  local: boolean;
  canEvict?: boolean;
  transferPending?: boolean;
  cloud: boolean;
  postId: string | null;
};

export type AttemptEdit = Partial<
  Pick<Attempt, 'tickUuid' | 'sessionId' | 'outcome' | 'startMs' | 'endMs' | 'coverMs' | 'attemptNumber' | 'postId'>
>;
export type ImportSource = Pick<Attempt, 'width' | 'height' | 'durationMs'> &
  Partial<Pick<Attempt, 'recordedAt' | 'outcome'>> & { uri: string };

export type ProjectKey = Pick<AttemptProject, 'boardName' | 'climbUuid'>;
export type AttemptQuery = ProjectKey & {
  tickUuid?: string | null;
  angle?: number;
  from?: number;
  until?: number;
  onlySends?: boolean;
  offset?: number;
  limit?: number;
};

export type ProjectUsage = ProjectKey & {
  climbName: string;
  count: number;
  localBytes: number;
  cloudBytes: number;
  sends: number;
  reclaimable: number;
};
export type Clip = Omit<Attempt, 'local' | 'cloud' | 'canEvict' | 'transferPending'>;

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
      return {
        id,
        ...readProject(clip),
        recordedAt,
        attemptNumber,
        outcome,
        ...media,
        startMs,
        endMs,
        coverMs,
        postId,
      };
    }
  }
  throw new Error('Invalid attempt');
}
