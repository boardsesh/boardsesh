import { useQuery } from '@tanstack/react-query';
import { fetchMoonBoardImportStatus, type MoonBoardImportStatus } from './moonboard-import-api';
import { MOONBOARD_IMPORT_STATUS_QUERY_KEY } from './moonboard-import-query-keys';

export { MOONBOARD_IMPORT_STATUS_QUERY_KEY };

const STATUS_STALE_MS = 30_000;
/** While an import runs and the app is in the foreground, ask again this often. */
export const MOONBOARD_IMPORT_POLL_MS = 30_000;

export function moonBoardImportStatusQueryOptions() {
  return {
    queryKey: MOONBOARD_IMPORT_STATUS_QUERY_KEY,
    queryFn: fetchMoonBoardImportStatus,
    staleTime: STATUS_STALE_MS,
    // A closed import or an older server answers the same way every time.
    retry: 1,
  };
}

/** Asked for and not finished: the states the server can still move on its own. */
export function isMoonBoardImportUnderWay(status: MoonBoardImportStatus | undefined): boolean {
  const state = status?.import?.status;
  return state === 'pending' || state === 'running' || state === 'retryable';
}

/**
 * The linked account and its latest import. Off until `enabled` (the flag on and
 * a climber signed in), so nothing is asked while the import is switched off.
 *
 * Readers do not poll. `useMoonBoardImportStatusPoll`, mounted once at the app
 * root, is the one poller, so an open screen and the card never double the
 * requests and the poll goes on after both are closed.
 */
export function useMoonBoardImportStatus({ enabled }: { enabled: boolean }) {
  return useQuery({ ...moonBoardImportStatusQueryOptions(), enabled });
}

/**
 * Keeps the status moving while an import is under way, whatever screen is open
 * (`MoonBoardImportStatusPoller`). The status cache's completion watcher
 * (`moonboard-import-completion.ts`) then refreshes the logbook when it lands.
 *
 * Reads the cache only: it asks nothing until something else has put an
 * under-way status there (the screen's request, the card's or the invite's
 * read), so an idle climber costs no request. It stops once the status settles,
 * and never polls in the background: `refetchIntervalInBackground` is off and
 * `focusManager` follows AppState (`providers/query-provider.tsx`). Coming back
 * to the foreground reads a stale under-way status again.
 */
export function useMoonBoardImportStatusPoll(): void {
  useQuery({
    ...moonBoardImportStatusQueryOptions(),
    enabled: (query) => isMoonBoardImportUnderWay(query.state.data),
    refetchInterval: (query) => (isMoonBoardImportUnderWay(query.state.data) ? MOONBOARD_IMPORT_POLL_MS : false),
    refetchIntervalInBackground: false,
    // Nothing on screen reads this result, so the root never re-renders for it.
    notifyOnChangeProps: [],
  });
}
