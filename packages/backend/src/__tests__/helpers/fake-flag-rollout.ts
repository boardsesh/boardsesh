import { createHash } from 'node:crypto';
import { vi } from 'vite-plus/test';

export const posthogOrigin = 'https://posthog.example';

type Flag = { percentage?: number; testers?: string[] };

/** Where PostHog puts an id in a rollout, from 0 to 100. */
export function placeInRollout(flagKey: string, id: string) {
  const hash = createHash('sha1').update(`${flagKey}.${id}`).digest('hex').slice(0, 15);
  return (parseInt(hash, 16) / 2 ** 60) * 100;
}

/**
 * PostHog's answers for flags that are on for the ids they name and for a
 * percentage of all others, through a `fetch` of its own. `fake-posthog-flags.ts`
 * is the one for a real server in a test, with yes or no per account.
 */
export function fakeFlagRollout() {
  /** Leave a flag out for one that was never made, or that is disabled. */
  const flags: Record<string, Flag> = {};
  const asked: string[] = [];
  const fetch = vi.fn(async (_url: string, init: { body: string }) => {
    const { distinct_id: id, flag_keys_to_evaluate: keys } = JSON.parse(init.body) as {
      distinct_id: string;
      flag_keys_to_evaluate: [string];
    };
    asked.push(id);
    const [key] = keys;
    const flag = flags[key];
    if (!flag) {
      return Response.json({ flags: {} });
    }
    const enabled = Boolean(flag.testers?.includes(id)) || placeInRollout(key, id) <= (flag.percentage ?? 0);
    return Response.json({ flags: { [key]: { key, enabled } } });
  });
  return { flags, asked, fetch };
}
