// Kept apart from the hooks so a reader of the cache (`lib/long-tasks/adapters/spray-detection.ts`) can name the keys
// without the API client behind them.

/** Every detection the wizard follows, one per photo of a wall. */
export const SPRAY_DETECTION_QUERY_KEY = ['spray-wall-detection'] as const;
export const sprayDetectionQueryKey = (wallUuid: string, versionId: string) =>
  [...SPRAY_DETECTION_QUERY_KEY, wallUuid, versionId] as const;

/** The imports of the walls on My Boards and Manage, one entry per set of walls. */
export const SPRAY_IMPORT_PROGRESS_QUERY_KEY = ['sprayImportProgress'] as const;
