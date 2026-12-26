import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { videoLibrary, type LibraryAccess } from '../../../../modules/video-intake/src/library';
import { useArchiveRevision, type Archive } from '../../../lib/attempts/use-archive';
import { openAppSettings } from '../../../lib/open-app-settings';
import { useConfirm } from '../../../providers/dialog-provider';
import { useFeatureFlag } from '../../../providers/feature-flags-provider';
import type { MoreSection } from '../../MoreForm.types';
import { usePhotoAccess } from '../../attempts/use-photo-access';
import { buildAlbumSection, type AlbumTrouble } from './album-section';

/** The album is the climber's, in an app of theirs, so it has our name in every language. */
const title = 'Boardsesh';

function troubleOf(isOn: boolean, wanted: boolean, failed: boolean, access: LibraryAccess | null): AlbumTrouble | null {
  if (failed) {
    return 'failed';
  }
  if (!(isOn || wanted) || access === null || access === 'all') {
    return null;
  }
  if (access === 'blocked') {
    return 'blocked';
  }
  return isOn ? 'paused' : 'needsAll';
}

/** The switch for an album in their photos with all of their linked videos. Null where there is none. */
export function useAlbum(archive: Archive | null): MoreSection | null {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const revision = useArchiveRevision();
  const { access, refresh } = usePhotoAccess();
  const mayLink = useFeatureFlag('video-links') === true;
  const [known, setKnown] = useState<{ archive: Archive; isOn: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  /** They tried to turn it on, and it couldn't. */
  const [wanted, setWanted] = useState(false);
  const working = useRef(false);
  const canHave = Platform.OS === 'ios' && videoLibrary !== null;
  useEffect(() => {
    if (!archive || !canHave) {
      return;
    }
    let isHere = true;
    void archive.album
      .isOn()
      .then((isOn) => isHere && setKnown({ archive, isOn }))
      .catch(() => {});
    return () => {
      isHere = false;
    };
  }, [archive, canHave, revision]);
  // Turned on, it can always be turned off again.
  if (!archive || !canHave || known?.archive !== archive || (!mayLink && !known.isOn)) {
    return null;
  }
  const { isOn } = known;

  const turnOn = async () => {
    const before = await refresh();
    const isUnasked = before === 'unasked';
    if (isUnasked || before === 'limited' || before === 'denied') {
      const goesOn = await confirm({
        title: t('album.accessTitle'),
        message: t('album.accessBody'),
        confirmLabel: isUnasked ? t('linked.continue') : t('linked.openSettings'),
        cancelLabel: common('actions.cancel'),
      });
      if (!goesOn) {
        return;
      }
      if (!isUnasked) {
        await openAppSettings();
        return;
      }
      await videoLibrary?.ask({ readChosen: false });
    }
    if ((await refresh()) === 'all') {
      await archive.album.turnOn(title);
    } else {
      setWanted(true);
    }
  };
  const change = async (next: boolean) => {
    if (working.current) {
      return;
    }
    working.current = true;
    setBusy(true);
    setFailed(false);
    setWanted(false);
    try {
      await (next ? turnOn() : archive.album.turnOff());
    } catch {
      setFailed(true);
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return buildAlbumSection(common, {
    isOn,
    trouble: troubleOf(isOn, wanted, failed, access),
    busy,
    onChange: (next) => void change(next),
    onOpenSettings: () => void openAppSettings(),
  });
}
