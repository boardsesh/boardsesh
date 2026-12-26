import { useQuery } from '@tanstack/react-query';
import { getDatabaseHandle } from '../../db';
import { readRefusedLogsLocal } from '../../db/queries/refused-logs-local';
import { useOfflineSchemaReady } from '../../db/use-offline-schema-ready';

/** Retry, in Settings, sends it once more. */
const LOOK_AGAIN_MS = 10_000;

/**
 * Whether this phone knows that the log of a video won't come in by itself. The server only knows that it isn't
 * there, and keeps its name to itself until it is. When this phone lost the name too, nobody can say.
 */
export function useIsLogRefused(climbUuid: string, logUuid: string | null, enabled: boolean): boolean {
  const isReady = useOfflineSchemaReady();
  const { data: refused } = useQuery({
    queryKey: ['refusedLogs', isReady, climbUuid],
    queryFn: async (): Promise<string[]> => {
      const db = getDatabaseHandle();
      return db ? readRefusedLogsLocal(db, climbUuid) : [];
    },
    enabled: enabled && logUuid !== null,
    // It asks the phone, not the server.
    networkMode: 'always',
    staleTime: 0,
    refetchInterval: LOOK_AGAIN_MS,
  });
  if (!enabled || !refused) {
    return false;
  }
  return logUuid !== null && refused.includes(logUuid);
}
