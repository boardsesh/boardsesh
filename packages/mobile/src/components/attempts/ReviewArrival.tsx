import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import type { ArrivalMoment } from '../../lib/attempts/arrival';
import { announceQueued } from '../../lib/announce-queued';
import { spacing } from '../../theme/tokens';
import { DayHeading } from './DayHeading';
import { EndingsRoom } from './ReviewEndings';
import { SkeletonPiles } from './ReviewSkeleton';
import { ReviewStatusLine } from './ReviewStatusLine';

type Props = {
  moment: Exclude<ArrivalMoment, { step: 'starting' }>;
  /** The row over this says how the import goes, so the line under it has no words yet. */
  hasRow?: boolean;
  /** The list will offer to check the endings. */
  hasCheck: boolean;
};

/** The list before its videos: the same parts above the first pile, and piles of the same size with nothing in them. */
export function ReviewArrival({ moment, hasRow = false, hasCheck }: Props) {
  const { t } = useTranslation('video');
  const titleOf = () => {
    switch (moment.step) {
      case 'opening':
        return t('bulk.arriving.opening');
      case 'getting':
        return t('bulk.arriving.getting', { count: moment.count });
      case 'matching':
        return t('bulk.matching');
    }
  };
  const title = hasRow ? null : titleOf();
  // Android reads the live region by itself. iOS has none.
  useEffect(() => {
    if (Platform.OS === 'ios' && title) {
      announceQueued(title);
    }
  }, [title]);
  return (
    <ScrollView contentContainerStyle={styles.content} scrollEnabled={false} testID="review-arrival">
      {title ? (
        <ReviewStatusLine title={title} detail={t('bulk.private')} isPrivate />
      ) : (
        // The list has this line under the row too, so its room is kept.
        <View
          style={styles.unseen}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="status-kept"
        >
          <ReviewStatusLine title=" " detail={t('bulk.private')} isPrivate />
        </View>
      )}
      {hasCheck ? <EndingsRoom /> : null}
      <DayHeading day={null} />
      <SkeletonPiles count={moment.step === 'opening' ? null : moment.count} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({ content: { paddingHorizontal: spacing[4] }, unseen: { opacity: 0 } });
