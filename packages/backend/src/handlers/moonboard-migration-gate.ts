import type { IncomingMessage, ServerResponse } from 'node:http';
import { applyCorsHeaders } from './cors';
import { sendJson } from './http-utils';
import { handleMoonBoardMigration } from './moonboard-migration';
import { isMoonBoardLogbookImportOpen } from '../services/moonboard-logbook-import-flag';
import { assertMoonBoardCredentialKey } from '../services/moonboard-credential-key';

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

function credentialKeyConfigured(): boolean {
  try {
    assertMoonBoardCredentialKey();
    return true;
  } catch {
    return false;
  }
}

/**
 * Open only when the flag is on and the MoonBoard credential key is configured:
 * without the key every link fails, so the app must not offer one. Fails closed.
 */
export async function isMoonBoardImportOpen(): Promise<boolean> {
  if (!credentialKeyConfigured()) {
    return false;
  }
  return isMoonBoardLogbookImportOpen();
}

const defaultDependencies: GateDependencies = {
  isOpen: isMoonBoardImportOpen,
  handle: handleMoonBoardMigration,
};

/**
 * Adds `importOpen` to the handler's 200 JSON answer. Any other answer (an
 * error, a body that is not a JSON object) goes out untouched.
 */
function reportImportOpen(res: ServerResponse, importOpen: boolean): void {
  const end = res.end.bind(res) as (...args: unknown[]) => ServerResponse;
  res.end = ((chunk?: unknown, ...rest: unknown[]) => {
    if (res.statusCode === 200 && typeof chunk === 'string') {
      let body: unknown;
      try {
        body = JSON.parse(chunk);
      } catch {
        body = undefined;
      }
      if (typeof body === 'object' && body !== null && !Array.isArray(body)) {
        return end(JSON.stringify({ ...body, importOpen }), ...rest);
      }
    }
    return end(chunk, ...rest);
  }) as ServerResponse['end'];
}

/**
 * `moonboard-logbook-import` in front of the once-off MoonBoard routes.
 *
 * Closed, a link or an import request answers 503 with
 * `code: moonboard_import_closed` before the request body is read, so no login
 * is read or stored while the import cannot run. Status, cancel and unlink
 * always reach the handler, so a climber can see and remove what they already
 * gave us.
 *
 * Every 200 answer carries `importOpen`, the same decision, because `GET
 * /status` answers 200 whether the import is open or not: the app offers the
 * import only when `importOpen` is `true`.
 */
export async function handleGatedMoonBoardMigration(
  req: IncomingMessage,
  res: ServerResponse,
  dependencies: GateDependencies = defaultDependencies,
): Promise<void> {
  if (req.method === 'OPTIONS') {
    await dependencies.handle(req, res);
    return;
  }
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  const importOpen = await dependencies.isOpen();
  if (OPENING_CALLS.has(`${req.method ?? ''} ${pathname}`) && !importOpen) {
    res.setHeader('Cache-Control', 'no-store');
    if (!applyCorsHeaders(req, res)) {
      return;
    }
    sendJson(res, 503, { error: 'MoonBoard logbook import is not open yet', code: MOONBOARD_IMPORT_CLOSED_CODE });
    return;
  }
  reportImportOpen(res, importOpen);
  await dependencies.handle(req, res);
}
