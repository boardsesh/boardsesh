import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { spacing } from '../../../theme/tokens';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { ClimbCover } from './ClimbCover';
import { gradeStops } from './climb-cover-layout';
import { CARD_TEXT_MAX_SCALE } from './home-card-climb';
import { useCardPress, type HomeCardProps } from './home-card-props';

const SIZE = 160;

/** Trending: the climb on its grade's colour, its name, and one line on who is on it. */
export const GradeCoverCard = memo(function GradeCoverCard({
  climb,
  grade,
  gradeColor,
  angle,
  line,
  accessibilityLabel,
  testID,
  Thumbnail,
  ...place
}: HomeCardProps & { grade: string | null; gradeColor?: string; angle: string; line: string }) {
  const stops = useMemo(() => gradeStops(grade ? gradeColor : null), [grade, gradeColor]);
  return (
    <PressableSurface
      onPress={useCardPress(place)}
      feedback="opacity"
      accessibilityLabel={accessibilityLabel}
      style={styles.card}
      testID={testID}
    >
      <ClimbCover climb={climb} size={SIZE} stops={stops} grade={grade} angle={angle} Thumbnail={Thumbnail} />
      <Text
        variant="subheadline"
        emphasized
        numberOfLines={1}
        maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
        style={styles.name}
      >
        {climb.name}
      </Text>
      <Text
        variant="caption1"
        tone="secondary"
        numberOfLines={1}
        maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
        style={styles.line}
      >
        {line}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  card: { width: SIZE },
  name: { marginTop: spacing[2] },
  line: { marginTop: 2 },
});
