import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { spacing } from '../../../theme/tokens';
import { PressableSurface } from '../../PressableSurface';
import { ProfileGradePill } from '../../profile/ProfileGradePill';
import { Text } from '../../Text';
import { ClimbCover } from './ClimbCover';
import { CARD_TEXT_MAX_SCALE } from './home-card-climb';
import { useCardPress, type HomeCardProps } from './home-card-props';

const SIZE = 104;
const INSET = 6;

/** New Verified climbs: the climb on its grade's colour, its name, its grade and the angle it holds at. */
export const SmallCoverCard = memo(function SmallCoverCard({
  climb,
  grade,
  angle,
  accessibilityLabel,
  testID,
  Thumbnail,
  ...place
}: HomeCardProps & { grade: string | null; angle: string }) {
  return (
    <PressableSurface
      onPress={useCardPress(place)}
      feedback="opacity"
      accessibilityLabel={accessibilityLabel}
      style={styles.card}
      testID={testID}
    >
      <ClimbCover climb={climb} size={SIZE} gradeColor={getGradeColor(grade)} inset={INSET} Thumbnail={Thumbnail} />
      <Text
        variant="footnote"
        emphasized
        numberOfLines={1}
        maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
        style={styles.name}
      >
        {climb.name}
      </Text>
      <View style={styles.line}>
        {grade ? <ProfileGradePill grade={grade} /> : null}
        <Text
          variant="caption1"
          tone="secondary"
          numberOfLines={1}
          maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
          style={styles.angle}
        >
          {angle}
        </Text>
      </View>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  card: { width: SIZE },
  name: { marginTop: spacing[2] },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  angle: { flexShrink: 1 },
});
