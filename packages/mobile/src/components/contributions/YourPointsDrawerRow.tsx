// "Your points" in the user drawer (#8409, plan 3.2). QA only: #8244 moves the
// way in to a Profile card and drops this row. Shown only to a signed-in
// climber whose standing comes back, which it doesn't while the
// `contribution-points` server flag is off.

import { useTranslation } from 'react-i18next';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { DrawerRow } from '../user-drawer/DrawerRow';
import { useContributionStanding } from './use-contribution-points';

export function YourPointsDrawerRow({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('contributions');
  const { userId } = useStoredUserId(true);
  const { data: standing } = useContributionStanding(userId);
  if (!standing) {
    return null;
  }
  return <DrawerRow icon="chart.bar" title={t('drawer.row')} onPress={onPress} />;
}
