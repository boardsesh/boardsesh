import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LibraryAccess, LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import { canRead, type Trouble } from '../../lib/attempts/cant-play';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { openAppSettings } from '../../lib/open-app-settings';
import { useConfirm } from '../../providers/dialog-provider';
import { askForPhotos, findVideo } from './find-videos';
import { repairProblem, troubleHere } from './linked-problem';
import { hadNoPicker } from './pick-job';
import { usePhotoAccess } from './use-photo-access';

type Options = {
  archive: Archive;
  attempt: Pick<Attempt, 'id' | 'link'>;
  /** Null while nothing is wrong with it. */
  code: LibraryErrorCode | null;
  /** Opens it once more. `isAsked` is false when it turned up by itself, and nobody pressed anything. */
  again: (isAsked: boolean) => void;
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
  const trouble = code && access && troubleHere(code, link, access);
  // Whoever left meanwhile gets no question, and no video that starts over another screen.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  /** Ticking it again didn't help, so the next time they point at it. */
  const hasTicked = useRef(false);

  // They came back from Settings, or the video turned up by itself.
  const before = useRef<{ access: LibraryAccess | null; link: Attempt['link'] }>({ access, link });
  /** Once. A list that reads itself again shows the old row for a moment, and that is no second return. */
  const hasReturned = useRef(false);
  useEffect(() => {
    const last = before.current;
    before.current = { access, link };
    const isAllowed = access && last.access && canRead(access) && !canRead(last.access);
    const isBack = link === 'here' && last.link !== 'here' && !hasReturned.current;
    if (code && (isAllowed || isBack) && !working.current) {
      hasReturned.current ||= isBack;
      again(false);
    }
  }, [code, access, link, again]);

  const isSure = async () =>
    here.current &&
    confirm({
      title: t('linked.differentTitle'),
      message: t('linked.differentBody'),
      confirmLabel: t('linked.useThis'),
      cancelLabel: common('actions.cancel'),
    });
  const solve = async (what: Trouble) => {
    if (what === 'ask') {
      return canRead(await askForPhotos(archive));
    }
    if (what === 'choose' || what === 'find' || what === 'gone') {
      const isUnticked = what === 'choose' && !hasTicked.current;
      hasTicked.current ||= isUnticked;
      const repaired = await findVideo(archive, id, { isSure, isUnticked, isHere: () => here.current });
      hasReturned.current ||= repaired === 'done';
      if (repaired && repaired !== 'done') {
        setNotice(repairProblem(repaired, t));
      }
      return repaired === 'done';
    }
    return true;
  };
  const act = async () => {
    if (!trouble || working.current || !archive.current()) {
      return;
    }
    if (trouble === 'cloud') {
      // Photos found it already. Hand the tap on before a swipe can unmount this card during an access refresh.
      again(true);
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
    if (isSolved && here.current && archive.current()) {
      again(true);
    }
  };
  return { trouble, busy, notice, act: () => void act() };
}
