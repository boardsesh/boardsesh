import { memo, useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import type { CompSummary } from '@boardsesh/graphql/operations/comps';
import { gymCompLeadUp } from '../../lib/comps/comp-lead-up';
import { useGymComps } from '../../lib/comps/use-gym-comps';
import { nowMs } from '../../lib/clock';
import { compWatchHref } from '../comp-climber/comp-watch-route';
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
 * The gym page's Comps shelf, wired: reads the gym's comps and opens them in
 * the stack the page stands in. Only mounted while the `gym-comps` flag is on
 * (`buildGymPageItems`' `showComps`). A comp the viewer hosts or judges opens
 * its setup; any other opens the Comp screen, and the next one within 7 days
 * gets a card with "I'm in".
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
      if (canCreate || comp.viewerRole) {
        router.push(compSetupHref('overview', { compUuid: comp.uuid }, stack));
      } else {
        router.push(compWatchHref(comp.uuid, stack, { boardUuid: comp.boardUuid }));
      }
    },
    [router, stack, canCreate],
  );
  const onJoinComp = useCallback(
    (comp: CompSummary) => {
      hapticSelection();
      router.push(compWatchHref(comp.uuid, stack, { boardUuid: comp.boardUuid, join: true }));
    },
    [router, stack],
  );
  const leadUp = useMemo(() => {
    const found = gymCompLeadUp(comps, { gymUuid, canCreate, nowMs: nowMs() });
    return found ? { ...found, onJoin: onJoinComp } : null;
  }, [comps, gymUuid, canCreate, onJoinComp]);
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
      leadUp={leadUp}
    />
  );
});
