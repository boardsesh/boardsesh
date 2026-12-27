import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { useTroubleWords } from '../attempts/use-trouble-words';
import type { CloudProgress } from '../attempts/FromCloud';
import { useCantPlay } from '../attempts/use-cant-play';
import type { AttemptSource, FileTold } from './use-attempt-source';
import type { StageNotice } from './WatchStage';

/**
 * What the stage of an attempt says while it doesn't play. For a video in their photos that is what Your videos
 * says, with the same way back to it. `sending`: its way out of iCloud for the Post screen. `isAway`: it is only in a
 * storage that is not connected.
 */
export function useAttemptNotice(
  archive: Archive,
  attempt: Pick<Attempt, 'id' | 'link' | 'isKept'>,
  { told, again }: Pick<AttemptSource, 'again'> & { told: FileTold },
  sending: CloudProgress | null,
  isAway = false,
): StageNotice {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const code = told.kind === 'stuck' ? told.code : null;
  const isLinked = attempt.link !== undefined && !attempt.isKept;
  const { trouble, busy, notice, act } = useCantPlay({ archive, attempt, code: isLinked ? code : null, again });
  const { message, action } = useTroubleWords(trouble);

  const isOnItsWay = told.kind === 'opening' && told.fraction !== null && told.stop !== null;
  const opening = isOnItsWay ? { fraction: told.fraction, stop: told.stop ?? (() => {}) } : null;
  const fetching = sending ?? (told.kind === 'coming' ? told : opening);
  const isFetching = fetching !== null;
  const spoken = t('linked.fetchingSpoken');
  useEffect(() => {
    // Once. Words that read themselves out would say every percentage.
    if (isFetching) {
      announceQueued(spoken);
    }
  }, [isFetching, spoken]);

  if (fetching) {
    return {
      words:
        fetching.fraction === null
          ? t('cloud.waiting')
          : t('linked.fetching', { percent: Math.floor(fetching.fraction * 100) }),
      tryAgain: fetching.stop,
      action: common('actions.cancel'),
      isReadOut: true,
    };
  }
  if (code === null) {
    return 'loading';
  }
  if (!isLinked) {
    if (isAway) {
      // Trying again gets nowhere before they connect that storage.
      return { words: t('attemptPage.away') };
    }
    return code === 'cloud'
      ? { words: t('attemptPage.notHere'), tryAgain: () => again(true), action: t('linked.fetch') }
      : { words: t('attempts.unavailable'), tryAgain: () => again(true) };
  }
  if (!trouble) {
    return 'loading';
  }
  return {
    words: [message, notice].filter(Boolean).join(' '),
    ...(action === null ? null : { tryAgain: act, action, isWorking: busy }),
  };
}
