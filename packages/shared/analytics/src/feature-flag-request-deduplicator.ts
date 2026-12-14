export type FeatureFlagResponse = {
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
  body?: ReadableStream<Uint8Array> | null;
};

type ResponseSource = Pick<FeatureFlagResponse, 'status' | 'text' | 'body'>;
type BufferedResponse = Pick<FeatureFlagResponse, 'status' | 'body'> & { readBody: () => Promise<string> };
type RequestEntry = {
  key: string;
  response: Promise<BufferedResponse>;
  expiresAt: number | null;
  isCancelled: () => boolean;
};

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return candidate !== null && typeof candidate === 'object' && !Array.isArray(candidate);
}

export type FeatureFlagRequestDeduplicatorOptions = {
  now?: () => number;
  reuseWindowMs?: number;
};

function isReusableResponse(body: string): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return false;
  }
  if (!isRecord(payload) || (!isRecord(payload.flags) && !isRecord(payload.featureFlags))) {
    return false;
  }
  if (
    isRecord(payload.flags) &&
    Object.values(payload.flags).some(
      (flag) =>
        !isRecord(flag) ||
        typeof flag.enabled !== 'boolean' ||
        (flag.variant !== undefined && flag.variant !== null && typeof flag.variant !== 'string') ||
        flag.failed === true,
    )
  ) {
    return false;
  }
  if (
    isRecord(payload.featureFlags) &&
    Object.values(payload.featureFlags).some((flag) => typeof flag !== 'boolean' && typeof flag !== 'string')
  ) {
    return false;
  }
  const quotaLimited = payload.quotaLimited;
  return (
    (!Array.isArray(quotaLimited) || quotaLimited.length === 0) &&
    !payload.errorsWhileComputingFlags &&
    !payload.requestError
  );
}

/**
 * Collapse one client's identical /flags request burst, including the extra
 * reload the SDK queues behind an in-flight request. The caller's key must
 * include the complete request and authority: no cross-account reuse is safe.
 * A different key immediately forgets the previous entry, even if it is still
 * in flight. Nothing is persisted and a later refresh still reaches PostHog.
 * Supply cancellation state so even a transport that ignores abort cannot
 * leave a completed response reusable after the original request is cancelled.
 */
export function createFeatureFlagRequestDeduplicator({
  now = Date.now,
  reuseWindowMs = 1_000,
}: FeatureFlagRequestDeduplicatorOptions = {}): (
  key: string,
  send: () => Promise<ResponseSource>,
  isCancelled?: () => boolean,
) => Promise<FeatureFlagResponse> {
  let current: RequestEntry | null = null;

  return async (key, send, isCancelled = () => false) => {
    let entry = current;
    if (
      !entry ||
      entry.key !== key ||
      entry.isCancelled() ||
      isCancelled() ||
      (entry.expiresAt !== null && now() >= entry.expiresAt)
    ) {
      const nextEntry: RequestEntry = {
        key,
        expiresAt: null,
        isCancelled,
        response: Promise.resolve().then(async () => {
          try {
            const response = await send();
            let bodyPromise: Promise<string> | null = null;
            const readBody = () => (bodyPromise ??= Promise.resolve().then(() => response.text()));
            const buffered = { status: response.status, readBody };
            if (response.status < 200 || response.status >= 300) {
              // The SDK retries statuses such as 503 without reading the body.
              // A failing or stalled error body must not delay that decision.
              if (current === nextEntry) {
                current = null;
              }
              return { ...buffered, body: response.body };
            }
            const body = await readBody();
            if (current === nextEntry) {
              if (!isCancelled() && isReusableResponse(body)) {
                nextEntry.expiresAt = now() + reuseWindowMs;
              } else {
                current = null;
              }
            }
            return buffered;
          } catch (error) {
            if (current === nextEntry) {
              current = null;
            }
            throw error;
          }
        }),
      };
      entry = current = nextEntry;
    }
    const { status, readBody, body } = await entry.response;
    // Never share a consumable native Response body between SDK calls. Each
    // caller can read the buffered text/JSON independently, including errors.
    return {
      status,
      text: readBody,
      json: async () => JSON.parse(await readBody()) as unknown,
      ...(body !== undefined ? { body } : {}),
    };
  };
}
