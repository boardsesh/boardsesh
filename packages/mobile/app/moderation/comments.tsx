import { useTranslation } from 'react-i18next';
import { CommentReviewScreen } from '../../src/components/comment-review/CommentReviewScreen';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { ModerationHeader } from '../../src/components/moderation/ModerationHeader';

function CommentReviewRoute() {
  const { t } = useTranslation('video');
  return (
    <>
      <ModerationHeader title={t('review.comments.title')} />
      <CommentReviewScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(CommentReviewRoute, { header: 'visible' });
