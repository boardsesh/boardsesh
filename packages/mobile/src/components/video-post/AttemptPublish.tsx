import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import type { ShownVideo } from '../../lib/climb-videos/shown-video';
import { Button } from '../Button';
import { FromCloud } from '../attempts/FromCloud';
import { InlineSheetError } from '../InlineSheetError';
import { openVideo } from '../video-player/open-video';
import { useReviewSend } from './use-review-send';

export function AttemptPublish({ attempt }: { attempt: Attempt }) {
  const archive = useArchive();
  if (!archive || attempt.outcome !== 'send' || !isVideoCutAvailable()) {
    return null;
  }
  return <Review key={attempt.id} archive={archive} attempt={attempt} />;
}

function Review({ attempt, archive }: { attempt: Attempt; archive: Archive }) {
  const { t } = useTranslation('video');
  const openPosted = useCallback((video: ShownVideo) => openVideo({ video }), []);
  const { review, busy, cloud, error, sheet } = useReviewSend(archive, attempt, openPosted);
  if (!review) {
    return null;
  }
  return (
    <>
      {cloud ? (
        <FromCloud {...cloud} />
      ) : (
        <Button
          title={t('archivePublish.review')}
          variant="tonal"
          loading={busy}
          onPress={review}
          ignoreContainerSafeArea
        />
      )}
      <InlineSheetError message={error ?? ''} visible={error !== null} scope="publish" />
      {sheet}
    </>
  );
}
