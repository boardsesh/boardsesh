import { GraphQLError } from 'graphql';
import { createPersonServerFlag } from '../person-server-flag';

/** The same flag and authenticated/anonymous identities as www's build-plan gate. */
const CNC_PACKS_FLAG = 'cnc-packs';
const ANONYMOUS_DISTINCT_ID = 'anonymous-web-visitor';
const cncPacksFlag = createPersonServerFlag(CNC_PACKS_FLAG);

/**
 * PostHog is the only CNC release switch. Evaluate before new generator work,
 * outside transactions; existing results and downloads never ask this gate.
 * Invalid/unavailable answers fail closed and are not cached as a rollout refusal.
 */
export async function isCncCreationAllowed(userId: string | null): Promise<boolean> {
  return cncPacksFlag.isEnabledFor(userId ?? ANONYMOUS_DISTINCT_ID);
}

export async function requireCncCreationAccess(userId: string | null): Promise<void> {
  if (!(await isCncCreationAllowed(userId))) {
    throw new GraphQLError('The build-pack service is unavailable right now. Try again in a minute.', {
      extensions: { code: 'CNC_WORKER_UNAVAILABLE' },
    });
  }
}

export async function requireCncCheckoutAccess(userId: string): Promise<void> {
  if (!(await isCncCreationAllowed(userId))) {
    throw new GraphQLError('Build-pack generation is unavailable right now. Try again in a minute.', {
      extensions: { code: 'CNC_CHECKOUT_UNAVAILABLE' },
    });
  }
}

export function resetCncReleaseAccessForTests(): void {
  cncPacksFlag.resetForTests();
}
