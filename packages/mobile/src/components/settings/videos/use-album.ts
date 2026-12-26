import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { videoLibrary } from '../../../../modules/video-intake/src/library';
import { useArchiveRevision, type Archive } from '../../../lib/attempts/use-archive';
import { openAppSettings } from '../../../lib/open-app-settings';
import { useConfirm } from '../../../providers/dialog-provider';
import { useFeatureFlag } from '../../../providers/feature-flags-provider';
import type { MoreSection } from '../../MoreForm.types';
import { usePhotoAccess } from '../../attempts/use-photo-access';
import { buildAlbumSection } from './album-section';

/** The album is the climber's, in an app of theirs, so it has our name in every language. */
const title = 'Boardsesh';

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
    let now = await refresh();
    if (now === 'unasked') {
      now = (await videoLibrary?.ask({ readChosen: false }))?.access ?? now;
      await refresh();
    }
    if (now === 'all') {
      await archive.album.turnOn(title);
      return;
    }
    const opens = await confirm({
      title: t('album.accessTitle'),
      message: t('album.accessBody'),
      confirmLabel: t('linked.openSettings'),
      cancelLabel: common('actions.cancel'),
    });
    if (opens) {
      await openAppSettings();
    }
  };
  const change = async (next: boolean) => {
    if (working.current) {
      return;
    }
    working.current = true;
    setBusy(true);
    setFailed(false);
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
    isPaused: isOn && access !== null && access !== 'all',
    hasFailed: failed,
    busy,
    onChange: (next) => void change(next),
    onOpenSettings: () => void openAppSettings(),
  });
}
