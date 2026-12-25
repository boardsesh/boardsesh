import { GraphQLError } from 'graphql';
import { z } from 'zod';

export const PART_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;

export function workerConfig() {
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

/** The switch above all others for our own videos. Deleting, reporting and the sweep never ask for it. */
export const isVideoHostingOn = () => process.env.HOSTED_BETA_ENABLED === 'true' && workerConfig() !== null;

/** The pilot screens, for the accounts in the list. Videos on a climb have switches of their own (switches.ts). */
export function hostedBetaEnabled(userId?: string | null): boolean {
  return Boolean(
    userId &&
    process.env.HOSTED_BETA_USER_IDS?.split(',').some((allowedId) => allowedId.trim() === userId) &&
    isVideoHostingOn(),
  );
}

type Action = 'begin' | 'finish' | 'status' | 'playback' | 'hide' | 'show' | 'delete';
/** What the climber chose, in whole milliseconds on the clip's own clock. */
type VideoEdit = { trimStartMs: number; trimEndMs: number | null; muted: boolean; coverAtMs: number | null };

const serviceUnavailable = () =>
  new GraphQLError('Video service unavailable', { extensions: { code: 'HOSTED_BETA_UNAVAILABLE' } });

// Neither successful grant bodies nor raw provider errors belong in GraphQL
// errors, request logs or tracing. Never follow redirects with the service key.
// Null means the Worker is there and refused: it answers 404 to every such call.
async function askWorker<T>(
  id: string,
  action: Action,
  body: { sizeBytes: number; edit?: VideoEdit; portraitOnly?: true } | { etags: string[] } | null,
  responseSchema: z.ZodType<T>,
): Promise<T | null> {
  const unavailable = serviceUnavailable();
  const worker = workerConfig();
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
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw unavailable;
    }
    return responseSchema.parse(await response.json());
  } catch {
    throw unavailable;
  }
}

async function callWorker<T>(...request: Parameters<typeof askWorker<T>>): Promise<T> {
  const answer = await askWorker(...request);
  if (answer === null) {
    throw serviceUnavailable();
  }
  return answer;
}

const grantUrl = z.url().refine((raw) => {
  const url = new URL(raw);
  return url.protocol === 'https:' && url.origin === workerConfig()?.origin && !url.username && !url.password;
});

export const partCount = (bytes: number) => Math.ceil(bytes / PART_BYTES);
const partUrls = (bytes: number) => z.array(grantUrl).length(partCount(bytes));

export async function beginUpload(id: string, bytes: number) {
  const upload = await callWorker(id, 'begin', { sizeBytes: bytes }, z.object({ partUrls: partUrls(bytes) }));
  return { id, partSize: PART_BYTES, urls: upload.partUrls };
}

/**
 * Start or resume a video on a climb, which has to be 9:16. Null when the Worker holds this id for another file, or
 * was told to forget it.
 */
export function beginEditedUpload(id: string, bytes: number, edit: VideoEdit) {
  return askWorker(
    id,
    'begin',
    { sizeBytes: bytes, edit, portraitOnly: true },
    z.object({
      partUrls: partUrls(bytes),
      uploadedParts: z.array(z.number().int().min(1).max(partCount(bytes))),
    }),
  );
}

export function finishUpload(id: string, etags: string[]) {
  return callWorker(id, 'finish', { etags }, z.object({ status: z.enum(['processing', 'ready', 'failed']) }));
}

const measure = z.number().int().positive();
const mediaFacts = z.object({ width: measure, height: measure, durationMs: measure, hasAudio: z.boolean() });
const jobStatus = z.enum(['uploading', 'processing', 'ready', 'failed', 'deleted', 'missing']);

export function getStatus(id: string) {
  return callWorker(
    id,
    'status',
    null,
    z.object({
      status: jobStatus,
      generation: z.uuid().optional(),
      media: mediaFacts.optional(),
      reason: z.string().optional(),
    }),
  );
}

export function playbackGrant(id: string) {
  return callWorker(id, 'playback', null, z.object({ url: grantUrl }));
}

/** Hiding ends every link that is out, but for the climber's own. The files stay, so it can be undone. */
export function setHidden(id: string, isHidden: boolean) {
  return callWorker(id, isHidden ? 'hide' : 'show', null, z.object({ status: jobStatus }));
}

export function removeVideo(id: string) {
  return callWorker(id, 'delete', null, z.object({ status: z.literal('deleted') }));
}
