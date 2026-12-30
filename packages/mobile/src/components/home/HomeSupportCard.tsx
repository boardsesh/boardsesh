// The monthly support card at the top of Home (donations plan, initiative 5).
//
// Every rule for when it shows lives in `planSupportCard` (lib/support-asks.ts):
// US iPhones only, days 1 to 7 of each month, on every Home visit until closed,
// hidden for the rest of the month after a close or a tap on either Give
// button, never during a session or with a board connected, and never with
// "Show support asks" off. It sits in Home's list header, above the sections,
// so it can never cover board art (#7000).
//
// Never in the Expo browser app, although the Account row shows there: a
// browser climber already gets the boardsesh.com `/` banner on the same days.
//
// One of Home's notices (lib/home-notices.ts), which draw one at a time: the
// decision is `useHomeSupportNotice`, read by HomeNotices, and this card only
// mounts when it wins. A card that loses spends nothing: the month's slot goes
// only on a close or a tap, and the card records no impression.

import { memo, useCallback, useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Card } from '../Card';
import { CardActionRow } from '../CardActionRow';
import { ChromeIconButton } from '../ChromeIconButton';
import { Text } from '../Text';
import { useToday } from '../../hooks/use-today';
import { trackSupportLinkTapped } from '../../lib/analytics-support-link';
import { useBluetoothConnectedStatus } from '../../lib/ble/bluetooth-status-store';
import { supportUrlFor, type SupportCadence } from '../../lib/donation-links';
import { HIDDEN_NOTICE, type HomeNoticeDecision } from '../../lib/home-notices';
import { openExternalUrl } from '../../lib/open-url';
import { useSupportAsksAllowed, useSupportCard } from '../../lib/support-asks';
import { useQueueSessionId } from '../../providers/queue-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { SHELF_SECTION_GAP } from '../ShelfHeader';

export type HomeSupportNotice = {
  /** Hides the card for the rest of this month. */
  onClose: () => void;
};

/** Whether the support card would draw now (`planSupportCard`), from the phone alone: never waits. */
export function useHomeSupportNotice(): HomeNoticeDecision<HomeSupportNotice> {
  const asksAllowed = useSupportAsksAllowed() && Platform.OS !== 'web';
  const { sessionId } = useQueueSessionId();
  const boardConnected = useBluetoothConnectedStatus();
  const today = useToday();
  const { visible, close } = useSupportCard({
    asksAllowed,
    today,
    sessionActive: sessionId !== null,
    boardConnected,
  });
  return useMemo<HomeNoticeDecision<HomeSupportNotice>>(
    () => (visible ? { status: 'show', notice: { onClose: close } } : HIDDEN_NOTICE),
    [visible, close],
  );
}

export const HomeSupportCard = memo(function HomeSupportCard({ onClose }: HomeSupportNotice) {
  const { t } = useTranslation('common');
  const { systemColors } = useTheme();
  const give = useCallback(
    (cadence: SupportCadence) => {
      trackSupportLinkTapped('home-card', cadence);
      // A tap counts like a close: the app cannot see whether the climber gave,
      // so the card stays away until next month.
      onClose();
      void openExternalUrl(supportUrlFor('home-card', cadence), 'home-support-card');
    },
    [onClose],
  );
  const giveMonthly = useCallback(() => give('monthly'), [give]);
  const giveOnce = useCallback(() => give('once'), [give]);

  return (
    <View style={styles.frame} testID="home-support-card">
      <Card>
        <View style={styles.titleRow}>
          <Text variant="headline" style={styles.title}>
            {t('mobile.supportAsks.cardTitle')}
          </Text>
          <ChromeIconButton
            icon="close"
            appearance="bare"
            onPress={onClose}
            accessibilityLabel={t('mobile.supportAsks.hideCard')}
            testID="home-support-card-close"
          />
        </View>
        <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.body}>
          {t('mobile.supportAsks.cardBody')}
        </Text>
        <CardActionRow
          primary={{
            testID: 'home-support-card-monthly',
            title: t('mobile.supportAsks.giveMonthly'),
            onPress: giveMonthly,
            variant: 'filled',
            size: 'small',
          }}
          secondary={{
            testID: 'home-support-card-once',
            title: t('mobile.supportAsks.giveOnce'),
            onPress: giveOnce,
            variant: 'text',
            size: 'small',
          }}
          style={styles.actions}
        />
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: {
    paddingHorizontal: spacing[4],
    paddingBottom: SHELF_SECTION_GAP,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  title: {
    flex: 1,
  },
  body: {
    marginTop: spacing[1],
  },
  actions: {
    marginTop: spacing[3],
  },
});
