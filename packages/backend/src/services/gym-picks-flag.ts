import { GraphQLError } from 'graphql';
import { createPersonServerFlag } from './person-server-flag';

/**
 * `gym-picks`, read per person (docs/product/gym-picks.md#the-flag): PostHog's
 * answer for the staffer's `users.id`. It gates picking lists (`gymPickOptions`)
 * and saving them (`setGymPicks`); reading a gym's picks stays open, so a gym
 * keeps its picks while the flag is off. Fails closed.
 */
export const GYM_PICKS_FLAG = 'gym-picks';

const gymPicksFlag = createPersonServerFlag(GYM_PICKS_FLAG);

export async function requireGymPicksAccess(userId: string): Promise<void> {
  if (!(await gymPicksFlag.isEnabledFor(userId))) {
    throw new GraphQLError("Gym picks aren't open to your gym yet.", {
      extensions: { code: 'GYM_PICKS_CLOSED' },
    });
  }
}

export function resetGymPicksFlagForTests(): void {
  gymPicksFlag.resetForTests();
}
