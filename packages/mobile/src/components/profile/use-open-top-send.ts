import { useCallback } from 'react';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import type { ProfileScopeMode } from '../../lib/profile-scope-store';
import { trackProfileSectionTapped } from '../../lib/profile-summary/profile-summary-analytics';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import type { TopSendCardItem } from './TopSendCard';

/**
 * Opens a top send's climb in the play drawer, on its own board, angle and size, and reports the tap.
 * The Profile's shelf and the Top sends screen open a climb the same way, so they share this.
 */
export function useOpenTopSend(mode: ProfileScopeMode): (item: TopSendCardItem) => void {
  const router = useScopedRouter();
  const { openPlayDrawer } = useDrawerHost();
  return useCallback(
    (item: TopSendCardItem) => {
      if (item.layoutId === null) {
        return;
      }
      trackProfileSectionTapped('topSends', mode);
      openClimbInPlayDrawer(
        {
          kind: 'ref',
          climbUuid: item.climbUuid,
          boardType: item.boardType,
          layoutId: item.layoutId,
          angle: item.angle,
          sizeId: item.sizeId,
          setIds: item.setIds,
        },
        { openPlayDrawer, router },
      );
    },
    [mode, openPlayDrawer, router],
  );
}
