import { useTranslation } from 'react-i18next';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { LinkReportsScreen } from '../../src/components/link-review/LinkReportsScreen';
import { ModerationHeader } from '../../src/components/moderation/ModerationHeader';

function LinkReportsRoute() {
  const { t } = useTranslation('video');
  return (
    <>
      <ModerationHeader title={t('review.links.title')} />
      <LinkReportsScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(LinkReportsRoute, { header: 'visible' });
