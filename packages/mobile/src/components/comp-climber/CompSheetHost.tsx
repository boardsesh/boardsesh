import { useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import type { DismissSurfaceAndWait } from '../create-climb/use-create-climb-navigation';
import { usePushAfterPlayerDismiss } from '../play-drawer/use-push-after-player-dismiss';
import { useCompSheetHost } from '../../lib/comps/comp-sheet-store';
import { buildCompViewerModel } from '../../lib/comps/comp-viewer-model';
import { useBoardCompWatch } from '../../lib/comps/use-board-comp-watch';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import { CompSheet } from './CompSheet';
import { compWatchHref } from './comp-watch-route';

const NO_ENTRIES: never[] = [];

type CompSheetHostProps = {
  dismissPlayerAndWait?: DismissSurfaceAndWait;
  /**
   * Offer Open, to the Comp screen. False in a modal route with no way to close itself
   * first (New climb, the wall display): the Comp screen would land beneath it.
   */
  watchable?: boolean;
};

/**
 * Hosts the Comp sheet every lighting path opens when a comp holds the board
 * (`requestCompSheet`). Mounted at the root (over the tabs), in the iPad pane,
 * inside `/play`, New climb and the wall display, so the sheet presents over
 * whichever is on top. Inside the player, Open closes the player
 * before pushing the Comp screen, or the card would land beneath the modal.
 */
export function CompSheetHost({ dismissPlayerAndWait, watchable = true }: CompSheetHostProps) {
  const { visible, close } = useCompSheetHost();
  const enabled = useGymCompsEnabled();
  const { data: activeBoard } = useActiveBoard();
  const boardUuid = enabled && visible ? (activeBoard?.uuid ?? null) : null;
  const { snapshot, serverNow } = useBoardCompWatch(boardUuid, { enabled: enabled && visible });
  const model = useMemo(
    () => (snapshot ? buildCompViewerModel({ comp: null, snapshot, myEntries: NO_ENTRIES, nowMs: serverNow() }) : null),
    [snapshot, serverNow],
  );
  const router = useRouter();
  const pushAfterPlayerDismiss = usePushAfterPlayerDismiss(dismissPlayerAndWait, 'comp-sheet-watch');
  const compUuid = model?.compUuid ?? null;
  const watch = useCallback(() => {
    if (!compUuid) {
      return;
    }
    close();
    pushAfterPlayerDismiss(() => router.push(compWatchHref(compUuid, 'root', { boardUuid })));
  }, [close, compUuid, boardUuid, pushAfterPlayerDismiss, router]);
  if (!enabled) {
    return null;
  }
  return (
    <CompSheet visible={visible} onClose={close} model={model} onWatch={compUuid && watchable ? watch : undefined} />
  );
}
