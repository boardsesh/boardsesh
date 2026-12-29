import type { BoardName } from '@boardsesh/shared-schema';

// Kept apart from the hook so a reader of the cache (`lib/long-tasks/adapters/data-export.ts`) can name the key without
// the screen's hooks behind it.

export const USER_DATA_EXPORT_QUERY_KEY = ['userDataExport'] as const;

export function userDataExportQueryKey(
  userId: string,
  credentialGeneration: number,
  boardType: BoardName,
  period: string | null = null,
) {
  return [...USER_DATA_EXPORT_QUERY_KEY, userId, credentialGeneration, boardType, period] as const;
}
