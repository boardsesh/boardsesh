import { useMemo } from 'react';
import { useQueries, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import {
  GET_SESSION_LOG_NAMES,
  type GetSessionLogNamesQueryResponse,
} from '@boardsesh/graphql/operations/activity-feed';
import type { VideoTick } from '../../db/queries/video-ticks-local';
import { getHttpClient } from '../graphql/client';
import type { Archive } from './archive';
import { sessionsToName, withNames, type NamedLog } from './log-names';
import type { ReviewClip } from './review';

/** A summer of videos can reach many sessions. */
const atOnce = 3;

/**
 * Plain lists, so an unchanged answer keeps its identity and the matcher is not built again. The count has to be
 * in here: it is all that changes when a session has no names, and without a render the next one is never asked.
 */
const combine = (answers: UseQueryResult<NamedLog[]>[]) => ({
  names: answers.flatMap(({ data }) => data ?? []),
  answered: answers.filter(({ isPending }) => !isPending).length,
});

/**
 * Names for the logs near these recordings whose board is not on the phone. Asks for the sessions those logs
 * are in, and never says when anything was filmed. Without an answer the logs stay as they are.
 */
export function useLogNames(
  archive: Archive,
  ticks: readonly VideoTick[],
  clips: readonly ReviewClip[],
  enabled: boolean,
): { named: readonly VideoTick[]; isNaming: boolean } {
  const client = useQueryClient();
  const { key, owner } = archive;
  // Text, because an answer on a video changes the list and none of its times. These stay on the phone.
  const filmed = clips.flatMap(({ filmedMs }) => filmedMs ?? []).join(' ');
  const sessions = useMemo(
    () => (enabled && filmed ? sessionsToName(ticks, filmed.split(' ').map(Number), owner) : []),
    [enabled, ticks, filmed, owner],
  );
  const keyOf = (sessionId: string) => ['sessionLogNames', key, sessionId];
  const settled = sessions.filter((id) => (client.getQueryState(keyOf(id))?.status ?? 'pending') !== 'pending').length;
  const { names, answered } = useQueries({
    queries: sessions.map((sessionId, index) => ({
      queryKey: keyOf(sessionId),
      enabled: index < settled + atOnce,
      staleTime: Infinity,
      queryFn: async () => {
        const { sessionDetail } = await getHttpClient().request<GetSessionLogNamesQueryResponse>(
          GET_SESSION_LOG_NAMES,
          { sessionId },
        );
        return sessionDetail?.ticks ?? [];
      },
    })),
    combine,
  });
  const named = useMemo(() => withNames(ticks, names), [ticks, names]);
  return { named, isNaming: answered < sessions.length };
}
