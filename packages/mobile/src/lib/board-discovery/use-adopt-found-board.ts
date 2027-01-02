import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useFollowBoard, useProfile } from '../graphql/hooks';
import { useBoardDownloads } from '../../offline/use-board-downloads';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';
import { useAuth } from '../../providers/auth-provider';
import { useOfflineDownloadsEnabled } from '../../providers/feature-flags-provider';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { getSetting, useSetting, offlineBoardKeyForBoard } from '../../settings';
import { reportError } from '../error-reporting';
import { boardOwnershipForViewer, decideAdoptFoundBoard, shouldFollowBoard } from './adopt-found-board-decision';

/**
 * Who is picking. Same degraded-never-blocked read as `/boards`: the profile when
 * it has loaded, else the id stored on the device, so a start with no signal can
 * still tell your own board from someone else's. `viewerId` is `undefined` when
 * neither has answered, which the decision treats as "unknown", never as "not
 * yours".
 *
 * `isAuthenticated` rides along because an unknown viewer and a signed-out one
 * look the same to the decision, and only the first can follow: `followBoard`
 * requires a session, so a signed-out pick would end in a "Couldn't add" toast.
 */
function useViewer(): { isAuthenticated: boolean; viewerId: string | undefined } {
  const { isAuthenticated } = useAuth();
  const { data: profile } = useProfile({ enabled: isAuthenticated });
  const { userId: storedUserId } = useStoredUserId(isAuthenticated && !profile?.id);
  return { isAuthenticated, viewerId: profile?.id ?? storedUserId };
}

/**
 * Whether adopting `board` right now would follow it. Read by the bind before it
 * adopts, so the pick event can say whether the board landed in Your boards
 * without waiting for the adoption that runs after navigation. The same rule and
 * the same viewer as `useAdoptFoundBoard`, so the two agree.
 */
export function useWillFollowFoundBoard() {
  const { isAuthenticated, viewerId } = useViewer();
  return useCallback(
    (board: UserBoard): boolean => isAuthenticated && shouldFollowBoard(boardOwnershipForViewer(board, viewerId)),
    [isAuthenticated, viewerId],
  );
}

export type AdoptFoundBoardOptions = {
  /**
   * Whether this caller may ask "Download X?" after the pick. Defaults to true
   * (the picker and the gym finder). Pass false where a dialog would interrupt:
   * the onboarding bind, which makes its own offer, and the play drawer's wall
   * switch mid-session. The follow still happens, and so does a download the
   * `autoOfflineBoards` setting asked for.
   */
  offerOffline?: boolean;
  /**
   * Whether adopting follows the board. Defaults to true. False for a friend's
   * board, which the caller saves itself so it can offer Undo: only the
   * offline half runs.
   */
  follow?: boolean;
  /**
   * Follow without a toast. For a caller that follows some time after the tap,
   * when a toast would come out of nowhere. A failure is still reported.
   */
  quiet?: boolean;
};

/**
 * Adopt a board the user just picked from discovery (gym finder / Nearby): follow
 * it so it lands in My Boards, then — when offline downloads are available — offer
 * (or auto-run) the download per the user's "keep boards offline by default"
 * setting. Follow is fire-and-forget (idempotent server-side) so it never blocks
 * navigation; the offline confirm rides the root dialog, which survives the modal
 * dismiss that navigating away from the picker triggers.
 */
export function useAdoptFoundBoard({ offerOffline = true, follow = true, quiet = false }: AdoptFoundBoardOptions = {}) {
  const { showToast } = useToast();
  const { t } = useTranslation('boards');
  const { isAuthenticated, viewerId } = useViewer();
  // The toast rides useFollowBoard's config-level onSuccess (it fires after this
  // screen unmounts on navigation); a per-call mutate callback would be dropped.
  const followBoard = useFollowBoard({
    onFollowed: (board) => {
      if (!quiet) {
        showToast(t('mobile.discovery.followed', { name: board.name }), 'success');
      }
    },
    onFollowError: (board, error) => {
      reportError(error);
      if (!quiet) {
        showToast(t('mobile.discovery.followError', { name: board.name }), 'error');
      }
    },
  });
  const { enableBoardsOffline } = useBoardDownloads();
  const confirm = useConfirm();
  const offlineEnabled = useOfflineDownloadsEnabled();
  const [autoOffline] = useSetting('autoOfflineBoards');

  return useCallback(
    async (board: UserBoard) => {
      const decision = decideAdoptFoundBoard({
        ...boardOwnershipForViewer(board, viewerId),
        offlineEnabled,
        autoOffline,
        alreadyEnabledOffline: getSetting('syncEnabledBoards').includes(offlineBoardKeyForBoard(board)),
        offerOffline,
      });

      if (follow && decision.follow && isAuthenticated) {
        followBoard.mutate(board);
      }

      if (decision.offline === 'auto') {
        // The `autoOfflineBoards` setting acting on its own — NOT a tap. Kept
        // distinct from the confirmed branch below so discovery work (#4318) is
        // measured against deliberate opt-ins only.
        enableBoardsOffline(board, { trigger: 'adopt-auto', source: 'adopt' });
        return;
      }
      if (decision.offline === 'ask') {
        const confirmed = await confirm({
          title: t('mobile.offline.enableTitle', { name: board.name }),
          message: t('mobile.offline.enableMessage'),
          confirmLabel: t('mobile.offline.enableConfirm'),
          cancelLabel: t('mobile.manage.cancel'),
        });
        if (confirmed) {
          enableBoardsOffline(board, { trigger: 'adopt-confirmed', source: 'adopt' });
        }
      }
    },
    // followBoard.mutate is stable; depending on the whole `followBoard` object
    // (fresh each render) would churn this callback and every onSelect built on it.
    [
      followBoard.mutate,
      enableBoardsOffline,
      confirm,
      offlineEnabled,
      autoOffline,
      offerOffline,
      follow,
      isAuthenticated,
      viewerId,
      t,
    ],
  );
}
