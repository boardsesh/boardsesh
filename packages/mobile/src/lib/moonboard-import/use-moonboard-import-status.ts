import { useQuery } from '@tanstack/react-query';
import { fetchMoonBoardImportStatus, type MoonBoardImportStatus } from './moonboard-import-api';

/** One cache entry for the invite, the screen and the MoonBoard card, so each sees the others' answers. */
export const MOONBOARD_IMPORT_STATUS_QUERY_KEY = ['moonboardImportStatus'] as const;

const STATUS_STALE_MS = 30_000;
/** While an import runs and someone is looking, ask again this often. */
const IN_PROGRESS_POLL_MS = 30_000;

export function moonBoardImportStatusQueryOptions() {
  return {
    queryKey: MOONBOARD_IMPORT_STATUS_QUERY_KEY,
    queryFn: fetchMoonBoardImportStatus,
    staleTime: STATUS_STALE_MS,
    // A closed import or an older server answers the same way every time.
    retry: 1,
  };
}

function isUnderWay(status: MoonBoardImportStatus | undefined): boolean {
  const state = status?.import?.status;
  return state === 'pending' || state === 'running' || state === 'retryable';
}

/**
 * The linked account and its latest import. Off until `enabled` (the flag on and
 * a climber signed in), so nothing is asked while the import is switched off.
 */
export function useMoonBoardImportStatus({ enabled }: { enabled: boolean }) {
  return useQuery({
    ...moonBoardImportStatusQueryOptions(),
    enabled,
    refetchInterval: (query) => (isUnderWay(query.state.data) ? IN_PROGRESS_POLL_MS : false),
  });
}
