import type { VideoTick } from '../../../../db/queries/video-ticks-local';
import { createReviewMatcher, type WallDisplay } from '../../match-clips';
import type { ReviewClip } from '../../review';
import type { AttemptProject } from '../../types';
import { sureVideos } from '../queue';
import type { CheckContext, CheckQueue, QuestionType } from '../types';

const minute = 60_000;
/** Noon on a day long past. Every time in these tests is in minutes from it. */
export const at = (minutes: number) => new Date(2026, 3, 1, 12).getTime() + minutes * minute;

export const film = (id: string, minutes: number | null, patch: Partial<ReviewClip> = {}): ReviewClip => ({
  id,
  addedAt: 1,
  filmedMs: minutes === null ? null : at(minutes),
  durationMs: 20_000,
  width: 100,
  height: 100,
  bytes: 500,
  project: null,
  outcome: null,
  ...patch,
});

export const climb = (name: string, patch: Partial<AttemptProject> = {}): AttemptProject => ({
  boardName: 'kilter',
  climbUuid: name,
  climbName: name,
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
  ...patch,
});

/** A log of the climb `name`, with `name` for its uuid too. */
export const log = (name: string, minutes: number, status: VideoTick['status'] = 'send'): VideoTick => ({
  uuid: 'log ' + name,
  climbedAt: new Date(at(minutes)).toISOString(),
  climbUuid: name,
  climbName: name,
  boardType: 'kilter',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: 'session',
  status,
});

export const lit = (name: string, minutes: number): WallDisplay => ({
  wallUuid: 'wall',
  wallAt: at(minutes),
  project: climb(name),
  mirrorKnown: true,
  angleKnown: true,
});

/** What the real matcher makes of these logs, as the import engine would hand it on. */
export function contextOf(
  videos: readonly ReviewClip[],
  { ticks = [], walls = [], ...rest }: { ticks?: VideoTick[]; walls?: WallDisplay[] } & Partial<CheckContext> = {},
): CheckContext {
  const { matches, logs, recent } = createReviewMatcher(ticks, walls)(videos);
  return { matches, logs, recent, filed: new Map(), since: -Infinity, ...rest };
}

export const cardIds = ({ cards }: CheckQueue) => cards.map(({ id }) => id);

/** Every video is in exactly one place, and `sureVideos` says the same as the queue. */
export function placesOf(
  queue: CheckQueue,
  videos: readonly ReviewClip[],
  context: CheckContext,
  registry?: readonly QuestionType[],
) {
  const asked = queue.cards.flatMap(({ videoIds }) => videoIds);
  const all = [...asked, ...queue.sure, ...queue.skipped, ...queue.leftOut, ...queue.unasked];
  return {
    isPartition: all.length === videos.length && new Set(all).size === videos.length,
    agrees:
      JSON.stringify(sureVideos(videos, context, queue.pass, registry).map(({ clip }) => clip.id)) ===
      JSON.stringify(queue.sure),
    asked,
  };
}
