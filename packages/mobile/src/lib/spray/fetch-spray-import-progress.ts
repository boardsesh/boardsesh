import { GET_SPRAY_IMPORT_PROGRESS } from '@boardsesh/graphql/operations/spray-detection';
import type { SprayWallImportProgress } from '@boardsesh/shared-schema';
import { getHttpClient } from '../graphql/client';

/** While one of the walls is in line or being looked at, ask again this often. */
export const SPRAY_IMPORT_PROGRESS_POLL_MS = 5_000;

/** How far the imports of these walls are. It only reads, and never asks for holds to be found. */
export async function fetchSprayImportProgress(wallUuids: readonly string[]): Promise<SprayWallImportProgress[]> {
  const response = await getHttpClient().request<{ sprayWallImportProgress: SprayWallImportProgress[] }>(
    GET_SPRAY_IMPORT_PROGRESS,
    { wallUuids },
  );
  return response.sprayWallImportProgress;
}
