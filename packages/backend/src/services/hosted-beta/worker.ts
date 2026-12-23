import { GraphQLError } from 'graphql';
import { z } from 'zod';

export const PART_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

function config() {
  const token = process.env.HOSTED_BETA_SERVICE_TOKEN?.trim();
  const base = process.env.HOSTED_BETA_WORKER_URL;
  if (!base || !token || token.length < 32 || !URL.canParse(base)) {
    return null;
  }
  const url = new URL(base);
  if (url.protocol !== 'https:' || url.href !== url.origin + '/') {
    return null;
  }
  return { origin: url.origin, token };
}

export function hostedBetaEnabled(userId?: string | null): boolean {
  return Boolean(
    userId &&
    process.env.HOSTED_BETA_ENABLED === 'true' &&
    process.env.HOSTED_BETA_USER_IDS?.split(',').some((allowedId) => allowedId.trim() === userId) &&
    config(),
  );
}

type Action = 'begin' | 'finish' | 'status' | 'playback' | 'delete';

// Neither successful grant bodies nor raw provider errors belong in GraphQL
// errors, request logs or tracing. Never follow redirects with the service key.
async function callWorker<T>(
  id: string,
  action: Action,
  body: { sizeBytes: number } | { etags: string[] } | null,
  responseSchema: z.ZodType<T>,
): Promise<T> {
  const unavailable = new GraphQLError('Video service unavailable', {
    extensions: { code: 'HOSTED_BETA_UNAVAILABLE' },
  });
  const worker = config();
  if (!worker) {
    throw unavailable;
  }
  try {
    const response = await fetch(`${worker.origin}/internal/videos/${id}/${action}`, {
      method: 'POST',
      body: JSON.stringify(body ?? {}),
      headers: { Authorization: `Bearer ${worker.token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    });
    if (!response.ok) {
      throw unavailable;
    }
    return responseSchema.parse(await response.json());
  } catch {
    throw unavailable;
  }
}

const grantUrl = z.url().refine((raw) => {
  const url = new URL(raw);
  return url.protocol === 'https:' && url.origin === config()?.origin && !url.username && !url.password;
});

export async function beginUpload(id: string, bytes: number) {
  const { partUrls } = await callWorker(
    id,
    'begin',
    { sizeBytes: bytes },
    z.object({
      partUrls: z.array(grantUrl).length(Math.ceil(bytes / PART_BYTES)),
    }),
  );
  return { id, partSize: PART_BYTES, urls: partUrls };
}

export function finishUpload(id: string, etags: string[]) {
  return callWorker(id, 'finish', { etags }, z.object({ status: z.enum(['processing', 'ready', 'failed']) }));
}

export function getStatus(id: string) {
  return callWorker(
    id,
    'status',
    null,
    z.object({ status: z.enum(['uploading', 'processing', 'ready', 'failed', 'deleted', 'missing']) }),
  );
}

export function playbackGrant(id: string) {
  return callWorker(id, 'playback', null, z.object({ url: grantUrl }));
}

export function removeVideo(id: string) {
  return callWorker(id, 'delete', null, z.object({ status: z.literal('deleted') }));
}
