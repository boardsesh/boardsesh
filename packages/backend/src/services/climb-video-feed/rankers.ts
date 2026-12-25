import { createPersonServerFlag } from '../person-server-flag';
import { fiveGroups } from './five-groups';
import type { Ranker } from './ranker';

/** The flag that switches a ranker on trial on for somebody (docs/product/video-feed.md#adding-a-ranker). */
export const rankerFlagKey = ({ name }: Pick<Ranker, 'name'>) => 'climb-video-ranker-' + name;

export const onTrial = (ranker: Ranker) => ({ ranker, flag: createPersonServerFlag(rankerFlagKey(ranker)) });

/** Rankers to try beside the first one. None yet, so nobody is asked about. */
const trials = ([] as Ranker[]).map(onTrial);

/** The first ranker on trial that is on for this climber. Otherwise, signed out and while PostHog is down: the five groups. */
export async function pickRanker(viewerId: string | null, candidates = trials): Promise<Ranker> {
  if (viewerId !== null) {
    for (const { ranker, flag } of candidates) {
      if (await flag.isEnabledFor(viewerId)) {
        return ranker;
      }
    }
  }
  return fiveGroups;
}
