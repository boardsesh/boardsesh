// How long each post rests before the engine looks at it again. Lost with the app: a start tries everything at once.

const SECOND = 1_000;
export const FIRST_CHECK_AFTER = 4 * SECOND;
const SLOWEST_CHECK = 300 * SECOND;

type Wait = { until: number; pause: number; count: number; misses: number };

export function postWaits(now: () => number) {
  const waits = new Map<string, Wait>();
  const waitFor = (id: string, pause: number, count = 0, misses = 0) => {
    waits.set(id, { until: now() + pause, pause, count, misses });
  };
  return {
    of: (id: string): Readonly<Wait> => waits.get(id) ?? { until: 0, pause: 0, count: 0, misses: 0 },
    isWaiting: ({ id }: { id: string }) => (waits.get(id)?.until ?? 0) > now(),
    waitFor,
    /** Looks again later, a little less often every time. */
    checkLater: (id: string, misses: number) => {
      const count = (waits.get(id)?.count ?? 0) + 1;
      waitFor(id, Math.min(FIRST_CHECK_AFTER * 1.5 ** count, SLOWEST_CHECK), count, misses);
    },
    end: (id: string) => void waits.delete(id),
    clear: () => waits.clear(),
  };
}
