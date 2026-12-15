import type { IncomingMessage, ServerResponse } from 'node:http';
import Busboy from 'busboy';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { boardSerialClaims } from '@boardsesh/db/schema';
import { GYM_PHOTO_MAX_UPLOAD_BYTES } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { hasAdmin } from '../graphql/resolvers/social/roles';
import {
  claimPhotoKey,
  privateClaimStorageAvailable,
  serialClaimFields,
  submitBoardSerialClaim,
} from '../services/board-serial-claims';
import { getFromS3Strict } from '../storage/s3';
import { checkRateLimit, RateLimitError } from '../utils/rate-limiter';
import { logger } from '../utils/logger';
import { validateHttpAuthToken } from './auth-admission';
import { applyCorsHeaders } from './cors';
import { extractAuthTokenFromHeader } from './gym-image-upload';
import { guardUploadFileStream, pipeStreamToResponse, sendJson } from './http-utils';

const ROUTE = '/api/board-serial-claims';

function readSubmission(req: IncomingMessage) {
  return new Promise<{ fields: Record<string, string>; photo?: Buffer } | null>((resolve) => {
    let parser: ReturnType<typeof Busboy>;
    try {
      parser = Busboy({
        headers: req.headers,
        limits: { files: 1, fileSize: GYM_PHOTO_MAX_UPLOAD_BYTES + 1, fields: 3, fieldSize: 128, parts: 5 },
      });
    } catch {
      req.resume();
      resolve(null);
      return;
    }
    const fields: Record<string, string> = Object.create(null);
    let photo: Buffer | undefined;
    let invalid = false;
    const invalidate = () => {
      invalid = true;
    };
    parser.on('fieldsLimit', invalidate);
    parser.on('filesLimit', invalidate);
    parser.on('partsLimit', invalidate);
    parser.on('field', (name, field, info) => {
      if (info.valueTruncated || info.nameTruncated || name in fields) {
        invalidate();
        return;
      }
      fields[name] = field;
    });
    parser.on('file', (name, stream, { mimeType }) => {
      // Use a constant field in diagnostics. User input can include a serial.
      guardUploadFileStream(stream, { route: ROUTE, field: 'photo' });
      if (name !== 'photo' || mimeType !== 'image/jpeg') {
        invalidate();
        stream.resume();
        return;
      }
      const chunks: Buffer[] = [];
      stream.on('limit', invalidate);
      stream.on('error', invalidate);
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        photo = Buffer.concat(chunks);
      });
    });
    parser.on('error', () => {
      req.resume();
      resolve(null);
    });
    req.once('aborted', () => {
      parser.destroy();
      resolve(null);
    });
    parser.on('finish', () => resolve(invalid ? null : { fields, photo }));
    req.pipe(parser);
  });
}

async function readPhoto(res: ServerResponse, uuid: string | null, userId: string) {
  const claimUuid = z.uuid().safeParse(uuid);
  if (!claimUuid.success || !(await hasAdmin(userId))) {
    return sendJson(res, 404, { error: 'not_found' });
  }
  const [claim] = await db
    .select({ uuid: boardSerialClaims.uuid })
    .from(boardSerialClaims)
    .where(
      and(
        eq(boardSerialClaims.uuid, claimUuid.data),
        eq(boardSerialClaims.hasPhoto, true),
        isNull(boardSerialClaims.reviewedAt),
      ),
    );
  if (!claim || !privateClaimStorageAvailable()) {
    return sendJson(res, 404, { error: 'not_found' });
  }
  const photo = await getFromS3Strict('private', claimPhotoKey(claim.uuid));
  if (!photo) {
    return sendJson(res, 404, { error: 'not_found' });
  }
  res.writeHead(200, {
    'Content-Type': 'image/jpeg',
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  await pipeStreamToResponse(photo.stream, res, { route: ROUTE, source: 'private claim photo' });
}

/** A photo never has a browser-readable storage URL, even for a reviewer. */
export async function handleBoardSerialClaims(req: IncomingMessage, res: ServerResponse, url: URL) {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  try {
    const token = extractAuthTokenFromHeader(req);
    if (!token) {
      req.resume();
      return sendJson(res, 401, { error: 'unauthenticated' });
    }
    const admission = await validateHttpAuthToken(token, res);
    if (!admission.available) {
      req.resume();
      return;
    }
    if (!admission.auth) {
      req.resume();
      return sendJson(res, 401, { error: 'unauthenticated' });
    }
    const { userId } = admission.auth;
    if (req.method === 'GET') {
      checkRateLimit(`readClaimPhoto:${userId}`, 30);
      await readPhoto(res, url.searchParams.get('claimUuid'), userId);
      return;
    }
    checkRateLimit(`submitSerialClaim:${userId}`, 5);
    const submission = await readSubmission(req);
    const input = serialClaimFields.safeParse(submission?.fields);
    if (!input.success || !submission) {
      return sendJson(res, 400, { error: 'invalid' });
    }
    const status = await submitBoardSerialClaim(input.data, userId, submission.photo);
    const codes = { invalid: 400, forbidden: 403, pending: 409, unavailable: 503, submitted: 201 };
    sendJson(res, codes[status], { status });
  } catch (error) {
    req.resume();
    if (error instanceof RateLimitError) {
      return sendJson(res, 429, { error: 'rate_limited' });
    }
    // Drizzle errors can include bound parameter values. Do not log evidence.
    logger.error('Board serial claim request failed');
    sendJson(res, 500, { error: 'unavailable' });
  }
}
