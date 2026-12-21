import { memo, useCallback } from 'react';
import { useRouter } from 'expo-router';
import type { CompSummary } from '@boardsesh/graphql/operations/comps';
import { useGymComps } from '../../lib/comps/use-gym-comps';
import { hapticSelection } from '../../lib/haptics';
import { compSetupHref } from '../comp-setup/comp-setup-route';
import { GymCompsSectionView, type GymCompsSectionState } from './GymCompsSectionView';
import { useGymRouteStack } from './use-gym-route-stack';

function compsSectionState(failed: boolean, loading: boolean): GymCompsSectionState {
  if (failed) {
    return 'error';
  }
  return loading ? 'loading' : 'ready';
}

/**
 * The gym page's Comps shelf, wired: reads the gym's comps and opens a comp's
 * setup in the stack the page stands in. Only mounted while the `gym-comps`
 * flag is on (`buildGymPageItems`' `showComps`). A comp the viewer hosts or
 * judges opens its setup; the climbers' comp screen comes later, so until then
 * other rows open nothing (the view drops their chevron).
 */
export const GymCompsSection = memo(function GymCompsSection({
  gymUuid,
  canCreate,
}: {
  gymUuid: string;
  canCreate: boolean;
}) {
  const router = useRouter();
  const stack = useGymRouteStack();
  const { comps, isLoading, error, refetch } = useGymComps(gymUuid, { enabled: true });
  const state = compsSectionState(Boolean(error) && comps.length === 0, isLoading);

  const onOpenComp = useCallback(
    (comp: CompSummary) => {
      hapticSelection();
      router.push(compSetupHref('overview', { compUuid: comp.uuid }, stack));
    },
    [router, stack],
  );
  const onNewComp = useCallback(() => {
    hapticSelection();
    router.push(compSetupHref('details', { gymUuid }, stack));
  }, [router, stack, gymUuid]);
  const onRetry = useCallback(() => void refetch(), [refetch]);

  return (
    <GymCompsSectionView
      comps={comps}
      state={state}
      canCreate={canCreate}
      onOpenComp={onOpenComp}
      onNewComp={onNewComp}
      onRetry={onRetry}
    />
  );
});
