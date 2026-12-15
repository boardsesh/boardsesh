/**
 * The MoonBoard catalog import as a library: the same run the
 * `db:import-moonboard-catalog` and `db:backfill-moonboard-set-ids` scripts
 * perform, callable from the packaged `@boardsesh/db`.
 */
export {
  runMoonBoardCatalogImport,
  type MoonBoardCatalogDatabase,
  type MoonBoardCatalogImportOptions,
  type MoonBoardCatalogImportOutcome,
  type MoonBoardCatalogImportResult,
} from './import.js';
export {
  backfillMoonBoardRequiredSetIds,
  type MoonBoardSetIdBackfillOptions,
  type MoonBoardSetIdBackfillResult,
} from './set-id-backfill.js';
export type { CatalogBoardRunReport, CatalogRunCounters, CatalogRunReport } from './report.js';
export type { CatalogImportLogger } from './logger.js';
export { MOONBOARD_CATALOG_IMPORT_LOCK_KEY, MOONBOARD_CATALOG_IMPORT_LOCK_NAME } from './run-lock.js';
export type { DailyCatalogOptions, DailyCatalogResult, DailyCatalogTarget } from './daily.js';
/** Consumers must check this before using daily options with a packaged importer. */
export const MOONBOARD_CATALOG_DAILY_VERSION = 3;
