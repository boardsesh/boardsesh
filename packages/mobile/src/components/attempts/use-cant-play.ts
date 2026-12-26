import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LibraryAccess, LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import { canRead, troubleOf, type Trouble } from '../../lib/attempts/cant-play';
import type { Repaired } from '../../lib/attempts/links';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openAppSettings } from '../../lib/open-app-settings';
import { useConfirm } from '../../providers/dialog-provider';
import { askForPhotos, findVideo } from './find-videos';
import { hadNoPicker } from './pick-job';
import { usePhotoAccess } from './use-photo-access';

type Options = {
  archive: Archive;
  attempt: Pick<Attempt, 'id' | 'link'>;
  code: LibraryErrorCode;
  /** Opens it once more. */
  again: () => void;
};

/** What is wrong with a linked video, and what the climber can do about it right there. */
export function useCantPlay({ archive, attempt: { id, link }, code, again }: Options) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const { access, refresh } = usePhotoAccess();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const working = useRef(false);
  const trouble = access && troubleOf(code, link, access);

  // They came back from Settings, or the video turned up by itself.
  const before = useRef<{ access: LibraryAccess | null; link: Attempt['link'] }>({ access, link });
  useEffect(() => {
    const last = before.current;
    before.current = { access, link };
    const isAllowed = access && last.access && canRead(access) && !canRead(last.access);
    const isBack = link === 'here' && last.link !== 'here';
    if ((isAllowed || isBack) && !working.current) {
      again();
    }
  }, [access, link, again]);

  const isSure = () =>
    confirm({
      title: t('linked.differentTitle'),
      message: t('linked.differentBody'),
      confirmLabel: t('linked.useThis'),
      cancelLabel: common('actions.cancel'),
    });
  const wordsFor = (repaired: Repaired): string => {
    switch (repaired) {
      case 'taken':
        return t('linked.taken');
      case 'cloud':
        return t('linked.notOnPhone');
      case 'room':
        return t('linked.room');
      case 'unsupported':
        return t('linked.unsupported');
      case 'access':
        return t('linked.needsAccess');
      default:
        return t('linked.notFound');
    }
  };
  const solve = async (what: Trouble) => {
    if (what === 'ask') {
      return canRead(await askForPhotos(archive));
    }
    if (what === 'choose' || what === 'find' || what === 'gone') {
      const repaired = await findVideo(archive, id, isSure);
      if (repaired && repaired !== 'done') {
        setNotice(wordsFor(repaired));
      }
      return repaired === 'done';
    }
    return true;
  };
  const act = async () => {
    if (!trouble || working.current || !archive.current()) {
      return;
    }
    if (trouble === 'settings') {
      void openAppSettings();
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice(null);
    let isSolved = false;
    try {
      isSolved = await solve(trouble);
    } catch (failure) {
      setNotice(hadNoPicker(failure) ? t('bulk.arriving.noPicker') : t('linked.broken'));
    } finally {
      // Already dealt with here, so the effect above has nothing left to notice.
      before.current = { access: await refresh(), link: isSolved ? 'here' : before.current.link };
      working.current = false;
      setBusy(false);
    }
    if (isSolved && archive.current()) {
      again();
    }
  };
  return { trouble, busy, notice, act: () => void act() };
}
