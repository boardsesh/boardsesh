import { useTranslation } from 'react-i18next';
import { ClimberReportsScreen } from '../../src/components/climber-review/ClimberReportsScreen';
import { holdUntilLaunchReady } from '../../src/components/launch-update/hold-until-launch-ready';
import { ModerationHeader } from '../../src/components/moderation/ModerationHeader';

function ClimberReportsRoute() {
  const { t } = useTranslation('video');
  return (
    <>
      <ModerationHeader title={t('review.climbers.title')} />
      <ClimberReportsScreen />
    </>
  );
}

// Held for the reason app/moderation/spray-walls.tsx has.
export default holdUntilLaunchReady(ClimberReportsRoute, { header: 'visible' });
