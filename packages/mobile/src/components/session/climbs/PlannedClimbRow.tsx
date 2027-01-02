import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { Text } from '../../Text';
import type { WorkoutClimbView } from '../workout/types';
import { workoutClimbOutcome, workoutClimbStatus } from '../workout/workout-summary-format';
import { ClimbSetLine } from './ClimbResults';
import { ClimbRowBoard, ClimbRowBody, climbRowBody, ClimbRowFrame } from './ClimbRowLayout';
import type { ClimbSet } from './session-climb-rows';

/** A climb of the workout without a log to open: skipped, or what the block counted for it. */
export const PlannedClimbRow = memo(function PlannedClimbRow({
  climb,
  set,
  Thumbnail,
}: {
  climb: WorkoutClimbView;
  set: ClimbSet | null;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
}) {
  const { t } = useTranslation('session');
  const name = climb.name ?? t('detail.unknownClimb');
  const isSkipped = workoutClimbOutcome(climb) === 'skipped';
  const status = workoutClimbStatus(climb, isSkipped ? null : set?.repsPerSet, t);
  const spoken = [name, climb.grade, set && t('workout.setLabel', { number: set.number }), status.spoken];
  return (
    <ClimbRowFrame>
      <View accessible accessibilityLabel={spoken.filter(Boolean).join(', ')} style={climbRowBody}>
        <ClimbRowBody
          board={<ClimbRowBoard climb={climb} isSkipped={isSkipped} Thumbnail={Thumbnail} />}
          name={name}
          isSkipped={isSkipped}
          grade={
            climb.grade ? (
              <Text variant="headline" tone="secondary" numeric style={styles.grade}>
                {climb.grade}
              </Text>
            ) : null
          }
        >
          {set && !isSkipped ? (
            <ClimbSetLine set={set} />
          ) : (
            <Text variant="subheadline" tone="secondary" numeric>
              {status.text}
            </Text>
          )}
        </ClimbRowBody>
      </View>
    </ClimbRowFrame>
  );
});

const styles = StyleSheet.create({ grade: { flexShrink: 0 } });
