// "New here?" on Climbs (epic #8915): the bound board's gym's picks, the read,
// the dismissal shared with the gym page, and every tap.

import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import { useGymPicks } from '../../lib/graphql/hooks/use-gym-picks';
import { climbsGymPicks, shouldShowClimbsGymPicks } from '../../lib/gym-picks/climbs-gym-picks';
import { useGymPicksDismissed } from '../../lib/gym-picks/gym-picks-dismissed';
import { useGymPicksEnabled } from '../../lib/gym-picks/gym-picks-flags';
import { useOpenGymPick } from '../../lib/gym-picks/use-open-gym-pick';
import { hapticSelection } from '../../lib/haptics';
import { useAuth } from '../../providers/auth-provider';
import { isGymViewerResolved } from '../../components/gym-page/gym-page-view-model';
import { useToast } from '../../providers/toast-provider';
import { useViewerUserId } from '../use-viewer-user-id';

export type ClimbsGymPicks = {
  /** The shelf heads the list; the first-connect card and the tips wait. */
  visible: boolean;
  /** This board's picks first, then the gym's other boards'. */
  picks: readonly GymPickRow[];
  gymName: string | null;
  onOpenPick: (pick: GymPickRow, position: number) => void;
  onDismiss: () => void;
};

export function useClimbsGymPicks(board: UserBoard | null | undefined): ClimbsGymPicks {
  const { t } = useTranslation('boards');
  const { showToast } = useToast();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const viewerUserId = useViewerUserId();
  const enabled = useGymPicksEnabled();
  const gymUuid = board?.gymUuid ?? null;
  const boardUuid = board?.uuid ?? null;
  // The gym page's key and rule (`isGymViewerResolved`): one read serves both,
  // and a signed-in climber is not read once as a stranger and again as them.
  const viewerId = isAuthenticated ? (viewerUserId ?? undefined) : undefined;
  const identityResolved = isGymViewerResolved(authLoading, isAuthenticated, viewerId);
  const { picks: gymPicks, loaded } = useGymPicks(gymUuid, {
    enabled: enabled && identityResolved,
    viewerId: viewerId ?? null,
  });
  const { dismissed, dismiss } = useGymPicksDismissed(gymUuid);

  const picks = useMemo(() => climbsGymPicks(gymPicks, boardUuid), [gymPicks, boardUuid]);
  const visible = shouldShowClimbsGymPicks({ enabled, gymUuid, loaded, dismissed, pickCount: picks.length });

  const openPick = useOpenGymPick({ surface: 'climbs', stack: 'root' });
  const onOpenPick = useCallback(
    (pick: GymPickRow, position: number) => openPick({ board: pick.board, playlistUuid: pick.playlist.uuid }, position),
    [openPick],
  );
  const onDismiss = useCallback(() => {
    hapticSelection();
    dismiss();
    showToast(t('mobile.gymPicks.hiddenToast'));
  }, [dismiss, showToast, t]);

  const gymName = board?.gymName?.trim() || null;
  return useMemo(
    () => ({ visible, picks, gymName, onOpenPick, onDismiss }),
    [visible, picks, gymName, onOpenPick, onDismiss],
  );
}
