// Kept apart from the hooks so a reader of the cache (`lib/long-tasks/adapters/logbook-import.ts`) can name the key
// without the API client behind them.

/** One cache entry for every reader of the import list (the Home card, the import screens). */
export const LOGBOOK_IMPORTS_QUERY_KEY = ['logbookImports'] as const;
