import { defaultEdit } from '@boardsesh/video-edit';
import type { ClimbVideo } from '../../video-post/climb-video-requests';
import type { PostStatus } from '../../video-post/post-queue';
import type { PostView } from '../../video-post/post-views';

export const UPLOADING: PostStatus = { kind: 'uploading', safeToLeave: true, pausedWhileAway: false };

/** A video in the server's list, as the contract describes it: someone else's, ready to watch. */
export const row = (changes: Partial<ClimbVideo> = {}): ClimbVideo => ({
  id: 'video-1',
  boardName: 'kilter',
  climbUuid: 'climb-1',
  climbName: 'Floats Your Boat',
  difficulty: '6a/V3',
  angle: 40,
  isMirror: false,
  logUuid: null,
  state: 'READY',
  failure: null,
  isMine: false,
  climber: { id: 'kim', displayName: 'Kim', avatarUrl: null },
  postedAt: '2026-12-20T10:00:00.000Z',
  durationMs: 12_300,
  width: 720,
  height: 1280,
  hasAudio: true,
  posterUrl: 'https://videos/video-1.jpg?signed',
  removedReason: null,
  removedUntil: null,
  appeal: null,
  board: null,
  namesLostBoard: false,
  layoutId: null,
  likeCount: 0,
  viewerLiked: false,
  commentCount: 0,
  ...changes,
});

/** One of the climber's own. The server has nothing to say about how it looks before it is ready. */
export const myRow = (changes: Partial<ClimbVideo> = {}): ClimbVideo => {
  const isReady = (changes.state ?? 'READY') === 'READY';
  const unknown = { durationMs: null, width: null, height: null, hasAudio: null, posterUrl: null };
  const climber = { id: 'alex', displayName: 'Alex', avatarUrl: null };
  return row({ isMine: true, climber, ...(isReady ? {} : unknown), ...changes });
};

/** One in this phone's queue. */
export const post = (changes: Partial<PostView> = {}): PostView => ({
  id: 'video-1',
  climb: { boardName: 'kilter', uuid: 'climb-1', name: 'Floats Your Boat', angle: 40, isMirror: false },
  logUuid: null,
  edit: defaultEdit(20_000),
  clipMs: 20_000,
  bytes: 30 * 1024 * 1024,
  isCut: false,
  status: UPLOADING,
  percent: 43,
  uri: 'file:///kept/video-1.mp4',
  ...changes,
});
