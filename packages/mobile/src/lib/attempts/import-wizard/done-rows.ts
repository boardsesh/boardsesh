import { projectKey } from '../review-groups';
import type { ForcedCopies } from '../import-pipeline/state';
import type { AttemptProject } from '../types';
import type { FiledItem } from './filed-videos';

export type DoneRow =
  | { type: 'climb'; key: string; project: AttemptProject }
  | { type: 'video'; key: string; video: FiledItem; isFirst: boolean; isLast: boolean };

/** What was filed without a tap, per climb and angle, in the order it was filmed. */
export function filedRows(filed: readonly FiledItem[]): DoneRow[] {
  const climbs = new Map<string, FiledItem[]>();
  for (const video of filed) {
    const key = projectKey({ ...video.project, tickUuid: null });
    climbs.set(key, [...(climbs.get(key) ?? []), video]);
  }
  return [...climbs].flatMap(([key, videos]): DoneRow[] => [
    { type: 'climb', key, project: videos[0].project },
    ...videos.map((video, index): DoneRow => ({
      type: 'video',
      key: video.id,
      video,
      isFirst: index === 0,
      isLast: index === videos.length - 1,
    })),
  ]);
}

export const copiesMade = (copies: ForcedCopies) => Object.values(copies).reduce((sum, count) => sum + count, 0);

/** What is in Your videos by now, out of all that this visit was about. */
export const savedIds = (all: readonly string[], waiting: readonly { id: string }[]) => {
  const still = new Set(waiting.map(({ id }) => id));
  return [...new Set(all)].filter((id) => !still.has(id));
};
