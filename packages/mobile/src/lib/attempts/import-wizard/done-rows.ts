import { oldestAttemptFirst, type Attempt } from '../types';
import type { FiledItem } from './filed-videos';

/** A video on the last page. `filed`: it was filed without a tap, so it can be taken back there. */
export type DoneTile = { clip: Attempt; filed: FiledItem | null };

/** Every video that was saved, in the order it was filmed. */
export function doneTiles(clips: readonly Attempt[], filed: readonly FiledItem[]): DoneTile[] {
  const filedById = new Map(filed.map((video) => [video.id, video]));
  return [...clips].sort(oldestAttemptFirst).map((clip) => ({ clip, filed: filedById.get(clip.id) ?? null }));
}

/** From here on there is room for more than the three of a phone. */
const WIDE = 500;
const WIDE_TILE = 140;
/** The narrowest that a tile's words fit in, at the default text size. */
const NARROWEST_TILE = 88;

/** Three beside each other on a phone, more on a wide window, and fewer when large text needs the room. */
export function tileColumns(width: number, gap: number, fontScale: number): number {
  const fitting = (tile: number) => Math.floor((width + gap) / (tile + gap));
  const wanted = width < WIDE ? 3 : fitting(WIDE_TILE);
  return Math.max(1, Math.min(wanted, fitting(NARROWEST_TILE * Math.max(1, fontScale))));
}

/** What is in Your videos by now, out of all that this visit was about. */
export const savedIds = (all: readonly string[], waiting: readonly { id: string }[]) => {
  const still = new Set(waiting.map(({ id }) => id));
  return [...new Set(all)].filter((id) => !still.has(id));
};
