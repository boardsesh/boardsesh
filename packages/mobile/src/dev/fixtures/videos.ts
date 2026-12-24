import { defaultEdit } from '@boardsesh/video-edit';
import type { ShownVideo, VideoStage } from '../../lib/climb-videos/shown-video';

// One flat colour stands in for the footage of a video, here and in its poster.
export const FLAT_STILL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAAECAIAAADETxJQAAAAEElEQVR42mOY3vIfghjwsgDztxk5SUaN/wAAAABJRU5ErkJggg==';

const CLIMB = {
  boardName: 'kilter',
  uuid: 'story-climb',
  name: 'Left Hand First',
  difficulty: '7a/V6',
  angle: 40,
  isMirror: false,
};
const LIVE: VideoStage = { kind: 'live' };

/** Somebody else's video. */
export const theirVideo = (changes: Partial<ShownVideo> = {}): ShownVideo => ({
  id: 'story-theirs',
  climb: CLIMB,
  stage: LIVE,
  isMine: false,
  climber: { id: 'story-morgan', displayName: 'Morgan', avatarUrl: null },
  seconds: 24,
  size: { width: 720, height: 1280 },
  hasAudio: true,
  posterUrl: FLAT_STILL,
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
    edit: defaultEdit(24_000),
    clipMs: 24_000,
    bytes: 42 * 1024 * 1024,
    status: stage,
    percent,
    uri: 'story.mp4',
  };
  return { ...video, post };
}
