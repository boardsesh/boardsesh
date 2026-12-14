import { useQuery } from '@tanstack/react-query';
import {
  GET_LOGBOOK_IMPORTS,
  type GetLogbookImportsResponse,
  type LogbookImportRow,
} from '@boardsesh/graphql/operations/logbook-import-status';
import { getHttpClient } from '../graphql/client';
import { isImportUnderWay } from './logbook-import-model';

export const LOGBOOK_IMPORTS_QUERY_KEY = ['logbookImports'] as const;

/** While a copy is waiting or running and the route is open, ask again this often. */
export const LOGBOOK_IMPORTS_POLL_MS = 15_000;

async function fetchLogbookImports(): Promise<LogbookImportRow[]> {
  const response = await getHttpClient().request<GetLogbookImportsResponse>(GET_LOGBOOK_IMPORTS);
  return response.logbookImports;
}

/**
 * Where each brand's import stands, for the "Bring your logbook" list. Off until
 * `enabled` (the flag on and a climber signed in). Polls only while something
 * is waiting or copying, and never in the background.
 */
export function useLogbookImports({ enabled }: { enabled: boolean }) {
  return useQuery({
    queryKey: LOGBOOK_IMPORTS_QUERY_KEY,
    queryFn: fetchLogbookImports,
    enabled,
    staleTime: 10_000,
    refetchInterval: (query) => (isImportUnderWay(query.state.data) ? LOGBOOK_IMPORTS_POLL_MS : false),
    refetchIntervalInBackground: false,
  });
}
