import type { TaskLook } from '@boardsesh/long-tasks';
import { idsOf, type ImportRun, type RunVideo } from '../import-pipeline/state';
import { isGoing } from './wizard-step';

export type RunItem = {
  key: string;
  /** Its id in the library. Null until it is in, and then there is no picture either. */
  clipId: string | null;
  look: TaskLook;
  /** Null while nobody knows how far it is. */
  progress: number | null;
};

/** What is left for a video that is in: finding its climb and its result. */
const IN_SHARE = 0.6;

function itemLook(run: ImportRun, video: RunVideo, fraction: number | null): Pick<RunItem, 'look' | 'progress'> {
  switch (video.state) {
    case 'repeat':
      return { look: 'done', progress: 1 };
    case 'failed':
    case 'lost':
    case 'left-out':
      return { look: 'failed', progress: null };
    case 'held':
      return { look: 'waiting', progress: null };
    case 'unlanded':
      return !isGoing(run) || fraction === null
        ? { look: 'queued', progress: null }
        : { look: 'running', progress: fraction * IN_SHARE };
    case 'landed': {
      if (!isGoing(run)) {
        return { look: 'done', progress: 1 };
      }
      const { clipId, provenance } = video;
      const isJudged = !!run.match?.isLogbookKnown && clipId !== null && run.match.needLook.has(clipId);
      return provenance || isJudged ? { look: 'done', progress: 1 } : { look: 'running', progress: IN_SHARE };
    }
    default: {
      const unknown: never = video.state;
      return unknown;
    }
  }
}

/** `fractionOf`: how much of a video is here, by its place in the run or by its id in the library. */
export function runItems(run: ImportRun, fractionOf: (video: RunVideo, place: number) => number | null): RunItem[] {
  return run.videos.map((video, place) => ({
    key: String(place),
    clipId: video.clipId,
    ...itemLook(run, video, fractionOf(video, place)),
  }));
}

/** As many beside each other as there is room for, and never a wall of tiny ones for a few videos. */
export function gridColumns(count: number, width: number): number {
  const fits = Math.max(3, Math.floor(width / 150));
  return Math.max(1, Math.min(fits, count <= 4 ? 2 : fits, count));
}

/**
 * What a run finds a climb for. They picked a repeat for the climb of a preset too. One that is filed already is not in
 * review, and stays as it is.
 */
export const idsToSort = ({ videos, preset }: Pick<ImportRun, 'videos' | 'preset'>) => [
  ...idsOf(videos, 'landed'),
  ...(preset ? idsOf(videos, 'repeat') : []),
];
