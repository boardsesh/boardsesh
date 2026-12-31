import {
  nothingFiled,
  noProgress,
  type ImportRun,
  type RunVideo,
  type RunVideoState,
} from '../../lib/attempts/import-pipeline/state';
import type { DoneTile } from '../../lib/attempts/import-wizard/done-rows';
import type { FiledItem } from '../../lib/attempts/import-wizard/filed-videos';
import type { Attempt, AttemptProject } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';

// One evening of a climber who filmed 12 tries. Names, times and counts are made up.

/** Local time, so the words are the same wherever the picture is taken. */
const at = (hour: number, minute: number) => new Date(2026, 10, 17, hour, minute).getTime();

export const IMPORT_CLIMBS = [
  { name: 'Left Hand First', grade: 'V6' },
  { name: 'Fender Bender', grade: 'V4' },
  { name: 'Everything Is Better On The Other Side', grade: 'V5' },
] as const;
export const importedClimb = (index: number): AttemptProject => ({
  boardName: 'kilter',
  climbUuid: `story-climb-${index}`,
  climbName: IMPORT_CLIMBS[index].name,
  layoutId: 1,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
});

const attempt = (id: string, climb: number, outcome: Attempt['outcome'], recordedAt: number): Attempt => ({
  ...importedClimb(climb),
  id,
  recordedAt,
  attemptNumber: 1,
  outcome,
  durationMs: 21_000,
  width: 1080,
  height: 1920,
  bytes: 1,
  startMs: 0,
  endMs: 21_000,
  coverMs: 0,
  local: true,
  link: 'here',
  cloud: false,
  postId: null,
});
/** What was saved that evening. The climber answered the ones without `isFiled`; the logbook filed the others. */
const SAVED: readonly { video: Attempt; isFiled?: true }[] = [
  { video: attempt('video-0', 0, 'try', at(18, 21)), isFiled: true },
  { video: attempt('video-1', 0, 'send', at(18, 27)) },
  { video: attempt('video-2', 1, 'send', at(18, 50)), isFiled: true },
  { video: attempt('video-3', 2, 'try', at(19, 2)), isFiled: true },
  { video: attempt('video-4', 2, 'send', at(19, 8)), isFiled: true },
  { video: attempt('video-5', 1, 'send', at(19, 21)) },
  { video: attempt('video-6', 0, 'try', at(19, 30)), isFiled: true },
  { video: attempt('video-7', 0, 'try', at(19, 36)), isFiled: true },
  { video: attempt('video-8', 2, 'try', at(19, 48)) },
  { video: attempt('video-9', 1, 'try', at(19, 57)), isFiled: true },
  { video: attempt('video-10', 1, 'try', at(20, 1)), isFiled: true },
  { video: attempt('video-11', 0, 'send', at(20, 12)), isFiled: true },
];
type SavedStory = {
  from?: number;
  count?: number;
  /** Two of three that were filed were cut then. */
  isTrimmed?: boolean;
  /** The check found no finish in the sends that were filed. */
  isDoubted?: boolean;
  isAttemptsOnly?: boolean;
};
/** The last page of an import, with so many videos of that evening. */
export function savedForStory({ from = 0, count = 3, isTrimmed, isDoubted, isAttemptsOnly }: SavedStory): DoneTile[] {
  return SAVED.slice(from, from + count).map(({ video, isFiled }, index) => {
    const clip: Attempt = isAttemptsOnly ? { ...video, outcome: 'try' } : video;
    const isInDoubt = !!isDoubted && clip.outcome === 'send';
    const filed: FiledItem | null = isFiled
      ? {
          id: clip.id,
          reason: { key: 'bulk.logged', times: { time: clip.recordedAt + 60_000 } },
          isDoubted: isInDoubt,
          doubtReason: isInDoubt ? { key: 'bulk.checkFinish' } : null,
          trimmedMs: isTrimmed && index % 3 !== 1 ? 14_000 : null,
        }
      : null;
    return { clip, filed };
  });
}
/** For the pictures of videos that are in, by their place in the run. */
export const importedVideo = (index: number) => attempt(`video-${index}`, 0, 'try', at(18, 20 + index));

const PICKED = 12;
const videosOf = (landed: number, state: RunVideoState): RunVideo[] =>
  Array.from({ length: PICKED }, (_, index) => ({
    state: index < landed ? 'landed' : state,
    clipId: index < landed ? `video-${index}` : null,
    assetId: null,
    problem: state === 'failed' && index >= landed ? 'full' : null,
    cause: null,
    provenance: null,
  }));

/** An import of 12 videos with so many of them in. */
export const importRun = (
  phase: ImportRun['phase'],
  { landed = PICKED, rest = 'unlanded' as RunVideoState, ...over }: Partial<ImportRun> & StoryRun = {},
): ImportRun => ({
  id: 'story',
  startedAt: 1,
  phase,
  picked: PICKED,
  progress: {
    ...noProgress,
    copying: { done: landed, total: PICKED },
    checking: { done: phase === 'checking' ? 7 : 0, total: phase === 'checking' ? PICKED : 0 },
  },
  videos: videosOf(landed, rest),
  copies: {},
  questions: [],
  waitingFor: null,
  match: null,
  check: null,
  isReduced: false,
  isOffline: false,
  filing: nothingFiled,
  sessionId: null,
  preset: null,
  ...over,
});
type StoryRun = { landed?: number; rest?: RunVideoState };

/** A library that only has pictures. */
export const storyArchive = (photos: readonly string[]) =>
  ({
    uri: () => null,
    current: () => true,
    links: { stills: { get: async (id: string) => photos[(Number(id.split('-').at(-1)) || 0) % photos.length] } },
  }) as unknown as Archive;
