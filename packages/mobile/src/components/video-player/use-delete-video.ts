import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { goneVideos } from '../../lib/climb-videos/gone-videos';
import { isOnServer, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { videoLogs } from '../../lib/climb-videos/video-logs';
import { reportHandledError } from '../../lib/error-reporting';
import { deleteClimbVideo } from '../../lib/video-post/climb-video-requests';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { useConfirm } from '../../providers/dialog-provider';

export type DeleteVideo = {
  /** What the menu calls it. */
  label: string;
  isDeleting: boolean;
  run: () => void;
};

/**
 * Whether its likes and comments stay for certain: they go to the log that it is on, and without one they go with the
 * video. On a Spraywall they can go too. A climber who is unnamed on walls of others keeps none, or a comment could say
 * who it was, and this phone doesn't know whether that is so. So nothing is promised there, nor for a climb it doesn't
 * know yet.
 */
const keepsThread = ({ id, climb: { boardName } }: ShownVideo): boolean =>
  boardName !== '' && boardName !== 'spray' && videoLogs.logOf(id) !== undefined;

/** Takes one of the climber's own videos back, wherever it is on its way to the climb. */
export function useDeleteVideo(video: ShownVideo, generation: number, onGone: () => void): DeleteVideo {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const client = useQueryClient();
  const [isDeleting, setDeleting] = useState(false);
  const isBusy = useRef(false);
  const isHere = useRef(true);
  // It can go live while they are still answering, and then only the server can take it down.
  const now = useRef(video);
  now.current = video;
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  const { stage, post, climb, logUuid } = video;
  const isPosting = post !== null && stage.kind !== 'live' && stage.kind !== 'taken-down' && stage.kind !== 'failed';
  const hasFailedHere = post !== null && stage.kind === 'failed';
  const climbName = climb.name ?? t('card.climb');
  const stopBody = logUuid ? t('player.stopBodyLog', { climb: climbName }) : t('player.stopBody', { climb: climbName });
  const question = () => {
    if (isPosting) {
      return {
        title: t('player.stopTitle'),
        message: stopBody,
        confirmLabel: t('player.stop'),
      };
    }
    const live = keepsThread(now.current)
      ? t('player.deleteBodyLog', { climb: climbName })
      : t('player.deleteBody', { climb: climbName });
    const bodies = { live, 'taken-down': t('player.takenDownBody') };
    const message = stage.kind === 'live' || stage.kind === 'taken-down' ? bodies[stage.kind] : null;
    return {
      title: t('player.deleteTitle'),
      message: message ?? stopBody,
      confirmLabel: t('compare.deleteConfirm'),
    };
  };
  const ask = (title?: string) => {
    const words = question();
    return confirm({
      ...words,
      title: title ?? words.title,
      cancelLabel: common('actions.cancel'),
      destructive: true,
    });
  };

  const forget = (id: string) => {
    goneVideos.hide([id]);
    refreshVideoLists(client);
    if (isHere.current) {
      onGone();
    }
  };
  /** Resolves false when it has to be tried again. */
  const takeBack = async (): Promise<boolean> => {
    const { id, post: queued } = now.current;
    if (queued && !isOnServer(now.current)) {
      // The queue tells the server, now or as soon as there is signal.
      videoPostActions.discard(id);
      forget(id);
      return true;
    }
    setDeleting(true);
    try {
      await deleteClimbVideo(id);
      videoPostActions.discard(id);
      forget(id);
      return true;
    } catch (error) {
      reportHandledError(error, { tags: { source: 'climb-video', op: 'delete' } });
      return false;
    } finally {
      setDeleting(false);
    }
  };
  const run = async () => {
    if (isBusy.current) {
      return;
    }
    isBusy.current = true;
    // One that did not post is only a copy on this phone, so there is nothing to be sure about.
    let isSure = hasFailedHere || (await ask());
    while (isSure && isAuthCredentialGenerationCurrent(generation) && !(await takeBack())) {
      // Asked again, because this page covers the app's own messages on iOS.
      isSure = await ask(t('compare.deleteFailed'));
    }
    isBusy.current = false;
  };
  const latest = useRef(run);
  latest.current = run;

  const label = () => {
    if (isPosting) {
      return t('player.stop');
    }
    return hasFailedHere ? t('sent.remove') : t('compare.deleteConfirm');
  };
  return { label: label(), isDeleting, run: useCallback(() => void latest.current(), []) };
}
