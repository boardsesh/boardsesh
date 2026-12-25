import { useTranslation } from 'react-i18next';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { ModerationHeader } from '../../src/components/moderation/ModerationHeader';
import { VideoReportsScreen } from '../../src/components/video-review/VideoReportsScreen';

function VideoReportsRoute() {
  const { t } = useTranslation('video');
  return (
    <>
      <ModerationHeader title={t('review.title')} />
      <VideoReportsScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(VideoReportsRoute, { header: 'visible' });
