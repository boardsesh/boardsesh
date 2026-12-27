import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { Button } from '../Button';
import { InlineSheetError } from '../InlineSheetError';
import { openClipForInstagram } from './open-post-video';

/** A private video straight to Instagram, a send or an attempt. Nothing of it goes on Boardsesh. */
export function AttemptToInstagram({ attempt }: { attempt: Attempt }) {
  const archive = useArchive();
  return archive && canDrawOnVideo() ? <Share key={attempt.id} archive={archive} attempt={attempt} /> : null;
}

function Share({ archive, attempt }: { archive: Archive; attempt: Attempt }) {
  const { t } = useTranslation('video');
  const [isBusy, setBusy] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const open = async () => {
    setBusy(true);
    setFailed(false);
    try {
      // One in their photos is opened on the next screen, which also says how far iCloud is.
      if (!attempt.link || attempt.isKept) {
        await archive.download(attempt.id);
      }
      if (isHere.current && archive.current()) {
        openClipForInstagram(archive, attempt);
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        title={t('yours.shareInstagram')}
        icon="instagram"
        variant="tonal"
        loading={isBusy}
        onPress={() => void open()}
        ignoreContainerSafeArea
      />
      <InlineSheetError message={t('archivePublish.failed')} visible={hasFailed} scope="publish" />
    </>
  );
}
