/**
 * Thrown for any answer from the recap summary but the card's 200 or its 404,
 * so an outage is never served as "not found". Carries the status and nothing
 * of the request: the URL can hold the owner's signature.
 *
 * Its own dependency-free module because `instrumentation.ts` reads it too.
 */
export class RecapShareSummaryUnavailableError extends Error {
  constructor(readonly status: number | null) {
    super(`Recap share summary unavailable${status === null ? '' : ` (${status})`}`);
    this.name = 'RecapShareSummaryUnavailableError';
  }
}

/**
 * A visitor who spent their own recap limit. They get the error page; it is not
 * a fault to report, and reporting it would let anyone fill Sentry by reloading.
 */
export function isRecapShareRateLimited(error: unknown): boolean {
  return error instanceof RecapShareSummaryUnavailableError && error.status === 429;
}
