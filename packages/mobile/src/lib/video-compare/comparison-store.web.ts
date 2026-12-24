// The browser app has no Compare: it has no folder to keep videos in.

import type { Comparison } from './comparison';

export const KEPT_WITH_VIDEOS = 0;

export function keepVideo(_uri: string): string {
  throw new Error('Comparing videos needs the phone app');
}
export function discardVideo(_uri: string): void {}
export const onComparisonsChange = (_listener: () => void) => () => {};
export const comparedVideosSize = (_comparisons: readonly Comparison[]) => 0;
export const videoUri = (): string | null => null;
export const readComparison = async (_id: string, _owner: string): Promise<Comparison | null> => null;
export const listComparisons = async (_owner: string): Promise<Comparison[]> => [];
export const saveComparison = async (_comparison: Comparison): Promise<void> => {};
export const updateComparison = async (_comparison: Comparison): Promise<void> => {};
export const deleteComparison = async (_comparison: Comparison): Promise<void> => {};
export const dropOldVideos = async (): Promise<void> => {};
export function clearComparisons(): void {}
