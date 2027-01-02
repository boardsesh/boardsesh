import { memo, useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { borderRadius, spacing } from '../../../theme/tokens';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { ClimbBoard, useBoardSize } from './ClimbBoard';
import { CARD_TEXT_MAX_SCALE } from './home-card-climb';
import { useCardPress, type HomeCardProps } from './home-card-props';

const HEIGHT = 112;

/** Climb later: the board at its own shape and the climb's name. The climber knows why they saved it. */
export const ClimbPoster = memo(function ClimbPoster({
  climb,
  accessibilityLabel,
  testID,
  Thumbnail,
  ...place
}: HomeCardProps) {
  const size = useBoardSize(climb, HEIGHT);
  const cardStyle = useMemo(() => ({ width: size.width }), [size.width]);
  return (
    <PressableSurface
      onPress={useCardPress(place)}
      feedback="opacity"
      accessibilityLabel={accessibilityLabel}
      style={cardStyle}
      testID={testID}
    >
      <ClimbBoard climb={climb} size={size} cornerRadius={borderRadius.md} Thumbnail={Thumbnail} />
      <Text
        variant="footnote"
        emphasized
        numberOfLines={1}
        maxFontSizeMultiplier={CARD_TEXT_MAX_SCALE}
        style={styles.name}
      >
        {climb.name}
      </Text>
    </PressableSurface>
  );
});

const styles = StyleSheet.create({ name: { marginTop: spacing[1] } });
