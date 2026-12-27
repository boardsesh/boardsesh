import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { PlayDrawerOpenTarget } from '../components/play-drawer/play-drawer-types';
import { drawerOverVideo } from '../lib/climb-videos/drawer-over-video';
import {
  resolveSwitchBoardTarget,
  type SwitchBoardLabels,
  type SwitchBoardTargetInput,
} from '../lib/boards/switch-board-target';
import type { useSwitchBoard, SwitchBoardOutcome } from '../lib/boards/use-switch-board';
import { useConfirm } from './dialog-provider';
import type { BoardConfig } from './drawer-host-provider';

type SwitchInputs = Omit<SwitchBoardTargetInput, 'sprayKindLabel'> & {
  shared: PlayDrawerOpenTarget | null;
  switchBoard: ReturnType<typeof useSwitchBoard>;
};

/** The player's label and tap must refer to the same destination. A shared
 * link additionally asks before changing the selection, even within one gym. */
export function useDrawerBoardSwitch({
  shared,
  switchBoard,
  climbBoard,
  activeBoard,
  gymBoards,
  ownedBoards,
  isBoardVisible,
}: SwitchInputs) {
  const confirm = useConfirm();
  const { t } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const resolveSwitchBoardForDrawer = useCallback(
    (shownBoard?: BoardConfig, labels?: SwitchBoardLabels) =>
      resolveSwitchBoardTarget({
        climbBoard: shownBoard ?? climbBoard,
        activeBoard,
        gymBoards,
        ownedBoards,
        isBoardVisible,
        sprayKindLabel: labels?.sprayKindLabel,
        sharedClimb: shared?.climb,
        sharedBoard: shared?.options?.sharedBoard,
      }),
    [climbBoard, activeBoard, gymBoards, ownedBoards, isBoardVisible, shared],
  );
  const latest = useRef({ resolveSwitchBoardForDrawer, activeBoard, shared });
  latest.current = { resolveSwitchBoardForDrawer, activeBoard, shared };
  const pending = useRef(false);
  const handleSwitchBoardFromDrawer = useCallback(
    (shownBoard?: BoardConfig): Promise<SwitchBoardOutcome> | void => {
      const selected = latest.current;
      const target = selected.resolveSwitchBoardForDrawer(shownBoard);
      if (!target) {
        return;
      }
      if (target.via === 'picker') {
        // The picker requires an explicit selection and persists that choice. A drawer over the video its climb
        // was opened from takes that video along, or the video is what they find once the picker closes.
        router.dismiss(1 + (drawerOverVideo()?.videosUnder() ?? 0));
        router.push({ pathname: '/boards', params: { returnTo: '/(tabs)/home' } });
        return;
      }
      const activate = (board: UserBoard) =>
        switchBoard(
          board,
          selected.activeBoard ?? null,
          target.via === 'gym' ? 'move_to_wall_callout' : 'switch_board_button',
        );
      if (!selected.shared) {
        return activate(target.board);
      }
      if (pending.current) {
        return Promise.resolve('noop');
      }
      pending.current = true;
      return confirm({
        title: t('playView.sharedClimb.confirm', { board: target.board.name.trim() || target.name }),
        message: t('playView.sharedClimb.remember'),
        confirmLabel: t('playView.wallControl.switchBoard'),
        cancelLabel: tCommon('actions.cancel'),
      })
        .then((confirmed): Promise<SwitchBoardOutcome> | SwitchBoardOutcome => {
          // A newer link, account, board selection or destination supersedes this dialog.
          const current = latest.current;
          const resolved = current.resolveSwitchBoardForDrawer(shownBoard);
          if (
            !confirmed ||
            current.shared !== selected.shared ||
            current.activeBoard?.uuid !== selected.activeBoard?.uuid ||
            !resolved ||
            resolved.via === 'picker' ||
            resolved.board.uuid !== target.board.uuid
          ) {
            return 'failed';
          }
          return activate(resolved.board);
        })
        .finally(() => {
          pending.current = false;
        });
    },
    [confirm, switchBoard, t, tCommon],
  );
  return { resolveSwitchBoardForDrawer, handleSwitchBoardFromDrawer };
}
