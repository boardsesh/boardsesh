import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { ShelfHeader, SHELF_HEADER_CONTENT_GAP, SHELF_SECTION_GAP } from '../../ShelfHeader';
import {
  workoutBlockAccessibilityLabel,
  workoutBlockDetail,
  workoutBlockName,
  workoutTally,
} from '../workout/workout-summary-format';
import type { SessionClimbsHeading } from './session-climb-rows';

function useHeadingWords(heading: SessionClimbsHeading): { title: string; caption?: string; spoken: string } {
  const { t } = useTranslation('session');
  if (heading.kind === 'block') {
    const { stage } = heading;
    return {
      title: workoutBlockName(stage, t),
      caption: [workoutBlockDetail(stage, t).text, workoutTally(stage.tally, t)?.text].filter(Boolean).join(' · '),
      spoken: workoutBlockAccessibilityLabel(stage, t),
    };
  }
  const title = heading.kind === 'crew' ? t('mobile.sessionPage.crew') : t('workout.offPlan');
  return { title, spoken: title };
}

/** Between the climbs of a workout: a block of it, what its climber did beside it, or the crew's. */
export const ClimbsHeading = memo(function ClimbsHeading({
  heading,
  isFirst,
}: {
  heading: SessionClimbsHeading;
  /** Right under the head of the page, which has its own room below. */
  isFirst: boolean;
}) {
  const { title, caption, spoken } = useHeadingWords(heading);
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={spoken}
      style={[styles.heading, isFirst && styles.first]}
    >
      <ShelfHeader title={title} caption={caption} />
    </View>
  );
});

const styles = StyleSheet.create({
  heading: { paddingTop: SHELF_SECTION_GAP, paddingBottom: SHELF_HEADER_CONTENT_GAP },
  first: { paddingTop: spacing[1] },
});
