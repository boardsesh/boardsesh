import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { MoonBoardMigrationNotLinked } from '@boardsesh/db/moonboard';
import { applyCorsHeaders } from './cors';
import { validateHttpAuthToken } from './auth-admission';
import { sendJson } from './http-utils';
import { moonBoardMigrationService } from '../services/moonboard-migration';
import { MoonBoardCredentialKeyUnavailable } from '../services/moonboard-credential-key';
import {
  MoonBoardVerificationRejected,
  MoonBoardVerificationUnavailable,
} from '../services/moonboard-migration-verifier';
import { RateLimitError } from '../utils/rate-limiter';
import { logger } from '../utils/logger';

const MAX_BODY_BYTES = 4096;
const linkBody = z
  .object({ username: z.string().trim().min(1).max(254), password: z.string().min(1).max(1024) })
  .strict();
const emptyBody = z.object({}).strict();
const methods: Record<string, readonly string[]> = {
  account: ['POST', 'DELETE'],
  request: ['POST'],
  status: ['GET'],
  cancel: ['POST'],
};
class BodyTooLarge extends Error {}
async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new BodyTooLarge();
    }
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw.trim() ? (JSON.parse(raw) as unknown) : {};
}

/**
 * Authenticated, explicit consent to one once-off import of the linked
 * account's logbook, favourites and lists; separate from CSV imports.
 */
export async function handleMoonBoardMigration(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Include preflight failures in the no-store contract too.
  res.setHeader('Cache-Control', 'no-store');
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
  const operation = parsedUrl.pathname.slice('/api/moonboard-migration/'.length);
  if (!methods[operation]?.includes(req.method ?? '')) {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  try {
    const token = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      sendJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const admission = await validateHttpAuthToken(token, res);
    if (!admission.available) {
      return;
    }
    if (!admission.auth) {
      sendJson(res, 401, { error: 'Invalid or expired token' });
      return;
    }
    const userId = admission.auth.userId;
    if (parsedUrl.search) {
      sendJson(res, 400, { error: 'Query parameters are not supported' });
      return;
    }
    let body: unknown;
    try {
      body = await readBody(req);
    } catch (error) {
      sendJson(res, error instanceof BodyTooLarge ? 413 : 400, { error: 'Invalid request body' });
      return;
    }
    if (operation === 'account' && req.method === 'POST') {
      const parsed = linkBody.safeParse(body);
      if (!parsed.success) {
        sendJson(res, 400, { error: 'Invalid request body' });
        return;
      }
      sendJson(res, 200, await moonBoardMigrationService.link(userId, parsed.data.username, parsed.data.password));
      return;
    }
    if (!emptyBody.safeParse(body).success) {
      sendJson(res, 400, { error: 'Invalid request body' });
      return;
    }
    let result: Awaited<ReturnType<(typeof moonBoardMigrationService)['disconnect' | 'request' | 'cancel' | 'status']>>;
    if (operation === 'account') {
      result = await moonBoardMigrationService.disconnect(userId);
    } else if (operation === 'request') {
      result = await moonBoardMigrationService.request(userId);
    } else if (operation === 'cancel') {
      result = await moonBoardMigrationService.cancel(userId);
    } else {
      result = await moonBoardMigrationService.status(userId);
    }
    sendJson(res, 200, result);
  } catch (error) {
    if (error instanceof RateLimitError) {
      sendJson(
        res,
        429,
        { error: 'Wait before trying to link again' },
        { 'Retry-After': String(error.retryAfterSeconds) },
      );
    } else if (error instanceof MoonBoardVerificationUnavailable) {
      sendJson(
        res,
        503,
        { error: 'MoonBoard account verification is temporarily unavailable' },
        { 'Retry-After': '60' },
      );
    } else if (error instanceof MoonBoardCredentialKeyUnavailable) {
      logger.error('[MoonBoardMigration] MOONBOARD_CREDENTIALS_SECRET is missing or equals the shared key');
      sendJson(res, 503, { error: 'MoonBoard account linking is not available yet' }, { 'Retry-After': '60' });
    } else if (error instanceof MoonBoardVerificationRejected) {
      sendJson(res, 422, { error: 'MoonBoard credentials could not be verified' });
    } else if (error instanceof MoonBoardMigrationNotLinked) {
      sendJson(res, 409, { error: 'Link a MoonBoard account before requesting an import' });
    } else {
      // Provider/SQL errors can contain submitted passwords, tokens or source data.
      // Neither log nor serialize their message, stack, response, or parameters.
      sendJson(res, 500, { error: 'MoonBoard migration request failed' });
    }
  }
}
