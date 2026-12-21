import { setTimeout as pause } from 'node:timers/promises';

export class BusyTickBatch extends Error {}

function retryable(error: unknown): boolean {
  if (error instanceof BusyTickBatch) {
    return true;
  }
  // Drizzle wraps statement errors. A failure at commit can arrive directly.
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  return (
    !!cause &&
    typeof cause === 'object' &&
    'code' in cause &&
    (cause.code === '40001' || cause.code === '40P01' || cause.code === '55P03')
  );
}

/** Only retry whole transactions. A checkpoint or a count must never advance on a failed attempt. */
export async function retryOpinionBatch<Result>(run: () => Promise<Result>): Promise<Result> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 3 || !retryable(error)) {
        throw error;
      }
      await pause(200 * 2 ** attempt + Math.random() * 100);
    }
  }
}
