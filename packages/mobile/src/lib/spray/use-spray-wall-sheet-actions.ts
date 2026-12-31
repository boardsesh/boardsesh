import { useCallback, useEffect, useMemo, useRef } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { sprayWallResetStarted } from '@boardsesh/analytics';
import type { DismissAndWaitResult } from '../../providers/sheet-presentation-provider';
import {
  liveSprayWallActions,
  type SprayDetailRowKey,
  type SprayShareTarget,
} from '../../components/board-discovery/spray-detail-rows';
import { useDeferredSheetData } from '../../hooks/use-deferred-sheet-data';
import { confirmSprayWallReset } from './confirm-spray-wall-reset';
import { getSprayWall, sprayWallViewerGeneration, subscribeToSprayWalls } from './spray-wall-registry';
import { trackSprayEvent } from './spray-telemetry';

type ShareSnapshot = SprayShareTarget & { wallUuid: string; wallName: string };

function boardActionSignature(board: UserBoard | null, viewerUserId: string | null | undefined): string {
  return board
    ? JSON.stringify([
        viewerUserId,
        board.uuid,
        board.layoutId,
        board.boardType,
        board.canEdit,
        board.isPublic,
        board.isUnlisted,
        board.slug,
        board.angle,
        board.name,
        board.ownerId,
      ])
    : '';
}

/**
 * Own action lifetimes above the panel, which unmounts after normal dismissal.
 *
 * `viewerUserId` is who is signed in: a reset is the wall owner's alone, so the
 * reset rows compare it with the board's `ownerId`.
 */
export function useSprayWallSheetActions(
  board: UserBoard | null,
  dismissAndWait: () => Promise<DismissAndWaitResult>,
  viewerUserId: string | null | undefined,
) {
  const { t } = useTranslation('boards');
  const boardRef = useRef(board);
  boardRef.current = board;
  const viewerUserIdRef = useRef(viewerUserId);
  viewerUserIdRef.current = viewerUserId;
  const signature = useMemo(() => boardActionSignature(board, viewerUserId), [board, viewerUserId]);
  const signatureRef = useRef(signature);
  signatureRef.current = signature;
  const mountedRef = useRef(false);
  const requestRef = useRef(0);
  const pendingRef = useRef(false);
  const {
    data: shareSnapshot,
    visible: shareVisible,
    open: showShare,
    close: closeShare,
    clearIfClosed: clearShareSnapshot,
  } = useDeferredSheetData<ShareSnapshot>();

  const cancelPendingAction = useCallback(() => {
    requestRef.current += 1;
    pendingRef.current = false;
  }, []);
  useEffect(() => {
    cancelPendingAction();
    closeShare();
  }, [signature, cancelPendingAction, closeShare]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelPendingAction();
    };
  }, [cancelPendingAction]);

  // The board panel is gone while the QR code is visible. Close a withdrawn
  // link here, keeping its snapshot mounted through the closing animation.
  useEffect(() => {
    if (!shareVisible || !shareSnapshot || !board) {
      return;
    }
    const checkShare = () => {
      const { shareTarget } = liveSprayWallActions(board, viewerUserId, getSprayWall(board.layoutId));
      if (shareTarget?.url !== shareSnapshot.url) {
        closeShare();
      }
    };
    const unsubscribe = subscribeToSprayWalls(checkShare);
    checkShare();
    return unsubscribe;
  }, [board, viewerUserId, shareVisible, shareSnapshot, closeShare]);

  const openAction = useCallback(
    async (wallUuid: string, action: SprayDetailRowKey | 'share') => {
      const activeWall = boardRef.current;
      if (pendingRef.current || !activeWall || activeWall.uuid !== wallUuid) {
        return;
      }
      const readActions = () =>
        liveSprayWallActions(activeWall, viewerUserIdRef.current, getSprayWall(activeWall.layoutId));
      const { maintenanceRows, shareTarget } = readActions();
      const row = maintenanceRows.find((candidate) => candidate.key === action);
      const href = row?.href;
      const target = action === 'share' ? shareTarget : null;
      if (!target && !href) {
        return;
      }
      const startingSignature = signatureRef.current;
      const viewerGeneration = sprayWallViewerGeneration();
      const request = ++requestRef.current;
      // Registry changes do not necessarily rerender the host, and the panel
      // unmounts during dismissal. Check again after each native transition.
      const stillAllowed = () => {
        if (
          !mountedRef.current ||
          request !== requestRef.current ||
          startingSignature !== signatureRef.current ||
          viewerGeneration !== sprayWallViewerGeneration()
        ) {
          return false;
        }
        const current = readActions();
        return target
          ? current.shareTarget?.url === target.url
          : current.maintenanceRows.some((candidate) => candidate.key === action && candidate.href === href);
      };
      pendingRef.current = true;
      try {
        if (row?.confirmsReset) {
          const confirmed = await confirmSprayWallReset({
            title: t('sprayResetConfirm.title'),
            body: t('sprayResetConfirm.body'),
            start: t('sprayResetConfirm.start'),
            cancel: t('sprayResetConfirm.cancel'),
          });
          if (!confirmed || !stillAllowed()) {
            return;
          }
          // Once per confirm tap. Read against `Board Created` with `isReset`,
          // the ratio is confirms per completed reset.
          trackSprayEvent(sprayWallResetStarted('board_sheet'));
        }
        const result = await dismissAndWait();
        if (result.status !== 'dismissed' || !stillAllowed()) {
          return;
        }
        if (target) {
          showShare({ ...target, wallUuid, wallName: activeWall.name });
        } else if (href) {
          router.push(href);
        }
      } finally {
        if (request === requestRef.current) {
          pendingRef.current = false;
        }
      }
    },
    [dismissAndWait, t, showShare],
  );

  const openMaintenance = useCallback(
    (wallUuid: string, action: SprayDetailRowKey) => {
      void openAction(wallUuid, action);
    },
    [openAction],
  );
  const openShare = useCallback(
    (wallUuid: string) => {
      void openAction(wallUuid, 'share');
    },
    [openAction],
  );

  return {
    openMaintenance,
    openShare,
    cancelPendingAction,
    shareSnapshot,
    shareVisible,
    closeShare,
    clearShareSnapshot,
  };
}
