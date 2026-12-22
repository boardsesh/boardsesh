import type { ServerResponse } from 'node:http';
import { logger } from '../utils/logger';

type Operation = 'redirect' | 'lookup' | 'issue';
// Same millisecond bounds as public-api-usage, plus a distinct overflow bin.
const bounds = [10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10_000, 30_000, 60_000];
type Bucket = {
  operation: Operation;
  status: number;
  requests: number;
  invalid: number;
  latencyMs: Record<string, number>;
};

// Only the operation and the status we sent can partition these counts.
// No URLs, codes, targets or client identities enter the reporter.
const buckets = new Map<string, Bucket>();
let allocations = { created: 0, reused: 0 };

/** Count insert winners independently of HTTP delivery or client prewarming. */
export function recordShareAllocation(result: keyof typeof allocations): void {
  allocations[result] += 1;
}

/** A malformed request and a withdrawn destination both return 404. */
export function observePublicShare(response: ServerResponse, operation: Operation) {
  const started = performance.now();
  const observation = { invalid: false };
  // ServerResponse closes after normal completion or premature disconnect.
  // In the latter case its default status of 200 would hide a failed lookup.
  response.once('close', () => {
    const elapsed = performance.now() - started;
    const status = response.writableFinished ? response.statusCode : 0;
    const key = `${operation}:${status}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        operation,
        status,
        requests: 0,
        invalid: 0,
        latencyMs: Object.fromEntries([...bounds, 'overflow'].map((bound) => [bound, 0])),
      };
      buckets.set(key, bucket);
    }
    bucket.requests += 1;
    if (observation.invalid) {
      bucket.invalid += 1;
    }
    const bin = bounds.find((bound) => elapsed <= bound) ?? 'overflow';
    bucket.latencyMs[bin] += 1;
  });
  return observation;
}

function p95UpperBound(bucket: Bucket): number | null {
  let count = 0;
  for (const bound of bounds) {
    count += bucket.latencyMs[bound];
    if (count >= Math.ceil(bucket.requests * 0.95)) {
      return bound;
    }
  }
  return null;
}

/** Per-replica deltas. Sum the bins across replicas before computing a percentile. */
export function flushPublicShareUsage(): void {
  try {
    if (allocations.created || allocations.reused) {
      logger.info('[public-share] code allocations', { event: 'public_share.allocations', ...allocations });
    }
    for (const bucket of buckets.values()) {
      logger.info('[public-share] request summary', {
        event: 'public_share.usage',
        ...bucket,
        p95Ms: p95UpperBound(bucket),
      });
    }
  } catch {
    // A log transport failure must never take down the timer or the HTTP server.
  } finally {
    buckets.clear();
    allocations = { created: 0, reused: 0 };
  }
}

/** The HTTP server owns this timer and flushes the partial minute on close. */
export function startPublicShareUsageReporter(): NodeJS.Timeout {
  return setInterval(flushPublicShareUsage, 60_000).unref();
}
