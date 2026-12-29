import type { QueryClient } from '@tanstack/react-query';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { requestMoonBoardImport } from './moonboard-import-api';
import { MOONBOARD_IMPORT_STATUS_QUERY_KEY } from './moonboard-import-query-keys';

/**
 * Asks for a stopped copy again from outside the import screen, for the login that is still saved. An answer that lands
 * under another account is dropped, as on that screen. When it is refused, the server knows better than the cache what
 * is linked and open, so the status is read again. Rejects then, for the caller to say so.
 */
export async function requestMoonBoardImportAgain(queryClient: QueryClient): Promise<void> {
  const generation = captureAuthCredentialGeneration();
  try {
    const status = await requestMoonBoardImport();
    if (isAuthCredentialGenerationCurrent(generation)) {
      queryClient.setQueryData(MOONBOARD_IMPORT_STATUS_QUERY_KEY, status);
    }
  } catch (error) {
    if (isAuthCredentialGenerationCurrent(generation)) {
      void queryClient.invalidateQueries({ queryKey: MOONBOARD_IMPORT_STATUS_QUERY_KEY });
      throw error;
    }
  }
}
