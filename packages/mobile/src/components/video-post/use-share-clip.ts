import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { openClipForInstagram } from './open-post-video';
import type { Refusal } from './use-review-send';

type ShareClip = {
  /** Null in a build that can't draw on a video. */
  share: (() => void) | null;
  isBusy: boolean;
  refusal: Refusal | null;
};

/** Opens the copy for Instagram. A video that is only in their own storage comes to this phone first. */
export async function shareClip(archive: Archive, attempt: Attempt, isWanted: () => boolean) {
  // One in their photos is opened on the next screen, which also says how far iCloud is.
  if (!attempt.link || attempt.isKept) {
    await archive.download(attempt.id);
  }
  if (isWanted() && archive.current()) {
    openClipForInstagram(archive, attempt);
  }
}

/** A private video straight to Instagram, a send or an attempt. Nothing of it goes on Boardsesh. */
export function useShareClip(archive: Archive, attempt: Attempt): ShareClip {
  const { t } = useTranslation('video');
  const [isBusy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const isOpening = useRef(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const share = useCallback(async () => {
    if (isOpening.current) {
      return;
    }
    isOpening.current = true;
    setBusy(true);
    setRefusal(null);
    try {
      await shareClip(archive, attempt, () => isHere.current);
    } catch {
      setRefusal({ words: t('archivePublish.failed') });
    } finally {
      isOpening.current = false;
      setBusy(false);
    }
  }, [archive, attempt, t]);
  const run = useCallback(() => void share(), [share]);
  return { share: canDrawOnVideo() ? run : null, isBusy, refusal };
}
