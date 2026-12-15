/** Where the catalog importer's progress lines go. `console` by default; the CLI output is exactly these lines. */
export type CatalogImportLogger = Pick<Console, 'info' | 'warn' | 'error'>;
