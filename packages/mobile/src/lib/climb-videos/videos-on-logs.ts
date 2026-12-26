import { GET_LOG_VIDEO_COUNTS } from '@boardsesh/graphql/operations/climb-videos';
import type { LogExtras } from '@boardsesh/graphql/operations/climb-videos';
import { getConnectivitySnapshot } from '../connectivity/connectivity-store';
import { getHttpClient } from '../graphql/client';

/** They tapped Delete and wait for the question. Without an answer by then it is asked without the videos. */
const WITHIN_MS = 1_500;
/** As many as the server takes at a time. */
const AT_MOST = 100;

type LogVideoCounts = { logExtras: readonly Pick<LogExtras, 'tickUuid' | 'videoCount'>[] };

const NOTHING_KNOWN: ReadonlyMap<string, number> = new Map();

async function ask(tickUuids: readonly string[]): Promise<ReadonlyMap<string, number>> {
  const answer = await getHttpClient().request<LogVideoCounts>(GET_LOG_VIDEO_COUNTS, { tickUuids });
  return new Map(answer.logExtras.map(({ tickUuid, videoCount }) => [tickUuid, videoCount]));
}

/**
 * How many of the climber's videos are on each of these logs. A log that is not in the answer is one we know
 * nothing about: without a signal, from a server that is too slow or too old, or one it can't find.
 */
export async function videosOnLogs(tickUuids: readonly string[]): Promise<ReadonlyMap<string, number>> {
  if (tickUuids.length === 0 || getConnectivitySnapshot().effectiveOffline) {
    return NOTHING_KNOWN;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const enough = new Promise<ReadonlyMap<string, number>>((resolve) => {
    timer = setTimeout(resolve, WITHIN_MS, NOTHING_KNOWN);
  });
  try {
    return await Promise.race([ask(tickUuids.slice(0, AT_MOST)), enough]);
  } catch {
    return NOTHING_KNOWN;
  } finally {
    clearTimeout(timer);
  }
}
