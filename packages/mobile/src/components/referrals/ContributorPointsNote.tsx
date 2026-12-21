// The last line of the referrals Achievements card (#8409 PR 8). While the
// `contribution-points` server flag is off, invites are recorded but earn
// nothing, so the card says so. Once it is on, it says what the first invites
// of a month earn, from the price table in force, when each part lands (the
// planner's delays: the come-back points land weeks after the first ones,
// however early the invitee came back), and links to Your points.

import { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  REFERRAL_ACTIVATION_EARNED_AFTER_DAYS,
  REFERRAL_RETENTION_EARNED_AFTER_DAYS,
} from '@boardsesh/contribution-points';
import { spacing } from '../../theme/tokens';
import { currentReferralTaper } from '../contributions/referral-taper';
import { Text } from '../Text';
import { TextAction } from '../TextAction';

export function ContributorPointsNote({ contributorPoints }: { contributorPoints: boolean }) {
  const { t } = useTranslation('referralMobile');
  const router = useRouter();
  const openPoints = useCallback(() => router.push('/contributions'), [router]);
  if (!contributorPoints) {
    return (
      <Text variant="footnote" tone="secondary">
        {t('contribution')}
      </Text>
    );
  }
  const { activation, retention, full } = currentReferralTaper();
  return (
    <View style={styles.note}>
      {/* A table with one tier has no "first N" to name. */}
      {full !== null ? (
        <Text variant="footnote" tone="secondary">
          {t('contributionFootnote', {
            full,
            activation,
            retention,
            activationDays: REFERRAL_ACTIVATION_EARNED_AFTER_DAYS,
            retentionDays: REFERRAL_RETENTION_EARNED_AFTER_DAYS,
          })}
        </Text>
      ) : null}
      {/* Card actions sit trailing, near the thumb. */}
      <View style={styles.action}>
        <TextAction label={t('seeYourPoints')} chevron onPress={openPoints} testID="referrals-see-your-points" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { gap: spacing[3] },
  action: { alignSelf: 'flex-end' },
});
