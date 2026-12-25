import { useTranslation } from 'react-i18next';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { ModerationHeader } from '../../src/components/moderation/ModerationHeader';
import { SprayWallReportsScreen } from '../../src/components/moderation/SprayWallReportsScreen';

function SprayWallReportsRoute() {
  const { t } = useTranslation('boards');
  return (
    <>
      <ModerationHeader title={t('sprayModeration.queueTitle')} />
      <SprayWallReportsScreen />
    </>
  );
}

// iOS presents this route as a native modal, above the launch update
// placeholder, and a URL can open it on a cold start. Held until launch is
// ready so a gate reload cannot land mid-tap (#6006).
export default holdUntilLaunchReady(SprayWallReportsRoute, { header: 'visible' });
