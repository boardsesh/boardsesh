import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import {
  CreateWorkoutSchema,
  WorkoutListQuerySchema,
  WorkoutListSchema,
  WorkoutConflictSchema,
} from '@boardsesh/public-api';
import {
  AppWorkoutDailyLimit,
  AppWorkoutError,
  createPartnerWorkout,
  readPartnerWorkout,
  listPartnerWorkouts,
  cancelPartnerWorkout,
} from '../../services/public-api/workouts';
import { PartnerRateLimited, partnerRateLimitedHeaders } from '../partner-rate-limits';
import { recordPartnerBusyRefusal } from '../../services/partner-busy-refusals';
import {
  observePartnerLimit,
  readPartnerApiLimitsMode,
  type PartnerApiLimitName,
} from '../../services/public-api/limits-mode';
import { errorOutcome, unauthorized, CHALLENGE_INVALID_TOKEN, type ApiOutcome } from './outcome';
import type { PublicApiRequestRoute } from './http';
import type { PartnerRuntime } from './router';
import type { PartnerApiPrincipal } from '../../auth/partner/bearer';

export class WorkoutBodyError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const MAX_BODY_BYTES = 65_536;
/**
 * Body reads in flight per process and per client address, always applied;
 * per app and per connection, applied as `PARTNER_API_LIMITS_MODE` says. A
 * connection's creates serialize on its lock anyway, so 8 covers a week of
 * workouts sent at once; an app may take half the process's pool.
 */
export const WORKOUT_BODY_READ_LIMITS = { total: 128, perAddress: 8, perApp: 64, perConnection: 8 } as const;
/** In `enforce`, a body gets one second plus one more per 16 KiB it carries, never more than five. */
const BODY_GRACE_MS = 1000;
const BODY_BYTES_PER_SECOND = 16_384;
const BODY_DEADLINE_MS = 5000;

/** How long a body of this size may take: a slow drip of a small body is cut off early. */
export function workoutBodyDeadlineMs(bytes: number): number {
  return Math.min(BODY_DEADLINE_MS, BODY_GRACE_MS + Math.ceil((bytes * 1000) / BODY_BYTES_PER_SECOND));
}

let bodyReads = 0;
const readsByKey = new Map<string, number>();

/** The per-app and per-connection slots, which `PARTNER_API_LIMITS_MODE` governs. */
function governedSlots(reader: WorkoutBodyReader): Array<{ key: string; limit: number; name: PartnerApiLimitName }> {
  const slots: Array<{ key: string; limit: number; name: PartnerApiLimitName }> = [];
  if (reader.clientId === undefined) {
    return slots;
  }
  slots.push({ key: `app:${reader.clientId}`, limit: WORKOUT_BODY_READ_LIMITS.perApp, name: 'workout_bodies_per_app' });
  if (reader.connectionId !== undefined) {
    slots.push({
      key: `connection:${reader.connectionId}`,
      limit: WORKOUT_BODY_READ_LIMITS.perConnection,
      name: 'workout_bodies_per_connection',
    });
  }
  return slots;
}

/**
 * Who a body read is charged to: its address, and on `/v1` its app and
 * connection. The gym MCP route bounds its connections itself (four calls
 * each, 32 in all) and charges the address alone.
 */
export interface WorkoutBodyReader {
  address: string;
  clientId?: string;
  connectionId?: string;
}

/** Buffer before a database/admission permit is held. */
export async function readWorkoutBody(req: IncomingMessage, reader: WorkoutBodyReader): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new WorkoutBodyError(400, 'Send an application/json body.');
  }
  const declaredLength = Number(req.headers['content-length']);
  if (declaredLength > MAX_BODY_BYTES) {
    throw new WorkoutBodyError(413, 'Request body must not exceed 64 KB.');
  }
  const limitsMode = readPartnerApiLimitsMode();
  const addressKey = `address:${reader.address}`;
  const governed = limitsMode === 'off' ? [] : governedSlots(reader);
  if (
    bodyReads >= WORKOUT_BODY_READ_LIMITS.total ||
    (readsByKey.get(addressKey) ?? 0) >= WORKOUT_BODY_READ_LIMITS.perAddress
  ) {
    throw new WorkoutBodyError(503, 'The server is busy. Try again shortly.');
  }
  const full = governed.find(({ key, limit }) => (readsByKey.get(key) ?? 0) >= limit);
  if (full && reader.clientId !== undefined) {
    if (limitsMode === 'enforce') {
      // The app's own share: warn-only in the busy alert. Observe records nothing.
      recordPartnerBusyRefusal('api', 'app_share');
      throw new WorkoutBodyError(503, 'The server is busy. Try again shortly.');
    }
    observePartnerLimit(reader.clientId, full.name, {
      inFlight: (readsByKey.get(full.key) ?? 0) + 1,
      allowed: full.limit,
    });
  }
  const keys = [addressKey, ...governed.map(({ key }) => key)];
  bodyReads += 1;
  for (const key of keys) {
    readsByKey.set(key, (readsByKey.get(key) ?? 0) + 1);
  }
  let body: Buffer;
  const startedAt = Date.now();
  const knownLength = Number.isFinite(declaredLength) && declaredLength > 0 ? declaredLength : 0;
  try {
    body = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let length = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // In `enforce`, re-armed as bytes arrive: a body without a length earns time only by sending.
      const armDeadline = () => {
        clearTimeout(timer);
        const allowedMs =
          limitsMode === 'enforce' ? workoutBodyDeadlineMs(Math.max(knownLength, length)) : BODY_DEADLINE_MS;
        const remaining = startedAt + allowedMs - Date.now();
        timer = setTimeout(() => finish(new WorkoutBodyError(408, 'Request body timed out.')), Math.max(0, remaining));
        timer.unref();
      };
      const finish = (result: Buffer | Error) => {
        clearTimeout(timer);
        req.off('data', onData);
        req.off('end', onEnd);
        req.off('error', onError);
        req.off('close', onClose);
        if (result instanceof Buffer) {
          resolve(result);
        } else {
          reject(result);
        }
      };
      const onData = (chunk: Buffer) => {
        length += chunk.length;
        if (length > MAX_BODY_BYTES) {
          finish(new WorkoutBodyError(413, 'Request body must not exceed 64 KB.'));
        } else {
          chunks.push(chunk);
          if (!knownLength) {
            armDeadline();
          }
        }
      };
      const onEnd = () => finish(Buffer.concat(chunks));
      const onError = () => finish(new WorkoutBodyError(400, 'Unable to read request body.'));
      const onClose = () => {
        if (!req.complete) {
          finish(new WorkoutBodyError(400, 'Incomplete request body.'));
        }
      };
      armDeadline();
      req.on('data', onData);
      req.on('end', onEnd);
      req.on('error', onError);
      req.on('close', onClose);
    });
  } finally {
    bodyReads -= 1;
    for (const key of keys) {
      const remaining = (readsByKey.get(key) ?? 1) - 1;
      if (remaining) {
        readsByKey.set(key, remaining);
      } else {
        readsByKey.delete(key);
      }
    }
  }
  const tookMs = Date.now() - startedAt;
  if (limitsMode === 'observe' && reader.clientId !== undefined && tookMs > workoutBodyDeadlineMs(body.length)) {
    observePartnerLimit(reader.clientId, 'workout_body_deadline', {
      tookMs,
      allowedMs: workoutBodyDeadlineMs(body.length),
    });
  }
  try {
    return JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    throw new WorkoutBodyError(400, 'Body is not valid JSON.');
  }
}

export async function serveWorkoutRoute(
  runtime: PartnerRuntime,
  principal: PartnerApiPrincipal,
  route: PublicApiRequestRoute,
  req: IncomingMessage,
  requestId: string,
  body?: unknown,
): Promise<ApiOutcome> {
  const scope =
    route.kind === 'workouts-create' || route.kind === 'workout-cancel' ? 'workouts:write' : 'workouts:read';
  if (!principal.scopes.includes(scope)) {
    return errorOutcome(403, 'insufficient_scope', `This call needs ${scope}.`, requestId, {
      headers: { 'www-authenticate': `Bearer error="insufficient_scope", scope="${scope}"` },
    });
  }
  try {
    switch (route.kind) {
      case 'workouts-create': {
        const key = z.uuid().safeParse(req.headers['idempotency-key']);
        if (!key.success) {
          return errorOutcome(400, 'invalid_request', 'Idempotency-Key must be a UUID.', requestId, {
            field: 'Idempotency-Key',
          });
        }
        const spec = CreateWorkoutSchema.safeParse(body);
        if (!spec.success) {
          const issue = spec.error.issues[0];
          return errorOutcome(422, 'invalid_block', issue.message, requestId, {
            field: issue.path.join('.') || 'body',
          });
        }
        return {
          status: 201,
          body: await createPartnerWorkout(
            runtime.database,
            principal,
            spec.data,
            key.data,
            new Date(),
            runtime.configuration.resource,
          ),
        };
      }
      case 'workout-get':
        return {
          status: 200,
          body: await readPartnerWorkout(
            runtime.database,
            principal,
            route.workoutId ?? '',
            runtime.configuration.resource,
          ),
        };
      case 'workouts-list': {
        const query = WorkoutListQuerySchema.safeParse(
          Object.fromEntries(new URL(req.url ?? '', 'https://api.boardsesh.com').searchParams),
        );
        if (!query.success) {
          return errorOutcome(400, 'invalid_request', 'Invalid workout query.', requestId);
        }
        return {
          status: 200,
          body: WorkoutListSchema.parse(
            await listPartnerWorkouts(runtime.database, principal, query.data, runtime.configuration.resource),
          ),
        };
      }
      case 'workout-cancel':
        await cancelPartnerWorkout(runtime.database, principal, route.workoutId ?? '', runtime.configuration.resource);
        return { status: 204 };
      default:
        throw new Error('Not a workout route.');
    }
  } catch (error) {
    if (!(error instanceof AppWorkoutError)) {
      throw error;
    }
    if (error.code === 'invalid_token') {
      return unauthorized(requestId, CHALLENGE_INVALID_TOKEN, 'changed_under_lock');
    }
    if (error instanceof AppWorkoutDailyLimit) {
      return errorOutcome(429, 'workout_daily_limit', error.message, requestId, {
        headers: partnerRateLimitedHeaders(new PartnerRateLimited(error.limit, error.retryAfterSeconds)),
        refusal: 'workout_daily_limit',
      });
    }
    const outcome = errorOutcome(error.status, error.code, error.message, requestId, { field: error.field });
    return error.existing
      ? { ...outcome, body: WorkoutConflictSchema.parse({ ...outcome.body, existing: error.existing }) }
      : outcome;
  }
}
