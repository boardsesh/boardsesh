import type { IncomingMessage, ServerResponse } from 'node:http';
import { applyCorsHeaders } from './cors';
import { sendJson } from './http-utils';
import { handleMoonBoardMigration } from './moonboard-migration';
import { isMoonBoardLogbookImportOpen } from '../services/moonboard-logbook-import-flag';

/** The machine-readable reason the app shows "not switched on yet" for. */
export const MOONBOARD_IMPORT_CLOSED_CODE = 'moonboard_import_closed';

/** The two calls that start something new. Status, cancel and unlink always answer. */
const OPENING_CALLS: ReadonlySet<string> = new Set([
  'POST /api/moonboard-migration/account',
  'POST /api/moonboard-migration/request',
]);

type GateDependencies = {
  isOpen: () => Promise<boolean>;
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<void>;
};

const defaultDependencies: GateDependencies = {
  isOpen: () => isMoonBoardLogbookImportOpen(),
  handle: handleMoonBoardMigration,
};

/**
 * `moonboard-logbook-import` in front of the once-off MoonBoard routes. Closed,
 * a link or an import request answers 503 with `code: moonboard_import_closed`
 * before anything is read or stored, so no credentials reach the server while
 * the import cannot run. Everything else passes straight through.
 */
export async function handleGatedMoonBoardMigration(
  req: IncomingMessage,
  res: ServerResponse,
  dependencies: GateDependencies = defaultDependencies,
): Promise<void> {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (OPENING_CALLS.has(`${req.method ?? ''} ${pathname}`) && !(await dependencies.isOpen())) {
    res.setHeader('Cache-Control', 'no-store');
    if (!applyCorsHeaders(req, res)) return;
    sendJson(res, 503, { error: 'MoonBoard logbook import is not open yet', code: MOONBOARD_IMPORT_CLOSED_CODE });
    return;
  }
  await dependencies.handle(req, res);
}
