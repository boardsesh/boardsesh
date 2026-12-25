import type { IncomingMessage, ServerResponse } from 'http';
import type { ZodError } from 'zod';
import type { LogbookImportErrorCode, LogbookImportFailedEvent } from '@boardsesh/shared-schema';
import { CLIENT_IDENTITY_HEADER, UNKNOWN_CLIENT } from '@boardsesh/shared-schema/client-identity';
import { isDatabaseUnavailableCode } from '../graphql/mask-error';
import { resolveClientIdentity } from '../services/client-usage';
import { logger } from '../utils/logger';
import { getPostgresErrorCode } from '../utils/postgres-errors';
import { RateLimitError } from '../utils/rate-limiter';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';
import { validateHttpAuthToken } from './auth-admission';
import { sendJson } from './http-utils';
import { describeLogbookFileProblem } from './logbook-import-file-problem';

/**
 * What the two logbook file imports (`aurora-import.ts`, `moonboard-import.ts`)
 * share: who may import, how much, and what they answer when it goes wrong.
 *
 * Every answer is one sentence of ours in `error` and a `code`. www prints
 * `error` as it is. The app has its own translated text and prints none of it.
 */

const RATE_LIMIT_WINDOW_MS = 60_000;
const BYTES_PER_MEGABYTE = 1024 * 1024;

function refuse(
  res: ServerResponse,
  statusCode: number,
  refusal: { code: LogbookImportErrorCode; error: string; details?: unknown },
  extraHeaders?: Record<string, string>,
): void {
  sendJson(res, statusCode, refusal, extraHeaders);
}

/** The climber's id, or null when the answer has already been sent. */
export async function authenticateLogbookImport(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
  const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (token) {
    const admission = await validateHttpAuthToken(token, res);
    if (!admission.available) {
      return null;
    }
    if (admission.auth) {
      return admission.auth.userId;
    }
  }
  refuse(res, 401, { code: 'UNAUTHENTICATED', error: 'Sign in again to import your logbook.' });
  return null;
}

/** False when this climber is over the limit and the answer has already been sent. */
export async function admitLogbookImport(
  req: IncomingMessage,
  res: ServerResponse,
  userId: string,
  operation: string,
  maxRequestsPerMinute: number,
): Promise<boolean> {
  try {
    await checkRateLimitRedis(userId, operation, maxRequestsPerMinute, RATE_LIMIT_WINDOW_MS);
    return true;
  } catch (error) {
    if (!(error instanceof RateLimitError)) {
      throw error;
    }
    // The line the GraphQL limiter writes, so one search finds both.
    logger.warn('[rate-limit] rejected', {
      operation,
      client: resolveClientIdentity(req.headers[CLIENT_IDENTITY_HEADER]).clientIdentityRaw ?? UNKNOWN_CLIENT,
      userId,
      transport: 'http',
    });
    refuse(
      res,
      429,
      {
        code: 'RATE_LIMITED',
        error: 'That was a lot of imports at once, so wait a minute and import the same file again.',
      },
      { 'Retry-After': String(error.retryAfterSeconds) },
    );
    return false;
  }
}

/** Null once the body passes `maxBytes`. */
async function readBodyText(req: IncomingMessage, maxBytes: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let bytesRead = 0;

  // By default, leaving this loop early also cuts the request off from its socket,
  // and then nothing can take in the rest of the upload (see the `resume` below).
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const chunkBuffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    bytesRead += chunkBuffer.byteLength;
    if (bytesRead > maxBytes) {
      return null;
    }
    chunks.push(chunkBuffer);
  }

  return Buffer.concat(chunks).toString('utf8');
}

/** The parsed body, or null when the answer has already been sent. */
export async function readLogbookImportBody(
  req: IncomingMessage,
  res: ServerResponse,
  maxBytes: number,
): Promise<{ json: unknown } | null> {
  try {
    const bodyText = await readBodyText(req, maxBytes);
    if (bodyText !== null) {
      return { json: bodyText.trim() ? (JSON.parse(bodyText) as unknown) : {} };
    }
  } catch {
    // Both clients send JSON they built themselves, so a body that is not JSON
    // was cut off on the way here. It says nothing about the climber's file.
    refuse(res, 400, {
      code: 'BAD_USER_INPUT',
      error: "Your file didn't arrive in one piece, so check your connection and import it again.",
    });
    return null;
  }

  // Take in the rest of the upload without keeping it. A client that sends the whole
  // file before it reads the answer would otherwise wait for good and see no reason.
  req.resume();
  refuse(res, 413, {
    code: 'PAYLOAD_TOO_LARGE',
    error: `This file is too big to import: the limit is ${maxBytes / BYTES_PER_MEGABYTE} MB.`,
  });
  return null;
}

/** Answers a file that does not have the shape we import, with what is wrong with it. */
export function refuseLogbookFile(res: ServerResponse, body: unknown, validationError: ZodError): void {
  refuse(res, 400, {
    code: 'BAD_USER_INPUT',
    error: describeLogbookFileProblem(body, validationError.issues[0]),
    details: validationError.flatten(),
  });
}

/**
 * Logs an import that broke halfway and returns what the climber is told. The
 * error itself is written for us, so it goes to the log and never in the answer.
 *
 * `fileProblem` is what is wrong with their file, when that is what broke it.
 */
export function logbookImportFailure(
  logTag: string,
  error: unknown,
  fileProblem: string | null,
): LogbookImportFailedEvent {
  const errorCode = getPostgresErrorCode(error);
  if (fileProblem) {
    logger.warn(`[${logTag}] Import stopped at a value in the file`, { errorCode }, error);
    return { type: 'error', error: fileProblem, code: 'BAD_USER_INPUT' };
  }
  logger.error(`[${logTag}] Import failed`, { errorCode }, error);
  return {
    type: 'error',
    error: 'Something went wrong on our end, so import the same file again in a few minutes.',
    code: isDatabaseUnavailableCode(errorCode) ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_SERVER_ERROR',
  };
}
