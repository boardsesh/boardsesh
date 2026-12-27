import { useTranslation } from 'react-i18next';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { Button } from '../Button';
import { InlineSheetError } from '../InlineSheetError';
import { useShareClip } from './use-share-clip';

/** The button that takes a private video to Instagram, in My attempts. */
export function AttemptToInstagram({ attempt }: { attempt: Attempt }) {
  const archive = useArchive();
  return archive ? <Share key={attempt.id} archive={archive} attempt={attempt} /> : null;
}

function Share({ archive, attempt }: { archive: Archive; attempt: Attempt }) {
  const { t } = useTranslation('video');
  const { share, isBusy, refusal } = useShareClip(archive, attempt);
  if (!share) {
    return null;
  }
  return (
    <>
      <Button
        title={t('yours.shareInstagram')}
        icon="instagram"
        variant="tonal"
        loading={isBusy}
        onPress={share}
        ignoreContainerSafeArea
      />
      <InlineSheetError message={refusal?.words ?? ''} visible={refusal !== null} scope="publish" />
    </>
  );
}
