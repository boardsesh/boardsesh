import { useFeatureFlag } from '../../providers/feature-flag-context';

/**
 * Gym arrival (docs/product/gym-arrival.md) behind the `gym-arrival-kill` kill
 * switch. Read `!== true`: unresolved means on, but the scan waits for the
 * flags to resolve before it starts, so a kill is never missed by a beat. It
 * also honours `picker-auto-scan-kill`, which stops every scan nobody asked for.
 */
export function useGymArrivalEnabled(): boolean {
  const killed = useFeatureFlag('gym-arrival-kill') === true;
  const autoScansKilled = useFeatureFlag('picker-auto-scan-kill') === true;
  return !killed && !autoScansKilled;
}
