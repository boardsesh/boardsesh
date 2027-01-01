import { defaultEdit } from '@boardsesh/video-edit';
import type { ClimbVideoBoard, ClimbVideoWallSize } from '../../lib/video-post/climb-video-requests';
import type { ShownVideo, TakenDown, VideoStage } from '../../lib/climb-videos/shown-video';

// One flat colour stands in for the footage of a video, here and in its poster. 9:16, like every real one.
export const FLAT_STILL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAkAAAAQCAIAAABLKsIUAAAAE0lEQVR42mOY3vIfF2IYlRv0cgCiuC6w09aoKwAAAABJRU5ErkJggg==';

const CLIMB = {
  boardName: 'kilter',
  uuid: 'story-climb',
  layoutId: 1,
  name: 'Left Hand First',
  difficulty: '7a/V6',
  angle: 40,
  isMirror: false,
};
const LIVE: VideoStage = { kind: 'live' };

/** Off the climb. Without anything else to say, its climber can still ask for another look. */
export const takenDown = (because: TakenDown['because'], changes: Partial<TakenDown> = {}) => ({
  kind: 'taken-down' as const,
  because,
  until: because === 'CHECKING' ? null : '2099-01-23T12:00:00.000Z',
  appeal: because === 'CHECKING' || because === 'WALL_OWNER' ? null : ('AVAILABLE' as const),
  ...changes,
});

export const NAMED_BOARD: ClimbVideoBoard = {
  uuid: 'story-board',
  name: 'Kilter Fullride',
  gymUuid: 'story-gym',
  gymName: 'Blochaus',
  seenBy: 'EVERYONE',
};
/** Only its climber gets to read this name. */
export const HOME_WALL: ClimbVideoBoard = {
  uuid: 'story-home',
  name: 'Garage 40',
  gymUuid: null,
  gymName: null,
  seenBy: 'NOBODY',
};
/** A board in a public gym that only some climbers can open. */
export const CREW_BOARD: ClimbVideoBoard = {
  uuid: 'story-crew',
  name: 'Training room',
  gymUuid: 'story-gym',
  gymName: 'Blochaus',
  seenBy: 'WITH_ACCESS',
};

/** The sizes of the Kilter Homewall, as the server names them. */
export const HOMEWALL_SIZES: readonly ClimbVideoWallSize[] = [
  { id: 25, label: '10×12 · Full Ride' },
  { id: 17, label: '7×10 · Full Ride' },
  { id: 21, label: '10×10 · Full Ride' },
];
/** On a video that names no board. */
export const WALL_SIZE: ClimbVideoWallSize = { id: 10, label: '12×12 with kickboard' };

/** Somebody else's video. */
export const theirVideo = (changes: Partial<ShownVideo> = {}): ShownVideo => ({
  id: 'story-theirs',
  climb: CLIMB,
  logUuid: null,
  linksElsewhere: [],
  stage: LIVE,
  isMine: false,
  climber: { id: 'story-morgan', displayName: 'Morgan', avatarUrl: null },
  board: NAMED_BOARD,
  wallSize: null,
  namesLostBoard: false,
  seconds: 24,
  size: { width: 720, height: 1280 },
  hasAudio: true,
  posterUrl: FLAT_STILL,
  like: { liked: false, count: 0 },
  commentCount: 0,
  post: null,
  ...changes,
});

/** The climber's own. This phone has the file, unless another phone sent it or it was taken down. */
export function ownVideo(stage: VideoStage, percent = 0): ShownVideo {
  const video = theirVideo({
    id: 'story-mine',
    isMine: true,
    stage,
    climber: { id: 'story-alex', displayName: 'Alex', avatarUrl: null },
  });
  if (stage.kind === 'live' || stage.kind === 'elsewhere' || stage.kind === 'taken-down') {
    return video;
  }
  const { boardName, uuid, name, angle, isMirror } = CLIMB;
  const post = {
    id: video.id,
    climb: { boardName, uuid, name, angle, isMirror },
    logUuid: null,
    edit: defaultEdit(24_000),
    clipMs: 24_000,
    bytes: 42 * 1024 * 1024,
    isCut: false,
    status: stage,
    percent,
    uri: 'story.mp4',
  };
  return { ...video, post };
}
