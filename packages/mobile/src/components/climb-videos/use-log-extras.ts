import { useCallback, useMemo, useRef } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { askLogExtras, MAX_LOGS_ASKED } from '../../lib/climb-videos/ask-log-extras';
import { nextLogBatches } from '../../lib/climb-videos/log-batches';
import { logExtras } from '../../lib/climb-videos/log-extras';
import { logExtrasKey, refreshLogExtras } from '../../lib/climb-videos/video-lists';

const STALE_MS = 15 * 60_000;
/** The small pictures are signed for an hour at least. A logbook that stays open asks again before that. */
const ASK_AGAIN_MS = 45 * 60_000;
const NO_BATCHES: readonly (readonly string[])[] = [];
/** The list itself reads none of it, so no answer draws the list again. */
const nothing = () => null;

async function ask(tickUuids: readonly string[], generation: number) {
  const askedAt = logExtras.now();
  const answers = await askLogExtras(tickUuids);
  if (answers && isAuthCredentialGenerationCurrent(generation)) {
    logExtras.hear(tickUuids, answers, askedAt);
  }
  // The answer itself is in `logExtras`. It has links in it, which are never kept anywhere else.
  return { isServed: answers !== null };
}

/**
 * Asks what hangs on the logs of a list: one request for each page of rows, and none while `enabled` is
 * false. Each row reads its own from `logExtras`. Without an answer, or with an older server, the rows are as
 * they were.
 */
export function useLogExtras(tickUuids: readonly string[], enabled: boolean): void {
  const generation = useAuthGeneration();
  const before = useRef(NO_BATCHES);
  const batches = useMemo(() => {
    before.current = enabled ? nextLogBatches(before.current, tickUuids, MAX_LOGS_ASKED) : NO_BATCHES;
    return before.current;
  }, [tickUuids, enabled]);
  useQueries({
    queries: batches.map((batch) => ({
      queryKey: logExtrasKey(generation, batch),
      queryFn: () => ask(batch, generation),
      staleTime: STALE_MS,
      refetchInterval: ASK_AGAIN_MS,
    })),
    combine: nothing,
  });
}

/** For a logbook that is pulled down: the pages of it that are on screen ask again. */
export function useRefreshLogExtras(): () => void {
  const client = useQueryClient();
  return useCallback(() => refreshLogExtras(client), [client]);
}
