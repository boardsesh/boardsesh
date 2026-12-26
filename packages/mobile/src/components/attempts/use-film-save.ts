import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoLibrary } from '../../../modules/video-intake/src/library';
import { canRead } from '../../lib/attempts/cant-play';
import type { Archive } from '../../lib/attempts/use-archive';

/**
 * Once the camera is closed, what was filmed goes to the climber's photos. The phone's question only comes now,
 * because over the camera it would end a take.
 */
export function useFilmSave(archive: Archive, isFilming: boolean, setNotice: (words: string) => void) {
  const { t } = useTranslation('video');
  const [isAsking, setAsking] = useState(false);

  const save = useCallback(async () => {
    const { kept } = await archive.films.send();
    const access = kept ? await videoLibrary?.access() : null;
    if (access && archive.current()) {
      setNotice(canRead(access) ? t('filmed.kept', { count: kept }) : t('filmed.keptOff', { count: kept }));
    }
  }, [archive, setNotice, t]);

  const wasFilming = useRef(false);
  useEffect(() => {
    if (isFilming || !wasFilming.current) {
      wasFilming.current = isFilming;
      return;
    }
    wasFilming.current = false;
    const closed = async () => {
      if (!videoLibrary || !(await archive.films.countWaiting())) {
        return;
      }
      if ((await videoLibrary.access()) === 'unasked') {
        setAsking(true);
      } else {
        await save();
      }
    };
    // They play from Boardsesh meanwhile, and the next return to the app tries again.
    void closed().catch(() => {});
  }, [archive, isFilming, save]);

  const answer = useCallback(
    async (isFine: boolean) => {
      try {
        if (isFine) {
          await videoLibrary?.ask({ readChosen: false });
          setAsking(false);
          await save();
          return;
        }
        const count = await archive.films.keepHere();
        if (count && archive.current()) {
          setNotice(t('filmed.keptOff', { count }));
        }
      } catch {
        // The phone's question didn't open. They wait for the next time.
      } finally {
        setAsking(false);
      }
    },
    [archive, save, setNotice, t],
  );
  return { isAsking, answer };
}
