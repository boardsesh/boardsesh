import type { NewPost } from './post-engine-io';
import type { VideoPost } from './video-post';

type Kept = Pick<VideoPost, 'id' | 'owner' | 'file' | 'bytes' | 'isSentNatively'>;

/** A video that was just said yes to, before its copy is made. */
export const newVideoPost = (input: NewPost, kept: Kept): VideoPost => ({
  version: 1,
  ...kept,
  climb: input.climb,
  boardUuid: input.boardUuid,
  logUuid: input.logUuid,
  isBoundToLog: input.isBoundToLog,
  edit: input.edit,
  clipMs: input.clipMs,
  isCut: input.isCut,
  attempt: input.attempt,
  stage: { kind: 'copying' },
  percent: 0,
  landed: 0,
  asked: false,
  handedOver: false,
  startedOver: false,
  earlierIds: [],
  mobileData: input.waitForWifi ? 'wait' : 'unasked',
});
