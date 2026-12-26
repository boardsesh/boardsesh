import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { videoLibrary } from '../../../modules/video-intake/src/library';
import { canRead } from '../../lib/attempts/cant-play';
import type { Archive } from '../../lib/attempts/use-archive';
import { useFilmsToPhotos } from './use-films-to-photos';

type Options = {
  /** The camera, or another screen that a notice wouldn't be seen on. */
  isAway: boolean;
  /** It opens with a video playing, and nothing may take that away. */
  startsPlaying: boolean;
  /** An import, for example, which ends with a notice of its own. */
  working: { readonly current: boolean };
  setNotice: (words: string) => void;
};

/**
 * Once the camera is closed, what was filmed goes to the climber's photos. The phone's question only comes now,
 * because over the camera it would end a take. Opening their attempts does the same for videos that still wait,
 * and says what stayed in Boardsesh while nobody was looking.
 */
export function useFilmSave(archive: Archive, { isAway, startsPlaying, working, setNotice }: Options) {
  const { t } = useTranslation('video');
  const isOn = useFilmsToPhotos();
  const [isAsking, setAsking] = useState(false);
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const away = useRef(isAway);
  useEffect(() => {
    away.current = isAway;
  }, [isAway]);

  /** Each of them is told once, so only while there is a screen to tell it on. Otherwise the next check does. */
  const tell = useCallback(
    async (isWanted: () => boolean) => {
      const access = await videoLibrary?.access();
      if (!access || !isWanted() || working.current || !archive.current()) {
        return;
      }
      const count = await archive.films.takeRefused();
      if (count) {
        setNotice(canRead(access) ? t('filmed.kept', { count }) : t('filmed.keptOff', { count }));
      }
    },
    [archive, setNotice, t, working],
  );

  const waitsForReturn = useRef(startsPlaying);
  useEffect(() => {
    if (isAway) {
      waitsForReturn.current = false;
    }
    if (isAway || !isOn || waitsForReturn.current) {
      return;
    }
    let isCurrent = true;
    const check = async () => {
      const isUnasked = (await videoLibrary?.access()) === 'unasked';
      if (isUnasked && (await archive.films.countWaiting())) {
        // They can have opened the camera again by now.
        if (isCurrent) {
          setAsking(true);
        }
        return;
      }
      await archive.films.send();
      await tell(() => isCurrent);
    };
    // They play from Boardsesh meanwhile, and the next return to the app tries again.
    void check().catch(() => {});
    return () => {
      isCurrent = false;
    };
  }, [archive, isAway, isOn, tell]);

  const answer = useCallback(
    async (isFine: boolean) => {
      try {
        if (isFine) {
          await videoLibrary?.ask({ readChosen: false });
          setAsking(false);
          await archive.films.send();
        } else {
          await archive.films.keepHere();
        }
        await tell(() => isHere.current && !away.current);
      } catch {
        // The phone's question didn't open. They wait for the next time.
      } finally {
        setAsking(false);
      }
    },
    [archive, tell],
  );
  return { isAsking, answer };
}
