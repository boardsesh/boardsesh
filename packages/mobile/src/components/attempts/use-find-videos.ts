import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { announceQueued } from '../../lib/announce-queued';
import { useArchiveRevision, type Archive } from '../../lib/attempts/use-archive';
import { openAppSettings } from '../../lib/open-app-settings';
import { findVideos } from './find-videos';
import { findProblem } from './linked-problem';
import { hadNoPicker } from './pick-job';
import { usePhotoAccess } from './use-photo-access';

/** The videos that came along from another phone and still have to be found on this one. */
export function useFindVideos(archive: Archive | null) {
  const { t } = useTranslation('video');
  const revision = useArchiveRevision();
  const { access, refresh } = usePhotoAccess();
  const [read, setRead] = useState<{ archive: Archive; count: number }>();
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!archive) {
      return;
    }
    let here = true;
    archive.links.countUnmatched().then(
      (count) => here && setRead({ archive, count }),
      () => {},
    );
    return () => {
      here = false;
    };
  }, [archive, revision]);
  const count = read && read.archive === archive ? read.count : 0;

  const find = async () => {
    if (!archive?.current() || working.current) {
      return;
    }
    if (access === 'denied') {
      void openAppSettings();
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice(null);
    let words: string | null = null;
    try {
      const result = await findVideos(archive);
      if (result) {
        const { found, left, reason, hasOthers } = result;
        const why = reason && left > 0 && findProblem(reason, t);
        words = (
          found
            ? [t('linked.found', { count: found }), left > 0 && t('linked.left', { count: left }), why]
            : [(hasOthers || !why) && t('linked.noneFound'), why]
        )
          .filter(Boolean)
          .join(' ');
      }
    } catch (failure) {
      words = hadNoPicker(failure) ? t('bulk.arriving.noPicker') : t('linked.findFailed');
    }
    await refresh();
    working.current = false;
    setBusy(false);
    setNotice(words);
    if (words) {
      // The last one found takes this whole message off the screen.
      announceQueued(words);
    }
  };

  const reasons = () => {
    switch (access) {
      case 'unasked':
        return t('linked.ask');
      case 'denied':
        return t('linked.photosOff');
      case 'blocked':
        return t('linked.photosBlocked');
      default:
        return t('linked.findNote');
    }
  };
  const action = access === 'denied' ? t('linked.openSettings') : t('linked.findMany');
  return {
    count,
    busy,
    title: t('linked.missing', { count }),
    detail: notice ?? reasons(),
    /** What came of looking. Null before that. */
    notice,
    /** Null while nothing here can help. */
    action: access === null || access === 'blocked' ? null : action,
    find: () => void find(),
  };
}
