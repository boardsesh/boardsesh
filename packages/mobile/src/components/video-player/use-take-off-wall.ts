import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTell } from '../../hooks/use-tell';
import { useViewerUserId } from '../../hooks/use-viewer-user-id';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { isVideoGone } from '../../lib/climb-videos/is-video-gone';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { reportHandledError } from '../../lib/error-reporting';
import { useBoard } from '../../lib/graphql/hooks';
import { useSprayWallForActions } from '../../lib/spray/use-spray-wall-archive';
import { removeClimbVideoFromWall } from '../../lib/video-post/climb-video-report-requests';
import { useConfirm } from '../../providers/dialog-provider';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { viewerOwnsSprayWall } from '../board-discovery/spray-detail-rows';
import { isSprayBoard } from '../create-climb/spray-climb-rules';

/**
 * "Take off my wall", for the owner of a Spraywall on somebody else's video. `run` is null for everyone
 * else, and where we don't know whose wall it is: a video opened from a profile. The server has the last
 * word. It is for good, so it asks first.
 */
export function useTakeOffWall(
  { id, isMine, climber }: ShownVideo,
  board: BoardConfig | undefined,
  generation: number,
  onGone: () => void,
) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const tell = useTell();
  const client = useQueryClient();
  const viewerUserId = useViewerUserId();
  const wall = useSprayWallForActions(board && isSprayBoard(board.boardName) ? board.layoutId : null);
  const isAllowed = !isMine && viewerOwnsSprayWall({ ownerId: wall?.whereabouts?.ownerId }, viewerUserId);
  // A wall's uuid is its board's too, and only the board knows the name.
  const { data: wallBoard } = useBoard(isAllowed ? (wall?.wallUuid ?? null) : null);
  const [isWorking, setWorking] = useState(false);
  const isBusy = useRef(false);

  /** Resolves false when it has to be tried again. */
  const takeOff = async (): Promise<boolean> => {
    setWorking(true);
    try {
      await removeClimbVideoFromWall(id);
      goneVideos.hide([id]);
    } catch (error) {
      if (!isVideoGone(error)) {
        reportHandledError(error, { tags: { source: 'climb-video', op: 'take-off-wall' } });
        return false;
      }
      await tell(t('player.gone'));
    } finally {
      setWorking(false);
    }
    refreshVideoLists(client);
    onGone();
    return true;
  };
  const run = async () => {
    if (isBusy.current) {
      return;
    }
    isBusy.current = true;
    const climberName = climber?.displayName?.trim();
    let title = wallBoard?.name ? t('wall.ask', { wall: wallBoard.name }) : t('wall.askUnknown');
    const isSure = () =>
      confirm({
        title,
        message: climberName ? t('wall.body', { name: climberName }) : t('wall.bodyUnknown'),
        confirmLabel: t('wall.confirm'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
    while ((await isSure()) && isAuthCredentialGenerationCurrent(generation) && !(await takeOff())) {
      title = t('wall.failed');
    }
    isBusy.current = false;
  };
  const latest = useRef(run);
  latest.current = run;
  const start = useCallback(() => void latest.current(), []);
  return { isWorking, run: isAllowed ? start : null };
}
