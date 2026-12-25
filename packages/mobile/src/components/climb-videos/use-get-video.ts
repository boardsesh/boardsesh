import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import {
  fetchVideoFile,
  VideoFileError,
  type VideoFile,
  type VideoFileProblem,
} from '../../lib/climb-videos/video-file';
import { reportHandledError } from '../../lib/error-reporting';
import { refreshVideoLists } from '../../lib/climb-videos/video-lists';
import { useChoose, useConfirm } from '../../providers/dialog-provider';

export type GetVideo = {
  /** The file is on its way, or being used. */
  isGetting: boolean;
  cancel: () => void;
  /**
   * Downloads a video and gives it to `use`, which has to release it. What goes wrong is asked about in
   * a dialog, once `meanwhile` is over: nothing can open over the phone's own picker. A `use` that takes a
   * while asks `isWanted` before it shows or keeps anything: they can stop it, leave or sign out until then.
   */
  get: (
    id: string,
    use: (file: VideoFile, isWanted: () => boolean) => Promise<void>,
    meanwhile?: Promise<unknown>,
  ) => Promise<void>;
};

/** One download at a time. It stops when the climber says so, when the screen goes and when the account does. */
export function useGetVideo(generation: number): GetVideo {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const choose = useChoose();
  const client = useQueryClient();
  const [isGetting, setGetting] = useState(false);
  const flight = useRef<AbortController | null>(null);
  const cancel = useCallback(() => {
    flight.current?.abort();
    flight.current = null;
    setGetting(false);
  }, []);
  useEffect(() => cancel, [cancel]);

  const askAgain = useCallback(
    async (problem: VideoFileProblem) => {
      if (problem === 'gone') {
        refreshVideoLists(client);
        const options = [{ value: 'close', label: common('actions.close'), cancel: true }] as const;
        await choose({ title: t('player.gone'), options, cancelValue: 'close' });
        return false;
      }
      return confirm({
        ...(problem === 'phone-full'
          ? { title: t('sent.reason.phoneFull') }
          : { title: t('post.pickFailed'), message: t('offer.failedBody') }),
        confirmLabel: common('actions.retry'),
        cancelLabel: common('actions.cancel'),
      });
    },
    [client, confirm, choose, t, common],
  );

  const get = useCallback<GetVideo['get']>(
    async (id, use, meanwhile = Promise.resolve()) => {
      if (flight.current) {
        return;
      }
      const controller = new AbortController();
      const { signal } = controller;
      const isWanted = () => !signal.aborted && isAuthCredentialGenerationCurrent(generation);
      flight.current = controller;
      setGetting(true);
      const once = async (): Promise<VideoFileProblem | null> => {
        try {
          const file = await fetchVideoFile(id, generation, signal);
          await meanwhile;
          if (!isWanted()) {
            file.release(false);
            return null;
          }
          await use(file, isWanted);
          return null;
        } catch (error) {
          await meanwhile;
          if (error instanceof VideoFileError) {
            return error.problem;
          }
          reportHandledError(error, { tags: { source: 'climb-video', op: 'get' } });
          return 'failed';
        }
      };
      let problem = await once();
      while (problem !== null && isWanted() && (await askAgain(problem)) && !signal.aborted) {
        problem = await once();
      }
      if (flight.current === controller) {
        flight.current = null;
        setGetting(false);
      }
    },
    [generation, askAgain],
  );
  return { isGetting, cancel, get };
}
