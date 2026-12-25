import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { CLIENT_IDENTITY_HEADER, UNKNOWN_CLIENT } from '@boardsesh/shared-schema/client-identity';
import { handleBoardLookupRequest } from '../graphql/board-lookup-request';
import { logRefusedRequest } from '../graphql/refused-request-log';
import { MAX_REQUEST_BYTES } from '../graphql/request-limits';
import type { createYogaInstance } from '../graphql/yoga';
import { resolveClientIdentity } from '../services/client-usage';
import { readBodyUpTo, sendJson } from './http-utils';

/**
 * Answers in the shape of a GraphQL error, so every client reads it like one.
 * The connection stays open: a client that is still sending gets the answer too.
 */
function refuseLargeRequest(req: IncomingMessage, res: ServerResponse, size?: number): void {
  logRefusedRequest({
    transport: 'http',
    unit: 'bytes',
    size,
    limit: MAX_REQUEST_BYTES,
    client: resolveClientIdentity(req.headers[CLIENT_IDENTITY_HEADER]).clientIdentityRaw ?? UNKNOWN_CLIENT,
  });
  sendJson(res, 413, {
    errors: [{ message: 'The request is too large', extensions: { code: 'PAYLOAD_TOO_LARGE' } }],
  });
}

/** False when the request is over the limit and the answer has already been sent. */
async function admitRequestBody(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  // Node holds a body to its Content-Length, so a length under the limit is enough.
  if (req.headers['transfer-encoding'] === undefined) {
    const declaredBytes = Number(req.headers['content-length'] ?? 0);
    if (declaredBytes <= MAX_REQUEST_BYTES) {
      return true;
    }
    // Node takes in the body, because nobody has read any of it.
    refuseLargeRequest(req, res, declaredBytes);
    return false;
  }

  const body = await readBodyUpTo(req, MAX_REQUEST_BYTES);
  if (body === null) {
    refuseLargeRequest(req, res);
    return false;
  }
  // The request has been read to its end, so Yoga takes the bytes from `body`.
  Object.assign(req, { body: Readable.from([body]) });
  return true;
}

/** Hands `/graphql` to Yoga. CORS is the caller's. */
export async function handleGraphqlHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  yoga: ReturnType<typeof createYogaInstance>,
): Promise<void> {
  // Yoga builds its URL as `http://<Host><target>`, which an absolute-form
  // target turns into an invalid URL and a 500 carrying a stack trace. It
  // reads `originalUrl` first, so `req.url` stays as sent: the region trust
  // check in utils/flag-country.ts compares it to the path Cloudflare clears
  // that header on, and a rewrite would make other forms pass as that path.
  if (!req.url?.startsWith('/')) {
    Object.assign(req, { originalUrl: url.pathname + url.search });
  }

  await handleBoardLookupRequest(req, res, async () => {
    if (await admitRequestBody(req, res)) {
      await yoga.handle(req, res);
    }
  });
}
