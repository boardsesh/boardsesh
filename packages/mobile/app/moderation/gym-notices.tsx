import { useTranslation } from 'react-i18next';
import { GymNoticeReviewScreen } from '../../src/components/gym-notice-review/GymNoticeReviewScreen';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { ModerationHeader } from '../../src/components/moderation/ModerationHeader';

function GymNoticeReviewRoute() {
  const { t } = useTranslation('video');
  return (
    <>
      <ModerationHeader title={t('review.notices.title')} />
      <GymNoticeReviewScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(GymNoticeReviewRoute, { header: 'visible' });
