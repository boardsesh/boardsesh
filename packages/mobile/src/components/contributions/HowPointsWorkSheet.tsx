// Screen B, "How points work" (plan 3.5; science-alignment.md section 8):
// what earns points (your own climbing, help, setting, invites), the weekly
// limits, what never counts and when points are taken back. Read-only, so
// Done sits trailing in the top bar and the body has no buttons. Limits are
// named by kind, never by a number. Invites name the taper's tier sizes,
// read from the price table in force. Lines for kinds that are not live yet
// (notes, draft feedback, awards) arrive with those kinds.

import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { ModalSheet } from '../ModalSheet';
import { SheetTopBar } from '../SheetTopBar';
import { MEDIUM_LARGE_SNAP_POINTS } from '../sheet-snap-points';
import { Text } from '../Text';
import { currentReferralTaper } from './referral-taper';

/** What earns, in the order of the header's split line, then the weekly limits. */
const TERMS = ['climbing', 'setting', 'help', 'invites', 'limits'] as const;
const NOT_COUNTED = ['repeats', 'ownClimbs', 'imported', 'private', 'sprayWalls', 'unverifiedBeta'] as const;

export type HowPointsWorkSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** After the sheet has opened and laid out. */
  onPresented?: () => void;
};

export const HowPointsWorkSheet = memo(function HowPointsWorkSheet({
  visible,
  onClose,
  onPresented,
}: HowPointsWorkSheetProps) {
  const { t } = useTranslation('contributions');
  const { t: tCommon } = useTranslation('common');
  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      onPresented={onPresented}
      snapPoints={MEDIUM_LARGE_SNAP_POINTS}
      scrollable
      contentContainerStyle={styles.content}
      header={
        <SheetTopBar
          title={t('explain.title')}
          trailing={{
            label: tCommon('actions.done'),
            kind: 'forward',
            onPress: onClose,
            testID: 'how-points-work-done',
          }}
        />
      }
    >
      <HowPointsWorkBody />
    </ModalSheet>
  );
});

/** The sheet's text, apart from the sheet so a story or a test can draw it on its own. */
export const HowPointsWorkBody = memo(function HowPointsWorkBody() {
  const { t } = useTranslation('contributions');
  const { full, half } = currentReferralTaper();
  return (
    <View style={styles.body} testID="how-points-work">
      <Text variant="body">{t('explain.intro')}</Text>
      {TERMS.map((term) => (
        <View key={term} style={styles.term}>
          <Text variant="headline" accessibilityRole="header">
            {t(`explain.${term}.title`)}
          </Text>
          <Text variant="subheadline" tone="secondary">
            {t(`explain.${term}.body`)}
          </Text>
          {/* "Your first 3 invites each month earn full points…"; a table with no taper has nothing to say. */}
          {term === 'invites' && full !== null && half !== null ? (
            <Text variant="subheadline" tone="secondary">
              {t('explain.invites.taper', { full, half })}
            </Text>
          ) : null}
        </View>
      ))}
      <View style={styles.block}>
        <Text variant="headline" accessibilityRole="header">
          {t('explain.notCounted.title')}
        </Text>
        {NOT_COUNTED.map((item) => (
          <View key={item} style={styles.bullet}>
            <Text variant="subheadline" tone="secondary" accessibilityElementsHidden importantForAccessibility="no">
              {'•'}
            </Text>
            <Text variant="subheadline" tone="secondary" style={styles.bulletText}>
              {t(`explain.notCounted.${item}`)}
            </Text>
          </View>
        ))}
      </View>
      <Text variant="subheadline" tone="secondary">
        {t('explain.takenBack')}
      </Text>
      <View style={styles.term}>
        <Text variant="headline" accessibilityRole="header">
          {t('explain.rungs.title')}
        </Text>
        <Text variant="subheadline" tone="secondary">
          {t('explain.rungs.body')}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[4], paddingTop: spacing[2], paddingBottom: spacing[6] },
  body: { gap: spacing[5] },
  block: { gap: spacing[2] },
  term: { gap: spacing[1] },
  bullet: { flexDirection: 'row', gap: spacing[2] },
  bulletText: { flex: 1 },
});
