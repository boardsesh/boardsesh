import { vi } from 'vite-plus/test';

export const posthogOrigin = 'https://posthog.example';

type Flag = { testers: string[] };

/**
 * PostHog's answers for flags that are on for the ids they name, through a `fetch` of its own. `fake-posthog-flags.ts`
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
    const enabled = flag.testers.includes(id);
    return Response.json({ flags: { [key]: { key, enabled } } });
  });
  return { flags, asked, fetch };
}
