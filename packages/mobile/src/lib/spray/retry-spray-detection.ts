import type { QueryClient } from '@tanstack/react-query';
import { RETRY_SPRAY_DETECTION } from '@boardsesh/graphql/operations/spray-detection';
import type { SprayDetectionView } from '@boardsesh/shared-schema';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { getHttpClient } from '../graphql/client';
import { SPRAY_IMPORT_PROGRESS_QUERY_KEY, sprayDetectionQueryKey } from './spray-detection-query-keys';

/**
 * Looks for the holds in a photo again. Every reader of the detection sees the new answer. One that lands after a
 * sign-out or a change of account is dropped.
 */
export async function retrySprayDetection(
  queryClient: QueryClient,
  { id, wallUuid, versionId }: Pick<SprayDetectionView, 'id' | 'wallUuid' | 'versionId'>,
): Promise<void> {
  const generation = captureAuthCredentialGeneration();
  const response = await getHttpClient().request<{ retrySprayWallDetection: SprayDetectionView }>(
    RETRY_SPRAY_DETECTION,
    { id },
  );
  if (!isAuthCredentialGenerationCurrent(generation)) {
    return;
  }
  queryClient.setQueryData(sprayDetectionQueryKey(wallUuid, versionId), response.retrySprayWallDetection);
  void queryClient.invalidateQueries({ queryKey: ['myBoards'] });
  void queryClient.invalidateQueries({ queryKey: SPRAY_IMPORT_PROGRESS_QUERY_KEY });
}
