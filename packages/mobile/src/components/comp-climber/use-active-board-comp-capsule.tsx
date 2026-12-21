import { useCallback, useMemo, type ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { useActiveBoardCompLeadUp } from '../../lib/comps/use-comp-lead-up';
import { hapticSelection } from '../../lib/haptics';
import { useSettledHeaderValue } from '../chrome/use-settled-header-value';
import { CompLeadUpCapsule } from './CompLeadUpCapsule';
import { compWatchHref } from './comp-watch-route';

/**
 * The Climbs header's comp capsule for the active board (epic #8916, slice 7):
 * the lead-up from 6 days out, on the day and while the comp is on, opening
 * the Comp screen. Undefined with the `gym-comps` flag off, with no comp, or
 * once the climber hid that stage. Settled like the wall capsules, so it never
 * swaps the native title under the player's dismiss (#6619).
 */
export function useActiveBoardCompCapsule(): ReactNode | undefined {
  const router = useRouter();
  const compLeadUp = useSettledHeaderValue(useActiveBoardCompLeadUp());
  const compUuid = compLeadUp?.leadUp.compUuid ?? null;
  const compBoardUuid = compLeadUp?.leadUp.boardUuid ?? null;
  const openComp = useCallback(() => {
    if (!compUuid) {
      return;
    }
    hapticSelection();
    router.push(compWatchHref(compUuid, 'root', { boardUuid: compBoardUuid }));
  }, [router, compUuid, compBoardUuid]);
  return useMemo(
    () =>
      compLeadUp ? (
        <CompLeadUpCapsule leadUp={compLeadUp.leadUp} onPress={openComp} onHide={compLeadUp.hide} />
      ) : undefined,
    [compLeadUp, openComp],
  );
}
