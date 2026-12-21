import { useCompLightingFollower } from '../../lib/comps/use-comp-lighting-follower';
import { useCompOutboxRuntime } from '../../lib/comps/use-comp-outbox-runtime';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';

/**
 * Gym comps at the app root (#8916): the judge's score outbox, which sends taps
 * whatever screen is open, and the lighting follower on the phone a host marked
 * to light the board. Renders nothing; mounts nothing while `gym-comps` is off.
 */
export function CompRuntime() {
  return useGymCompsEnabled() ? <CompRuntimeBody /> : null;
}

function CompRuntimeBody() {
  useCompOutboxRuntime();
  useCompLightingFollower(true);
  return null;
}
