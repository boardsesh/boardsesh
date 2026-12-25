// Every request about what a climber watched. What each field means is written down in the schema,
// `packages/shared-schema/src/schema/climb-video-watches.ts`.

import {
  CLEAR_CLIMB_VIDEO_WATCHES,
  GET_VIDEO_WATCH_HISTORY,
  SAVE_CLIMB_VIDEO_WATCHES,
  SET_VIDEO_WATCH_HISTORY,
} from '@boardsesh/graphql/operations/climb-video-watches';
import { getHttpClient } from '../graphql/client';
import type { Look } from './watch-look';

export type WatchHistory = {
  /** Whether we remember which videos they watch. */
  isOn: boolean;
  /** Whether we also keep how they watch them. */
  hasDetail: boolean;
};

/** `sentAt` is the phone's clock now, taken anew for every try. Works at most 50 at a time. */
export async function sendLooks(watches: readonly Look[], sentAt: string, signal: AbortSignal): Promise<void> {
  await getHttpClient().request({ document: SAVE_CLIMB_VIDEO_WATCHES, variables: { watches, sentAt }, signal });
}

export async function watchHistory(): Promise<WatchHistory> {
  const answer = await getHttpClient().request<{ videoWatchHistory: boolean; videoWatchDetail: boolean }>(
    GET_VIDEO_WATCH_HISTORY,
  );
  return { isOn: answer.videoWatchHistory, hasDetail: answer.videoWatchDetail };
}

/** Off also clears it. Resolves to how it is now. */
export async function setWatchHistory(enabled: boolean): Promise<boolean> {
  const answer = await getHttpClient().request<{ setVideoWatchHistory: boolean }>(SET_VIDEO_WATCH_HISTORY, { enabled });
  return answer.setVideoWatchHistory;
}

export async function clearWatched(): Promise<void> {
  await getHttpClient().request(CLEAR_CLIMB_VIDEO_WATCHES);
}
