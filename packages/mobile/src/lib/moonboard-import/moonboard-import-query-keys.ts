// Kept apart from the hook so the QueryClient's completion watcher
// (`moonboard-import-completion.ts`, wired in `createQueryClient`) can name the
// key without importing the API client and the auth stack behind it.

/** One cache entry for the invite, the screen and the MoonBoard card, so each sees the others' answers. */
export const MOONBOARD_IMPORT_STATUS_QUERY_KEY = ['moonboardImportStatus'] as const;
