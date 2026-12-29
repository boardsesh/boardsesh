import { useMemo } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import type { VideoTick } from '../../db/queries/video-ticks-local';
import type { Archive } from './archive';
import { sessionsToName, withNames, type NamedLog } from './log-names';
import type { ReviewClip } from './review';
import { readSessionLogNames } from './session-log-names';

/**
 * Plain lists, so an unchanged answer keeps its identity and the matcher is not built again. The count has to be
 * in here: it is all that changes when a session has no names.
 */
const combine = (answers: UseQueryResult<NamedLog[]>[]) => ({
  names: answers.flatMap(({ data }) => data ?? []),
  answered: answers.filter(({ isPending }) => !isPending).length,
});

/** The names of one session. They don't change, so one answer does for every screen and for the import. */
export const sessionLogNamesKey = (archive: Pick<Archive, 'key'>, sessionId: string) => [
  'sessionLogNames',
  archive.key,
  sessionId,
];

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
  const { owner } = archive;
  // Text, because an answer on a video changes the list and none of its times. These stay on the phone.
  const filmed = clips.flatMap(({ filmedMs }) => filmedMs ?? []).join(' ');
  const sessions = useMemo(
    () => (enabled && filmed ? sessionsToName(ticks, filmed.split(' ').map(Number), owner) : []),
    [enabled, ticks, filmed, owner],
  );
  const { names, answered } = useQueries({
    queries: sessions.map((sessionId) => ({
      queryKey: sessionLogNamesKey(archive, sessionId),
      enabled: !offline,
      staleTime: Infinity,
      queryFn: ({ signal }: { signal: AbortSignal }) => readSessionLogNames(archive, sessionId, signal),
    })),
    combine,
  });
  const named = useMemo(() => withNames(ticks, names), [ticks, names]);
  return { named, isNaming: !offline && answered < sessions.length };
}
