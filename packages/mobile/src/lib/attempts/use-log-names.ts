import { useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import {
  GET_SESSION_LOG_NAMES,
  type GetSessionLogNamesQueryResponse,
} from '@boardsesh/graphql/operations/activity-feed';
import type { VideoTick } from '../../db/queries/video-ticks-local';
import { getHttpClient } from '../graphql/client';
import type { Archive } from './archive';
import { sessionsToName, withNames, type NamedLog } from './log-names';
import type { ReviewClip } from './review';

/** A summer of videos can reach many sessions, and coming back online asks again for all that failed. */
const atOnce = 3;
let asking = 0;
const waiting: (() => void)[] = [];

/** First come, first served, so the closest sessions go first. */
async function inTurn<Answer>(ask: () => Promise<Answer>): Promise<Answer> {
  if (asking < atOnce) {
    asking += 1;
  } else {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await ask();
  } finally {
    const next = waiting.shift();
    if (next) {
      // It takes over this turn.
      next();
    } else {
      asking -= 1;
    }
  }
}

/**
 * Plain lists, so an unchanged answer keeps its identity and the matcher is not built again. The count has to be
 * in here: it is all that changes when a session has no names.
 */
const combine = (answers: UseQueryResult<NamedLog[]>[]) => ({
  names: answers.flatMap(({ data }) => data ?? []),
  answered: answers.filter(({ isPending }) => !isPending).length,
});

/**
 * Names for the logs near these recordings whose board is not on the phone. Asks for the sessions those logs
 * are in, and never says when anything was filmed. Without an answer the logs stay as they are. Names that did
 * arrive stay when the signal drops.
 */
export function useLogNames(
  archive: Pick<Archive, 'key' | 'owner' | 'current'>,
  ticks: readonly VideoTick[],
  clips: readonly ReviewClip[],
  { enabled, offline }: { enabled: boolean; offline: boolean },
): { named: readonly VideoTick[]; isNaming: boolean } {
  const { key, owner } = archive;
  // Text, because an answer on a video changes the list and none of its times. These stay on the phone.
  const filmed = clips.flatMap(({ filmedMs }) => filmedMs ?? []).join(' ');
  const sessions = useMemo(
    () => (enabled && filmed ? sessionsToName(ticks, filmed.split(' ').map(Number), owner) : []),
    [enabled, ticks, filmed, owner],
  );
  const { names, answered } = useQueries({
    queries: sessions.map((sessionId) => ({
      queryKey: ['sessionLogNames', key, sessionId],
      enabled: !offline,
      staleTime: Infinity,
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        inTurn(async () => {
          // While it waited, the screen can have closed or the account changed. Nobody reads this answer.
          if (signal.aborted || !archive.current()) {
            return [];
          }
          const { sessionDetail } = await getHttpClient().request<GetSessionLogNamesQueryResponse>(
            GET_SESSION_LOG_NAMES,
            { sessionId },
          );
          return sessionDetail?.ticks ?? [];
        }),
    })),
    combine,
  });
  const named = useMemo(() => withNames(ticks, names), [ticks, names]);
  return { named, isNaming: !offline && answered < sessions.length };
}
