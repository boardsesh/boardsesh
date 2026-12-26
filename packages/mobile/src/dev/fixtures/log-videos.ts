import type { Attempt } from '../../lib/attempts/types';
import type { LogVideo, LogVideos } from '../../lib/climb-videos/log-videos';
import type { ShownVideo, VideoStage } from '../../lib/climb-videos/shown-video';
import { ownVideo, takenDown, theirVideo } from './videos';

// The videos on one log. Saved attempts have no file here, so they are the empty tile that the app shows until it
// has read a picture out of the video.

const savedAttempts = (count: number): Attempt[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `story-saved-${index}`,
    boardName: 'kilter',
    climbUuid: 'story-climb',
    climbName: 'Left Hand First',
    layoutId: 1,
    angle: 40,
    isMirror: false,
    sessionId: null,
    tickUuid: 'story-log',
    outcome: 'try',
    recordedAt: Date.parse('2026-10-26T10:00:00Z') - index * 60_000,
    attemptNumber: count - index,
    durationMs: 24_000,
    startMs: 0,
    endMs: 24_000,
    coverMs: 0,
    bytes: 1,
    width: 720,
    height: 1280,
    postId: null,
    local: true,
    cloud: false,
  }));

function pile(posted: readonly ShownVideo[], savedCount = 0, notSent = 0): LogVideos {
  const saved = savedAttempts(savedCount);
  const [front, ...behind]: LogVideo[] = [
    ...posted.map((video) => ({ kind: 'posted', video }) as const),
    ...saved.map((attempt) => ({ kind: 'saved', attempt, isPrivate: true }) as const),
  ];
  return {
    front,
    behind: behind.slice(0, 2),
    posted,
    saved,
    total: posted.length + savedCount + notSent,
    privateCount: savedCount,
    hasUncounted: false,
    audience: null,
  };
}

const posted = (count: number) =>
  Array.from({ length: count }, (_, index) => theirVideo({ id: `story-log-video-${index}` }));
const yours = (stage: VideoStage, percent?: number) => pile([ownVideo(stage, percent)]);

export const LOG_VIDEOS = {
  one: pile(posted(1)),
  two: pile(posted(2)),
  /** The server sends ten and says how many there are. */
  many: pile(posted(10), 0, 4),
  noPicture: pile([theirVideo({ id: 'story-log-dark', posterUrl: null })]),
  posting: yours({ kind: 'uploading', safeToLeave: true, pausedWhileAway: false }, 43),
  almostLive: yours({ kind: 'almost-live' }),
  failed: yours({ kind: 'failed', reason: 'kept-dropping', canTryAgain: true }),
  takenDown: yours(takenDown('CHECKING')),
  onePrivate: pile([], 1),
  privatePile: pile([], 7),
  /** A posted send in front of the tries. */
  mixed: pile([ownVideo({ kind: 'live' })], 4),
  /** Drawn as any posted one. Only a screen reader says who can watch it. */
  onlyYou: { ...yours({ kind: 'live' }), audience: 'only_me' },
} satisfies Record<string, LogVideos>;
